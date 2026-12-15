'use strict';
/**
 * Importação de cadastros e escalas existentes a partir de planilhas Excel.
 * Todas as importações aceitam modo de pré-visualização (dryRun) e devolvem um
 * relatório linha a linha com inclusões, atualizações e erros.
 */
const ExcelJS = require('exceljs');
const D = require('../lib/dates');
const { audit } = require('../lib/audit');

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const yes = (v) => ['sim', 's', 'yes', 'y', '1', 'true', 'x'].includes(norm(v));
const WD = { dom: 0, domingo: 0, seg: 1, segunda: 1, ter: 2, terca: 2, qua: 3, quarta: 3, qui: 4, quinta: 4, sex: 5, sexta: 5, sab: 6, sabado: 6 };

function cellText(v) {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((t) => t.text).join('');
    if (v.text) return String(v.text);
    if (v.result != null) return cellText(v.result);
  }
  return String(v).trim();
}
function toIsoDate(v) {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = cellText(v);
  let m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  if (/^\d{5}$/.test(s)) { const d = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000); return d.toISOString().slice(0, 10); }
  return null;
}
function toTime(v) {
  if (v instanceof Date) return `${String(v.getUTCHours()).padStart(2, '0')}:${String(v.getUTCMinutes()).padStart(2, '0')}`;
  const s = cellText(v);
  const m = s.match(/^(\d{1,2})[:hH](\d{2})?/);
  if (!m) return null;
  return `${m[1].padStart(2, '0')}:${(m[2] || '00')}`;
}

async function readSheet(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  if (!ws) throw Object.assign(new Error('Planilha vazia.'), { status: 400 });
  // localiza a linha de cabeçalho (primeira linha com 2+ células de texto)
  let headerRow = 1;
  for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
    const vals = ws.getRow(r).values.filter((v) => cellText(v));
    if (vals.length >= 2) { headerRow = r; break; }
  }
  const headers = [];
  ws.getRow(headerRow).eachCell({ includeEmpty: true }, (c, i) => { headers[i] = norm(cellText(c.value)); });
  const rows = [];
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const obj = { _row: r };
    let any = false;
    headers.forEach((h, i) => { if (!h) return; const v = row.getCell(i).value; obj[h] = v; if (cellText(v)) any = true; });
    if (any) rows.push(obj);
  }
  return { headers, rows };
}
const pick = (row, ...keys) => { for (const k of keys) { const v = row[norm(k)]; if (cellText(v)) return v; } return null; };

function lookups(db) {
  const branches = db.prepare('SELECT id, code, name FROM branches').all();
  const functions = db.prepare('SELECT id, code, name FROM job_functions').all();
  const types = db.prepare('SELECT id, code, name, weekly_hours FROM schedule_types').all();
  const shifts = db.prepare('SELECT * FROM shifts').all();
  const find = (list, v) => { const n = norm(cellText(v)); return n ? list.find((x) => norm(x.code) === n || norm(x.name) === n || String(x.id) === n) : null; };
  return { branches, functions, types, shifts, find };
}

