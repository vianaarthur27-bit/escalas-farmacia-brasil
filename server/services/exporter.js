'use strict';
/** Exportação de escalas e relatórios em Excel (.xlsx) e PDF. */
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const D = require('../lib/dates');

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
    out.push({ branch: b, rows });
  }
  return { start, end, days, shifts, functions, branches: out };
}

const hm = (min) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;

async function scheduleXlsx(db, { year, month, branchIds = null }) {
  const data = loadMonth(db, year, month, branchIds);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Farmácia Brasil – Gestão de Escalas';
  for (const { branch, rows } of data.branches) {
    const ws = wb.addWorksheet(branch.code.slice(0, 28), { views: [{ state: 'frozen', xSplit: 3, ySplit: 4 }], pageSetup: { orientation: 'landscape', fitToPage: true, paperSize: 9 } });
    ws.mergeCells(1, 1, 1, 8);
    ws.getCell(1, 1).value = `${branch.name} – Escala de ${D.MONTH_NAMES[month - 1]}/${year}`;
    ws.getCell(1, 1).font = { bold: true, size: 14 };
    ws.getCell(2, 1).value = 'Legenda: M/I/T = turno · F = folga · FF = folga feriado · CP = compensação · FÉ = férias · AF = afastamento · * = em outra filial · + = hora extra · Totais de quem vem de outra filial consideram apenas os dias nesta filial';
    ws.getCell(2, 1).font = { size: 9, italic: true };
    const head = ['Matrícula', 'Nome', 'Função', ...data.days.map((d) => `${D.WEEKDAY_SHORT[D.weekday(d)]}\n${d.slice(8)}`), 'Trab.', 'Folgas', 'Dom.', 'Horas', 'Extras'];
    const hr = ws.getRow(4);
    hr.values = head;
    hr.font = { bold: true, size: 9 };
    hr.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    hr.height = 28;
    head.forEach((_, i) => { hr.getCell(i + 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F3D3E' } }; hr.getCell(i + 1).font = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } }; });
    ws.getColumn(1).width = 10; ws.getColumn(2).width = 28; ws.getColumn(3).width = 16;
    data.days.forEach((_, i) => { ws.getColumn(4 + i).width = 5; });
    rows.forEach((r, idx) => {
      const vals = [r.employee.registration, r.employee.name, data.functions.get(r.employee.function_id)?.name || '',
        ...data.days.map((d) => {
          const a = r.byDate.get(d);
          if (!r.home && a && (a.kind !== 'trabalho' || a.branch_id !== branch.id)) return '';
          return cellCode(a, data.shifts, r.employee.branch_id);
        }),
        r.totals.work, r.totals.off, r.totals.sundays, hm(r.totals.minutes), hm(r.totals.extra)];
      const row = ws.getRow(5 + idx);
      row.values = vals;
      row.font = { size: 9 };
      data.days.forEach((d, i) => {
        const a = r.byDate.get(d);
        const c = row.getCell(4 + i);
        c.alignment = { horizontal: 'center' };
        const color = (!r.home && a && a.branch_id !== branch.id) ? null : cellColor(a, d);
        if (color) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${color}` } };
        c.border = { top: { style: 'hair' }, bottom: { style: 'hair' }, left: { style: 'hair' }, right: { style: 'hair' } };
      });
    });
    // Linha de cobertura
    const covRow = ws.getRow(6 + rows.length);
    covRow.getCell(2).value = 'Trabalhando no dia';
    covRow.getCell(2).font = { bold: true, size: 9 };
    data.days.forEach((d, i) => {
      covRow.getCell(4 + i).value = rows.filter((r) => { const a = r.byDate.get(d); return a && a.kind === 'trabalho' && a.branch_id === branch.id; }).length;
      covRow.getCell(4 + i).alignment = { horizontal: 'center' };
      covRow.getCell(4 + i).font = { bold: true, size: 9 };
    });
    // Horários por turno
    const shRow = 8 + rows.length;
    ws.getCell(shRow, 2).value = 'Turnos';
    ws.getCell(shRow, 2).font = { bold: true };
    [...data.shifts.values()].forEach((s, i) => { ws.getCell(shRow + 1 + i, 2).value = `${s.code} – ${s.name}: ${s.start_time} às ${s.end_time} (intervalo ${s.break_minutes} min)`; });
  }
  if (!data.branches.length) wb.addWorksheet('Sem dados');
  return wb.xlsx.writeBuffer();
}

/** PDF da escala mensal (uma página por filial, paisagem A4). */
function schedulePdf(db, { year, month, branchIds = null }) {
  const data = loadMonth(db, year, month, branchIds);
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 24, bufferPages: true });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
  const W = doc.page.width - 48;
  data.branches.forEach(({ branch, rows }, bi) => {
    if (bi) doc.addPage();
    header(doc, `${branch.name} – Escala de ${D.MONTH_NAMES[month - 1]}/${year}`, `${branch.address || ''} ${branch.city ? `– ${branch.city}` : ''}`);
    const nameW = 120, totW = 4 * 26;
    const dayW = (W - nameW - totW) / data.days.length;
    const rowH = Math.min(14, (doc.page.height - 140) / Math.max(rows.length + 2, 1));
    let y = doc.y + 4;
    const drawHead = () => {
      doc.fontSize(6.5).fillColor('#ffffff');
      doc.rect(24, y, W, 18).fill('#0f3d3e');
      doc.fillColor('#ffffff').text('Funcionário', 28, y + 5, { width: nameW });
      data.days.forEach((d, i) => {
        doc.text(`${D.WEEKDAY_SHORT[D.weekday(d)][0]}\n${d.slice(8)}`, 24 + nameW + i * dayW, y + 1.5, { width: dayW, align: 'center', lineGap: -1 });
      });
      ['Trab', 'Folg', 'Dom', 'Horas'].forEach((t, i) => doc.text(t, 24 + nameW + data.days.length * dayW + i * 26, y + 5, { width: 26, align: 'center' }));
      y += 18;
    };
    drawHead();
    rows.forEach((r, idx) => {
      if (y + rowH > doc.page.height - 50) { doc.addPage(); y = 30; drawHead(); }
      if (idx % 2) doc.rect(24, y, W, rowH).fill('#f8fafc');
      doc.fillColor('#0f172a').fontSize(6.5).text(`${r.employee.name}`, 28, y + (rowH - 7) / 2, { width: nameW - 6, height: rowH, ellipsis: true, lineBreak: false });
      data.days.forEach((d, i) => {
        const a = r.byDate.get(d);
        const show = r.home || (a && a.kind === 'trabalho' && a.branch_id === branch.id);
        const x = 24 + nameW + i * dayW;
        const col = show ? cellColor(a, d) : null;
        if (col) doc.rect(x + 0.5, y + 0.5, dayW - 1, rowH - 1).fill(`#${col}`);
        doc.fillColor('#0f172a').text(show ? cellCode(a, data.shifts, r.employee.branch_id) : '', x, y + (rowH - 7) / 2, { width: dayW, align: 'center', lineBreak: false });
      });
      const tx = 24 + nameW + data.days.length * dayW;
      [r.totals.work, r.totals.off, r.totals.sundays, hm(r.totals.minutes)].forEach((v, i) => doc.text(String(v), tx + i * 26, y + (rowH - 7) / 2, { width: 26, align: 'center', lineBreak: false }));
      y += rowH;
    });
    doc.y = y + 8;
    doc.fontSize(7).fillColor('#475569').text('M/I/T = turno · F = folga · FF = folga de feriado · CP = folga compensatória · FÉ = férias · AF = afastamento · * = trabalhando em outra filial · + = hora extra', 24, doc.y, { width: W });
    doc.text([...data.shifts.values()].map((s) => `${s.code}: ${s.name} ${s.start_time}–${s.end_time}`).join('   ·   '), 24, doc.y + 2, { width: W });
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
