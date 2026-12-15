'use strict';
const router = require('express').Router();
const { getDb } = require('../db');
const { requirePerm, canBranch } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { ah, HttpError, required, bool, isTime } = require('../lib/http');

const FIELDS = ['code', 'name', 'cnpj', 'address', 'district', 'city', 'state', 'zip', 'phone', 'region', 'manager_name', 'notes'];

router.get('/', (req, res) => {
  const db = getDb();
  const vis = req.user.branchIds;
  const rows = db.prepare(`SELECT b.*,
      (SELECT COUNT(*) FROM employees e WHERE e.branch_id = b.id AND e.status != 'desligado') employees,
      (SELECT COUNT(*) FROM employees e WHERE e.branch_id = b.id AND e.status = 'ativo') active_employees,
      (SELECT COUNT(*) FROM employees e WHERE e.branch_id = b.id AND e.status IN ('afastado','ferias')) away_employees,
      (SELECT COALESCE(SUM(min_qty),0) FROM branch_requirements r WHERE r.branch_id = b.id AND r.weekday BETWEEN 1 AND 6) weekday_posts,
      (SELECT COALESCE(SUM(min_qty),0) FROM branch_requirements r WHERE r.branch_id = b.id AND r.weekday = 0) sunday_posts
    FROM branches b ORDER BY b.code`).all();
  res.json(vis ? rows.filter((r) => vis.includes(r.id)) : rows);
});

router.get('/:id', ah(async (req, res) => {
  const db = getDb();
  const b = db.prepare('SELECT * FROM branches WHERE id = ?').get(req.params.id);
  if (!b) throw new HttpError(404, 'Filial não encontrada.');
  b.hours = db.prepare('SELECT * FROM branch_hours WHERE branch_id = ? ORDER BY weekday').all(b.id);
  b.requirements = db.prepare('SELECT * FROM branch_requirements WHERE branch_id = ?').all(b.id);
  b.team = db.prepare(`SELECT f.id function_id, f.name, COUNT(e.id) total, SUM(e.status='ativo') active FROM job_functions f
    LEFT JOIN employees e ON e.function_id = f.id AND e.branch_id = ? AND e.status != 'desligado' GROUP BY f.id ORDER BY f.sort_order`).all(b.id);
  b.shared = db.prepare(`SELECT e.id, e.name, e.function_id, e.branch_id FROM employee_branches eb JOIN employees e ON e.id = eb.employee_id
    WHERE eb.branch_id = ? AND e.can_float = 1 AND e.status != 'desligado' ORDER BY e.name`).all(b.id);
  res.json(b);
}));

function validateBody(b) {
  required(b, ['code', 'name']);
}

router.post('/', requirePerm('branches:write'), ah(async (req, res) => {
  const b = req.body; validateBody(b);
  const db = getDb();
  if (db.prepare('SELECT 1 FROM branches WHERE code = ?').get(b.code)) throw new HttpError(409, 'Já existe uma filial com este código.');
  const id = db.transaction(() => {
    const id = db.prepare(`INSERT INTO branches (${FIELDS.join(',')},opens_sunday,opens_holiday,is_24h,active)
      VALUES (${FIELDS.map((f) => `@${f}`).join(',')},@opens_sunday,@opens_holiday,@is_24h,1)`)
      .run({ ...Object.fromEntries(FIELDS.map((f) => [f, b[f] ?? null])), state: b.state || 'RS', opens_sunday: bool(b.opens_sunday), opens_holiday: bool(b.opens_holiday), is_24h: bool(b.is_24h) }).lastInsertRowid;
    // horário padrão
    for (let wd = 0; wd <= 7; wd++) {
      const closed = (wd === 0 && !bool(b.opens_sunday)) || (wd === 7 && !bool(b.opens_holiday));
      db.prepare('INSERT INTO branch_hours (branch_id,weekday,closed,open_time,close_time) VALUES (?,?,?,?,?)')
        .run(id, wd, closed ? 1 : 0, closed ? null : (wd === 0 || wd === 7 ? '08:00' : '07:00'), closed ? null : (wd === 0 || wd === 7 ? '20:00' : '22:00'));
    }
    audit(db, { userId: req.user.id, userName: req.user.name, action: 'create', entity: 'filial', entityId: id, branchId: id, summary: `Filial ${b.code} – ${b.name} criada`, after: b });
    return id;
  })();
  res.status(201).json({ id });
}));