// ------------------------------------------------------------------ funcionários
async function importEmployees(db, buffer, { dryRun = false, user }) {
  const { rows } = await readSheet(buffer);
  const L = lookups(db);
  const report = { total: rows.length, created: 0, updated: 0, errors: [] };
  const tx = db.transaction(() => {
    for (const r of rows) {
      const errs = [];
      const registration = cellText(pick(r, 'Matrícula', 'Matricula', 'Registro'));
      const name = cellText(pick(r, 'Nome', 'Funcionário', 'Funcionario'));
      const branch = L.find(L.branches, pick(r, 'Filial', 'Loja', 'Código filial'));
      const fn = L.find(L.functions, pick(r, 'Função', 'Funcao', 'Cargo'));
      const type = L.find(L.types, pick(r, 'Escala', 'Tipo de escala')) || L.types.find((t) => t.code === '6x1');
      const shift = L.find(L.shifts, pick(r, 'Turno', 'Turno padrão', 'Turno padrao'));
      if (!registration) errs.push('Matrícula obrigatória');
      if (!name) errs.push('Nome obrigatório');
      if (!branch) errs.push(`Filial "${cellText(pick(r, 'Filial', 'Loja'))}" não encontrada`);
      if (!fn) errs.push(`Função "${cellText(pick(r, 'Função', 'Cargo'))}" não encontrada`);
      if (errs.length) { report.errors.push({ row: r._row, registration, errors: errs }); continue; }
      const fixed = cellText(pick(r, 'Folgas fixas', 'Folga fixa', 'Dias de folga')).split(/[,;/ ]+/).map((x) => WD[norm(x).slice(0, 3)] ?? WD[norm(x)]).filter((x) => x !== undefined);
      const statusRaw = norm(cellText(pick(r, 'Situação', 'Situacao', 'Status')));
      const status = ['ativo', 'afastado', 'ferias', 'desligado'].includes(statusRaw) ? statusRaw : 'ativo';
      const data = {
        registration, name, cpf: cellText(pick(r, 'CPF')) || null, phone: cellText(pick(r, 'Telefone')) || null,
        email: cellText(pick(r, 'E-mail', 'Email')) || null, branch_id: branch.id, function_id: fn.id, schedule_type_id: type.id,
        weekly_hours: Number(cellText(pick(r, 'Carga horária', 'Carga horaria semanal', 'Carga horária semanal', 'Horas semanais')).replace(',', '.')) || type.weekly_hours,
        default_shift_id: shift?.id || null, work_start: toTime(pick(r, 'Entrada', 'Horário entrada')), work_end: toTime(pick(r, 'Saída', 'Saida', 'Horário saída')),
        fixed_off_weekdays: JSON.stringify([...new Set(fixed)]), can_float: yes(pick(r, 'Pode trabalhar em outras filiais', 'Compartilhado', 'Volante')) ? 1 : 0,
        status, admission_date: toIsoDate(pick(r, 'Admissão', 'Admissao', 'Data de admissão')),
      };
      const existing = db.prepare('SELECT id FROM employees WHERE registration = ?').get(registration);
      let id;
      if (existing) {
        id = existing.id;
        db.prepare(`UPDATE employees SET name=@name, cpf=@cpf, phone=@phone, email=@email, branch_id=@branch_id, function_id=@function_id,
          schedule_type_id=@schedule_type_id, weekly_hours=@weekly_hours, default_shift_id=@default_shift_id, work_start=@work_start, work_end=@work_end,
          fixed_off_weekdays=@fixed_off_weekdays, can_float=@can_float, status=@status, admission_date=COALESCE(@admission_date, admission_date),
          updated_at=datetime('now') WHERE id=@id`).run({ ...data, id });
        report.updated++;
      } else {
        id = db.prepare(`INSERT INTO employees (registration,name,cpf,phone,email,branch_id,function_id,schedule_type_id,weekly_hours,default_shift_id,
          work_start,work_end,fixed_off_weekdays,can_float,status,admission_date) VALUES (@registration,@name,@cpf,@phone,@email,@branch_id,@function_id,
          @schedule_type_id,@weekly_hours,@default_shift_id,@work_start,@work_end,@fixed_off_weekdays,@can_float,@status,@admission_date)`).run(data).lastInsertRowid;
        report.created++;
      }
      const extra = cellText(pick(r, 'Filiais adicionais', 'Outras filiais')).split(/[,;]+/).map((x) => L.find(L.branches, x)).filter(Boolean);
      if (extra.length) {
        db.prepare('DELETE FROM employee_branches WHERE employee_id = ?').run(id);
        for (const b of extra) if (b.id !== branch.id) db.prepare('INSERT OR IGNORE INTO employee_branches VALUES (?,?)').run(id, b.id);
      }
    }
    audit(db, { userId: user.id, userName: user.name, action: 'import', entity: 'funcionario', summary: `Importação de funcionários: ${report.created} novos, ${report.updated} atualizados, ${report.errors.length} erros.` });
    if (dryRun) throw new DryRun();
  });
  runTx(tx);
  return { ...report, dryRun };
}

