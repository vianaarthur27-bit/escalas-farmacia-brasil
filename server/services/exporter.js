'use strict';
/** Exportação de escalas e relatórios em Excel (.xlsx) e PDF. */
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const D = require('../lib/dates');
const { loadContext } = require('../lib/context');
const { coverageMatrix } = require('./validator');

const KIND_CODES = { folga: 'F', folga_feriado: 'FF', compensacao: 'CP', ferias: 'FÉ', afastamento: 'AF', falta: 'FT' };
const KIND_LABELS = { trabalho: 'Trabalho', folga: 'Folga', folga_feriado: 'Folga feriado', compensacao: 'Folga compensatória',
  ferias: 'Férias', afastamento: 'Afastamento', falta: 'Falta' };
const COLORS = {
  trabalho: 'DCFCE7', domingo: 'EDE9FE', folga: 'F1F5F9', folga_feriado: 'E2E8F0', compensacao: 'CCFBF1',
  ferias: 'DBEAFE', afastamento: 'FFEDD5', falta: 'FEE2E2', extra: 'FEF3C7', conflito: 'FECACA', fechado: 'F8FAFC',
};

function cellCode(a, shiftsById, homeBranchId) {
  if (!a) return '';
  if (a.kind !== 'trabalho') return KIND_CODES[a.kind] || a.kind;
  const sh = shiftsById.get(a.shift_id);
  let code = sh ? sh.code : `${a.start_time || ''}`;
  if (a.branch_id && homeBranchId && a.branch_id !== homeBranchId) code += '*';
  if (a.extra_minutes) code += '+';
  return code;
}
function cellColor(a, date) {
  if (!a) return null;
  if (a.kind === 'trabalho') {
    if (a.extra_minutes) return COLORS.extra;
    return D.weekday(date) === 0 ? COLORS.domingo : COLORS.trabalho;
  }
  return COLORS[a.kind] || null;
}

/** Carrega dados da escala mensal de uma ou mais filiais. */
function loadMonth(db, year, month, branchIds) {
  const { start, end } = D.monthBounds(year, month);
  const branches = db.prepare(`SELECT * FROM branches WHERE active = 1 ${branchIds ? `AND id IN (${branchIds.map(() => '?').join(',')})` : ''} ORDER BY code`)
    .all(...(branchIds || []));
  const shifts = new Map(db.prepare('SELECT * FROM shifts').all().map((s) => [s.id, s]));
  const functions = new Map(db.prepare('SELECT * FROM job_functions').all().map((s) => [s.id, s]));
  const days = D.range(start, end);
  const out = [];
  for (const b of branches) {
    // funcionários lotados na filial + quem trabalhou nela no mês
    const emps = db.prepare(`SELECT DISTINCT e.* FROM employees e LEFT JOIN assignments a ON a.employee_id = e.id AND a.date BETWEEN ? AND ?
      WHERE (e.branch_id = ? AND (e.status != 'desligado' OR e.termination_date >= ?)) OR (a.branch_id = ? AND a.kind = 'trabalho')
      ORDER BY e.function_id, e.name`).all(start, end, b.id, start, b.id);
    const rows = emps.map((e) => {
      const as = db.prepare('SELECT * FROM assignments WHERE employee_id = ? AND date BETWEEN ? AND ?').all(e.id, start, end);
      const byDate = new Map(as.map((a) => [a.date, a]));
      const home = e.branch_id === b.id;
      // lotados: totais do mês inteiro (inclui dias emprestados); visitantes: só os dias nesta filial
      const worked = as.filter((a) => a.kind === 'trabalho' && (home || a.branch_id === b.id));
      return {
        employee: e, byDate, home,
        totals: {
          work: worked.length,
          off: home ? as.filter((a) => ['folga', 'folga_feriado', 'compensacao'].includes(a.kind)).length : 0,
          sundays: worked.filter((a) => D.weekday(a.date) === 0).length,
          minutes: worked.reduce((s, a) => s + D.workedMinutes(a), 0),
          extra: worked.reduce((s, a) => s + (a.extra_minutes || 0), 0),
        },
      };
    });
    out.push({ branch: b, rows, vacancies: new Map() });
  }
  // postos exigidos que ficaram sem ninguém (date -> [{fn, shift, n}])
  if (out.length) {
    const ctx = loadContext(db, start, end, { historyDays: 1, futureDays: 1 });
    const cov = coverageMatrix(ctx, start, end, out.map((x) => x.branch.id));
    const byBranch = new Map(out.map((x) => [x.branch.id, x]));
    for (const c of cov.cells) {
      const miss = c.required - c.assigned;
      if (miss <= 0) continue;
      const m = byBranch.get(c.branch_id).vacancies;
      if (!m.has(c.date)) m.set(c.date, []);
      m.get(c.date).push({ fn: functions.get(c.function_id), shift: shifts.get(c.shift_id), n: miss });
    }
  }
  return { start, end, days, shifts, functions, branches: out };
}

