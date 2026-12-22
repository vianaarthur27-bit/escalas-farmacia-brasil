'use strict';
/**
 * SIMULADOR DE DIMENSIONAMENTO E CONTRATAÇÕES
 * ------------------------------------------------------------------
 * Para cada filial × função calcula a necessidade de pessoas a partir dos postos
 * exigidos e compara com o quadro atual.
 *
 * Demanda semanal (D)  = Σ postos exigidos (seg–dom, todos os turnos) = pessoas-dia/semana
 * Domingo (S)          = postos exigidos no domingo
 * Pico (P)             = maior número de postos num mesmo dia
 * Fator de presença φ  = (1 − absenteísmo) × (1 − dias de férias/365)
 * Dias úteis/pessoa (w)= dias de trabalho da escala (6x1 = 6, 5x2 = 5), menos a perda
 *                        média causada pela regra de folga pós-domingo (quando aplicável)
 *
 * Necessidade da loja (N) = máx( D / w̄ ;  S / c ;  P ) × (1 + margem)
 *   onde c = fração máxima de domingos que uma pessoa pode trabalhar
 *        = mín( k/(k+1) [domingos consecutivos],  máx. domingos no mês / 4,345 )
 * FTE com ausências      = N / φ
 * Reserva técnica (rede) = Σ (FTE − N) por função → folguistas/volantes que cobrem
 *                          férias e ausências de várias lojas.
 *
 * Quadro disponível = ativos + em férias (afastados não contam) + contratações simuladas.
 * Déficits podem ser resolvidos por remanejamento de funcionários compartilhados
 * de filiais com excedente; o restante vira recomendação de contratação. Excedentes
 * que sobram abatem a reserva técnica.
 */
const { loadRules } = require('../lib/context');
const D = require('../lib/dates');

function loadBase(db) {
  const functions = db.prepare('SELECT * FROM job_functions WHERE active = 1 ORDER BY sort_order, name').all();
  const shifts = new Map(db.prepare('SELECT * FROM shifts').all().map((s) => [s.id, s]));
  const types = db.prepare('SELECT * FROM schedule_types').all();
  const branches = db.prepare('SELECT * FROM branches WHERE active = 1 ORDER BY code').all();
  const reqs = db.prepare('SELECT * FROM branch_requirements WHERE min_qty > 0').all();
  const today = D.fmt(new Date());
  const employees = db.prepare(`SELECT e.*, st.work_days, st.code AS type_code FROM employees e
    JOIN schedule_types st ON st.id = e.schedule_type_id WHERE e.status != 'desligado'`).all();
  const extra = db.prepare('SELECT * FROM employee_branches').all();
  const absentNow = new Set(db.prepare("SELECT employee_id FROM employee_absences WHERE type IN ('afastamento','licenca') AND start_date <= ? AND end_date >= ?")
    .all(today, today).map((r) => r.employee_id));
  return { functions, shifts, types, branches, reqs, employees, extra, absentNow };
}

