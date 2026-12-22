'use strict';
const router = require('express').Router();
const { getDb } = require('../db');
const { requirePerm, canBranch } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { loadContext } = require('../lib/context');
const { computeTimes } = require('../lib/times');
const { validate, coverageMatrix } = require('../services/validator');
const { validateChange } = require('../services/reallocation');
const { generateSchedule } = require('../services/scheduler');
const { ah, HttpError, int, isDate, isTime } = require('../lib/http');
const D = require('../lib/dates');

const KINDS = ['trabalho', 'folga', 'ferias', 'afastamento', 'folga_feriado', 'compensacao', 'falta'];

function period(req) {
  const year = int(req.query.year ?? req.body?.year);
  const month = int(req.query.month ?? req.body?.month);
  if (!year || !month || month < 1 || month > 12) throw new HttpError(400, 'Informe ano e mês válidos.');
  return { year, month, ...D.monthBounds(year, month) };
}
const empSummary = (e, ctx) => ({
  id: e.id, name: e.name, registration: e.registration, function_id: e.function_id, branch_id: e.branch_id, status: e.status,
  schedule_type_id: e.schedule_type_id, schedule_code: ctx.scheduleTypes.get(e.schedule_type_id)?.code, weekly_hours: e.weekly_hours,
  can_float: !!e.can_float, default_shift_id: e.default_shift_id, daily_minutes: ctx.dailyMinutes(e),
});

/** Escala mensal de uma filial (visão por loja). */
router.get('/month', ah(async (req, res) => {
  const { year, month, start, end } = period(req);
  const branchId = int(req.query.branch_id);
  if (!branchId) throw new HttpError(400, 'Informe a filial.');
  const db = getDb();
  const ctx = loadContext(db, start, end, { historyDays: 42, futureDays: 14 });
  const days = D.range(start, end);
  const emps = [...ctx.employees.values()].filter((e) => days.some((d) => ctx.homeBranchOn(e, d) === branchId
    || ctx.assignments.get(e.id)?.get(d)?.branch_id === branchId && ctx.assignments.get(e.id)?.get(d)?.kind === 'trabalho'));
  const assignments = [];
  for (const e of emps) for (const d of days) { const a = ctx.assignments.get(e.id)?.get(d); if (a) assignments.push(a); }
  const { issues, summary } = validate(ctx, { start, end, branchIds: [branchId] });
  const cov = coverageMatrix(ctx, start, end, [branchId]);
  const dayInfo = days.map((d) => { const i = ctx.dayInfo(branchId, d); return { date: d, open: i.open, reason: i.reason || null, holiday: i.holiday?.name || null }; });
  const p = db.prepare('SELECT * FROM schedule_periods WHERE branch_id = ? AND year = ? AND month = ?').get(branchId, year, month);
  res.json({
    year, month, start, end, days: dayInfo,
    employees: emps.map((e) => ({ ...empSummary(e, ctx), home_by_day: undefined, guest: ctx.homeBranchOn(e, start) !== branchId && ctx.homeBranchOn(e, end) !== branchId }))
      .sort((a, b) => Number(a.guest) - Number(b.guest) || (ctx.functions.get(b.function_id)?.level || 0) - (ctx.functions.get(a.function_id)?.level || 0) || a.name.localeCompare(b.name)),
    assignments, issues, summary, coverage: cov, period: p || null,
  });
}));

/** Visão geral: todas as filiais × dias com status de cobertura. */
router.get('/overview', ah(async (req, res) => {
  const { year, month, start, end } = period(req);
  const db = getDb();
  const ctx = loadContext(db, start, end, { historyDays: 42, futureDays: 14 });
  const vis = req.user.branchIds;
  const branchIds = [...ctx.branches.values()].filter((b) => b.active && (!vis || vis.includes(b.id))).map((b) => b.id);
  const cov = coverageMatrix(ctx, start, end, branchIds);
  const { issues } = validate(ctx, { start, end, branchIds });
  const periods = db.prepare('SELECT * FROM schedule_periods WHERE year = ? AND month = ?').all(year, month);
  const branches = branchIds.map((id) => {
    const b = ctx.branches.get(id);
    const cells = cov.byDayBranch.filter((x) => x.branch_id === id);
    const req = cells.reduce((s, x) => s + x.required, 0), covd = cells.reduce((s, x) => s + x.covered, 0);
    const bi = issues.filter((i) => i.branch_id === id);
    return {
      id, code: b.code, name: b.name, opens_sunday: !!b.opens_sunday,
      required: req, covered: covd, pct: req ? Math.round((covd / req) * 1000) / 10 : null,
      conflicts: bi.filter((i) => i.severity === 'bloqueio').length, alerts: bi.filter((i) => i.severity === 'alerta' && i.code !== 'cobertura').length,
      deficits: bi.filter((i) => i.code === 'cobertura').reduce((s, i) => s + (i.deficit || 1), 0),
      period: periods.find((p) => p.branch_id === id) || null,
      days: cells.map((c) => ({ date: c.date, open: c.open, holiday: c.holiday, required: c.required, covered: c.covered, working: c.working,
        status: !c.open ? 'fechada' : c.working === 0 && c.required === 0 ? 'sem_escala' : c.covered < c.required ? 'deficit' : c.working > c.required ? 'excedente' : 'ok' })),
    };
  });
  res.json({ year, month, start, end, days: D.range(start, end), branches });
}));