const hm = (min) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;

/** Entrada e saída efetivas do dia (horas extras são somadas ao fim da jornada). */
function dayTimes(a) {
  if (!a || a.kind !== 'trabalho' || !a.start_time || !a.end_time) return null;
  return { in: a.start_time, out: D.fromMinutes(D.toMinutes(a.end_time) + (a.extra_minutes || 0)), brk: a.break_minutes || 0 };
}
/** Conteúdo da célula: horários (trabalho) ou código (folga, férias…). */
function dayCell(a, branch, home, branchesById) {
  if (!a) return { kind: null, lines: [''] };
  const elsewhere = a.kind === 'trabalho' && a.branch_id && a.branch_id !== branch.id;
  if (!home && (a.kind !== 'trabalho' || elsewhere)) return { kind: null, lines: [''] };
  if (a.kind !== 'trabalho') return { kind: a.kind, lines: [KIND_CODES[a.kind] || a.kind] };
  const t = dayTimes(a);
  if (!t) return { kind: 'trabalho', lines: ['T'] };
  const lines = [t.in, t.out];
  if (elsewhere) lines.push(`em ${branchesById.get(a.branch_id)?.code || 'outra'}`);
  return { kind: 'trabalho', lines, extra: !!a.extra_minutes, elsewhere };
}
function breakNote(rows) {
  const set = new Set();
  for (const r of rows) for (const a of r.byDate.values()) if (a.kind === 'trabalho' && a.start_time) set.add(a.break_minutes || 0);
  const v = [...set].sort((x, y) => y - x);
  if (!v.length) return '';
  const f = (m) => (m >= 60 && m % 60 === 0 ? `${m / 60}h` : `${m} min`);
  return v.length === 1 ? `Intervalo de ${f(v[0])} dentro do período entre a entrada e a saída.`
    : `Intervalos de ${v.map(f).join(' ou ')} (conforme a jornada) dentro do período entre a entrada e a saída.`;
}
const LEGEND = 'Cada dia mostra o horário de ENTRADA (em cima) e de SAÍDA (embaixo). F = folga · FF = folga de feriado · CP = folga compensatória · FÉ = férias · AF = afastamento · FT = falta · "em XXX" = trabalha naquele dia em outra filial · fundo amarelo = com hora extra (já somada na saída) · fundo roxo = domingo.';

