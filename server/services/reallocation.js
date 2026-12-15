'use strict';
/**
 * REMANEJAMENTO ENTRE FILIAIS
 * Identifica lojas com excesso e com falta de cobertura em um período, sugere
 * remanejamentos válidos (função compatível, filial autorizada, sem conflito de
 * regras) e mostra o impacto nas duas lojas. A aplicação altera a escala do dia
 * e registra a alocação temporária + histórico.
 */
const D = require('../lib/dates');
const { loadContext } = require('../lib/context');
const { validate } = require('./validator');
const { audit } = require('../lib/audit');

function balance(ctx, d, branchId) {
  const info = ctx.dayInfo(branchId, d);
  const req = new Map(), cnt = new Map(), staff = [];
  for (const r of info.req) req.set(`${r.function_id}|${r.shift_id}`, (req.get(`${r.function_id}|${r.shift_id}`) || 0) + r.min_qty);
  for (const [empId, m] of ctx.assignments) {
    const a = m.get(d);
    if (!a || a.kind !== 'trabalho' || a.branch_id !== branchId) continue;
    const fn = a.function_id || ctx.employees.get(empId)?.function_id;
    cnt.set(`${fn}|${a.shift_id}`, (cnt.get(`${fn}|${a.shift_id}`) || 0) + 1);
    staff.push({ ...a, fn });
  }
  const required = [...req.values()].reduce((s, x) => s + x, 0);
  let covered = 0;
  for (const [k, q] of req) covered += Math.min(q, cnt.get(k) || 0);
  return { info, req, cnt, staff, required, covered, working: staff.length, surplus: staff.length - covered };
}

function analyze(db, { start, end, branchIds = null }) {
  const ctx = loadContext(db, start, end, { historyDays: 14, futureDays: 14 });
  const branches = [...ctx.branches.values()].filter((b) => b.active);
  const visible = branchIds ? new Set(branchIds) : null;
  const days = D.range(start, end);
  const summary = new Map(branches.map((b) => [b.id, { branch_id: b.id, code: b.code, name: b.name, required: 0, covered: 0, working: 0, deficitDays: 0, surplusPeople: 0 }]));
  const deficits = [];
  const surpluses = [];

  for (const d of days) {
    for (const b of branches) {
      const bal = balance(ctx, d, b.id);
      if (!bal.info.open) continue;
      const s = summary.get(b.id);
      s.required += bal.required; s.covered += bal.covered; s.working += bal.working;
      if (bal.covered < bal.required) s.deficitDays++;
      for (const [k, q] of bal.req) {
        const c = bal.cnt.get(k) || 0;
        if (c < q) {
          const [fn, sh] = k.split('|').map(Number);
          deficits.push({ date: d, branch_id: b.id, function_id: fn, shift_id: sh, required: q, scheduled: c, missing: q - c });
        }
      }
      for (const [k, c] of bal.cnt) {
        const q = bal.req.get(k) || 0;
        if (c > q) {
          const [fn, sh] = k.split('|').map(Number);
          s.surplusPeople += c - q;
          surpluses.push({ date: d, branch_id: b.id, function_id: fn, shift_id: sh, required: q, scheduled: c, extra: c - q });
        }
      }
    }
  }
  const filtered = (arr) => (visible ? arr.filter((x) => visible.has(x.branch_id)) : arr);
  const suggestions = suggest(ctx, deficits.filter((x) => !visible || visible.has(x.branch_id)));
  return {
    start, end,
    branches: [...summary.values()].map((s) => ({ ...s, coverage: s.required ? Math.round((s.covered / s.required) * 1000) / 10 : 100 })),
    deficits: filtered(deficits), surpluses, suggestions,
  };
}

/** Sugestões de remanejamento para os déficits informados. */
function suggest(ctx, deficits, limitPerDeficit = 3) {
  const out = [];
  const reserved = new Set(); // empId|date já sugerido
  for (const df of deficits) {
    const target = balance(ctx, df.date, df.branch_id);
    const cands = [];
    for (const e of ctx.employees.values()) {
      if (!e.can_float || reserved.has(`${e.id}|${df.date}`)) continue;
      const a = ctx.assignments.get(e.id)?.get(df.date);
      if (!a || a.kind !== 'trabalho' || a.branch_id === df.branch_id || a.locked) continue;
      if (!ctx.eligibleBranches(e, df.date).has(df.branch_id)) continue;
      if (!ctx.canCover(e.function_id, df.function_id, ctx.rules.gen_allow_function_substitution !== false)) continue;
      if (e.allowed_shift_ids.length && !e.allowed_shift_ids.includes(df.shift_id)) continue;
      const source = balance(ctx, df.date, a.branch_id);
      const fnA = a.function_id || e.function_id;
      const keyA = `${fnA}|${a.shift_id}`;
      const surplusAtSource = (source.cnt.get(keyA) || 0) > (source.req.get(keyA) || 0);
      // simula a alteração e valida as regras do funcionário
      const proposal = buildProposal(ctx, e, a, df);
      const check = validateChange(ctx, e.id, df.date, proposal);
      if (check.blocking.length) continue;
      const sourceAfter = surplusAtSource ? source.covered : source.covered - 1;
      cands.push({
        employee_id: e.id, name: e.name, function_id: e.function_id, from_branch_id: a.branch_id,
        from_shift_id: a.shift_id, to_branch_id: df.branch_id, to_shift_id: df.shift_id, to_function_id: df.function_id, date: df.date,
        proposal, warnings: check.warnings.map((w) => w.message),
        impact: {
          source: { branch_id: a.branch_id, before: { covered: source.covered, required: source.required }, after: { covered: sourceAfter, required: source.required } },
          target: { branch_id: df.branch_id, before: { covered: target.covered, required: target.required }, after: { covered: Math.min(target.required, target.covered + 1), required: target.required } },
        },
        score: (surplusAtSource ? 0 : 50) + (e.function_id === df.function_id ? 0 : 10) + (a.shift_id === df.shift_id ? 0 : 2) + check.warnings.length,
        createsDeficitAtSource: !surplusAtSource,
      });
    }
    cands.sort((x, y) => x.score - y.score);
    const best = cands.filter((c) => !c.createsDeficitAtSource).slice(0, limitPerDeficit);
    const fallback = best.length ? [] : cands.slice(0, 1);
    for (const c of [...best, ...fallback]) reserved.add(`${c.employee_id}|${c.date}`);
    out.push({ deficit: df, candidates: [...best, ...fallback] });
  }
  return out;
}