/** Visão diária: todas as filiais com equipe por turno. */
router.get('/day', ah(async (req, res) => {
  const date = req.query.date;
  if (!isDate(date)) throw new HttpError(400, 'Data inválida.');
  const db = getDb();
  const ctx = loadContext(db, date, date, { historyDays: 7, futureDays: 1 });
  const vis = req.user.branchIds;
  const out = [...ctx.branches.values()].filter((b) => b.active && (!vis || vis.includes(b.id))).map((b) => {
    const info = ctx.dayInfo(b.id, date);
    const staff = [];
    const off = [];
    for (const e of ctx.employees.values()) {
      const a = ctx.assignments.get(e.id)?.get(date);
      if (a && a.kind === 'trabalho' && a.branch_id === b.id) staff.push({ ...a, name: e.name, emp_function_id: e.function_id, guest: ctx.homeBranchOn(e, date) !== b.id });
      else if (ctx.homeBranchOn(e, date) === b.id && a && a.kind !== 'trabalho') off.push({ employee_id: e.id, name: e.name, kind: a.kind, function_id: e.function_id });
      else if (ctx.homeBranchOn(e, date) === b.id && a && a.kind === 'trabalho') off.push({ employee_id: e.id, name: e.name, kind: 'outra_filial', branch_id: a.branch_id, function_id: e.function_id });
    }
    const cells = coverageMatrix(ctx, date, date, [b.id]).cells;
    return { branch_id: b.id, code: b.code, name: b.name, open: info.open, reason: info.reason || null, holiday: info.holiday?.name || null, hours: info.hours || null, staff, off, cells };
  });
  res.json({ date, branches: out });
}));

/** Escala mensal de um funcionário (visão por funcionário). */
router.get('/employee/:id', ah(async (req, res) => {
  const { year, month, start, end } = period(req);
  const db = getDb();
  const ctx = loadContext(db, start, end, { historyDays: 42, futureDays: 14 });
  const e = ctx.employees.get(Number(req.params.id)) || null;
  if (!e) throw new HttpError(404, 'Funcionário não encontrado ou desligado.');
  const days = D.range(start, end);
  const assignments = days.map((d) => ctx.assignments.get(e.id)?.get(d)).filter(Boolean);
  const { issues } = validate(ctx, { start, end, employeeIds: [e.id], coverage: false });
  const worked = assignments.filter((a) => a.kind === 'trabalho');
  const totals = {
    work: worked.length, off: assignments.filter((a) => ['folga', 'folga_feriado', 'compensacao'].includes(a.kind)).length,
    sundays: worked.filter((a) => D.weekday(a.date) === 0).length, holidays: worked.filter((a) => a.branch_id && ctx.holidayFor(a.branch_id, a.date)).length,
    minutes: worked.reduce((s, a) => s + D.workedMinutes(a), 0), extra: worked.reduce((s, a) => s + (a.extra_minutes || 0), 0),
    realized: worked.reduce((s, a) => s + (a.worked_minutes || 0), 0), awayDays: worked.filter((a) => a.branch_id !== ctx.homeBranchOn(e, a.date)).length,
    expected: Math.round(ctx.dailyMinutes(e) * ctx.workDays(e) * days.length / 7),
  };
  res.json({ employee: empSummary(e, ctx), days: days.map((d) => ({ date: d, holiday: ctx.holidayFor(ctx.homeBranchOn(e, d), d)?.name || null })), assignments, issues, totals });
}));

/** Validação de um período. */
router.get('/validate', ah(async (req, res) => {
  const { start, end } = period(req);
  const db = getDb();
  const ctx = loadContext(db, start, end, { historyDays: 42, futureDays: 14 });
  const branchIds = req.query.branch_id ? [int(req.query.branch_id)] : req.user.branchIds;
  res.json(validate(ctx, { start, end, branchIds }));
}));