async function scheduleXlsx(db, { year, month, branchIds = null }) {
  const data = loadMonth(db, year, month, branchIds);
  const branchesById = new Map(db.prepare('SELECT id, code, name FROM branches').all().map((b) => [b.id, b]));
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Farmácia Brasil – Gestão de Escalas';
  for (const { branch, rows, vacancies } of data.branches) {
    const ws = wb.addWorksheet(branch.code.slice(0, 28), { views: [{ state: 'frozen', xSplit: 3, ySplit: 4 }],
      pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });
    ws.mergeCells(1, 1, 1, 12);
    ws.getCell(1, 1).value = `${branch.name} – Escala de ${D.MONTH_NAMES[month - 1]}/${year}`;
    ws.getCell(1, 1).font = { bold: true, size: 14 };
    ws.mergeCells(2, 1, 2, 30);
    ws.getCell(2, 1).value = `${LEGEND} ${breakNote(rows)}`;
    ws.getCell(2, 1).font = { size: 9, italic: true };
    ws.getCell(2, 1).alignment = { wrapText: true, vertical: 'top' };
    ws.getRow(2).height = 30;
    const head = ['Matrícula', 'Nome', 'Função', ...data.days.map((d) => `${D.WEEKDAY_SHORT[D.weekday(d)]}\n${d.slice(8)}`), 'Dias trab.', 'Folgas', 'Domingos', 'Horas', 'Extras'];
    const hr = ws.getRow(4);
    hr.values = head;
    hr.height = 28;
    head.forEach((_, i) => { const c = hr.getCell(i + 1); c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F3D3E' } }; c.font = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } }; c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; });
    ws.getColumn(1).width = 10; ws.getColumn(2).width = 30; ws.getColumn(3).width = 16;
    data.days.forEach((_, i) => { ws.getColumn(4 + i).width = 7; });
    rows.forEach((r, idx) => {
      const cells = data.days.map((d) => dayCell(r.byDate.get(d), branch, r.home, branchesById));
      const row = ws.getRow(5 + idx);
      row.values = [r.employee.registration, r.employee.name + (r.home ? '' : ' (outra filial)'), data.functions.get(r.employee.function_id)?.name || '',
        ...cells.map((c) => c.lines.join('\n')), r.totals.work, r.totals.off, r.totals.sundays, hm(r.totals.minutes), hm(r.totals.extra)];
      row.height = cells.some((c) => c.lines.length > 2) ? 38 : 27;
      row.font = { size: 9 };
      [1, 2, 3].forEach((i) => { row.getCell(i).alignment = { vertical: 'middle' }; });
      data.days.forEach((d, i) => {
        const c = row.getCell(4 + i);
        const cell = cells[i];
        c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
        const color = !cell.kind ? null : cell.extra ? COLORS.extra : cell.kind === 'trabalho' ? (D.weekday(d) === 0 ? COLORS.domingo : COLORS.trabalho) : COLORS[cell.kind];
        if (color) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${color}` } };
        if (cell.kind && cell.kind !== 'trabalho') c.font = { size: 9, bold: true, color: { argb: 'FF475569' } };
        c.border = { top: { style: 'hair' }, bottom: { style: 'hair' }, left: { style: 'hair' }, right: { style: 'hair' } };
      });
      for (let i = 4 + data.days.length; i <= head.length; i++) { row.getCell(i).alignment = { horizontal: 'center', vertical: 'middle' }; }
    });
    const covRow = ws.getRow(6 + rows.length);
    covRow.getCell(2).value = 'Pessoas trabalhando no dia';
    covRow.getCell(2).font = { bold: true, size: 9 };
    data.days.forEach((d, i) => {
      const c = covRow.getCell(4 + i);
      c.value = rows.filter((r) => { const a = r.byDate.get(d); return a && a.kind === 'trabalho' && a.branch_id === branch.id; }).length;
      c.alignment = { horizontal: 'center' }; c.font = { bold: true, size: 9 };
    });
    const vacRow = ws.getRow(7 + rows.length);
    vacRow.getCell(2).value = 'Postos vagos (sem ninguém)';
    vacRow.getCell(2).font = { bold: true, size: 9, color: { argb: 'FFB91C1C' } };
    vacRow.height = 27;
    data.days.forEach((d, i) => {
      const v = (vacancies.get(d) || []);
      const c = vacRow.getCell(4 + i);
      c.value = v.length ? v.map((x) => `${x.n > 1 ? `${x.n} ` : ''}${x.fn?.name || ''}`).join('\n') : '';
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      c.font = { bold: true, size: 7, color: { argb: 'FFB91C1C' } };
      if (v.length) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
    });
    ws.pageSetup.printTitlesRow = '4:4';
  }
  if (!data.branches.length) wb.addWorksheet('Sem dados');
  return wb.xlsx.writeBuffer();
}

/**
 * PDF da escala mensal com entrada e saída de cada dia. A4 paisagem, mês dividido em
 * duas partes (1–16 e 17–fim) para os horários ficarem legíveis; totais na última parte.
 */
function schedulePdf(db, { year, month, branchIds = null }) {
  const data = loadMonth(db, year, month, branchIds);
  const branchesById = new Map(db.prepare('SELECT id, code, name FROM branches').all().map((b) => [b.id, b]));
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 24, bufferPages: true });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const X = 24, W = doc.page.width - 48, BOTTOM = doc.page.height - 34;
  const half = Math.ceil(data.days.length / 2);
  const blocks = [data.days.slice(0, half), data.days.slice(half)];
  let first = true;
  data.branches.forEach(({ branch, rows, vacancies }) => {
    const note = breakNote(rows);
    blocks.forEach((days, bi) => {
      const last = bi === blocks.length - 1;
      if (!first) doc.addPage();
      first = false;
      const title = `${branch.name} – Escala de ${D.MONTH_NAMES[month - 1]}/${year}`;
      const sub = `Dias ${days[0].slice(8)} a ${days[days.length - 1].slice(8)} · ${[branch.address, branch.city].filter(Boolean).join(' – ')}`;
      header(doc, title, sub);
      const nameW = 150, totCols = last ? ['Dias', 'Folgas', 'Dom.', 'Horas'] : [], totW = 30;
      const dayW = (W - nameW - totCols.length * totW) / days.length;
      const headH = 22;
      let y = doc.y + 2;
      const drawHead = () => {
        doc.rect(X, y, W, headH).fill('#0f3d3e');
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(7.5).text('Funcionário', X + 4, y + 7.5, { width: nameW - 8, lineBreak: false });
        days.forEach((d, i) => {
          const sun = D.weekday(d) === 0;
          if (sun) doc.rect(X + nameW + i * dayW, y, dayW, headH).fill('#4c1d95');
          doc.fillColor('#ffffff').fontSize(6.5).text(D.WEEKDAY_SHORT[D.weekday(d)], X + nameW + i * dayW, y + 3, { width: dayW, align: 'center', lineBreak: false });
          doc.fontSize(8.5).text(d.slice(8), X + nameW + i * dayW, y + 11, { width: dayW, align: 'center', lineBreak: false });
        });
        totCols.forEach((t, i) => doc.fontSize(7).text(t, X + nameW + days.length * dayW + i * totW, y + 7.5, { width: totW, align: 'center', lineBreak: false }));
        doc.font('Helvetica');
        y += headH;
      };
      drawHead();
      // quem vem de outra filial só aparece se trabalha aqui em algum dia deste bloco
      const blockRows = rows.filter((r) => r.home || days.some((d) => { const a = r.byDate.get(d); return a && a.kind === 'trabalho' && a.branch_id === branch.id; }));
      const hasVac = days.some((d) => vacancies.get(d)?.length);
      const fixedH = 16 + (hasVac ? 24 : 0) + 8 + 26; // pessoas trabalhando + vagas + espaço + legenda
      const fitH = (BOTTOM - y - fixedH) / Math.max(blockRows.length, 1);
      const baseH = Math.max(18, Math.min(21, fitH));
      blockRows.forEach((r, idx) => {
        const cells = days.map((d) => dayCell(r.byDate.get(d), branch, r.home, branchesById));
        const rowH = cells.some((c) => c.lines.length > 2) ? baseH + 6 : baseH;
        const off = (rowH - 17) / 2;
        if (y + rowH > BOTTOM) { doc.addPage(); header(doc, title, `${sub} (continuação)`); y = doc.y + 2; drawHead(); }
        if (idx % 2) doc.rect(X, y, W, rowH).fill('#f8fafc');
        const fn = data.functions.get(r.employee.function_id)?.name || '';
        doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(7.2).text(r.employee.name, X + 4, y + off + 0.5, { width: nameW - 8, lineBreak: false, ellipsis: true });
        doc.font('Helvetica').fillColor('#64748b').fontSize(6.3).text(`${fn}${r.home ? '' : ' · de outra filial'}`, X + 4, y + off + 9, { width: nameW - 8, lineBreak: false, ellipsis: true });
        days.forEach((d, i) => {
          const c = cells[i];
          const x = X + nameW + i * dayW;
          const color = !c.kind ? null : c.extra ? COLORS.extra : c.kind === 'trabalho' ? (D.weekday(d) === 0 ? COLORS.domingo : COLORS.trabalho) : COLORS[c.kind];
          if (color) doc.rect(x + 0.6, y + 0.6, dayW - 1.2, rowH - 1.2).fill(`#${color}`);
          if (c.kind === 'trabalho' && c.lines.length >= 2) {
            doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(7.2).text(c.lines[0], x, y + off, { width: dayW, align: 'center', lineBreak: false });
            doc.font('Helvetica').fontSize(7.2).text(c.lines[1], x, y + off + 8.5, { width: dayW, align: 'center', lineBreak: false });
            if (c.lines[2]) doc.fillColor('#7c3aed').fontSize(5.6).text(c.lines[2], x, y + off + 16.5, { width: dayW, align: 'center', lineBreak: false });
          } else {
            doc.fillColor('#475569').font('Helvetica-Bold').fontSize(7.5).text(c.lines[0], x, y + rowH / 2 - 3.5, { width: dayW, align: 'center', lineBreak: false });
            doc.font('Helvetica');
          }
        });
        if (last) {
          const tx = X + nameW + days.length * dayW;
          doc.fillColor('#0f172a').fontSize(7.2);
          [r.totals.work, r.totals.off, r.totals.sundays, hm(r.totals.minutes)].forEach((v, i) => doc.text(String(v), tx + i * totW, y + rowH / 2 - 3.5, { width: totW, align: 'center', lineBreak: false }));
        }
        doc.moveTo(X, y + rowH).lineTo(X + W, y + rowH).lineWidth(0.3).strokeColor('#e2e8f0').stroke();
        y += rowH;
      });
      // pessoas trabalhando por dia
      if (y + 16 > BOTTOM) { doc.addPage(); y = 30; }
      doc.rect(X, y, W, 14).fill('#f1f5f9');
      doc.fillColor('#0f3d3e').font('Helvetica-Bold').fontSize(7).text('Pessoas trabalhando', X + 4, y + 4, { width: nameW - 8, lineBreak: false });
      days.forEach((d, i) => {
        const n = rows.filter((r) => { const a = r.byDate.get(d); return a && a.kind === 'trabalho' && a.branch_id === branch.id; }).length;
        doc.text(String(n), X + nameW + i * dayW, y + 4, { width: dayW, align: 'center', lineBreak: false });
      });
      doc.font('Helvetica');
      y += 16;
      if (hasVac) {
        doc.rect(X, y, W, 22).fill('#fef2f2');
        doc.fillColor('#b91c1c').font('Helvetica-Bold').fontSize(7).text('Postos vagos', X + 4, y + 4, { width: nameW - 8, lineBreak: false });
        doc.font('Helvetica').fontSize(5.8).text('sem funcionário disponível', X + 4, y + 12.5, { width: nameW - 8, lineBreak: false });
        days.forEach((d, i) => {
          const v = vacancies.get(d) || [];
          if (!v.length) return;
          const x = X + nameW + i * dayW;
          doc.rect(x + 0.6, y + 0.6, dayW - 1.2, 20.8).fill('#fee2e2');
          const lines = v.slice(0, 2).map((z) => `${z.n > 1 ? `${z.n} ` : ''}${(z.fn?.name || '').split(' ')[0]}`);
          if (v.length > 2) lines[1] = `+${v.length - 1} postos`;
          doc.fillColor('#b91c1c').font('Helvetica-Bold').fontSize(5.6);
          lines.forEach((t, k) => doc.text(t, x, y + (lines.length === 1 ? 8 : 4 + k * 7.5), { width: dayW, align: 'center', lineBreak: false, ellipsis: true }));
        });
        doc.font('Helvetica');
        y += 22;
      }
      y += 4;
      if (y + 24 > BOTTOM) { doc.addPage(); y = 30; }
      doc.fontSize(6.8).fillColor('#475569').text(`${LEGEND} ${note}`, X, y, { width: W });
    });
  });
  if (!data.branches.length) doc.text('Nenhuma filial encontrada.');
  footer(doc);
  doc.end();
  return done;
}