// ------------------------------------------------------------------ filiais
async function importBranches(db, buffer, { dryRun = false, user }) {
  const { rows } = await readSheet(buffer);
  const report = { total: rows.length, created: 0, updated: 0, errors: [] };
  const tx = db.transaction(() => {
    for (const r of rows) {
      const code = cellText(pick(r, 'Código', 'Codigo', 'Filial'));
      const name = cellText(pick(r, 'Nome', 'Loja'));
      if (!code || !name) { report.errors.push({ row: r._row, errors: ['Código e nome são obrigatórios'] }); continue; }
      const data = {
        code, name, cnpj: cellText(pick(r, 'CNPJ')) || null, address: cellText(pick(r, 'Endereço', 'Endereco')) || null,
        district: cellText(pick(r, 'Bairro')) || null, city: cellText(pick(r, 'Cidade')) || null, state: cellText(pick(r, 'UF', 'Estado')) || 'RS',
        phone: cellText(pick(r, 'Telefone')) || null, region: cellText(pick(r, 'Região', 'Regiao')) || null,
        opens_sunday: yes(pick(r, 'Abre domingo', 'Domingo')) ? 1 : 0, opens_holiday: yes(pick(r, 'Abre feriado', 'Feriado')) ? 1 : 0,
      };
      const ex = db.prepare('SELECT id FROM branches WHERE code = ?').get(code);
      let id;
      if (ex) {
        id = ex.id;
        db.prepare(`UPDATE branches SET name=@name,cnpj=@cnpj,address=@address,district=@district,city=@city,state=@state,phone=@phone,region=@region,
          opens_sunday=@opens_sunday,opens_holiday=@opens_holiday,updated_at=datetime('now') WHERE id=@id`).run({ ...data, id });
        report.updated++;
      } else {
        id = db.prepare(`INSERT INTO branches (code,name,cnpj,address,district,city,state,phone,region,opens_sunday,opens_holiday)
          VALUES (@code,@name,@cnpj,@address,@district,@city,@state,@phone,@region,@opens_sunday,@opens_holiday)`).run(data).lastInsertRowid;
        report.created++;
      }
      const hours = [
        [[1, 2, 3, 4, 5], pick(r, 'Abertura seg-sex', 'Abertura'), pick(r, 'Fechamento seg-sex', 'Fechamento')],
        [[6], pick(r, 'Abertura sábado', 'Abertura sabado'), pick(r, 'Fechamento sábado', 'Fechamento sabado')],
        [[0, 7], pick(r, 'Abertura domingo'), pick(r, 'Fechamento domingo')],
      ];
      for (const [wds, o, c] of hours) {
        for (const wd of wds) {
          const closed = (wd === 0 && !data.opens_sunday) || (wd === 7 && !data.opens_holiday);
          if (toTime(o) || closed) {
            db.prepare(`INSERT INTO branch_hours (branch_id,weekday,closed,open_time,close_time) VALUES (?,?,?,?,?)
              ON CONFLICT(branch_id,weekday) DO UPDATE SET closed=excluded.closed, open_time=excluded.open_time, close_time=excluded.close_time`)
              .run(id, wd, closed ? 1 : 0, closed ? null : toTime(o), closed ? null : toTime(c));
          }
        }
      }
    }
    audit(db, { userId: user.id, userName: user.name, action: 'import', entity: 'filial', summary: `Importação de filiais: ${report.created} novas, ${report.updated} atualizadas.` });
    if (dryRun) throw new DryRun();
  });
  runTx(tx);
  return { ...report, dryRun };
}

// ------------------------------------------------------------------ escalas
/**
 * Formatos aceitos:
 *  (a) Lista: Matrícula | Data | Código (M/I/T/F/FF/CP/FE/AF ou 07:00-15:20) | [Filial] | [Intervalo] | [Extras]
 *  (b) Grade mensal: Matrícula | [Nome] | 1 | 2 | 3 … 31  (informar ano/mês)
 */