/** Geração automática. */
router.post('/generate', requirePerm('schedules:generate'), ah(async (req, res) => {
  const { year, month } = period(req);
  const db = getDb();
  let branchIds = (req.body.branch_ids || []).map(Number);
  if (!branchIds.length) branchIds = db.prepare('SELECT id FROM branches WHERE active = 1').all().map((b) => b.id);
  for (const b of branchIds) if (!canBranch(req.user, b)) throw new HttpError(403, 'Sem permissão para gerar escala de uma das filiais selecionadas.');
  const closed = db.prepare(`SELECT b.name FROM schedule_periods p JOIN branches b ON b.id = p.branch_id WHERE p.year = ? AND p.month = ? AND p.status = 'fechada'
    AND p.branch_id IN (${branchIds.map(() => '?').join(',')})`).all(year, month, ...branchIds);
  if (closed.length) throw new HttpError(409, `Período fechado para: ${closed.map((c) => c.name).join(', ')}. Reabra antes de gerar novamente.`);
  const result = generateSchedule(db, { year, month, branchIds, userId: req.user.id, userName: req.user.name, keepManual: req.body.keep_manual !== false,
    dryRun: !!req.body.dry_run });
  res.json({ stats: result.stats, issues: result.issues.slice(0, 500), log: result.log });
}));

/** Publicar / fechar / reabrir o período de uma filial. */
router.post('/period/status', requirePerm('schedules:write'), ah(async (req, res) => {
  const { year, month } = period(req);
  const { branch_id, status } = req.body;
  if (!['rascunho', 'publicada', 'fechada'].includes(status)) throw new HttpError(400, 'Status inválido.');
  if (!canBranch(req.user, branch_id)) throw new HttpError(403, 'Sem acesso a esta filial.');
  if (status === 'fechada' && !['admin', 'gestor'].includes(req.user.role)) throw new HttpError(403, 'Apenas gestores podem fechar o período.');
  const db = getDb();
  const cur = db.prepare('SELECT * FROM schedule_periods WHERE branch_id = ? AND year = ? AND month = ?').get(branch_id, year, month);
  if (cur?.status === 'fechada' && !['admin', 'gestor'].includes(req.user.role)) throw new HttpError(403, 'Período fechado.');
  db.prepare(`INSERT INTO schedule_periods (branch_id,year,month,status,published_at,published_by) VALUES (?,?,?,?,?,?)
    ON CONFLICT(branch_id,year,month) DO UPDATE SET status=excluded.status, published_at=COALESCE(excluded.published_at, published_at), published_by=COALESCE(excluded.published_by, published_by)`)
    .run(branch_id, year, month, status, status === 'publicada' ? new Date().toISOString() : null, status === 'publicada' ? req.user.id : null);
  audit(db, { userId: req.user.id, userName: req.user.name, action: 'publish', entity: 'escala', entityId: `${year}-${month}`, branchId: branch_id,
    summary: `Escala ${String(month).padStart(2, '0')}/${year} marcada como ${status}` });
  res.json({ ok: true });
}));

/**
 * Ajuste manual de um dia (ou vários). Valida as regras: violações de "bloqueio"
 * impedem a gravação, exceto para administradores/gestores com force + justificativa.
 */
