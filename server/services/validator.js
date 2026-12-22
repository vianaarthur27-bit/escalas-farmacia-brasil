'use strict';
/**
 * Validador de escalas. Verifica todas as regras configuráveis de jornada,
 * intervalos, folgas, domingos, feriados e cobertura de postos.
 * É puro: recebe o contexto (com o mapa de escalas, que pode conter alterações
 * propostas ainda não gravadas) e devolve a lista de ocorrências.
 */
const D = require('../lib/dates');
const { REST_KINDS, ABSENCE_KINDS } = require('../lib/context');
const { storeWindow } = require('../lib/times');

const fmtH = (min) => `${Math.floor(min / 60)}h${String(Math.abs(min % 60)).padStart(2, '0')}`;
const fmtDate = (iso) => iso.split('-').reverse().join('/');

/** Início/fim absolutos (minutos desde a meia-noite do próprio dia) incluindo extras. */
function absTimes(a) {
  const s = D.toMinutes(a.start_time);
  const span = D.spanMinutes(a.start_time, a.end_time);
  return { start: s, end: s + span + (a.extra_minutes || 0) };
}

function validate(ctx, { start, end, employeeIds = null, branchIds = null, coverage = true }) {
  const { rules, ruleMeta } = ctx;
  const issues = [];
  const sev = (key) => ruleMeta[key]?.severity || 'alerta';
  const enabled = (key) => rules[key] !== false && rules[key] !== null && rules[key] !== undefined && rules[key] !== 0;
  const get = (empId, date) => ctx.assignments.get(empId)?.get(date);
  const isRest = (a) => a && (REST_KINDS.has(a.kind) || ABSENCE_KINDS.has(a.kind));
  const branchName = (id) => ctx.branches.get(id)?.name || '';
  const branchSet = branchIds ? new Set(branchIds.map(Number)) : null;
  const days = D.range(start, end);

  const push = (o) => {
    const emp = o.employee_id ? ctx.employees.get(o.employee_id) : null;
    issues.push({
      severity: o.severity || 'alerta', code: o.code, rule: o.rule || null, date: o.date || null,
      employee_id: o.employee_id || null, employee_name: emp?.name || null,
      branch_id: o.branch_id || null, branch_name: o.branch_id ? branchName(o.branch_id) : null,
      message: o.message, deficit: o.deficit, function_id: o.function_id, shift_id: o.shift_id,
    });
  };

  // ------------------------------------------------ escopo de funcionários
  let emps = [...ctx.employees.values()];
  if (employeeIds) {
    const s = new Set(employeeIds.map(Number));
    emps = emps.filter((e) => s.has(e.id));
  } else if (branchSet) {
    emps = emps.filter((e) => days.some((d) => branchSet.has(ctx.homeBranchOn(e, d))
      || branchSet.has(get(e.id, d)?.branch_id)));
  }

  const maxConsec = rules.max_consecutive_work_days;
  const minRest = (rules.min_interjourney_rest_hours || 0) * 60;

  for (const e of emps) {
    const extrasByMonth = {};
    const sundaysByMonth = {};

    for (const d of days) {
      const a = get(e.id, d);
      if (!a) continue;
      const base = { employee_id: e.id, date: d, branch_id: a.branch_id || ctx.homeBranchOn(e, d) };
      if (a.kind !== 'trabalho') continue;

      // Vínculo e ausências
      const un = ctx.unavailableReason(e, d);
      if (un === 'desligado' || un === 'pre_admissao') {
        push({ ...base, severity: 'bloqueio', code: 'vinculo', message: `Escalado fora do período de vínculo (${un === 'desligado' ? 'desligado' : 'antes da admissão'}).` });
      } else if (ctx.absenceOn(e, d)) {
        push({ ...base, severity: 'bloqueio', code: 'ausencia', message: `Escalado durante ${ctx.absenceOn(e, d) === 'ferias' ? 'férias' : 'afastamento'} registrado.` });
      }
      if (!a.start_time || !a.end_time) {
        push({ ...base, severity: 'alerta', code: 'horario', message: 'Dia de trabalho sem horário definido.' });
        continue;
      }
      const span = D.spanMinutes(a.start_time, a.end_time);
      const net = span - (a.break_minutes || 0);
      const total = net + (a.extra_minutes || 0);

      // Jornada diária e extras
      if (enabled('max_daily_minutes') && total > rules.max_daily_minutes) {
        push({ ...base, severity: sev('max_daily_minutes'), code: 'jornada_diaria', rule: 'max_daily_minutes',
          message: `Jornada de ${fmtH(total)} excede o máximo diário de ${fmtH(rules.max_daily_minutes)}.` });
      }
      if (enabled('max_daily_normal_minutes') && net > rules.max_daily_normal_minutes) {
        push({ ...base, severity: sev('max_daily_normal_minutes'), code: 'jornada_diaria_normal', rule: 'max_daily_normal_minutes',
          message: `Jornada normal de ${fmtH(net)} acima de ${fmtH(rules.max_daily_normal_minutes)} por dia (CF art. 7º, XIII).` });
      }
      if (enabled('max_overtime_daily_minutes') && (a.extra_minutes || 0) > rules.max_overtime_daily_minutes) {
        push({ ...base, severity: sev('max_overtime_daily_minutes'), code: 'extra_diaria', rule: 'max_overtime_daily_minutes',
          message: `Horas extras de ${fmtH(a.extra_minutes)} acima do limite diário (${fmtH(rules.max_overtime_daily_minutes)}).` });
      }
      const mk = d.slice(0, 7);
      extrasByMonth[mk] = (extrasByMonth[mk] || 0) + (a.extra_minutes || 0);

      // Intervalo intrajornada
      if (net + (a.extra_minutes || 0) > 360 && enabled('min_break_over_6h') && (a.break_minutes || 0) < rules.min_break_over_6h) {
        push({ ...base, severity: sev('min_break_over_6h'), code: 'intervalo', rule: 'min_break_over_6h',
          message: `Intervalo de ${a.break_minutes || 0} min inferior ao mínimo de ${rules.min_break_over_6h} min para jornada acima de 6h.` });
      } else if (net > 240 && net <= 360 && enabled('min_break_4_6h') && (a.break_minutes || 0) < rules.min_break_4_6h) {
        push({ ...base, severity: sev('min_break_4_6h'), code: 'intervalo', rule: 'min_break_4_6h',
          message: `Intervalo de ${a.break_minutes || 0} min inferior a ${rules.min_break_4_6h} min (jornada de 4h a 6h).` });
      }
      if (enabled('max_break_minutes') && (a.break_minutes || 0) > rules.max_break_minutes) {
        push({ ...base, severity: sev('max_break_minutes'), code: 'intervalo_max', rule: 'max_break_minutes',
          message: `Intervalo de ${a.break_minutes} min acima do máximo de ${rules.max_break_minutes} min.` });
      }

      // Descanso entre jornadas (dia anterior)
      const prev = get(e.id, D.addDays(d, -1));
      if (minRest && prev && prev.kind === 'trabalho' && prev.start_time && prev.end_time) {
        const rest = 1440 + D.toMinutes(a.start_time) - absTimes(prev).end;
        if (rest < minRest) {
          push({ ...base, severity: sev('min_interjourney_rest_hours'), code: 'interjornada', rule: 'min_interjourney_rest_hours',
            message: `Descanso entre jornadas de ${fmtH(rest)} (mínimo ${rules.min_interjourney_rest_hours}h).` });
        }
      }

      // Filial / função / restrições
      if (a.branch_id && !ctx.eligibleBranches(e, d).has(a.branch_id)) {
        push({ ...base, severity: 'alerta', code: 'filial', message: `Alocado em ${branchName(a.branch_id)}, filial não autorizada no cadastro.` });
      }
      if (a.branch_id) {
        const info = ctx.dayInfo(a.branch_id, d);
        if (!info.open) push({ ...base, severity: 'alerta', code: 'filial_fechada', message: `${branchName(a.branch_id)} está fechada neste dia (${info.reason}).` });
        const win = info.open && enabled('check_store_hours') ? storeWindow(ctx, a.branch_id, d) : null;
        if (win) {
          const t = absTimes(a);
          if (t.start < win.open || t.end > win.close) {
            push({ ...base, severity: sev('check_store_hours'), code: 'fora_horario_loja', rule: 'check_store_hours',
              message: `Horário ${a.start_time}–${D.fromMinutes(t.end)} fora do funcionamento da loja (${D.fromMinutes(win.open)}–${D.fromMinutes(win.close)}).` });
          }
        }
      }
      if (a.function_id && !ctx.canCover(e.function_id, a.function_id, true)) {
        push({ ...base, severity: 'alerta', code: 'funcao', message: `Exercendo função "${ctx.functions.get(a.function_id)?.name}" incompatível com o cargo.` });
      }
      if (e.unavailable_weekdays.includes(D.weekday(d))) {
        push({ ...base, severity: 'alerta', code: 'restricao', message: `Restrição individual: não trabalha às ${D.WEEKDAY_NAMES[D.weekday(d)].toLowerCase()}s.` });
      }
      if (e.allowed_shift_ids.length && a.shift_id && !e.allowed_shift_ids.includes(a.shift_id)) {
        push({ ...base, severity: 'alerta', code: 'restricao_turno', message: `Turno "${ctx.shifts.get(a.shift_id)?.name}" fora dos turnos permitidos ao funcionário.` });
      }

      // Domingos
      if (D.weekday(d) === 0) {
        sundaysByMonth[mk] = (sundaysByMonth[mk] || 0) + 1;
        if (enabled('max_consecutive_sundays')) {
          let n = 1;
          for (let s = D.addDays(d, -7); s >= ctx.loadStart; s = D.addDays(s, -7)) {
            if (get(e.id, s)?.kind === 'trabalho') n++; else break;
          }
          if (n > rules.max_consecutive_sundays) {
            push({ ...base, severity: sev('max_consecutive_sundays'), code: 'domingos_seguidos', rule: 'max_consecutive_sundays',
              message: `${n}º domingo trabalhado consecutivo (máximo ${rules.max_consecutive_sundays}).` });
          }
        }
        if (enabled('sunday_comp_enabled')) {
          const checkWindow = (from, to, label) => {
            const win = D.range(from, to);
            const decided = win.every((x) => get(e.id, x) || x < ctx.loadStart);
            const ok = win.some((x) => isRest(get(e.id, x)));
            if (!ok && decided) {
              push({ ...base, severity: sev('sunday_comp_enabled'), code: 'domingo_compensacao', rule: 'sunday_comp_enabled',
                message: `Domingo trabalhado sem folga ${label} (${fmtDate(from)} a ${fmtDate(to)}).` });
            }
          };
          const B = rules.sunday_comp_before_days || 0;
          const A = rules.sunday_comp_after_days || 0;
          if (B > 0) checkWindow(D.addDays(d, -B), D.addDays(d, -1), 'anterior');
          if (A > 0 && D.addDays(d, A) <= ctx.loadEnd) checkWindow(D.addDays(d, 1), D.addDays(d, A), 'posterior');
        }
      }

      // Feriado trabalhado → folga compensatória
      const hol = a.branch_id ? ctx.holidayFor(a.branch_id, d) : null;
      if (hol && enabled('holiday_comp_enabled')) {
        const W = rules.holiday_comp_window_days || 30;
        const to = D.addDays(d, W);
        const win = D.range(D.addDays(d, 1), to <= ctx.loadEnd ? to : ctx.loadEnd);
        const has = win.some((x) => get(e.id, x)?.kind === 'compensacao');
        if (!has && to <= ctx.loadEnd && win.every((x) => get(e.id, x))) {
          push({ ...base, severity: sev('holiday_comp_enabled'), code: 'feriado_compensacao', rule: 'holiday_comp_enabled',
            message: `Feriado (${hol.name}) trabalhado sem folga compensatória em até ${W} dias.` });
        } else if (!has) {
          push({ ...base, severity: 'info', code: 'feriado_compensacao_pendente',
            message: `Feriado (${hol.name}) trabalhado: folga compensatória ainda não programada.` });
        }
      }
    }

    // Dias consecutivos
    if (enabled('max_consecutive_work_days')) {
      let run = 0;
      for (let d = D.addDays(start, -14); d <= end; d = D.addDays(d, 1)) {
        const a = get(e.id, d);
        run = a?.kind === 'trabalho' ? run + 1 : 0;
        if (run === maxConsec + 1 && d >= start) {
          push({ employee_id: e.id, date: d, branch_id: a.branch_id, severity: sev('max_consecutive_work_days'), code: 'dias_consecutivos',
            rule: 'max_consecutive_work_days', message: `${run} dias consecutivos de trabalho (máximo ${maxConsec}).` });
        }
      }
    }

    // Folgas consecutivas
    if (enabled('max_consecutive_rest_days')) {
      let run = 0;
      for (let d = D.addDays(start, -7); d <= end; d = D.addDays(d, 1)) {
        const a = get(e.id, d);
        run = a && REST_KINDS.has(a.kind) ? run + 1 : 0;
        if (run === rules.max_consecutive_rest_days + 1 && d >= start) {
          push({ employee_id: e.id, date: d, branch_id: a.branch_id || ctx.homeBranchOn(e, d), severity: sev('max_consecutive_rest_days'),
            code: 'folgas_consecutivas', rule: 'max_consecutive_rest_days', message: `${run} folgas consecutivas (máximo ${rules.max_consecutive_rest_days}).` });
        }
      }
    }

    // Folgas semanais e jornada semanal (semanas seg–dom completas e decididas)
    for (let ws = D.weekStart(start); ws <= end; ws = D.addDays(ws, 7)) {
      const wdays = D.range(ws, D.addDays(ws, 6));
      const rows = wdays.map((x) => get(e.id, x));
      if (rows.some((r) => !r)) continue; // semana incompleta
      const absDays = rows.filter((r) => ABSENCE_KINDS.has(r.kind)).length;
      const rest = rows.filter((r) => r.kind === 'folga').length; // DSR (folga de feriado/compensação não substitui)
      const required = Math.round(ctx.restDays(e) * (7 - absDays) / 7);
      if (enabled('enforce_weekly_rest_by_type') && rest < required) {
        push({ employee_id: e.id, date: ws, branch_id: ctx.homeBranchOn(e, ws), severity: sev('enforce_weekly_rest_by_type'),
          code: 'folga_semanal', rule: 'enforce_weekly_rest_by_type',
          message: `Semana de ${fmtDate(ws)}: ${rest} folga(s); o repouso semanal exige ${required} (CF art. 7º, XV – EC 141).` });
      }
      const normal = rows.reduce((s, r) => s + (r.kind === 'trabalho' ? Math.max(0, D.workedMinutes(r) - (r.extra_minutes || 0)) : 0), 0);
      // limite proporcional: dias que o funcionário pode trabalhar na semana × jornada diária contratual
      const workable = Math.min(ctx.workDays(e), 7 - absDays);
      const limit = Math.min(ctx.weeklyLimit(ws), ctx.dailyMinutes(e) * workable + 1);
      if (enabled('max_weekly_minutes') && normal > limit) {
        push({ employee_id: e.id, date: ws, branch_id: ctx.homeBranchOn(e, ws), severity: sev('max_weekly_minutes'), code: 'jornada_semanal',
          rule: 'max_weekly_minutes', message: `Semana de ${fmtDate(ws)}: ${fmtH(normal)} de jornada normal (limite ${fmtH(limit)}). Lance como hora extra ou ajuste.` });
      }
    }

    for (const [mk, n] of Object.entries(sundaysByMonth)) {
      const max = e.max_sundays_month ?? rules.max_sundays_month;
      if (max && n > max) {
        push({ employee_id: e.id, date: `${mk}-01`, branch_id: e.branch_id, severity: sev('max_sundays_month'), code: 'domingos_mes',
          rule: 'max_sundays_month', message: `${n} domingos trabalhados em ${mk.split('-').reverse().join('/')} (máximo ${max}).` });
      }
    }
    for (const [mk, n] of Object.entries(extrasByMonth)) {
      if (enabled('max_overtime_monthly_minutes') && n > rules.max_overtime_monthly_minutes) {
        push({ employee_id: e.id, date: `${mk}-01`, branch_id: e.branch_id, severity: sev('max_overtime_monthly_minutes'), code: 'extra_mensal',
          rule: 'max_overtime_monthly_minutes', message: `${fmtH(n)} de horas extras no mês (limite ${fmtH(rules.max_overtime_monthly_minutes)}).` });
      }
    }
  }

  // ------------------------------------------------ cobertura dos postos
  if (coverage) {
    const cov = coverageMatrix(ctx, start, end, branchIds);
    for (const c of cov.cells) {
      if (c.assigned < c.required) {
        push({ severity: 'alerta', code: 'cobertura', date: c.date, branch_id: c.branch_id, function_id: c.function_id, shift_id: c.shift_id,
          deficit: c.required - c.assigned,
          message: `Cobertura insuficiente: ${ctx.functions.get(c.function_id)?.name} – ${ctx.shifts.get(c.shift_id)?.name}: ${c.assigned}/${c.required}.` });
      }
    }
  }

  const summary = { bloqueio: 0, alerta: 0, info: 0 };
  for (const i of issues) summary[i.severity] = (summary[i.severity] || 0) + 1;
  return { issues, summary };
}