async function importAssignments(db, buffer, { year = null, month = null, dryRun = false, lock = true, user }) {
  const { headers, rows } = await readSheet(buffer);
  const L = lookups(db);
  const isList = headers.includes('data');
  const report = { total: 0, created: 0, updated: 0, errors: [], format: isList ? 'lista' : 'grade' };
  if (!isList && (!year || !month)) throw Object.assign(new Error('Para planilhas em formato de grade informe o ano e o mês.'), { status: 400 });
  const codeMap = { f: 'folga', fo: 'folga', folga: 'folga', ff: 'folga_feriado', cp: 'compensacao', comp: 'compensacao', fe: 'ferias', 'fé': 'ferias', ferias: 'ferias',
    af: 'afastamento', afastamento: 'afastamento', ft: 'falta', falta: 'falta', dsr: 'folga' };
  const empCache = new Map();
  const getEmp = (reg) => {
    if (!empCache.has(reg)) empCache.set(reg, db.prepare('SELECT e.*, st.work_days FROM employees e JOIN schedule_types st ON st.id=e.schedule_type_id WHERE registration = ?').get(reg) || null);
    return empCache.get(reg);
  };
  const entries = [];
  for (const r of rows) {
    const reg = cellText(pick(r, 'Matrícula', 'Matricula', 'Registro'));
    if (isList) {
      entries.push({ row: r._row, reg, date: toIsoDate(pick(r, 'Data')), code: cellText(pick(r, 'Código', 'Codigo', 'Turno', 'Escala')),
        branch: pick(r, 'Filial', 'Loja'), brk: pick(r, 'Intervalo'), extra: pick(r, 'Extras', 'Horas extras'), start: pick(r, 'Entrada'), end: pick(r, 'Saída', 'Saida') });
    } else {
      for (let day = 1; day <= 31; day++) {
        const v = r[String(day)] ?? r[String(day).padStart(2, '0')];
        if (!cellText(v)) continue;
        const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        if (D.monthBounds(year, month).end < date) continue;
        entries.push({ row: r._row, reg, date, code: cellText(v) });
      }
    }
  }
  report.total = entries.length;
  const tx = db.transaction(() => {
    for (const en of entries) {
      const e = getEmp(en.reg);
      if (!e) { report.errors.push({ row: en.row, registration: en.reg, errors: ['Matrícula não encontrada'] }); continue; }
      if (!en.date) { report.errors.push({ row: en.row, registration: en.reg, errors: ['Data inválida'] }); continue; }
      const branch = en.branch ? L.find(L.branches, en.branch) : null;
      const n = norm(en.code);
      const row = { employee_id: e.id, date: en.date, kind: null, branch_id: branch?.id || e.branch_id, function_id: null, shift_id: null,
        start_time: null, end_time: null, break_minutes: null, extra_minutes: Number(cellText(en.extra)) || 0 };
      const shift = L.shifts.find((s) => norm(s.code) === n || norm(s.name) === n);
      const range = en.code.match(/(\d{1,2}[:h]\d{2})\s*[-–às a]+\s*(\d{1,2}[:h]\d{2})/i);
      if (codeMap[n]) row.kind = codeMap[n];
      else if (shift || range || toTime(en.start)) {
        row.kind = 'trabalho';
        row.function_id = e.function_id;
        row.shift_id = shift?.id || null;
        row.start_time = range ? toTime(range[1]) : toTime(en.start) || shift.start_time;
        row.end_time = range ? toTime(range[2]) : toTime(en.end) || shift.end_time;
        row.break_minutes = cellText(en.brk) ? Number(cellText(en.brk)) : (shift?.break_minutes ?? 60);
        if (!row.shift_id) {
          const st = D.toMinutes(row.start_time);
          row.shift_id = L.shifts.slice().sort((a, b) => Math.abs(D.toMinutes(a.start_time) - st) - Math.abs(D.toMinutes(b.start_time) - st))[0]?.id || null;
        }
      } else { report.errors.push({ row: en.row, registration: en.reg, errors: [`Código "${en.code}" não reconhecido`] }); continue; }
      const ex = db.prepare('SELECT id FROM assignments WHERE employee_id = ? AND date = ?').get(e.id, en.date);
      db.prepare(`INSERT INTO assignments (employee_id,date,kind,branch_id,function_id,shift_id,start_time,end_time,break_minutes,extra_minutes,locked,source,updated_by)
        VALUES (@employee_id,@date,@kind,@branch_id,@function_id,@shift_id,@start_time,@end_time,@break_minutes,@extra_minutes,@locked,'importacao',@updated_by)
        ON CONFLICT(employee_id,date) DO UPDATE SET kind=excluded.kind, branch_id=excluded.branch_id, function_id=excluded.function_id, shift_id=excluded.shift_id,
        start_time=excluded.start_time, end_time=excluded.end_time, break_minutes=excluded.break_minutes, extra_minutes=excluded.extra_minutes,
        locked=excluded.locked, source='importacao', updated_by=excluded.updated_by, updated_at=datetime('now')`)
        .run({ ...row, locked: lock ? 1 : 0, updated_by: user.id });
      if (ex) report.updated++; else report.created++;
    }
    audit(db, { userId: user.id, userName: user.name, action: 'import', entity: 'escala',
      summary: `Importação de escalas (${report.format}): ${report.created} lançamentos novos, ${report.updated} atualizados, ${report.errors.length} erros.` });
    if (dryRun) throw new DryRun();
  });
  runTx(tx);
  return { ...report, dryRun };
}