function applyChanges(db, user, changes, { force = false, justification = null } = {}) {
  if (!changes.length) throw new HttpError(400, 'Nenhuma alteração informada.');
  const dates = changes.map((c) => c.date).sort();
  if (dates.some((d) => !isDate(d))) throw new HttpError(400, 'Data inválida.');
  const ctx = loadContext(db, dates[0], dates[dates.length - 1], { historyDays: 21, futureDays: 21 });
  const results = [];
  const canForce = force && ['admin', 'gestor'].includes(user.role);
  if (force && !canForce) throw new HttpError(403, 'Apenas administradores e gestores podem forçar ajustes que violam regras de bloqueio.');
  if (canForce && !justification) throw new HttpError(400, 'Informe a justificativa para forçar o ajuste.');

  const tx = db.transaction(() => {
    for (const c of changes) {
      const e = ctx.employees.get(Number(c.employee_id));
      if (!e) throw new HttpError(404, 'Funcionário não encontrado.');
      const before = ctx.assignments.get(e.id)?.get(c.date) || null;
      const home = ctx.homeBranchOn(e, c.date);
      const targetBranch = Number(c.branch_id) || before?.branch_id || home;
      if (!canBranch(user, home) && !canBranch(user, targetBranch)) throw new HttpError(403, `Sem acesso à filial de ${e.name}.`);
      const p = db.prepare('SELECT status FROM schedule_periods WHERE branch_id = ? AND year = ? AND month = ?').get(home, Number(c.date.slice(0, 4)), Number(c.date.slice(5, 7)));
      if (p?.status === 'fechada' && !['admin', 'gestor'].includes(user.role)) throw new HttpError(409, 'Período fechado para ajustes.');

      if (c.clear) {
        db.prepare('DELETE FROM assignments WHERE employee_id = ? AND date = ?').run(e.id, c.date);
        ctx.assignments.get(e.id)?.delete(c.date);
        audit(db, { userId: user.id, userName: user.name, action: 'delete', entity: 'escala', entityId: `${e.id}:${c.date}`, branchId: home,
          summary: `${e.name} – ${c.date.split('-').reverse().join('/')}: lançamento removido`, before });
        results.push({ employee_id: e.id, date: c.date, cleared: true });
        continue;
      }
      if (!KINDS.includes(c.kind)) throw new HttpError(400, 'Tipo de lançamento inválido.');
      let row = { employee_id: e.id, date: c.date, kind: c.kind, branch_id: targetBranch, function_id: null, shift_id: null, start_time: null,
        end_time: null, break_minutes: null, extra_minutes: Number(c.extra_minutes) || 0, worked_minutes: c.worked_minutes === '' || c.worked_minutes == null ? null : Number(c.worked_minutes),
        notes: c.notes ?? null, locked: c.locked === false ? 0 : 1 };
      if (c.kind === 'trabalho') {
        const shiftId = Number(c.shift_id) || before?.shift_id || e.default_shift_id;
        const t = (c.start_time && c.end_time) ? { start_time: c.start_time, end_time: c.end_time, break_minutes: c.break_minutes ?? computeTimes(ctx, e, shiftId, targetBranch, c.date).break_minutes }
          : computeTimes(ctx, e, shiftId, targetBranch, c.date);
        if (!isTime(t.start_time) || !isTime(t.end_time)) throw new HttpError(400, 'Horário inválido.');
        row = { ...row, shift_id: shiftId || null, function_id: Number(c.function_id) || e.function_id, ...t, break_minutes: Number(t.break_minutes) || 0 };
      } else row.extra_minutes = 0;

      const check = validateChange(ctx, e.id, c.date, row);
      if (check.blocking.length && !canForce) {
        throw new HttpError(409, `Ajuste bloqueado para ${e.name} em ${c.date.split('-').reverse().join('/')}: ${check.blocking.map((b) => b.message).join(' ')}`,
          { issues: check.blocking, canForce: ['admin', 'gestor'].includes(user.role) });
      }
      db.prepare(`INSERT INTO assignments (employee_id,date,kind,branch_id,function_id,shift_id,start_time,end_time,break_minutes,extra_minutes,worked_minutes,notes,locked,source,updated_by)
        VALUES (@employee_id,@date,@kind,@branch_id,@function_id,@shift_id,@start_time,@end_time,@break_minutes,@extra_minutes,@worked_minutes,@notes,@locked,'manual',@updated_by)
        ON CONFLICT(employee_id,date) DO UPDATE SET kind=excluded.kind, branch_id=excluded.branch_id, function_id=excluded.function_id, shift_id=excluded.shift_id,
        start_time=excluded.start_time, end_time=excluded.end_time, break_minutes=excluded.break_minutes, extra_minutes=excluded.extra_minutes,
        worked_minutes=excluded.worked_minutes, notes=excluded.notes, locked=excluded.locked, source='manual', updated_by=excluded.updated_by, updated_at=datetime('now')`)
        .run({ ...row, updated_by: user.id });
      if (!ctx.assignments.has(e.id)) ctx.assignments.set(e.id, new Map());
      ctx.assignments.get(e.id).set(c.date, row);
      const desc = (a) => (!a ? '—' : a.kind === 'trabalho' ? `${ctx.shifts.get(a.shift_id)?.code || ''} ${a.start_time}-${a.end_time}${a.branch_id !== home ? ` @${ctx.branches.get(a.branch_id)?.code}` : ''}${a.extra_minutes ? ` +${a.extra_minutes}min` : ''}` : a.kind);
      audit(db, { userId: user.id, userName: user.name, action: 'update', entity: 'escala', entityId: `${e.id}:${c.date}`, branchId: targetBranch,
        summary: `${e.name} – ${c.date.split('-').reverse().join('/')}: ${desc(before)} → ${desc(row)}${check.blocking.length ? ` [FORÇADO: ${justification}]` : ''}`,
        before, after: { ...row, forced: check.blocking.length ? check.blocking.map((b) => b.message) : undefined } });
      results.push({ employee_id: e.id, date: c.date, assignment: row, warnings: check.warnings.map((w) => w.message), forced: check.blocking.map((b) => b.message) });
    }
  });
  tx();
  return results;
}

