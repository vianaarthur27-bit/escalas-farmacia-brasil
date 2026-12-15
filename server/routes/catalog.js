'use strict';
/** Cadastros base: funções, turnos, tipos de escala, feriados e regras. */
const router = require('express').Router();
const { getDb } = require('../db');
const { requirePerm, requireRole } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { generateHolidays } = require('../lib/holidays');
const { ah, HttpError, required, bool, isTime, isDate } = require('../lib/http');

const log = (req, action, entity, id, summary, before, after) =>
  audit(getDb(), { userId: req.user.id, userName: req.user.name, action, entity, entityId: id, summary, before, after });

router.get('/', (req, res) => {
  const db = getDb();
  res.json({
    functions: db.prepare('SELECT * FROM job_functions ORDER BY sort_order, name').all(),
    coverage: db.prepare('SELECT * FROM function_coverage').all(),
    shifts: db.prepare('SELECT * FROM shifts ORDER BY sort_order, start_time').all(),
    scheduleTypes: db.prepare('SELECT * FROM schedule_types ORDER BY code').all(),
    branches: db.prepare('SELECT id, code, name, city, active, opens_sunday, opens_holiday FROM branches ORDER BY code').all(),
  });
});

// ---------------------------------------------------------------- funções
router.post('/functions', requirePerm('settings:write'), ah(async (req, res) => {
  const b = req.body; required(b, ['code', 'name']);
  const db = getDb();
  const id = db.prepare('INSERT INTO job_functions (code,name,color,level,sort_order,active) VALUES (?,?,?,?,?,1)')
    .run(b.code.trim().toUpperCase(), b.name.trim(), b.color || '#2563eb', Number(b.level) || 1, Number(b.sort_order) || 99).lastInsertRowid;
  saveCoverage(db, id, b.covers);
  log(req, 'create', 'funcao', id, `Função ${b.name} criada`);
  res.status(201).json({ id });
}));
router.put('/functions/:id', requirePerm('settings:write'), ah(async (req, res) => {
  const b = req.body; const db = getDb();
  const f = db.prepare('SELECT * FROM job_functions WHERE id = ?').get(req.params.id);
  if (!f) throw new HttpError(404, 'Função não encontrada.');
  db.prepare('UPDATE job_functions SET code=?, name=?, color=?, level=?, sort_order=?, active=? WHERE id=?')
    .run((b.code ?? f.code).toUpperCase(), b.name ?? f.name, b.color ?? f.color, Number(b.level ?? f.level), Number(b.sort_order ?? f.sort_order), bool(b.active ?? f.active), f.id);
  if (b.covers) saveCoverage(db, f.id, b.covers);
  log(req, 'update', 'funcao', f.id, `Função ${f.name} atualizada`, f, b);
  res.json({ ok: true });
}));
function saveCoverage(db, id, covers) {
  if (!Array.isArray(covers)) return;
  db.prepare('DELETE FROM function_coverage WHERE function_id = ?').run(id);
  for (const c of covers) if (Number(c) !== Number(id)) db.prepare('INSERT OR IGNORE INTO function_coverage VALUES (?,?)').run(id, c);
}