function buildProposal(ctx, e, a, df) {
  const sh = ctx.shifts.get(df.shift_id);
  const daily = ctx.dailyMinutes(e);
  const brk = a.break_minutes ?? sh?.break_minutes ?? 60;
  let start = sh?.start_time || a.start_time, end;
  if (sh && D.toMinutes(sh.start_time) >= 720 && D.toMinutes(sh.end_time) > D.toMinutes(sh.start_time)) {
    end = sh.end_time; start = D.fromMinutes(D.toMinutes(end) - daily - brk);
  } else end = D.fromMinutes(D.toMinutes(start) + daily + brk);
  if (a.shift_id === df.shift_id) { start = a.start_time; end = a.end_time; }
  return { ...a, branch_id: df.branch_id, shift_id: df.shift_id, function_id: df.function_id, start_time: start, end_time: end, break_minutes: brk };
}

/** Valida uma alteração proposta para um funcionário/dia (sem gravar). */
function validateChange(ctx, employeeId, date, proposal) {
  const m = ctx.assignments.get(employeeId) || new Map();
  const original = m.get(date);
  const run = () => validate(ctx, { start: D.addDays(date, -7), end: D.addDays(date, 7), employeeIds: [employeeId], coverage: false }).issues;
  const before = run();
  if (proposal) m.set(date, { ...proposal, employee_id: employeeId, date }); else m.delete(date);
  ctx.assignments.set(employeeId, m);
  const after = run();
  if (original) m.set(date, original); else m.delete(date);
  const key = (i) => `${i.code}|${i.date}|${i.message}`;
  const prev = new Set(before.map(key));
  const added = after.filter((i) => !prev.has(key(i)));
  return {
    blocking: added.filter((i) => i.severity === 'bloqueio'),
    warnings: added.filter((i) => i.severity === 'alerta'),
    all: after,
  };
}

/** Aplica um remanejamento de um dia (ou período) e registra histórico. */
function applyReallocation(db, { employee_id, date, end_date = null, to_branch_id, shift_id = null, function_id = null, reason = null, force = false, user }) {
  const last = end_date || date;
  const ctx = loadContext(db, date, last, { historyDays: 14, futureDays: 14 });
  const e = ctx.employees.get(Number(employee_id));
  if (!e) throw Object.assign(new Error('Funcionário não encontrado.'), { status: 404 });
  const results = [];
  const tx = db.transaction(() => {
    for (const d of D.range(date, last)) {
      const a = ctx.assignments.get(e.id)?.get(d);
      if (!a || a.kind !== 'trabalho') { results.push({ date: d, skipped: 'Funcionário não está escalado para trabalhar neste dia.' }); continue; }
      const proposal = buildProposal(ctx, e, a, { shift_id: shift_id || a.shift_id, function_id: function_id || a.function_id || e.function_id, branch_id: Number(to_branch_id) });
      const check = validateChange(ctx, e.id, d, proposal);
      if (check.blocking.length && !force) {
        throw Object.assign(new Error(`Remanejamento bloqueado em ${d.split('-').reverse().join('/')}: ${check.blocking.map((b) => b.message).join(' ')}`), { status: 409, issues: check.blocking });
      }
      db.prepare(`UPDATE assignments SET branch_id=?, shift_id=?, function_id=?, start_time=?, end_time=?, break_minutes=?, locked=1, source='manual',
        notes=?, updated_by=?, updated_at=datetime('now') WHERE id=?`).run(proposal.branch_id, proposal.shift_id, proposal.function_id,
        proposal.start_time, proposal.end_time, proposal.break_minutes,
        `Remanejado de ${ctx.branches.get(a.branch_id)?.name}${reason ? ` – ${reason}` : ''}`, user.id, a.id);
      ctx.assignments.get(e.id).set(d, { ...proposal, locked: 1 });
      results.push({ date: d, from_branch_id: a.branch_id, to_branch_id: proposal.branch_id, warnings: check.warnings.map((w) => w.message) });
    }
    const applied = results.filter((r) => !r.skipped);
    if (applied.length) {
      db.prepare(`INSERT INTO transfers (employee_id,from_branch_id,to_branch_id,type,start_date,end_date,reason,status,created_by)
        VALUES (?,?,?,'temporaria',?,?,?,'registro',?)`).run(e.id, applied[0].from_branch_id, Number(to_branch_id), date, last,
        reason || 'Remanejamento de cobertura', user.id);
      audit(db, { userId: user.id, userName: user.name, action: 'reallocate', entity: 'escala', entityId: e.id, branchId: Number(to_branch_id),
        summary: `${e.name} remanejado(a) para ${ctx.branches.get(Number(to_branch_id))?.name} em ${applied.map((r) => r.date.split('-').reverse().join('/')).join(', ')}`,
        after: { results, force } });
    }
  });
  tx();
  return results;
}

module.exports = { analyze, suggest, applyReallocation, validateChange, balance };