/**
 * Matriz de cobertura: para cada dia/filial/turno/função exigido, quantos estão escalados.
 * Funcionários que excedem o mínimo da própria função num turno são usados para
 * cobrir déficits de funções compatíveis apenas se exercerem aquela função no dia.
 */
function coverageMatrix(ctx, start, end, branchIds = null) {
  const branchList = branchIds ? branchIds.map(Number) : [...ctx.branches.keys()];
  const cells = [];
  const byDayBranch = [];
  const index = new Map(); // date|branch -> Map(shift|function -> count)
  for (const [empId, m] of ctx.assignments) {
    const emp = ctx.employees.get(empId);
    for (const [date, a] of m) {
      if (date < start || date > end || a.kind !== 'trabalho' || !a.branch_id) continue;
      const k = `${date}|${a.branch_id}`;
      if (!index.has(k)) index.set(k, new Map());
      const fn = a.function_id || emp?.function_id;
      const kk = `${a.shift_id}|${fn}`;
      index.get(k).set(kk, (index.get(k).get(kk) || 0) + 1);
      index.get(k).set('_total', (index.get(k).get('_total') || 0) + 1);
    }
  }
  for (const d of D.range(start, end)) {
    for (const bId of branchList) {
      const b = ctx.branches.get(bId);
      if (!b || !b.active) continue;
      const info = ctx.dayInfo(bId, d);
      const counts = index.get(`${d}|${bId}`) || new Map();
      let req = 0, cov = 0;
      for (const r of info.req) {
        const assigned = counts.get(`${r.shift_id}|${r.function_id}`) || 0;
        cells.push({ date: d, branch_id: bId, shift_id: r.shift_id, function_id: r.function_id, required: r.min_qty, assigned });
        req += r.min_qty;
        cov += Math.min(assigned, r.min_qty);
      }
      byDayBranch.push({ date: d, branch_id: bId, open: info.open, holiday: info.holiday?.name || null,
        required: req, covered: cov, working: counts.get('_total') || 0 });
    }
  }
  return { cells, byDayBranch };
}

module.exports = { validate, coverageMatrix, fmtH };
