'use strict';
/**
 * Contexto de cálculo: carrega de uma só vez tudo o que o gerador, o validador,
 * o módulo de domingos, o remanejamento e o simulador precisam para um período.
 */
const D = require('./dates');

const parseJson = (s, fb) => { try { return s ? JSON.parse(s) : fb; } catch { return fb; } };

function loadRules(db) {
  const rules = {};
  const meta = {};
  for (const r of db.prepare('SELECT * FROM rules').all()) {
    rules[r.key] = parseJson(r.value, null);
    meta[r.key] = { severity: r.severity, label: r.label, category: r.category };
  }
  return { rules, meta };
}

const REST_KINDS = new Set(['folga', 'folga_feriado', 'compensacao']);
const ABSENCE_KINDS = new Set(['ferias', 'afastamento']);

/**
 * @param {object} db
 * @param {string} start  início do período de interesse (ISO)
 * @param {string} end    fim do período de interesse (ISO)
 * @param {object} [opts]
 * @param {number} [opts.historyDays=56] dias anteriores carregados para histórico
 * @param {number} [opts.futureDays=14]  dias posteriores carregados
 */
function loadContext(db, start, end, opts = {}) {
  const historyDays = opts.historyDays ?? 56;
  const futureDays = opts.futureDays ?? 14;
  const loadStart = D.addDays(start, -historyDays);
  const loadEnd = D.addDays(end, futureDays);
  const { rules, meta: ruleMeta } = loadRules(db);

  const functions = new Map(db.prepare('SELECT * FROM job_functions').all().map((f) => [f.id, f]));
  const coverage = new Map(); // fnId -> Set(fnIds que pode cobrir)
  for (const f of functions.keys()) coverage.set(f, new Set([f]));
  for (const c of db.prepare('SELECT * FROM function_coverage').all()) {
    if (coverage.has(c.function_id)) coverage.get(c.function_id).add(c.covers_function_id);
  }
  const shifts = new Map(db.prepare('SELECT * FROM shifts').all().map((s) => [s.id, s]));
  const scheduleTypes = new Map(db.prepare('SELECT * FROM schedule_types').all().map((s) => [s.id, s]));

  const branches = new Map();
  for (const b of db.prepare('SELECT * FROM branches').all()) {
    branches.set(b.id, { ...b, hours: {}, req: {} });
  }
  for (const h of db.prepare('SELECT * FROM branch_hours').all()) {
    const b = branches.get(h.branch_id);
    if (b) b.hours[h.weekday] = h;
  }
  for (const r of db.prepare('SELECT * FROM branch_requirements WHERE min_qty > 0').all()) {
    const b = branches.get(r.branch_id);
    if (!b) continue;
    (b.req[r.weekday] ||= []).push({ shift_id: r.shift_id, function_id: r.function_id, min_qty: r.min_qty });
  }

  // Feriados
  const holidayRows = db.prepare('SELECT * FROM holidays WHERE date BETWEEN ? AND ?').all(loadStart, loadEnd);
  const holidaysByDate = new Map();
  for (const h of holidayRows) {
    if (!holidaysByDate.has(h.date)) holidaysByDate.set(h.date, []);
    holidaysByDate.get(h.date).push(h);
  }
  function holidayFor(branchId, date) {
    const list = holidaysByDate.get(date);
    if (!list) return null;
    const b = branches.get(branchId);
    return list.find((h) => h.scope === 'nacional' || h.scope === 'estadual'
      || (h.scope === 'municipal' && b && h.city && b.city && h.city.toLowerCase() === b.city.toLowerCase())
      || (h.scope === 'filial' && h.branch_id === branchId)) || null;
  }

  /** Configuração do dia para a filial: aberta?, horário, postos exigidos. */
  function dayInfo(branchId, date) {
    const b = branches.get(branchId);
    if (!b || !b.active) return { open: false, reason: 'inativa', req: [], holiday: null };
    const wd = D.weekday(date);
    const holiday = holidayFor(branchId, date);
    if (holiday && !b.opens_holiday) return { open: false, reason: 'feriado', req: [], holiday };
    if (wd === 0 && !b.opens_sunday) return { open: false, reason: 'domingo', req: [], holiday };
    const key = holiday ? 7 : wd;
    const hours = b.hours[key] || (holiday ? b.hours[0] : null) || b.hours[wd];
    if (hours && hours.closed) return { open: false, reason: 'fechada', req: [], holiday };
    let req = b.req[key];
    if (holiday && (!req || !req.length)) req = b.req[0] || b.req[wd]; // feriado sem configuração: usa domingo
    return { open: true, holiday, hours, req: req || [], weekday: wd, key };
  }

  // Funcionários
  const empRows = db.prepare(`SELECT * FROM employees WHERE status != 'desligado'
      OR (termination_date IS NOT NULL AND termination_date >= ?)`).all(loadStart);
  const employees = new Map();
  for (const e of empRows) {
    employees.set(e.id, {
      ...e,
      fixed_off_weekdays: parseJson(e.fixed_off_weekdays, []),
      unavailable_weekdays: parseJson(e.unavailable_weekdays, []),
      allowed_shift_ids: parseJson(e.allowed_shift_ids, []),
      preferred_shift_ids: parseJson(e.preferred_shift_ids, []),
      extraBranches: new Set(),
      absences: [],
      transfers: [],
    });
  }
  for (const r of db.prepare('SELECT * FROM employee_branches').all()) {
    employees.get(r.employee_id)?.extraBranches.add(r.branch_id);
  }
  for (const a of db.prepare('SELECT * FROM employee_absences WHERE end_date >= ? AND start_date <= ?').all(loadStart, loadEnd)) {
    employees.get(a.employee_id)?.absences.push(a);
  }
  for (const t of db.prepare("SELECT * FROM transfers WHERE status IN ('ativa','concluida') ORDER BY start_date").all()) {
    employees.get(t.employee_id)?.transfers.push(t);
  }

  /** Filial de lotação do funcionário na data (considera transferências). */
  function homeBranchOn(emp, date) {
    let home = emp.branch_id;
    const defs = emp.transfers.filter((t) => t.type === 'definitiva');
    if (defs.length) {
      const past = defs.filter((t) => t.start_date <= date);
      if (past.length) home = past[past.length - 1].to_branch_id;
      else home = defs[0].from_branch_id;
    }
    const temp = emp.transfers.find((t) => t.type === 'temporaria' && (t.status === 'ativa' || t.status === 'concluida')
      && t.start_date <= date && (!t.end_date || t.end_date >= date));
    return temp ? temp.to_branch_id : home;
  }
  /** Filiais onde o funcionário pode trabalhar na data. */
  function eligibleBranches(emp, date) {
    const set = new Set([homeBranchOn(emp, date)]);
    if (emp.can_float) for (const b of emp.extraBranches) set.add(b);
    return set;
  }
  function absenceOn(emp, date) {
    const a = emp.absences.find((x) => x.start_date <= date && x.end_date >= date);
    if (a) return a.type === 'ferias' ? 'ferias' : 'afastamento';
    return null;
  }
  /** Funcionário está empregado e apto na data? (null = apto) */
  function unavailableReason(emp, date) {
    if (emp.admission_date && date < emp.admission_date) return 'pre_admissao';
    if (emp.termination_date && date > emp.termination_date) return 'desligado';
    if (emp.status === 'desligado' && !emp.termination_date) return 'desligado';
    const abs = absenceOn(emp, date);
    if (abs) return abs;
    if (emp.status === 'afastado') return 'afastamento';
    if (emp.status === 'ferias') return 'ferias';
    return null;
  }
  function canCover(empFunctionId, requiredFunctionId, allowSubstitution = true) {
    if (empFunctionId === requiredFunctionId) return true;
    return allowSubstitution && !!coverage.get(empFunctionId)?.has(requiredFunctionId);
  }
  /** Folgas por semana: as do tipo de escala, nunca menos que o repouso mínimo legal (EC 141: 2 dias). */
  function restDays(emp) {
    const st = scheduleTypes.get(emp.schedule_type_id);
    return Math.min(6, Math.max(st?.rest_days ?? 1, rules.min_weekly_rest_days || 0));
  }
  function workDays(emp) {
    const st = scheduleTypes.get(emp.schedule_type_id);
    return Math.max(1, Math.min(st?.work_days || 6, 7 - restDays(emp)));
  }
  /** Limite semanal de jornada normal (minutos) na data (EC 141: 42h; 40h a partir de 16/12/2027). */
  function weeklyLimit(date = start) {
    let lim = rules.max_weekly_minutes || Infinity;
    if (rules.ec141_40h_from_2027 !== false && date >= '2027-12-16') lim = Math.min(lim, 2400);
    return lim;
  }
  /** Minutos diários contratuais do funcionário (jornada semanal limitada ao teto legal, dividida pelos dias de trabalho). */
  function dailyMinutes(emp) {
    const st = scheduleTypes.get(emp.schedule_type_id);
    const weekly = Math.min((emp.weekly_hours || st?.weekly_hours || 44) * 60, weeklyLimit());
    let m = Math.round(weekly / workDays(emp));
    if (rules.max_daily_normal_minutes) m = Math.min(m, rules.max_daily_normal_minutes);
    return m;
  }

  // Escalas existentes
  const assignments = new Map(); // empId -> Map(date -> row)
  for (const a of db.prepare('SELECT * FROM assignments WHERE date BETWEEN ? AND ?').all(loadStart, loadEnd)) {
    if (!assignments.has(a.employee_id)) assignments.set(a.employee_id, new Map());
    assignments.get(a.employee_id).set(a.date, a);
  }

  return {
    db, start, end, loadStart, loadEnd, rules, ruleMeta,
    functions, coverage, shifts, scheduleTypes, branches, employees, assignments,
    holidayFor, dayInfo, homeBranchOn, eligibleBranches, absenceOn, unavailableReason, canCover, dailyMinutes, restDays, workDays, weeklyLimit,
  };
}