// ---------------------------------------------------------------- turnos
router.post('/shifts', requirePerm('settings:write'), ah(async (req, res) => {
  const b = req.body; required(b, ['code', 'name', 'start_time', 'end_time']);
  if (!isTime(b.start_time) || !isTime(b.end_time)) throw new HttpError(400, 'Horário inválido (use HH:MM).');
  const id = getDb().prepare('INSERT INTO shifts (code,name,start_time,end_time,break_minutes,color,sort_order) VALUES (?,?,?,?,?,?,?)')
    .run(b.code.trim().toUpperCase(), b.name, b.start_time, b.end_time, Number(b.break_minutes ?? 60), b.color || '#0ea5e9', Number(b.sort_order) || 99).lastInsertRowid;
  log(req, 'create', 'turno', id, `Turno ${b.name} criado`);
  res.status(201).json({ id });
}));
router.put('/shifts/:id', requirePerm('settings:write'), ah(async (req, res) => {
  const b = req.body; const db = getDb();
  const s = db.prepare('SELECT * FROM shifts WHERE id = ?').get(req.params.id);
  if (!s) throw new HttpError(404, 'Turno não encontrado.');
  if ((b.start_time && !isTime(b.start_time)) || (b.end_time && !isTime(b.end_time))) throw new HttpError(400, 'Horário inválido (use HH:MM).');
  db.prepare('UPDATE shifts SET code=?, name=?, start_time=?, end_time=?, break_minutes=?, color=?, sort_order=?, active=? WHERE id=?')
    .run((b.code ?? s.code).toUpperCase(), b.name ?? s.name, b.start_time ?? s.start_time, b.end_time ?? s.end_time, Number(b.break_minutes ?? s.break_minutes),
      b.color ?? s.color, Number(b.sort_order ?? s.sort_order), bool(b.active ?? s.active), s.id);
  log(req, 'update', 'turno', s.id, `Turno ${s.name} atualizado`, s, b);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- tipos de escala
router.post('/schedule-types', requirePerm('settings:write'), ah(async (req, res) => {
  const b = req.body; required(b, ['code', 'name', 'work_days', 'rest_days']);
  if (Number(b.work_days) + Number(b.rest_days) !== 7) throw new HttpError(400, 'Dias de trabalho + folgas devem somar 7 (ciclo semanal).');
  const id = getDb().prepare('INSERT INTO schedule_types (code,name,work_days,rest_days,weekly_hours,daily_hours,description) VALUES (?,?,?,?,?,?,?)')
    .run(b.code.trim(), b.name, Number(b.work_days), Number(b.rest_days), Number(b.weekly_hours || 44), Number(b.weekly_hours || 44) / Number(b.work_days), b.description || null).lastInsertRowid;
  log(req, 'create', 'tipo_escala', id, `Tipo de escala ${b.code} criado`);
  res.status(201).json({ id });
}));
router.put('/schedule-types/:id', requirePerm('settings:write'), ah(async (req, res) => {
  const b = req.body; const db = getDb();
  const t = db.prepare('SELECT * FROM schedule_types WHERE id = ?').get(req.params.id);
  if (!t) throw new HttpError(404, 'Tipo não encontrado.');
  const wd = Number(b.work_days ?? t.work_days), rd = Number(b.rest_days ?? t.rest_days);
  if (wd + rd !== 7) throw new HttpError(400, 'Dias de trabalho + folgas devem somar 7.');
  const wh = Number(b.weekly_hours ?? t.weekly_hours);
  db.prepare('UPDATE schedule_types SET code=?, name=?, work_days=?, rest_days=?, weekly_hours=?, daily_hours=?, description=?, active=? WHERE id=?')
    .run(b.code ?? t.code, b.name ?? t.name, wd, rd, wh, wh / wd, b.description ?? t.description, bool(b.active ?? t.active), t.id);
  log(req, 'update', 'tipo_escala', t.id, `Tipo de escala ${t.code} atualizado`, t, b);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------- feriados
router.get('/holidays', (req, res) => {
  const year = Number(req.query.year) || new Date().getFullYear();
  res.json(getDb().prepare(`SELECT h.*, b.name branch_name FROM holidays h LEFT JOIN branches b ON b.id = h.branch_id
    WHERE h.date LIKE ? ORDER BY h.date`).all(`${year}-%`));
});
router.post('/holidays', requirePerm('settings:write'), ah(async (req, res) => {
  const b = req.body; required(b, ['date', 'name']);
  if (!isDate(b.date)) throw new HttpError(400, 'Data inválida.');
  const scope = b.scope || 'nacional';
  if (scope === 'municipal' && !b.city) throw new HttpError(400, 'Informe a cidade do feriado municipal.');
  if (scope === 'filial' && !b.branch_id) throw new HttpError(400, 'Informe a filial.');
  const id = getDb().prepare('INSERT INTO holidays (date,name,scope,city,branch_id) VALUES (?,?,?,?,?)')
    .run(b.date, b.name, scope, scope === 'municipal' ? b.city : null, scope === 'filial' ? b.branch_id : null).lastInsertRowid;
  log(req, 'create', 'feriado', id, `Feriado ${b.name} (${b.date}) cadastrado`);
  res.status(201).json({ id });
}));
router.delete('/holidays/:id', requirePerm('settings:write'), ah(async (req, res) => {
  const db = getDb();
  const h = db.prepare('SELECT * FROM holidays WHERE id = ?').get(req.params.id);
  if (!h) throw new HttpError(404, 'Feriado não encontrado.');
  db.prepare('DELETE FROM holidays WHERE id = ?').run(h.id);
  log(req, 'delete', 'feriado', h.id, `Feriado ${h.name} (${h.date}) removido`, h);
  res.json({ ok: true });
}));
router.post('/holidays/generate', requirePerm('settings:write'), ah(async (req, res) => {
  const year = Number(req.body.year);
  if (!year) throw new HttpError(400, 'Informe o ano.');
  const db = getDb();
  let n = 0;
  for (const h of generateHolidays(year)) n += db.prepare('INSERT OR IGNORE INTO holidays (date,name,scope) VALUES (?,?,?)').run(h.date, h.name, h.scope).changes;
  log(req, 'create', 'feriado', year, `Feriados nacionais/estaduais de ${year} gerados (${n})`);
  res.json({ created: n });
}));

// ---------------------------------------------------------------- regras
router.get('/rules', (req, res) => {
  res.json(getDb().prepare('SELECT * FROM rules ORDER BY sort_order').all().map((r) => ({ ...r, value: JSON.parse(r.value), options: r.options ? JSON.parse(r.options) : null })));
});
router.put('/rules', requireRole('admin', 'gestor'), ah(async (req, res) => {
  const db = getDb();
  const changes = req.body?.rules || [];
  db.transaction(() => {
    for (const c of changes) {
      const r = db.prepare('SELECT * FROM rules WHERE key = ?').get(c.key);
      if (!r) throw new HttpError(400, `Regra desconhecida: ${c.key}`);
      let v = c.value;
      if (r.type === 'number') { v = Number(v); if (!Number.isFinite(v) || v < 0) throw new HttpError(400, `Valor inválido para "${r.label}".`); }
      if (r.type === 'boolean') v = !!v;
      const sev = ['bloqueio', 'alerta', 'info'].includes(c.severity) ? c.severity : r.severity;
      db.prepare("UPDATE rules SET value=?, severity=?, updated_at=datetime('now') WHERE key=?").run(JSON.stringify(v), sev, c.key);
      if (JSON.stringify(v) !== r.value || sev !== r.severity) {
        log(req, 'update', 'regra', c.key, `Regra "${r.label}" alterada: ${r.value} → ${JSON.stringify(v)}${sev !== r.severity ? ` (${r.severity} → ${sev})` : ''}`,
          { value: JSON.parse(r.value), severity: r.severity }, { value: v, severity: sev });
      }
    }
  })();
  res.json({ ok: true });
}));

module.exports = router;
