'use strict';
const router = require('express').Router();
const { getDb } = require('../db');
const { requirePerm, requireRole, canBranch } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { employeeSundayHistory } = require('../services/sundays');
const { ah, HttpError, required, bool, json, isDate, isTime } = require('../lib/http');
const D = require('../lib/dates');

const parse = (e) => ({
  ...e,
  fixed_off_weekdays: JSON.parse(e.fixed_off_weekdays || '[]'), unavailable_weekdays: JSON.parse(e.unavailable_weekdays || '[]'),
  allowed_shift_ids: JSON.parse(e.allowed_shift_ids || '[]'), preferred_shift_ids: JSON.parse(e.preferred_shift_ids || '[]'),
});

router.get('/', (req, res) => {
  const db = getDb();
  const { q, branch_id, function_id, status, can_float } = req.query;
  const where = []; const args = [];
  if (q) { where.push('(e.name LIKE ? OR e.registration LIKE ? OR e.cpf LIKE ?)'); args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (branch_id) { where.push('(e.branch_id = ? OR e.id IN (SELECT employee_id FROM employee_branches WHERE branch_id = ?))'); args.push(branch_id, branch_id); }
  if (function_id) { where.push('e.function_id = ?'); args.push(function_id); }
  if (status) { where.push('e.status = ?'); args.push(status); } else if (!req.query.all) where.push("e.status != 'desligado'");
  if (can_float) { where.push('e.can_float = 1'); }
  const vis = req.user.branchIds;
  if (vis) { where.push(`e.branch_id IN (${vis.map(() => '?').join(',') || 'NULL'})`); args.push(...vis); }
  const rows = db.prepare(`SELECT e.*, b.name branch_name, b.code branch_code, f.name function_name, st.code schedule_code,
      (SELECT GROUP_CONCAT(branch_id) FROM employee_branches WHERE employee_id = e.id) extra_branches
    FROM employees e JOIN branches b ON b.id = e.branch_id JOIN job_functions f ON f.id = e.function_id JOIN schedule_types st ON st.id = e.schedule_type_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY e.name`).all(...args);
  res.json(rows.map((r) => ({ ...parse(r), extra_branch_ids: r.extra_branches ? r.extra_branches.split(',').map(Number) : [] })));
});

router.get('/:id', ah(async (req, res) => {
  const db = getDb();
  const e = db.prepare('SELECT * FROM employees WHERE id = ?').get(req.params.id);
  if (!e) throw new HttpError(404, 'Funcionário não encontrado.');
  const out = parse(e);
  out.extra_branch_ids = db.prepare('SELECT branch_id FROM employee_branches WHERE employee_id = ?').all(e.id).map((r) => r.branch_id);
  out.absences = db.prepare('SELECT * FROM employee_absences WHERE employee_id = ? ORDER BY start_date DESC').all(e.id);
  out.transfers = db.prepare(`SELECT t.*, bf.name from_name, bt.name to_name, u.name created_by_name FROM transfers t
    JOIN branches bf ON bf.id = t.from_branch_id JOIN branches bt ON bt.id = t.to_branch_id LEFT JOIN users u ON u.id = t.created_by
    WHERE t.employee_id = ? ORDER BY t.start_date DESC, t.id DESC`).all(e.id);
  out.sundays = employeeSundayHistory(db, e.id, 26);
  out.history = db.prepare("SELECT * FROM audit_log WHERE (entity = 'funcionario' AND entity_id = ?) ORDER BY id DESC LIMIT 50").all(String(e.id));
  res.json(out);
}));

function normalize(b) {
  if (b.work_start && !isTime(b.work_start)) throw new HttpError(400, 'Horário de entrada inválido.');
  if (b.work_end && !isTime(b.work_end)) throw new HttpError(400, 'Horário de saída inválido.');
  if (b.admission_date && !isDate(b.admission_date)) throw new HttpError(400, 'Data de admissão inválida.');
  if (b.status && !['ativo', 'afastado', 'ferias', 'desligado'].includes(b.status)) throw new HttpError(400, 'Situação inválida.');
  return {
    registration: String(b.registration).trim(), name: String(b.name).trim(), cpf: b.cpf || null, phone: b.phone || null, email: b.email || null, gender: b.gender || null,
    branch_id: Number(b.branch_id), function_id: Number(b.function_id), schedule_type_id: Number(b.schedule_type_id), weekly_hours: Number(b.weekly_hours || 44),
    default_shift_id: b.default_shift_id ? Number(b.default_shift_id) : null, work_start: b.work_start || null, work_end: b.work_end || null,
    break_minutes: b.break_minutes === '' || b.break_minutes == null ? null : Number(b.break_minutes),
    fixed_off_weekdays: json(b.fixed_off_weekdays), unavailable_weekdays: json(b.unavailable_weekdays), allowed_shift_ids: json(b.allowed_shift_ids),
    preferred_shift_ids: json(b.preferred_shift_ids), avoid_sundays: bool(b.avoid_sundays),
    max_sundays_month: b.max_sundays_month === '' || b.max_sundays_month == null ? null : Number(b.max_sundays_month),
    can_float: bool(b.can_float), status: b.status || 'ativo', admission_date: b.admission_date || null, termination_date: b.termination_date || null, notes: b.notes || null,
  };
}
const COLS = ['registration', 'name', 'cpf', 'phone', 'email', 'gender', 'branch_id', 'function_id', 'schedule_type_id', 'weekly_hours', 'default_shift_id', 'work_start', 'work_end',
  'break_minutes', 'fixed_off_weekdays', 'unavailable_weekdays', 'allowed_shift_ids', 'preferred_shift_ids', 'avoid_sundays', 'max_sundays_month', 'can_float', 'status',
  'admission_date', 'termination_date', 'notes'];

function saveExtraBranches(db, id, ids, home) {
  if (!Array.isArray(ids)) return;
  db.prepare('DELETE FROM employee_branches WHERE employee_id = ?').run(id);
  for (const b of ids) if (Number(b) !== Number(home)) db.prepare('INSERT OR IGNORE INTO employee_branches VALUES (?,?)').run(id, b);
}

router.post('/', requirePerm('employees:write'), ah(async (req, res) => {
  const b = req.body;
  required(b, ['registration', 'name', 'branch_id', 'function_id', 'schedule_type_id']);
  if (!canBranch(req.user, b.branch_id)) throw new HttpError(403, 'Sem acesso a esta filial.');
  const db = getDb();
  if (db.prepare('SELECT 1 FROM employees WHERE registration = ?').get(String(b.registration).trim())) throw new HttpError(409, 'Matrícula já cadastrada.');
  const data = normalize(b);
  const id = db.transaction(() => {
    const id = db.prepare(`INSERT INTO employees (${COLS.join(',')}) VALUES (${COLS.map((c) => `@${c}`).join(',')})`).run(data).lastInsertRowid;
    saveExtraBranches(db, id, b.extra_branch_ids, data.branch_id);
    audit(db, { userId: req.user.id, userName: req.user.name, action: 'create', entity: 'funcionario', entityId: id, branchId: data.branch_id, summary: `Funcionário ${data.name} cadastrado`, after: data });
    return id;
  })();
  res.status(201).json({ id });
}));

router.put('/:id', requirePerm('employees:write'), ah(async (req, res) => {
  const db = getDb();
  const cur = db.prepare('SELECT * FROM employees WHERE id = ?').get(req.params.id);
  if (!cur) throw new HttpError(404, 'Funcionário não encontrado.');
  if (!canBranch(req.user, cur.branch_id)) throw new HttpError(403, 'Sem acesso a esta filial.');
  const merged = { ...parse(cur), ...req.body };
  const data = normalize(merged);
  if (data.registration !== cur.registration && db.prepare('SELECT 1 FROM employees WHERE registration = ? AND id != ?').get(data.registration, cur.id)) throw new HttpError(409, 'Matrícula já utilizada.');
  if (data.branch_id !== cur.branch_id) throw new HttpError(400, 'Para mudar a filial de lotação utilize a transferência (mantém o histórico).');
  if (data.status === 'desligado' && !data.termination_date) data.termination_date = D.fmt(new Date());
  db.transaction(() => {
    db.prepare(`UPDATE employees SET ${COLS.map((c) => `${c}=@${c}`).join(',')}, updated_at=datetime('now') WHERE id=@id`).run({ ...data, id: cur.id });
    saveExtraBranches(db, cur.id, req.body.extra_branch_ids, data.branch_id);
    if (data.status === 'desligado') {
      // remove escalas futuras não travadas após o desligamento
      db.prepare('DELETE FROM assignments WHERE employee_id = ? AND date > ?').run(cur.id, data.termination_date);
    }
    const changed = COLS.filter((c) => String(cur[c] ?? '') !== String(data[c] ?? ''));
    audit(db, { userId: req.user.id, userName: req.user.name, action: 'update', entity: 'funcionario', entityId: cur.id, branchId: cur.branch_id,
      summary: `Funcionário ${cur.name} atualizado${changed.length ? ` (${changed.join(', ')})` : ''}`,
      before: Object.fromEntries(changed.map((c) => [c, cur[c]])), after: Object.fromEntries(changed.map((c) => [c, data[c]])) });
  })();
  res.json({ ok: true });
}));

// Exclusão definitiva: remove também escalas, férias/afastamentos, transferências e vínculos (ON DELETE CASCADE).
// Restrita a administradores e gestores; o histórico de auditoria guarda uma cópia do cadastro.
router.delete('/:id', requireRole('admin', 'gestor'), ah(async (req, res) => {
  const db = getDb();
  const cur = db.prepare('SELECT * FROM employees WHERE id = ?').get(req.params.id);
  if (!cur) throw new HttpError(404, 'Funcionário não encontrado.');
  const count = (t) => db.prepare(`SELECT COUNT(*) c FROM ${t} WHERE employee_id = ?`).get(cur.id).c;
  const removed = { escalas: count('assignments'), ausencias: count('employee_absences'), transferencias: count('transfers') };
  db.transaction(() => {
    db.prepare('DELETE FROM employees WHERE id = ?').run(cur.id);
    audit(db, { userId: req.user.id, userName: req.user.name, action: 'delete', entity: 'funcionario', entityId: cur.id, branchId: cur.branch_id,
      summary: `Funcionário ${cur.name} (matrícula ${cur.registration}) excluído, com ${removed.escalas} dia(s) de escala, ${removed.ausencias} ausência(s) e ${removed.transferencias} transferência(s)`,
      before: { ...cur, removed } });
  })();
  res.json({ ok: true, removed });
}));

// ---------------------------------------------------------------- ausências (férias, afastamentos…)
router.post('/:id/absences', requirePerm('employees:write'), ah(async (req, res) => {
  const b = req.body; required(b, ['type', 'start_date', 'end_date']);
  if (!isDate(b.start_date) || !isDate(b.end_date) || b.end_date < b.start_date) throw new HttpError(400, 'Período inválido.');
  const db = getDb();
  const e = db.prepare('SELECT * FROM employees WHERE id = ?').get(req.params.id);
  if (!e) throw new HttpError(404, 'Funcionário não encontrado.');
  if (!canBranch(req.user, e.branch_id)) throw new HttpError(403, 'Sem acesso a esta filial.');
  const overlap = db.prepare('SELECT * FROM employee_absences WHERE employee_id = ? AND start_date <= ? AND end_date >= ?').get(e.id, b.end_date, b.start_date);
  if (overlap) throw new HttpError(409, `Período sobrepõe outra ausência (${overlap.start_date} a ${overlap.end_date}).`);
  const id = db.transaction(() => {
    const id = db.prepare('INSERT INTO employee_absences (employee_id,type,start_date,end_date,notes) VALUES (?,?,?,?,?)').run(e.id, b.type, b.start_date, b.end_date, b.notes || null).lastInsertRowid;
    // atualiza a escala já gerada no período
    const kind = b.type === 'ferias' ? 'ferias' : 'afastamento';
    const upd = db.prepare(`INSERT INTO assignments (employee_id,date,kind,branch_id,locked,source,updated_by,notes) VALUES (?,?,?,?,1,'manual',?,?)
      ON CONFLICT(employee_id,date) DO UPDATE SET kind=excluded.kind, shift_id=NULL, start_time=NULL, end_time=NULL, break_minutes=NULL, extra_minutes=0,
      function_id=NULL, locked=1, source='manual', updated_by=excluded.updated_by, notes=excluded.notes, updated_at=datetime('now')`);
    let n = 0;
    for (const d of D.range(b.start_date, b.end_date)) {
      if (db.prepare('SELECT 1 FROM assignments WHERE employee_id = ? AND date = ?').get(e.id, d) || db.prepare('SELECT 1 FROM schedule_periods WHERE year = ? AND month = ? AND branch_id = ?').get(Number(d.slice(0, 4)), Number(d.slice(5, 7)), e.branch_id)) {
        upd.run(e.id, d, kind, e.branch_id, req.user.id, b.notes || (kind === 'ferias' ? 'Férias' : 'Afastamento')); n++;
      }
    }
    audit(db, { userId: req.user.id, userName: req.user.name, action: 'create', entity: 'funcionario', entityId: e.id, branchId: e.branch_id,
      summary: `${b.type === 'ferias' ? 'Férias' : 'Ausência'} de ${e.name}: ${b.start_date} a ${b.end_date}${n ? ` (${n} dias de escala ajustados)` : ''}`, after: b });
    return id;
  })();
  res.status(201).json({ id });
}));
router.delete('/:id/absences/:absId', requirePerm('employees:write'), ah(async (req, res) => {
  const db = getDb();
  const a = db.prepare('SELECT a.*, e.name, e.branch_id FROM employee_absences a JOIN employees e ON e.id = a.employee_id WHERE a.id = ? AND a.employee_id = ?').get(req.params.absId, req.params.id);
  if (!a) throw new HttpError(404, 'Registro não encontrado.');
  if (!canBranch(req.user, a.branch_id)) throw new HttpError(403, 'Sem acesso a esta filial.');
  db.transaction(() => {
    db.prepare('DELETE FROM employee_absences WHERE id = ?').run(a.id);
    // libera os dias para nova geração
    db.prepare("DELETE FROM assignments WHERE employee_id = ? AND date BETWEEN ? AND ? AND kind IN ('ferias','afastamento')").run(a.employee_id, a.start_date, a.end_date);
    audit(db, { userId: req.user.id, userName: req.user.name, action: 'delete', entity: 'funcionario', entityId: a.employee_id, branchId: a.branch_id,
      summary: `Ausência de ${a.name} removida (${a.start_date} a ${a.end_date}). Gere novamente a escala do período.`, before: a });
  })();
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- transferências
router.post('/:id/transfers', requirePerm('transfers:write'), ah(async (req, res) => {
  const b = req.body; required(b, ['to_branch_id', 'type', 'start_date']);
  if (!['definitiva', 'temporaria'].includes(b.type)) throw new HttpError(400, 'Tipo inválido.');
  if (!isDate(b.start_date) || (b.end_date && (!isDate(b.end_date) || b.end_date < b.start_date))) throw new HttpError(400, 'Período inválido.');
  if (b.type === 'temporaria' && !b.end_date) throw new HttpError(400, 'Informe a data final da alocação temporária.');
  const db = getDb();
  const e = db.prepare('SELECT * FROM employees WHERE id = ?').get(req.params.id);
  if (!e) throw new HttpError(404, 'Funcionário não encontrado.');
  if (Number(b.to_branch_id) === e.branch_id) throw new HttpError(400, 'A filial de destino é a filial atual.');
  if (!canBranch(req.user, e.branch_id) && !canBranch(req.user, b.to_branch_id)) throw new HttpError(403, 'Sem acesso às filiais envolvidas.');
  const to = db.prepare('SELECT * FROM branches WHERE id = ?').get(b.to_branch_id);
  if (!to) throw new HttpError(404, 'Filial de destino não encontrada.');
  const today = D.fmt(new Date());
  const id = db.transaction(() => {
    const id = db.prepare(`INSERT INTO transfers (employee_id,from_branch_id,to_branch_id,type,start_date,end_date,reason,status,created_by) VALUES (?,?,?,?,?,?,?,'ativa',?)`)
      .run(e.id, e.branch_id, to.id, b.type, b.start_date, b.end_date || null, b.reason || null, req.user.id).lastInsertRowid;
    if (b.type === 'definitiva' && b.start_date <= today) db.prepare("UPDATE employees SET branch_id = ?, updated_at = datetime('now') WHERE id = ?").run(to.id, e.id);
    // escalas não travadas a partir da data deixam de valer (serão geradas na nova filial)
    const endD = b.type === 'temporaria' ? b.end_date : '9999-12-31';
    const removed = db.prepare('DELETE FROM assignments WHERE employee_id = ? AND date BETWEEN ? AND ? AND locked = 0').run(e.id, b.start_date, endD).changes;
    audit(db, { userId: req.user.id, userName: req.user.name, action: 'transfer', entity: 'funcionario', entityId: e.id, branchId: to.id,
      summary: `Transferência ${b.type} de ${e.name} para ${to.name} a partir de ${b.start_date}${b.end_date ? ` até ${b.end_date}` : ''}${removed ? ` (${removed} dias de escala liberados para regeração)` : ''}`, after: b });
    return id;
  })();
  res.status(201).json({ id });
}));
router.post('/:id/transfers/:tid/cancel', requirePerm('transfers:write'), ah(async (req, res) => {
  const db = getDb();
  const t = db.prepare('SELECT * FROM transfers WHERE id = ? AND employee_id = ?').get(req.params.tid, req.params.id);
  if (!t) throw new HttpError(404, 'Transferência não encontrada.');
  if (t.status !== 'ativa') throw new HttpError(400, 'Transferência já encerrada.');
  db.transaction(() => {
    db.prepare("UPDATE transfers SET status = 'cancelada' WHERE id = ?").run(t.id);
    if (t.type === 'definitiva') {
      const e = db.prepare('SELECT branch_id FROM employees WHERE id = ?').get(t.employee_id);
      if (e.branch_id === t.to_branch_id) db.prepare('UPDATE employees SET branch_id = ? WHERE id = ?').run(t.from_branch_id, t.employee_id);
    }
    audit(db, { userId: req.user.id, userName: req.user.name, action: 'update', entity: 'funcionario', entityId: t.employee_id, summary: `Transferência #${t.id} cancelada`, before: t });
  })();
  res.json({ ok: true });
}));

module.exports = router;