function compute(base, rules, params = {}) {
  const absRate = (params.absenceRate ?? rules.sim_absence_rate_percent ?? 3) / 100;
  const vacDays = rules.sim_vacation_days_year ?? 30;
  const margin = (params.safetyMargin ?? rules.sim_safety_margin_percent ?? 0) / 100;
  const phi = (1 - absRate) * (1 - vacDays / 365);
  const k = rules.max_consecutive_sundays || 2;
  const maxMonth = rules.max_sundays_month || 4;
  const sundayCap = Math.min(k / (k + 1), maxMonth / 4.345, 1);
  const demandFactor = 1 + (params.demandChangePercent || 0) / 100;
  const closedSundays = new Set((params.closeSundays || []).map(Number));
  const branchFilter = params.branchIds?.length ? new Set(params.branchIds.map(Number)) : null;
  const typeByCode = Object.fromEntries(base.types.map((t) => [t.code, t]));
  const typeById = Object.fromEntries(base.types.map((t) => [t.id, t]));
  const compAfterLoss = rules.sunday_comp_enabled !== false && (rules.sunday_comp_after_days ?? 6) < 7;

  // EC 141/2026: repouso semanal mínimo limita os dias de trabalho por semana
  const capWD = (w) => Math.max(1, Math.min(w || 6, 7 - (rules.min_weekly_rest_days || 0)));
  // Quadro (com conversão de escala e contratações simuladas)
  const staff = base.employees.map((e) => {
    let workDays = e.work_days, typeCode = e.type_code;
    const ch = params.scheduleChange;
    if (ch && ch.to && (!ch.from || ch.from === e.type_code) && (!ch.functionIds?.length || ch.functionIds.includes(e.function_id))
      && (!ch.branchIds?.length || ch.branchIds.includes(e.branch_id))) {
      const t = typeByCode[ch.to];
      if (t) { workDays = t.work_days; typeCode = t.code; }
    }
    const unavailable = e.status === 'afastado' || base.absentNow.has(e.id);
    return { id: e.id, name: e.name, branch_id: e.branch_id, function_id: e.function_id, workDays: capWD(workDays), typeCode, can_float: !!e.can_float, unavailable, virtual: false };
  });
  for (const h of params.hires || []) {
    const t = typeById[h.schedule_type_id] || typeByCode['6x1'] || base.types[0];
    for (let i = 0; i < (Number(h.qty) || 0); i++) {
      staff.push({ id: `novo-${h.branch_id}-${h.function_id}-${i}`, name: 'Nova contratação', branch_id: Number(h.branch_id), function_id: Number(h.function_id),
        workDays: capWD(t.work_days), typeCode: t.code, can_float: !!h.can_float, unavailable: false, virtual: true });
    }
  }
  const eligibility = new Map();
  for (const x of base.extra) {
    if (!eligibility.has(x.employee_id)) eligibility.set(x.employee_id, new Set());
    eligibility.get(x.employee_id).add(x.branch_id);
  }

  const rows = [];
  for (const b of base.branches) {
    if (branchFilter && !branchFilter.has(b.id)) continue;
    const sundayOpen = b.opens_sunday && !closedSundays.has(b.id);
    for (const f of base.functions) {
      const r = base.reqs.filter((x) => x.branch_id === b.id && x.function_id === f.id && x.weekday <= 6 && (x.weekday !== 0 || sundayOpen));
      const perDay = Array(7).fill(0);
      let demandMinutes = 0;
      for (const x of r) {
        const q = x.min_qty * demandFactor;
        perDay[x.weekday] += q;
        const sh = base.shifts.get(x.shift_id);
        demandMinutes += q * Math.max(0, D.spanMinutes(sh.start_time, sh.end_time) - sh.break_minutes);
      }
      const team = staff.filter((s) => s.branch_id === b.id && s.function_id === f.id);
      const available = team.filter((s) => !s.unavailable);
      const weekly = perDay.reduce((s, x) => s + x, 0);
      if (!weekly && !team.length) continue;
      const S = perDay[0];
      const peak = Math.max(...perDay);
      const avgWork = available.length ? available.reduce((s, x) => s + x.workDays, 0) / available.length
        : capWD(typeByCode['6x1']?.work_days || 6);
      // perda média por folga pós-domingo (6x1 que alterna domingos trabalhados/folgados)
      const nGuess = Math.max(available.length, 1);
      const sFrac = S ? Math.min(1, S / nGuess) : 0;
      const loss = compAfterLoss && avgWork >= 6 && S ? Math.min(sFrac, 1 - sFrac) : 0;
      const effWork = Math.max(1, avgWork - loss);
      const needDays = weekly / effWork;
      const needSunday = S ? S / sundayCap : 0;
      const needPeak = peak;
      const nominal = Math.max(needDays, needSunday, needPeak) * (1 + margin);
      const fte = nominal / phi;
      const required = weekly ? Math.ceil(nominal - 0.05) : 0;
      const capacityDays = available.reduce((s, x) => s + x.workDays, 0) * phi - loss * available.length;
      rows.push({
        branch_id: b.id, branch_code: b.code, branch_name: b.name, function_id: f.id, function_name: f.name,
        demand: { weekly: round(weekly), sunday: round(S), peak: round(peak), hours: round(demandMinutes / 60), perDay: perDay.map(round) },
        drivers: { byDays: round(needDays), bySunday: round(needSunday), byPeak: round(needPeak) },
        binding: needSunday >= needDays && needSunday >= needPeak ? 'domingo' : needPeak >= needDays ? 'pico' : 'semana',
        nominal: round(nominal), fte: round(fte), reserve: weekly ? round(fte - nominal) : 0, required,
        current: team.length, available: available.length, unavailable: team.length - available.length,
        floaters: available.filter((s) => s.can_float && !s.virtual).map((s) => s.id),
        balance: available.length - required,
        weeklyCoverage: weekly ? Math.round((capacityDays / weekly) * 1000) / 10 : null,
      });
    }
  }

  // Remanejamentos possíveis: excedentes compartilhados → déficits em filiais autorizadas
  const moves = [];
  const surplusPool = [];
  for (const r of rows) {
    if (r.balance > 0) {
      const n = Math.min(r.balance, r.floaters.length);
      for (let i = 0; i < n; i++) surplusPool.push({ employee_id: r.floaters[i], branch_id: r.branch_id, function_id: r.function_id, used: false });
    }
  }
  for (const r of rows.filter((x) => x.balance < 0).sort((a, b) => a.balance - b.balance)) {
    let missing = -r.balance;
    r.coveredByReallocation = 0;
    for (const p of surplusPool) {
      if (!missing) break;
      if (p.used || p.function_id !== r.function_id) continue;
      if (!eligibility.get(p.employee_id)?.has(r.branch_id)) continue;
      p.used = true; missing--; r.coveredByReallocation++;
      const emp = staff.find((s) => s.id === p.employee_id);
      moves.push({ employee_id: p.employee_id, name: emp?.name, function_id: r.function_id, from_branch_id: p.branch_id, to_branch_id: r.branch_id });
    }
  }
  for (const r of rows) {
    r.coveredByReallocation ||= 0;
    r.hires = Math.max(0, -r.balance - r.coveredByReallocation);
    r.status = r.balance < 0 ? 'deficit' : r.balance > 0 ? 'excedente' : 'equilibrado';
    delete r.floaters;
  }
  // Reserva técnica por função (cobertura de férias e ausências na rede)
  const usedSurplus = new Map();
  for (const p of surplusPool) if (p.used) usedSurplus.set(p.function_id, (usedSurplus.get(p.function_id) || 0) + 1);
  const reserve = base.functions.map((f) => {
    const rs = rows.filter((r) => r.function_id === f.id);
    const need = rs.reduce((s, r) => s + r.reserve, 0);
    const recommended = need > 0 ? Math.ceil(need - 0.1) : 0;
    const spareSurplus = rs.reduce((s, r) => s + Math.max(0, r.balance), 0) - (usedSurplus.get(f.id) || 0);
    return { function_id: f.id, name: f.name, fraction: round(need), recommended, spareSurplus, hires: Math.max(0, recommended - spareSurplus) };
  }).filter((x) => x.recommended || x.spareSurplus);
  const sum = (arr, fn) => arr.reduce((s, x) => s + fn(x), 0);
  const byBranch = base.branches.filter((b) => !branchFilter || branchFilter.has(b.id)).map((b) => {
    const rs = rows.filter((r) => r.branch_id === b.id);
    return {
      branch_id: b.id, code: b.code, name: b.name, opens_sunday: !!b.opens_sunday && !closedSundays.has(b.id),
      required: sum(rs, (r) => r.required), current: sum(rs, (r) => r.current), available: sum(rs, (r) => r.available),
      deficit: sum(rs, (r) => Math.max(0, -r.balance)), surplus: sum(rs, (r) => Math.max(0, r.balance)),
      hires: sum(rs, (r) => r.hires), reallocation: sum(rs, (r) => r.coveredByReallocation), fte: round(sum(rs, (r) => r.fte)),
    };
  }).map((b) => ({ ...b, balance: b.available - b.required, status: b.available - b.required < 0 ? 'deficit' : b.available - b.required > 0 ? 'excedente' : 'equilibrado' }));
  const byFunction = base.functions.map((f) => {
    const rs = rows.filter((r) => r.function_id === f.id);
    return { function_id: f.id, name: f.name, required: sum(rs, (r) => r.required), current: sum(rs, (r) => r.current),
      available: sum(rs, (r) => r.available), deficit: sum(rs, (r) => Math.max(0, -r.balance)), surplus: sum(rs, (r) => Math.max(0, r.balance)),
      hires: sum(rs, (r) => r.hires), reserve: reserve.find((x) => x.function_id === f.id)?.recommended || 0,
      reserveHires: reserve.find((x) => x.function_id === f.id)?.hires || 0 };
  }).filter((f) => f.required || f.current);
  const totals = {
    required: sum(rows, (r) => r.required), current: sum(rows, (r) => r.current), available: sum(rows, (r) => r.available),
    deficit: sum(rows, (r) => Math.max(0, -r.balance)), surplus: sum(rows, (r) => Math.max(0, r.balance)),
    hires: sum(rows, (r) => r.hires), reallocations: moves.length, fte: round(sum(rows, (r) => r.fte)),
    reserve: sum(reserve, (x) => x.recommended), reserveHires: sum(reserve, (x) => x.hires),
    totalHires: sum(rows, (r) => r.hires) + sum(reserve, (x) => x.hires),
    weeklyDemand: round(sum(rows, (r) => r.demand.weekly)), sundayDemand: round(sum(rows, (r) => r.demand.sunday)),
  };
  return { params: { ...params, phi: round(phi, 3), sundayCap: round(sundayCap, 3), absRate, vacDays, margin }, rows, byBranch, byFunction, reserve, moves, totals };
}

