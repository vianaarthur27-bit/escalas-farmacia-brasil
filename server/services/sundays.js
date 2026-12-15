'use strict';
/**
 * GESTÃO DOMINICAL
 * Visão de cobertura dos domingos (e feriados) por loja, rodízio por funcionário,
 * histórico, funcionários remanejáveis e simulação de fechamento de lojas.
 */
const D = require('../lib/dates');
const { loadContext, loadRules } = require('../lib/context');

function sundayOverview(db, { year, month, closedBranchIds = [], branchIds = null }) {
  const { start, end } = D.monthBounds(year, month);
  const { rules: r0 } = loadRules(db);
  const histWeeks = r0.sunday_history_weeks || 26;
  const ctx = loadContext(db, start, end, { historyDays: histWeeks * 7, futureDays: 7 });
  const { rules } = ctx;
  const sundays = D.range(start, end).filter((d) => D.weekday(d) === 0);
  const visible = branchIds ? new Set(branchIds) : null;
  const branches = [...ctx.branches.values()].filter((b) => b.active && (!visible || visible.has(b.id)))
    .sort((a, b) => a.code.localeCompare(b.code));
  const fnName = (id) => ctx.functions.get(id)?.name;
  const get = (empId, d) => ctx.assignments.get(empId)?.get(d);

  // ---------------------------------------------------------------- cobertura por domingo/loja
  const coverage = sundays.map((d) => {
    const rows = branches.map((b) => {
      const info = ctx.dayInfo(b.id, d);
      const reqByFn = {};
      for (const r of info.req) reqByFn[r.function_id] = (reqByFn[r.function_id] || 0) + r.min_qty;
      const staff = [];
      for (const [empId, m] of ctx.assignments) {
        const a = m.get(d);
        if (a && a.kind === 'trabalho' && a.branch_id === b.id) {
          const e = ctx.employees.get(empId);
          staff.push({ employee_id: empId, name: e?.name, function_id: a.function_id || e?.function_id, shift_id: a.shift_id,
            start_time: a.start_time, end_time: a.end_time, from_branch_id: e && ctx.homeBranchOn(e, d) !== b.id ? ctx.homeBranchOn(e, d) : null });
        }
      }
      const byFn = {};
      for (const s of staff) byFn[s.function_id] = (byFn[s.function_id] || 0) + 1;
      const functions = Object.keys({ ...reqByFn, ...byFn }).map(Number).map((f) => ({
        function_id: f, name: fnName(f), required: reqByFn[f] || 0, scheduled: byFn[f] || 0,
      }));
      const required = Object.values(reqByFn).reduce((s, x) => s + x, 0);
      const covered = functions.reduce((s, f) => s + Math.min(f.required, f.scheduled), 0);
      return {
        branch_id: b.id, code: b.code, name: b.name, open: info.open, holiday: info.holiday?.name || null,
        required, scheduled: staff.length, covered, deficit: required - covered,
        status: !info.open ? 'fechada' : required === 0 ? 'sem_postos' : covered < required ? 'deficit' : staff.length > required ? 'excedente' : 'ok',
        functions, staff,
      };
    });
    return { date: d, branches: rows };
  });

  // ---------------------------------------------------------------- rodízio por funcionário
  const histStart = D.addDays(start, -histWeeks * 7);
  const pastSundays = [];
  for (let s = D.addDays(D.weekStart(histStart), 6); s < start; s = D.addDays(s, 7)) pastSundays.push(s);
  const emps = [...ctx.employees.values()].filter((e) => {
    const home = ctx.homeBranchOn(e, start);
    const hb = ctx.branches.get(home);
    if (visible && !visible.has(home)) return false;
    return hb && (hb.opens_sunday || e.can_float) && !['desligado'].includes(e.status);
  });
  const rotation = emps.map((e) => {
    const cells = sundays.map((d) => {
      const a = get(e.id, d);
      const un = ctx.unavailableReason(e, d);
      if (!a) return { date: d, status: un || 'sem_escala' };
      return { date: d, status: a.kind, branch_id: a.branch_id, shift_id: a.shift_id, away: a.kind === 'trabalho' && a.branch_id !== ctx.homeBranchOn(e, d) };
    });
    const history = pastSundays.filter((s) => get(e.id, s)?.kind === 'trabalho').length;
    let consec = 0;
    for (let s = D.addDays(sundays[0] || start, -7); s >= ctx.loadStart; s = D.addDays(s, -7)) {
      if (get(e.id, s)?.kind === 'trabalho') consec++; else break;
    }
    const monthWorked = cells.filter((c) => c.status === 'trabalho').length;
    const max = e.max_sundays_month ?? rules.max_sundays_month;
    const lastWorked = [...pastSundays, ...sundays].reverse().find((s) => get(e.id, s)?.kind === 'trabalho') || null;
    return {
      employee_id: e.id, name: e.name, registration: e.registration, branch_id: ctx.homeBranchOn(e, start),
      function_id: e.function_id, can_float: !!e.can_float, avoid_sundays: !!e.avoid_sundays,
      cells, monthWorked, history, historyWeeks: histWeeks, consecutiveBefore: consec, lastWorked,
      overLimit: max ? monthWorked > max : false, maxMonth: max,
      historyRate: pastSundays.length ? Math.round((history / pastSundays.length) * 100) : 0,
    };
  }).sort((a, b) => a.branch_id - b.branch_id || a.function_id - b.function_id || a.name.localeCompare(b.name));

  // ---------------------------------------------------------------- remanejáveis por domingo
  const consecutiveBefore = (e, d) => {
    let n = 0;
    for (let s = D.addDays(d, -7); s >= ctx.loadStart; s = D.addDays(s, -7)) { if (get(e.id, s)?.kind === 'trabalho') n++; else break; }
    return n;
  };
  const movable = sundays.map((d) => {
    const list = [...ctx.employees.values()].filter((e) => e.can_float && !ctx.unavailableReason(e, d))
      .filter((e) => get(e.id, d)?.kind !== 'trabalho')
      .filter((e) => !rules.max_consecutive_sundays || consecutiveBefore(e, d) < rules.max_consecutive_sundays)
      .map((e) => ({ employee_id: e.id, name: e.name, function_id: e.function_id, home_branch_id: ctx.homeBranchOn(e, d),
        eligible: [...ctx.eligibleBranches(e, d)], current: get(e.id, d)?.kind || null }));
    // excedentes: escalados além do necessário em lojas com sobra
    const surplus = [];
    for (const row of coverage.find((c) => c.date === d).branches) {
      for (const f of row.functions) {
        if (f.scheduled > f.required) {
          const extra = row.staff.filter((s) => s.function_id === f.function_id).slice(f.required);
          for (const s of extra) {
            const e = ctx.employees.get(s.employee_id);
            if (e?.can_float) surplus.push({ employee_id: e.id, name: e.name, function_id: e.function_id, at_branch_id: row.branch_id, eligible: [...ctx.eligibleBranches(e, d)] });
          }
        }
      }
    }
    return { date: d, available: list, surplus };
  });

  // ---------------------------------------------------------------- simulação de fechamento
  let simulation = null;
  if (closedBranchIds.length) {
    const closed = new Set(closedBranchIds.map(Number));
    simulation = sundays.map((d) => {
      const cov = coverage.find((c) => c.date === d);
      const pool = []; // liberados das lojas fechadas + remanejáveis
      for (const row of cov.branches.filter((r) => closed.has(r.branch_id))) {
        for (const s of row.staff) pool.push({ ...s, origin: 'liberado', origin_branch_id: row.branch_id });
      }
      for (const m of movable.find((x) => x.date === d).available) pool.push({ ...m, origin: 'folguista', origin_branch_id: m.home_branch_id });
      const used = new Set();
      const branchesAfter = cov.branches.filter((r) => !closed.has(r.branch_id)).map((r) => {
        const fns = r.functions.map((f) => {
          let scheduled = f.scheduled;
          const reinforcements = [];
          while (scheduled < f.required) {
            const cand = pool.find((p) => !used.has(p.employee_id) && p.function_id === f.function_id
              && ctx.eligibleBranches(ctx.employees.get(p.employee_id), d).has(r.branch_id));
            if (!cand) break;
            used.add(cand.employee_id);
            reinforcements.push({ employee_id: cand.employee_id, name: cand.name, origin: cand.origin, origin_branch_id: cand.origin_branch_id });
            scheduled++;
          }
          return { ...f, scheduledAfter: scheduled, reinforcements };
        });
        const coveredAfter = fns.reduce((s, f) => s + Math.min(f.required, f.scheduledAfter), 0);
        return { branch_id: r.branch_id, name: r.name, required: r.required, coveredBefore: r.covered, coveredAfter,
          deficitBefore: r.deficit, deficitAfter: r.required - coveredAfter, functions: fns };
      });
      const freed = cov.branches.filter((r) => closed.has(r.branch_id));
      const freedStaff = freed.reduce((s, r) => s + r.scheduled, 0);
      return {
        date: d, closed: freed.map((r) => ({ branch_id: r.branch_id, name: r.name, staff: r.scheduled, required: r.required })),
        freedStaff, reallocated: [...used].filter((id) => pool.find((p) => p.employee_id === id && p.origin === 'liberado')).length,
        dispensed: freedStaff - [...used].filter((id) => pool.find((p) => p.employee_id === id && p.origin === 'liberado')).length,
        branches: branchesAfter,
        totalDeficitBefore: branchesAfter.reduce((s, b) => s + b.deficitBefore, 0),
        totalDeficitAfter: branchesAfter.reduce((s, b) => s + b.deficitAfter, 0),
      };
    });
  }

  const totals = {
    sundays: sundays.length,
    openBranches: branches.filter((b) => b.opens_sunday).length,
    required: coverage.reduce((s, c) => s + c.branches.reduce((x, b) => x + b.required, 0), 0),
    covered: coverage.reduce((s, c) => s + c.branches.reduce((x, b) => x + b.covered, 0), 0),
    deficitCells: coverage.reduce((s, c) => s + c.branches.filter((b) => b.status === 'deficit').length, 0),
    overLimit: rotation.filter((r) => r.overLimit).length,
  };
  return { year, month, sundays, coverage, rotation, movable, simulation, totals };
}

/** Histórico de domingos de um funcionário (últimas N semanas). */
function employeeSundayHistory(db, employeeId, weeks = 52) {
  const today = D.fmt(new Date());
  const from = D.addDays(today, -weeks * 7);
  const rows = db.prepare(`SELECT a.date, a.kind, a.branch_id, b.name branch_name, a.shift_id FROM assignments a
    LEFT JOIN branches b ON b.id = a.branch_id WHERE a.employee_id = ? AND a.date >= ? AND strftime('%w', a.date) = '0' ORDER BY a.date`)
    .all(employeeId, from);
  return rows;
}

module.exports = { sundayOverview, employeeSundayHistory };