/**
 * Problemas de configuração das filiais que impedem a geração de cobrir domingos/feriados
 * ou de garantir cobertura (ex.: loja aberta no domingo sem postos de domingo).
 */
function setupIssues(ctx, branchIds = null) {
  const out = [];
  for (const b of ctx.branches.values()) {
    if (!b.active || (branchIds && !branchIds.includes(b.id))) continue;
    const total = (wd) => (b.req[wd] || []).reduce((s, r) => s + r.min_qty, 0);
    const any = [0, 1, 2, 3, 4, 5, 6, 7].some((wd) => total(wd) > 0);
    const sundayOpen = !!b.opens_sunday && !(b.hours[0] && b.hours[0].closed);
    const base = { branch_id: b.id, branch_code: b.code, branch_name: b.name, link: `/filiais/${b.id}` };
    if (!any) {
      out.push({ ...base, type: 'sem_postos', message: `${b.name}: nenhum posto mínimo cadastrado. A escala segue só a jornada de cada um, sem garantir cobertura, e ninguém é escalado em domingos e feriados.` });
      continue;
    }
    if (sundayOpen && !total(0)) out.push({ ...base, type: 'domingo_sem_postos', message: `${b.name}: abre aos domingos, mas não tem postos cadastrados para domingo. Ninguém será escalado no domingo.` });
    if (!sundayOpen && total(0)) out.push({ ...base, type: 'domingo_fechado', message: `${b.name}: tem postos de domingo cadastrados, mas está marcada como fechada aos domingos (Horário de funcionamento).` });
    if (b.opens_holiday && !total(7) && !total(0)) out.push({ ...base, type: 'feriado_sem_postos', message: `${b.name}: abre em feriados, mas não tem postos para feriado nem para domingo. Ninguém será escalado nos feriados.` });
  }
  return out;
}

module.exports = { setupIssues, loadContext, loadRules, parseJson, REST_KINDS, ABSENCE_KINDS };