router.put('/assignment', requirePerm('schedules:write'), ah(async (req, res) => {
  const { force, justification, ...change } = req.body || {};
  res.json(applyChanges(getDb(), req.user, [change], { force, justification })[0]);
}));
router.post('/bulk', requirePerm('schedules:write'), ah(async (req, res) => {
  const { changes = [], force, justification } = req.body || {};
  res.json(applyChanges(getDb(), req.user, changes, { force, justification }));
}));
/** Pré-validação (sem gravar) de um ajuste. */
router.post('/check', ah(async (req, res) => {
  const c = req.body;
  if (!isDate(c.date)) throw new HttpError(400, 'Data inválida.');
  const db = getDb();
  const ctx = loadContext(db, c.date, c.date, { historyDays: 21, futureDays: 21 });
  const e = ctx.employees.get(Number(c.employee_id));
  if (!e) throw new HttpError(404, 'Funcionário não encontrado.');
  let row = null;
  if (!c.clear) {
    row = { kind: c.kind, branch_id: Number(c.branch_id) || ctx.homeBranchOn(e, c.date), extra_minutes: Number(c.extra_minutes) || 0 };
    if (c.kind === 'trabalho') {
      const shiftId = Number(c.shift_id) || e.default_shift_id;
      const t = c.start_time && c.end_time ? { start_time: c.start_time, end_time: c.end_time, break_minutes: Number(c.break_minutes ?? 60) } : computeTimes(ctx, e, shiftId, row.branch_id, c.date);
      row = { ...row, shift_id: shiftId, function_id: Number(c.function_id) || e.function_id, ...t };
    }
  }
  const check = validateChange(ctx, e.id, c.date, row);
  res.json({ blocking: check.blocking, warnings: check.warnings, suggested: row });
}));

/** Trava/destrava todos os lançamentos de um funcionário ou filial no mês. */
router.post('/lock', requirePerm('schedules:write'), ah(async (req, res) => {
  const { start, end } = period(req);
  const { branch_id, employee_id, locked } = req.body;
  if (branch_id && !canBranch(req.user, branch_id)) throw new HttpError(403, 'Sem acesso a esta filial.');
  const db = getDb();
  const r = employee_id
    ? db.prepare('UPDATE assignments SET locked = ? WHERE employee_id = ? AND date BETWEEN ? AND ?').run(locked ? 1 : 0, employee_id, start, end)
    : db.prepare('UPDATE assignments SET locked = ? WHERE employee_id IN (SELECT id FROM employees WHERE branch_id = ?) AND date BETWEEN ? AND ?').run(locked ? 1 : 0, branch_id, start, end);
  audit(db, { userId: req.user.id, userName: req.user.name, action: 'update', entity: 'escala', branchId: branch_id || null,
    summary: `${r.changes} lançamentos ${locked ? 'travados' : 'destravados'} (${start} a ${end})` });
  res.json({ changed: r.changes });
}));

/** Limpa a escala gerada (não travada) do mês para uma filial. */
router.post('/clear', requirePerm('schedules:generate'), ah(async (req, res) => {
  const { start, end, year, month } = period(req);
  const { branch_id, include_locked } = req.body;
  if (!branch_id || !canBranch(req.user, branch_id)) throw new HttpError(403, 'Sem acesso a esta filial.');
  const db = getDb();
  const r = db.prepare(`DELETE FROM assignments WHERE date BETWEEN ? AND ? AND employee_id IN (SELECT id FROM employees WHERE branch_id = ?)
    ${include_locked ? '' : 'AND locked = 0'}`).run(start, end, branch_id);
  audit(db, { userId: req.user.id, userName: req.user.name, action: 'delete', entity: 'escala', entityId: `${year}-${month}`, branchId: branch_id,
    summary: `Escala de ${String(month).padStart(2, '0')}/${year} limpa (${r.changes} lançamentos)` });
  res.json({ removed: r.changes });
}));

/** Histórico de alterações de um dia/funcionário. */
router.get('/history', ah(async (req, res) => {
  const { employee_id, date } = req.query;
  const db = getDb();
  if (employee_id && date) return res.json(db.prepare("SELECT * FROM audit_log WHERE entity = 'escala' AND entity_id = ? ORDER BY id DESC").all(`${employee_id}:${date}`));
  res.json(db.prepare("SELECT * FROM audit_log WHERE entity = 'escala' ORDER BY id DESC LIMIT 200").all());
}));

module.exports = router;