function header(doc, title, subtitle) {
  doc.fillColor('#0f3d3e').fontSize(14).font('Helvetica-Bold').text(title, 24, 24);
  doc.font('Helvetica').fontSize(8).fillColor('#64748b').text(`${subtitle || ''}   ·   Emitido em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`);
  doc.moveDown(0.4);
}
function footer(doc) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0; // evita que o rodapé crie uma página em branco
    doc.fontSize(7).fillColor('#94a3b8').text(`Farmácia Brasil – Gestão de Escalas · página ${i + 1} de ${range.count}`, 24, doc.page.height - 20, { width: doc.page.width - 48, align: 'right', lineBreak: false });
  }
}

/**
 * Relatório tabular genérico.
 * @param {{title:string, subtitle?:string, columns:{key:string,label:string,width?:number,align?:string}[], rows:object[]}[]} sections
 */
async function tableXlsx(sections) {
  const wb = new ExcelJS.Workbook();
  for (const s of sections) {
    const ws = wb.addWorksheet((s.sheet || s.title).replace(/[\\/?*[\]:]/g, '').slice(0, 30));
    ws.getCell(1, 1).value = s.title; ws.getCell(1, 1).font = { bold: true, size: 13 };
    if (s.subtitle) { ws.getCell(2, 1).value = s.subtitle; ws.getCell(2, 1).font = { italic: true, size: 9 }; }
    const hr = ws.getRow(4);
    hr.values = s.columns.map((c) => c.label);
    hr.eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F3D3E' } }; });
    s.columns.forEach((c, i) => { ws.getColumn(i + 1).width = c.width || Math.max(12, c.label.length + 2); });
    s.rows.forEach((r, i) => { ws.getRow(5 + i).values = s.columns.map((c) => r[c.key]); });
    ws.views = [{ state: 'frozen', ySplit: 4 }];
    ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + s.rows.length, column: s.columns.length } };
  }
  return wb.xlsx.writeBuffer();
}