function round(x, d = 2) { const p = 10 ** d; return Math.round(x * p) / p; }

/** Calcula cenário base e (opcionalmente) cenário alternativo, com as diferenças. */
function simulate(db, params = {}) {
  const base = loadBase(db);
  const { rules } = loadRules(db);
  const baseline = compute(base, rules, { branchIds: params.branchIds, absenceRate: params.absenceRate, safetyMargin: params.safetyMargin });
  const hasScenario = params.scheduleChange?.to || params.closeSundays?.length || params.hires?.length || params.demandChangePercent;
  if (!hasScenario) return { baseline };
  const scenario = compute(base, rules, params);
  const diff = {
    required: scenario.totals.required - baseline.totals.required,
    hires: scenario.totals.hires - baseline.totals.hires,
    totalHires: scenario.totals.totalHires - baseline.totals.totalHires,
    deficit: scenario.totals.deficit - baseline.totals.deficit,
    surplus: scenario.totals.surplus - baseline.totals.surplus,
    byBranch: scenario.byBranch.map((b) => {
      const o = baseline.byBranch.find((x) => x.branch_id === b.branch_id) || {};
      return { branch_id: b.branch_id, name: b.name, required: b.required - (o.required || 0), hires: b.hires - (o.hires || 0), balance: b.balance - (o.balance || 0) };
    }),
  };
  return { baseline, scenario, diff };
}

module.exports = { simulate };