router.put('/:id', requirePerm('branches:write'), ah(async (req, res) => {
  const db = getDb();
  const cur = db.prepare('SELECT * FROM branches WHERE id = ?').get(req.params.id);
  if (!cur) throw new HttpError(404, 'Filial não encontrada.');
  if (!canBranch(req.user, cur.id)) throw new HttpError(403, 'Sem acesso a esta filial.');
  const b = { ...cur, ...req.body };
  validateBody(b);
  if (b.code !== cur.code && db.prepare('SELECT 1 FROM branches WHERE code = ? AND id != ?').get(b.code, cur.id)) throw new HttpError(409, 'Código já utilizado.');
  db.transaction(() => {
    db.prepare(`UPDATE branches SET ${FIELDS.map((f) => `${f}=@${f}`).join(',')}, opens_sunday=@opens_sunday, opens_holiday=@opens_holiday,
      is_24h=@is_24h, active=@active, updated_at=datetime('now') WHERE id=@id`)
      .run({ ...Object.fromEntries(FIELDS.map((f) => [f, b[f] ?? null])), opens_sunday: bool(b.opens_sunday), opens_holiday: bool(b.opens_holiday), is_24h: bool(b.is_24h), active: bool(b.active), id: cur.id });
    // mantém o horário de domingo/feriado coerente com as flags
    if (bool(b.opens_sunday) !== cur.opens_sunday) db.prepare('UPDATE branch_hours SET closed=?, open_time=COALESCE(open_time,\'08:00\'), close_time=COALESCE(close_time,\'20:00\') WHERE branch_id=? AND weekday=0').run(bool(b.opens_sunday) ? 0 : 1, cur.id);
    if (bool(b.opens_holiday) !== cur.opens_holiday) db.prepare('UPDATE branch_hours SET closed=?, open_time=COALESCE(open_time,\'08:00\'), close_time=COALESCE(close_time,\'20:00\') WHERE branch_id=? AND weekday=7').run(bool(b.opens_holiday) ? 0 : 1, cur.id);
    audit(db, { userId: req.user.id, userName: req.user.name, action: 'update', entity: 'filial', entityId: cur.id, branchId: cur.id, summary: `Filial ${cur.code} atualizada`, before: cur, after: req.body });
  })();
  res.json({ ok: true });
}));

router.put('/:id/hours', requirePerm('branches:write'), ah(async (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const hours = req.body?.hours || [];
  for (const h of hours) {
    if (!h.closed && (!isTime(h.open_time) || !isTime(h.close_time))) throw new HttpError(400, 'Horários inválidos (use HH:MM).');
  }
  db.transaction(() => {
    for (const h of hours) {
      db.prepare(`INSERT INTO branch_hours (branch_id,weekday,closed,open_time,close_time) VALUES (?,?,?,?,?)
        ON CONFLICT(branch_id,weekday) DO UPDATE SET closed=excluded.closed, open_time=excluded.open_time, close_time=excluded.close_time`)
        .run(id, h.weekday, bool(h.closed), h.closed ? null : h.open_time, h.closed ? null : h.close_time);
    }
    const sun = hours.find((h) => h.weekday === 0); const hol = hours.find((h) => h.weekday === 7);
    if (sun) db.prepare('UPDATE branches SET opens_sunday=? WHERE id=?').run(sun.closed ? 0 : 1, id);
    if (hol) db.prepare('UPDATE branches SET opens_holiday=? WHERE id=?').run(hol.closed ? 0 : 1, id);
    audit(db, { userId: req.user.id, userName: req.user.name, action: 'update', entity: 'filial_horario', entityId: id, branchId: id, summary: 'Horário de funcionamento atualizado', after: hours });
  })();
  res.json({ ok: true });
}));

/** Substitui a matriz de postos exigidos (dia × turno × função). */
router.put('/:id/requirements', requirePerm('branches:write'), ah(async (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const reqs = (req.body?.requirements || []).filter((r) => Number(r.min_qty) > 0);
  db.transaction(() => {
    const before = db.prepare('SELECT weekday, shift_id, function_id, min_qty FROM branch_requirements WHERE branch_id = ?').all(id);
    db.prepare('DELETE FROM branch_requirements WHERE branch_id = ?').run(id);
    const ins = db.prepare('INSERT INTO branch_requirements (branch_id,weekday,shift_id,function_id,min_qty) VALUES (?,?,?,?,?)');
    for (const r of reqs) ins.run(id, Number(r.weekday), Number(r.shift_id), Number(r.function_id), Number(r.min_qty));
    audit(db, { userId: req.user.id, userName: req.user.name, action: 'update', entity: 'filial_postos', entityId: id, branchId: id,
      summary: `Postos de trabalho atualizados (${reqs.reduce((s, r) => s + Number(r.min_qty), 0)} postos/semana)`, before, after: reqs });
  })();
  res.json({ ok: true });
}));

/** Copia horários e postos de outra filial (agiliza o cadastro de novas lojas). */
router.post('/:id/copy-from/:source', requirePerm('branches:write'), ah(async (req, res) => {
  const db = getDb();
  const id = Number(req.params.id), src = Number(req.params.source);
  db.transaction(() => {
    db.prepare('DELETE FROM branch_hours WHERE branch_id = ?').run(id);
    db.prepare('INSERT INTO branch_hours (branch_id,weekday,closed,open_time,close_time) SELECT ?,weekday,closed,open_time,close_time FROM branch_hours WHERE branch_id = ?').run(id, src);
    db.prepare('DELETE FROM branch_requirements WHERE branch_id = ?').run(id);
    db.prepare('INSERT INTO branch_requirements (branch_id,weekday,shift_id,function_id,min_qty) SELECT ?,weekday,shift_id,function_id,min_qty FROM branch_requirements WHERE branch_id = ?').run(id, src);
    const s = db.prepare('SELECT opens_sunday, opens_holiday FROM branches WHERE id = ?').get(src);
    db.prepare('UPDATE branches SET opens_sunday=?, opens_holiday=? WHERE id=?').run(s.opens_sunday, s.opens_holiday, id);
    audit(db, { userId: req.user.id, userName: req.user.name, action: 'update', entity: 'filial_postos', entityId: id, branchId: id, summary: `Horários e postos copiados da filial #${src}` });
  })();
  res.json({ ok: true });
}));

module.exports = router;