class DryRun extends Error {}
function runTx(tx) {
  try { tx(); } catch (e) { if (!(e instanceof DryRun)) throw e; }
}

/** Modelos de planilha para download. */
async function template(kind, db) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Dados');
  const L = lookups(db);
  const cols = {
    funcionarios: ['Matrícula', 'Nome', 'CPF', 'Filial', 'Função', 'Escala', 'Carga horária semanal', 'Turno padrão', 'Entrada', 'Saída',
      'Folgas fixas', 'Pode trabalhar em outras filiais', 'Filiais adicionais', 'Situação', 'Admissão', 'Telefone', 'E-mail'],
    filiais: ['Código', 'Nome', 'CNPJ', 'Endereço', 'Bairro', 'Cidade', 'UF', 'Telefone', 'Região', 'Abre domingo', 'Abre feriado',
      'Abertura seg-sex', 'Fechamento seg-sex', 'Abertura sábado', 'Fechamento sábado', 'Abertura domingo', 'Fechamento domingo'],
    escalas: ['Matrícula', 'Data', 'Código', 'Filial', 'Intervalo', 'Extras'],
    'escalas-grade': ['Matrícula', 'Nome', ...Array.from({ length: 31 }, (_, i) => String(i + 1))],
  }[kind];
  if (!cols) throw Object.assign(new Error('Modelo inexistente.'), { status: 404 });
  ws.addRow(cols);
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F3D3E' } }; });
  cols.forEach((c, i) => { ws.getColumn(i + 1).width = Math.max(10, c.length + 4); });
  const ex = {
    funcionarios: ['1234', 'Maria da Silva', '000.000.000-00', L.branches[0]?.code || 'FB01', 'Balconista', '6x1', 44, 'M', '07:00', '15:20', 'Qua', 'Não', '', 'ativo', '01/03/2024', '', ''],
    filiais: ['FB99', 'Farmácia Brasil Exemplo', '', 'Rua Exemplo, 100', 'Centro', 'Porto Alegre', 'RS', '', 'Capital', 'Sim', 'Não', '07:00', '22:00', '07:00', '21:00', '08:00', '20:00'],
    escalas: ['1234', '01/02/2027', 'M', '', '', ''],
    'escalas-grade': ['1234', 'Maria da Silva', 'M', 'M', 'T', 'F', 'M', 'M', 'FE'],
  }[kind];
  ws.addRow(ex).font = { italic: true, color: { argb: 'FF64748B' } };
  const help = wb.addWorksheet('Instruções');
  const lines = [
    'Preencha a aba "Dados" a partir da linha 2 (a linha de exemplo pode ser apagada).',
    `Filiais (código): ${L.branches.map((b) => b.code).join(', ') || '—'}`,
    `Funções: ${L.functions.map((f) => `${f.code} = ${f.name}`).join(', ')}`,
    `Escalas: ${L.types.map((t) => t.code).join(', ')}`,
    `Turnos: ${L.shifts.map((s) => `${s.code} = ${s.name} (${s.start_time}–${s.end_time})`).join(', ')}`,
    'Códigos de escala: turno (M, I, T…) ou horário "07:00-15:20" = trabalho; F = folga; FF = folga de feriado; CP = folga compensatória; FE = férias; AF = afastamento; FT = falta.',
    'Datas no formato DD/MM/AAAA. Sim/Não para campos de marcação. Folgas fixas: Seg, Ter, Qua, Qui, Sex, Sáb.',
  ];
  lines.forEach((l) => help.addRow([l]));
  help.getColumn(1).width = 140;
  return wb.xlsx.writeBuffer();
}

module.exports = { importEmployees, importBranches, importAssignments, template };