function tablePdf(sections, { landscape = true } = {}) {
  const doc = new PDFDocument({ size: 'A4', layout: landscape ? 'landscape' : 'portrait', margin: 24, bufferPages: true });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const W = doc.page.width - 48;
  sections.forEach((s, si) => {
    if (si) doc.addPage();
    header(doc, s.title, s.subtitle);
    const totalW = s.columns.reduce((t, c) => t + (c.width || 12), 0);
    const widths = s.columns.map((c) => ((c.width || 12) / totalW) * W);
    let y = doc.y + 4;
    const drawHead = () => {
      doc.rect(24, y, W, 16).fill('#0f3d3e');
      let x = 24;
      doc.fontSize(7.5).fillColor('#ffffff').font('Helvetica-Bold');
      s.columns.forEach((c, i) => { doc.text(c.label, x + 3, y + 4.5, { width: widths[i] - 6, align: c.align || 'left', lineBreak: false, ellipsis: true }); x += widths[i]; });
      doc.font('Helvetica');
      y += 16;
    };
    drawHead();
    s.rows.forEach((r, idx) => {
      if (y + 13 > doc.page.height - 40) { doc.addPage(); y = 30; drawHead(); }
      if (idx % 2) doc.rect(24, y, W, 13).fill('#f1f5f9');
      let x = 24;
      doc.fontSize(7.5).fillColor(r._color || '#0f172a');
      s.columns.forEach((c, i) => {
        const v = r[c.key];
        doc.text(v == null ? '' : String(v), x + 3, y + 3, { width: widths[i] - 6, align: c.align || 'left', lineBreak: false, ellipsis: true });
        x += widths[i];
      });
      y += 13;
    });
    if (!s.rows.length) doc.fontSize(9).fillColor('#64748b').text('Sem registros para o filtro selecionado.', 24, y + 6);
  });
  footer(doc);
  doc.end();
  return done;
}

module.exports = { scheduleXlsx, schedulePdf, tableXlsx, tablePdf, loadMonth, KIND_LABELS, KIND_CODES };
