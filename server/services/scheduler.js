'use strict';
/**
 * GERADOR AUTOMÁTICO DE ESCALAS
 * ------------------------------------------------------------------
 * Gera a escala mensal de uma ou várias filiais em fases:
 *
 *  1. Indisponibilidades: férias, afastamentos, vínculo, filial fechada,
 *     ajustes manuais travados (preservados).
 *  2. Dias especiais (domingos e feriados): seleciona apenas a equipe mínima
 *     exigida em cada posto, por rodízio (quem trabalhou menos domingos no
 *     histórico tem prioridade), respeitando domingos consecutivos, limite
 *     mensal, viabilidade da folga anterior, preferências e remanejamento de
 *     funcionários compartilhados. Quem não é escalado folga.
 *  3. Folgas semanais (semana seg–dom): quantidade conforme tipo de escala
 *     (5x2, 6x1…), folgas fixas, janelas obrigatórias (folga antes/depois do
 *     domingo trabalhado, máximo de dias consecutivos) e escolha do dia com
 *     maior folga de cobertura (equilíbrio de equipe por dia).
 *  4. Folgas compensatórias de feriados trabalhados.
 *  5. Dias restantes = trabalho na filial de lotação.
 *  6. Turnos: preenche os postos exigidos por turno/função, respeitando
 *     descanso entre jornadas, turnos permitidos, turno padrão e preferências;
 *     excedentes vão para o turno de menor cobertura; cobertura por função
 *     compatível quando necessário.
 *  7. Remanejamento automático entre filiais (funcionários compartilhados que
 *     estão excedentes na origem cobrem déficits no destino).
 *  8. Gravação (preservando ajustes travados), histórico e validação final.
 */
const D = require('../lib/dates');
const { loadContext, loadRules, REST_KINDS, ABSENCE_KINDS, setupIssues } = require('../lib/context');
const { validate, coverageMatrix } = require('./validator');
const { audit } = require('../lib/audit');
const { computeTimes } = require('../lib/times');

function hash(...parts) {
  let h = 2166136261;
  for (const ch of parts.join('|')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 1000) / 1000;
}

function generateSchedule(db, { year, month, branchIds = null, userId = null, userName = null, keepManual = true, dryRun = false }) {
  const { start, end } = D.monthBounds(year, month);
  const { rules: preRules } = loadRules(db);
  const histWeeks = Math.max(8, preRules.sunday_history_weeks || 26);
  const ctx = loadContext(db, start, end, { historyDays: histWeeks * 7, futureDays: 14 });
  const { rules } = ctx;
  const days = D.range(start, end);
  const allBranchIds = [...ctx.branches.values()].filter((b) => b.active).map((b) => b.id);
  const scopeBranches = new Set((branchIds && branchIds.length ? branchIds.map(Number) : allBranchIds));
  const respectPrefs = rules.gen_respect_preferences !== false;
  const allowSubst = rules.gen_allow_function_substitution !== false;
  const maxConsec = rules.max_consecutive_work_days || 6;
  const maxConsecSundays = rules.max_consecutive_sundays || 0;
  const compOn = rules.sunday_comp_enabled !== false;
  const B = rules.sunday_comp_before_days || 0;
  const A = rules.sunday_comp_after_days || 0;
  const minRest = (rules.min_interjourney_rest_hours || 0) * 60;
  const log = [];

  // ------------------------------------------------------------ escopo
  const scope = [...ctx.employees.values()].filter((e) =>
    days.some((d) => scopeBranches.has(ctx.homeBranchOn(e, d)) && !['desligado', 'pre_admissao'].includes(ctx.unavailableReason(e, d))));
  const scopeIds = new Set(scope.map((e) => e.id));

  /** plan: empId -> Map(date -> row). Linhas do mês para funcionários do escopo. */
  const plan = new Map(scope.map((e) => [e.id, new Map()]));
  const inMonth = (d) => d >= start && d <= end;
  const get = (empId, d) => {
    if (scopeIds.has(empId) && inMonth(d)) return plan.get(empId).get(d);
    return ctx.assignments.get(empId)?.get(d);
  };
  const set = (empId, d, row) => { plan.get(empId).set(d, { employee_id: empId, date: d, ...row }); };
  const undecided = (empId, d) => inMonth(d) && !plan.get(empId).has(d);

  // Contagem de pessoas já trabalhando por filial/dia/turno/função (inclui quem está fora do escopo)
  const working = (d, b) => {
    const out = [];
    for (const [empId, m] of ctx.assignments) {
      if (scopeIds.has(empId)) continue;
      const a = m.get(d);
      if (a && a.kind === 'trabalho' && a.branch_id === b) out.push(a);
    }
    for (const e of scope) {
      const a = plan.get(e.id).get(d);
      if (a && a.kind === 'trabalho' && a.branch_id === b) out.push(a);
    }
    return out;
  };
  const fnOf = (a) => a.function_id || ctx.employees.get(a.employee_id)?.function_id;

  const shiftTimes = (e, shiftId, d = null, b = null) => computeTimes(ctx, e, shiftId, b, d);
  /** Verifica descanso entre jornadas com o dia anterior e o seguinte. */
  function restOk(e, d, times) {
    if (!minRest) return true;
    const s = D.toMinutes(times.start_time);
    const endAbs = s + D.spanMinutes(times.start_time, times.end_time);
    const prev = get(e.id, D.addDays(d, -1));
    if (prev && prev.kind === 'trabalho' && prev.start_time) {
      const pe = D.toMinutes(prev.start_time) + D.spanMinutes(prev.start_time, prev.end_time) + (prev.extra_minutes || 0);
      if (1440 + s - pe < minRest) return false;
    }
    const next = get(e.id, D.addDays(d, 1));
    if (next && next.kind === 'trabalho' && next.start_time) {
      if (1440 + D.toMinutes(next.start_time) - endAbs < minRest) return false;
    }
    return true;
  }
  const shiftAllowed = (e, s) => !e.allowed_shift_ids.length || e.allowed_shift_ids.includes(s);

  // ------------------------------------------------------------ Fase 1: indisponibilidades e travas
  for (const e of scope) {
    for (const d of days) {
      const existing = ctx.assignments.get(e.id)?.get(d);
      if (keepManual && existing && existing.locked) { plan.get(e.id).set(d, { ...existing, _fixed: true }); continue; }
      const un = ctx.unavailableReason(e, d);
      if (un === 'desligado' || un === 'pre_admissao') { set(e.id, d, { kind: '_none' }); continue; }
      if (un === 'ferias' || un === 'afastamento') { set(e.id, d, { kind: un, branch_id: ctx.homeBranchOn(e, d) }); continue; }
      const home = ctx.homeBranchOn(e, d);
      if (!scopeBranches.has(home)) { set(e.id, d, { kind: '_none' }); continue; } // dia em filial fora do escopo (transferência)
      const info = ctx.dayInfo(home, d);
      if (!info.open) {
        set(e.id, d, { kind: info.reason === 'feriado' ? 'folga_feriado' : 'folga', branch_id: home, _soft: !!e.can_float });
        continue;
      }
      if (e.unavailable_weekdays.includes(D.weekday(d))) { set(e.id, d, { kind: 'folga', branch_id: home, notes: 'Restrição individual' }); continue; }
      if (respectPrefs && e.fixed_off_weekdays.includes(D.weekday(d)) && D.weekday(d) !== 0) {
        set(e.id, d, { kind: 'folga', branch_id: home, notes: 'Folga fixa' });
      }
    }
  }

  // ------------------------------------------------------------ Fase 2: domingos e feriados
  const sundayCount = new Map(); // empId -> domingos trabalhados no histórico
  const histStart = D.addDays(start, -histWeeks * 7);
  for (const e of scope) {
    let n = 0;
    for (let s = D.addDays(D.weekStart(histStart), 6); s < start; s = D.addDays(s, 7)) {
      if (get(e.id, s)?.kind === 'trabalho') n++;
    }
    sundayCount.set(e.id, n);
  }
  const holidayCount = new Map(scope.map((e) => [e.id, 0]));
  const monthSundays = new Map(scope.map((e) => [e.id, 0]));
  const consecutiveSundaysBefore = (e, d) => {
    let n = 0;
    for (let s = D.addDays(d, -7); s >= ctx.loadStart; s = D.addDays(s, -7)) {
      if (get(e.id, s)?.kind === 'trabalho') n++; else break;
    }
    return n;
  };
  /** Dias de trabalho consecutivos imediatamente antes de d. Com assumeWork, dias ainda não decididos do mês contam como trabalho. */
  const runBefore = (e, d, assumeWork = false) => {
    let n = 0;
    for (let x = D.addDays(d, -1); x >= D.addDays(d, -maxConsec - 1); x = D.addDays(x, -1)) {
      const a = get(e.id, x);
      if ((a && a.kind === 'trabalho') || (!a && assumeWork && inMonth(x))) n++; else break;
    }
    return n;
  };

  const specialDays = days.filter((d) => D.weekday(d) === 0 || [...scopeBranches].some((b) => ctx.holidayFor(b, d)));

  for (const d of specialDays) {
    const isSunday = D.weekday(d) === 0;
    const branchesOpen = [...scopeBranches].map((b) => ({ b, info: ctx.dayInfo(b, d) })).filter((x) => x.info.open);
    // Filiais com maior demanda primeiro (mais difíceis de cobrir)
    branchesOpen.sort((x, y) => y.info.req.reduce((s, r) => s + r.min_qty, 0) - x.info.req.reduce((s, r) => s + r.min_qty, 0));

    for (const { b, info } of branchesOpen) {
      const already = working(d, b);
      const reqRows = [...info.req].sort((r1, r2) => (ctx.functions.get(r2.function_id)?.level || 0) - (ctx.functions.get(r1.function_id)?.level || 0));
      for (const r of reqRows) {
        let missing = r.min_qty - already.filter((a) => a.shift_id === r.shift_id && fnOf(a) === r.function_id).length;
        for (let pass = 1; pass <= 2 && missing > 0; pass++) {
          while (missing > 0) {
            let best = null, bestScore = Infinity;
            for (const e of scope) {
              const row = plan.get(e.id).get(d);
              if (row && !(row._soft && row.kind !== 'trabalho')) continue;
              const exact = e.function_id === r.function_id;
              if (pass === 1 && !exact) continue;
              if (!ctx.canCover(e.function_id, r.function_id, allowSubst)) continue;
              if (!ctx.eligibleBranches(e, d).has(b)) continue;
              if (!shiftAllowed(e, r.shift_id)) continue;
              if (e.unavailable_weekdays.includes(D.weekday(d))) continue;
              if (isSunday && e.fixed_off_weekdays.includes(0)) continue;
              const times = shiftTimes(e, r.shift_id, d, b);
              if (!restOk(e, d, times)) continue;
              if (runBefore(e, d) + 1 > maxConsec) continue;
              let score = 0;
              if (isSunday) {
                if (maxConsecSundays && consecutiveSundaysBefore(e, d) + 1 > maxConsecSundays) continue;
                const indivMax = e.max_sundays_month;
                if (indivMax != null && monthSundays.get(e.id) + 1 > indivMax) continue;
                if (rules.max_sundays_month && monthSundays.get(e.id) + 1 > rules.max_sundays_month) continue;
                // viabilidade da folga anterior ao domingo
                if (compOn && B > 0) {
                  const win = D.range(D.addDays(d, -B), D.addDays(d, -1));
                  const feasible = win.some((x) => {
                    const a = get(e.id, x);
                    if (!a) return true;
                    return REST_KINDS.has(a.kind) || ABSENCE_KINDS.has(a.kind) || (a._soft) || (undecided(e.id, x));
                  });
                  if (!feasible) continue;
                }
                score += sundayCount.get(e.id) * 10 + (consecutiveSundaysBefore(e, d) ? 4 : 0);
                if (respectPrefs && e.avoid_sundays) score += 25;
                // quem já tem folga fixa na semana "aproveita" melhor o domingo
                if (e.fixed_off_weekdays.length) score -= 3;
              } else {
                score += holidayCount.get(e.id) * 10;
              }
              // antecipa o dia seguinte (turno padrão) para não forçar violação de interjornada
              const nextD = D.addDays(d, 1);
              if (minRest && undecided(e.id, nextD) && e.default_shift_id) {
                const nt = shiftTimes(e, e.default_shift_id, nextD, ctx.homeBranchOn(e, nextD));
                const endAbs = D.toMinutes(times.start_time) + D.spanMinutes(times.start_time, times.end_time);
                if (1440 + D.toMinutes(nt.start_time) - endAbs < minRest) score += 20;
              }
              if (ctx.homeBranchOn(e, d) !== b) score += 15;
              if (!exact) score += 12 + (ctx.functions.get(e.function_id)?.level || 0);
              if (respectPrefs && e.preferred_shift_ids.length && !e.preferred_shift_ids.includes(r.shift_id)) score += 2;
              if (e.default_shift_id && e.default_shift_id !== r.shift_id) score += 1;
              score += hash(e.id, d, b);
              if (score < bestScore) { bestScore = score; best = { e, times }; }
            }
            if (!best) break;
            const { e, times } = best;
            const home = ctx.homeBranchOn(e, d);
            set(e.id, d, { kind: 'trabalho', branch_id: b, function_id: r.function_id, shift_id: r.shift_id, ...times,
              notes: home !== b ? `Remanejado de ${ctx.branches.get(home)?.name || ''}` : null });
            if (isSunday) { sundayCount.set(e.id, sundayCount.get(e.id) + 1); monthSundays.set(e.id, monthSundays.get(e.id) + 1); }
            else holidayCount.set(e.id, holidayCount.get(e.id) + 1);
            already.push(plan.get(e.id).get(d));
            missing--;
          }
        }
        if (missing > 0) log.push({ type: 'deficit_especial', date: d, branch_id: b, function_id: r.function_id, shift_id: r.shift_id, missing });
      }
    }
    // Não escalados folgam
    for (const e of scope) {
      const row = plan.get(e.id).get(d);
      if (row && !(row._soft && row.kind !== 'trabalho')) continue;
      if (row && row._soft) { delete row._soft; continue; }
      const home = ctx.homeBranchOn(e, d);
      set(e.id, d, { kind: isSunday ? 'folga' : 'folga_feriado', branch_id: home });
    }
  }
  // Remove marcação "soft" restante
  for (const e of scope) for (const row of plan.get(e.id).values()) delete row._soft;

  // ------------------------------------------------------------ Fase 3: folgas semanais
  const groupCache = new Map();
  function group(d, b, fn) {
    const k = `${d}|${b}|${fn}`;
    if (!groupCache.has(k)) groupCache.set(k, scope.filter((e) => e.function_id === fn && ctx.homeBranchOn(e, d) === b).map((e) => e.id));
    return groupCache.get(k);
  }
  function slack(e, d) {
    const b = ctx.homeBranchOn(e, d);
    const info = ctx.dayInfo(b, d);
    if (!info.open) return 99;
    const required = info.req.filter((r) => r.function_id === e.function_id).reduce((s, r) => s + r.min_qty, 0);
    let potential = 0;
    for (const id of group(d, b, e.function_id)) {
      const a = plan.get(id).get(d);
      if (!a || (a.kind === 'trabalho' && a.branch_id === b)) potential++;
    }
    // trabalhadores fora do escopo/remanejados que já estão nesta filial
    potential += working(d, b).filter((a) => fnOf(a) === e.function_id && !group(d, b, e.function_id).includes(a.employee_id)).length;
    const totalReq = info.req.reduce((s, r) => s + r.min_qty, 0);
    return (potential - required) + (totalReq ? 0 : 5);
  }
  const placeOff = (e, d, notes) => set(e.id, d, { kind: 'folga', branch_id: ctx.homeBranchOn(e, d), notes: notes || null });
  const isRestRow = (a) => a && (REST_KINDS.has(a.kind) || ABSENCE_KINDS.has(a.kind));

  const maxRestRun = rules.max_consecutive_rest_days || 0;
  const isOffRow = (a) => a && REST_KINDS.has(a.kind);
  /** Tamanho do bloco de folgas que se forma se d virar folga. */
  function restRunIf(e, d) {
    let n = 1;
    for (let x = D.addDays(d, -1); isOffRow(get(e.id, x)); x = D.addDays(x, -1)) n++;
    for (let x = D.addDays(d, 1); isOffRow(get(e.id, x)); x = D.addDays(x, 1)) n++;
    return n;
  }
  function bestDay(e, candidates0, { sundayWorked = false } = {}) {
    // nunca forma bloco maior que o máximo de folgas consecutivas, se houver alternativa
    const okRun = maxRestRun ? candidates0.filter((d) => restRunIf(e, d) <= maxRestRun) : candidates0;
    const candidates = okRun.length ? okRun : candidates0;
    let best = null, bestScore = -Infinity;
    candidates.forEach((d, i) => {
      let s = slack(e, d) * 10;
      const prevOff = isRestRow(get(e.id, D.addDays(d, -1)));
      const nextOff = isRestRow(get(e.id, D.addDays(d, 1)));
      if (ctx.restDays(e) >= 2 && (prevOff || nextOff)) s += 3; // 2 folgas: emendadas quando possível
      if (ctx.restDays(e) < 2 && (prevOff || nextOff)) s -= 2; // 1 folga: espalha
      if (sundayWorked) s += i * 0.3;
      s += hash(e.id, d);
      if (s > bestScore) { bestScore = s; best = d; }
    });
    return best;
  }

  for (let ws = D.weekStart(start); ws <= end; ws = D.addDays(ws, 7)) {
    const wdays = D.range(ws, D.addDays(ws, 6));
    const sunday = wdays[6];
    const order = [...scope].map((e) => ({ e, free: wdays.filter((d) => undecided(e.id, d)).length, j: hash(e.id, ws) }))
      .sort((x, y) => x.free - y.free || x.j - y.j).map((x) => x.e);

    for (const e of order) {
      const st = { rest_days: ctx.restDays(e) };
      const rows = wdays.map((d) => get(e.id, d));
      const outsideUnknown = wdays.filter((d, i) => !inMonth(d) && !rows[i]);
      // folgas fixas que cairão fora do mês já contam como folga da semana
      const fixedOutside = respectPrefs ? outsideUnknown.filter((d) => e.fixed_off_weekdays.includes(D.weekday(d)) && D.weekday(d) !== 0).length : 0;
      const unknownOutside = outsideUnknown.length - fixedOutside;
      const absent = rows.filter((a) => a && (ABSENCE_KINDS.has(a.kind) || a.kind === '_none')).length;
      const offs = rows.filter((a) => a && a.kind === 'folga').length + fixedOutside;
      let need = Math.max(0, Math.round(st.rest_days * (7 - unknownOutside - absent) / 7) - offs);
      const free = () => wdays.filter((d) => undecided(e.id, d));
      if (!free().length) continue;

      // Janelas obrigatórias
      const windows = [];
      const carry = runBefore(e, ws, true);
      if (maxConsec - carry < 7) windows.push({ from: ws, to: D.addDays(ws, Math.max(0, maxConsec - carry)), label: 'consecutivos' });
      const prevSunday = D.addDays(ws, -1);
      if (compOn && A > 0 && get(e.id, prevSunday)?.kind === 'trabalho') {
        windows.push({ from: D.addDays(prevSunday, 1), to: D.addDays(prevSunday, A), label: 'pós-domingo' });
      }
      if (compOn && B > 0 && get(e.id, sunday)?.kind === 'trabalho') {
        windows.push({ from: D.addDays(sunday, -B), to: D.addDays(sunday, -1), label: 'pré-domingo' });
      }
      windows.sort((w1, w2) => D.diffDays(w1.from, w1.to) - D.diffDays(w2.from, w2.to));
      for (const w of windows) {
        const win = D.range(w.from, w.to);
        if (win.some((d) => isRestRow(get(e.id, d)))) continue;
        // dias fora do mês ainda não gerados podem receber a folga na geração do próximo mês
        if (win.some((d) => !inMonth(d) && !get(e.id, d))) continue;
        const cands = win.filter((d) => undecided(e.id, d));
        if (!cands.length) {
          if (w.label !== 'consecutivos') log.push({ type: 'janela_inviavel', employee_id: e.id, date: w.from, label: w.label });
          continue;
        }
        placeOff(e, bestDay(e, cands, { sundayWorked: w.label === 'pré-domingo' }), w.label === 'consecutivos' ? null : `Folga ${w.label}`);
        need--;
      }
      while (need > 0) {
        let cands = free();
        if (maxRestRun) {
          const ok = cands.filter((d) => restRunIf(e, d) <= maxRestRun);
          // semana parcial (início do mês): sem alternativa, não forma bloco longo de folgas
          if (!ok.length && unknownOutside > 0) break;
          if (ok.length) cands = ok;
        }
        if (!cands.length) break;
        placeOff(e, bestDay(e, cands, { sundayWorked: get(e.id, sunday)?.kind === 'trabalho' }));
        need--;
      }
      // Segurança: dias consecutivos dentro da semana
      let run = carry;
      for (const d of wdays) {
        const a = get(e.id, d);
        run = (a ? a.kind === 'trabalho' : inMonth(d)) ? run + 1 : 0;
        if (run > maxConsec) {
          const cands = D.range(D.addDays(d, -(run - 1)), d).filter((x) => undecided(e.id, x));
          if (cands.length) { const off = bestDay(e, cands); placeOff(e, off); run = D.diffDays(off, d); }
        }
      }
    }
  }

  // ------------------------------------------------------------ Fase 4: compensação de feriados
  if (rules.holiday_comp_enabled !== false) {
    const W = rules.holiday_comp_window_days || 30;
    for (const e of scope) {
      for (let h = D.addDays(start, -W); h <= end; h = D.addDays(h, 1)) {
        const a = get(e.id, h);
        if (!a || a.kind !== 'trabalho' || !a.branch_id || !ctx.holidayFor(a.branch_id, h)) continue;
        const win = D.range(D.addDays(h, 1), D.addDays(h, W));
        if (win.some((x) => get(e.id, x)?.kind === 'compensacao')) continue;
        const cands = win.filter((x) => undecided(e.id, x));
        const comfortable = cands.filter((x) => slack(e, x) >= 1);
        const windowEndsAfterMonth = D.addDays(h, W) > end;
        let pick = comfortable.length ? comfortable : (windowEndsAfterMonth ? [] : cands);
        if (!pick.length) continue; // será programada no próximo mês, dentro do prazo
        const d = bestDay(e, pick.slice(0, 14));
        set(e.id, d, { kind: 'compensacao', branch_id: ctx.homeBranchOn(e, d), notes: `Compensação do feriado de ${h.split('-').reverse().join('/')}` });
      }
    }
  }

  // ------------------------------------------------------------ Fase 5: dias de trabalho
  for (const e of scope) {
    for (const d of days) {
      if (!undecided(e.id, d)) continue;
      const home = ctx.homeBranchOn(e, d);
      if (!ctx.dayInfo(home, d).open) { placeOff(e, d); continue; }
      set(e.id, d, { kind: 'trabalho', branch_id: home, function_id: e.function_id, shift_id: null });
    }
  }

  // ------------------------------------------------------------ Fase 6: turnos
  for (const d of days) {
    for (const b of scopeBranches) {
      const info = ctx.dayInfo(b, d);
      const all = working(d, b);
      const pending = all.filter((a) => scopeIds.has(a.employee_id) && !a.shift_id && !a._fixed);
      if (!pending.length) continue;
      const reqShifts = [...new Set(info.req.map((r) => r.shift_id))];
      const reqMap = new Map(); // fn|shift -> qty
      for (const r of info.req) reqMap.set(`${r.function_id}|${r.shift_id}`, (reqMap.get(`${r.function_id}|${r.shift_id}`) || 0) + r.min_qty);
      const assigned = new Map();
      for (const a of all) if (a.shift_id) assigned.set(`${fnOf(a)}|${a.shift_id}`, (assigned.get(`${fnOf(a)}|${a.shift_id}`) || 0) + 1);
      const cnt = (fn, s) => assigned.get(`${fn}|${s}`) || 0;
      const req = (fn, s) => reqMap.get(`${fn}|${s}`) || 0;

      const fnOrder = [...new Set(pending.map((a) => fnOf(a)))];
      for (const fn of fnOrder) {
        const ws = pending.filter((a) => fnOf(a) === fn).map((a) => ({ a, e: ctx.employees.get(a.employee_id) }));
        const shiftsFor = (e) => {
          let opts = reqShifts.filter((s) => req(fn, s) > 0);
          if (!opts.length) opts = reqShifts.length ? reqShifts : [e.default_shift_id || [...ctx.shifts.values()].find((s) => s.active)?.id];
          const allowed = opts.filter((s) => s && shiftAllowed(e, s));
          return allowed.length ? allowed : opts.filter(Boolean);
        };
        const anyShifts = [...ctx.shifts.values()].filter((x) => x.active).map((x) => x.id);
        ws.forEach((w) => {
          w.opts = shiftsFor(w.e);
          w.okOpts = w.opts.filter((s) => restOk(w.e, d, shiftTimes(w.e, s, d, b)));
          // nenhum turno exigido respeita o descanso: tenta qualquer turno permitido (posto excedente)
          if (!w.okOpts.length) w.okOpts = anyShifts.filter((s) => shiftAllowed(w.e, s) && restOk(w.e, d, shiftTimes(w.e, s, d, b)));
        });
        ws.sort((x, y) => (x.okOpts.length || 99) - (y.okOpts.length || 99) || hash(x.e.id, d) - hash(y.e.id, d));
        for (const w of ws) {
          const opts = w.okOpts.length ? w.okOpts : w.opts;
          const prevShift = get(w.e.id, D.addDays(d, -1))?.shift_id;
          let best = null, bestScore = -Infinity;
          for (const s of opts) {
            const deficit = req(fn, s) - cnt(fn, s);
            let score = deficit > 0 ? 1000 + deficit * 100 : -((cnt(fn, s) + 1) / (req(fn, s) + 1)) * (rules.gen_fill_surplus_to_peak !== false ? 40 : 5);
            if (rules.gen_keep_default_shift !== false && s === w.e.default_shift_id) score += 30;
            if (respectPrefs && w.e.preferred_shift_ids.includes(s)) score += 20;
            if (s === prevShift) score += 10;
            score += hash(w.e.id, d, s);
            if (score > bestScore) { bestScore = score; best = s; }
          }
          Object.assign(w.a, { shift_id: best, ...shiftTimes(w.e, best, d, b) });
          assigned.set(`${fn}|${best}`, cnt(fn, best) + 1);
        }
      }

      // Cobertura por função compatível (substituição)
      if (allowSubst) {
        for (const r of info.req) {
          let deficit = req(r.function_id, r.shift_id) - cnt(r.function_id, r.shift_id);
          while (deficit > 0) {
            const cand = pending
              .map((a) => ({ a, e: ctx.employees.get(a.employee_id) }))
              .filter(({ a, e }) => fnOf(a) !== r.function_id && ctx.canCover(e.function_id, r.function_id, true)
                && cnt(fnOf(a), a.shift_id) > req(fnOf(a), a.shift_id) && shiftAllowed(e, r.shift_id)
                && restOk(e, d, shiftTimes(e, r.shift_id, d, b)))
              .sort((x, y) => (ctx.functions.get(x.e.function_id)?.level || 0) - (ctx.functions.get(y.e.function_id)?.level || 0))[0];
            if (!cand) break;
            const oldFn = fnOf(cand.a), oldShift = cand.a.shift_id;
            assigned.set(`${oldFn}|${oldShift}`, cnt(oldFn, oldShift) - 1);
            Object.assign(cand.a, { function_id: r.function_id, shift_id: r.shift_id, ...shiftTimes(cand.e, r.shift_id, d, b),
              notes: `Cobrindo posto de ${ctx.functions.get(r.function_id)?.name}` });
            assigned.set(`${r.function_id}|${r.shift_id}`, cnt(r.function_id, r.shift_id) + 1);
            deficit--;
          }
        }
      }
    }
  }

  // ------------------------------------------------------------ Fase 6b: reparo por busca local
  // Para cada posto descoberto, tenta mover um excedente do mesmo dia; se o descanso
  // entre jornadas impedir, ajusta também o turno do dia anterior/seguinte desse
  // funcionário (desde que ali ele também seja excedente).
  function cellCounts(d, b) {
    const info = ctx.dayInfo(b, d);
    const reqMap = new Map(), cntMap = new Map();
    for (const r of info.req) reqMap.set(`${r.function_id}|${r.shift_id}`, (reqMap.get(`${r.function_id}|${r.shift_id}`) || 0) + r.min_qty);
    for (const a of working(d, b)) if (a.shift_id) cntMap.set(`${fnOf(a)}|${a.shift_id}`, (cntMap.get(`${fnOf(a)}|${a.shift_id}`) || 0) + 1);
    return { reqMap, cntMap, surplus: (k) => (cntMap.get(k) || 0) > (reqMap.get(k) || 0) };
  }
  const anyShiftIds = [...ctx.shifts.values()].filter((x) => x.active).map((x) => x.id);
  let repairs = 0;
  for (const d of days) {
    for (const b of scopeBranches) {
      const cc = cellCounts(d, b);
      for (const [key, required] of cc.reqMap) {
        const [fn, s] = key.split('|').map(Number);
        let deficit = required - (cc.cntMap.get(key) || 0);
        while (deficit > 0) {
          let done = false;
          const cands = working(d, b).filter((a) => scopeIds.has(a.employee_id) && !a._fixed && a.shift_id
            && cc.surplus(`${fnOf(a)}|${a.shift_id}`))
            .map((a) => ({ a, e: ctx.employees.get(a.employee_id) }))
            .filter(({ a, e }) => ctx.canCover(e.function_id, fn, allowSubst) && shiftAllowed(e, s) && a.shift_id !== s)
            .sort((x, y) => (x.e.function_id === fn ? 0 : 1) - (y.e.function_id === fn ? 0 : 1));
          for (const { a, e } of cands) {
            const target = shiftTimes(e, s, d, b);
            const apply = () => {
              const k0 = `${fnOf(a)}|${a.shift_id}`;
              cc.cntMap.set(k0, cc.cntMap.get(k0) - 1);
              Object.assign(a, { function_id: fn, shift_id: s, ...target, notes: e.function_id !== fn ? `Cobrindo posto de ${ctx.functions.get(fn)?.name}` : a.notes });
              cc.cntMap.set(key, (cc.cntMap.get(key) || 0) + 1);
              repairs++; done = true;
            };
            if (restOk(e, d, target)) { apply(); break; }
            // tenta ajustar o dia vizinho que causa o conflito
            for (const delta of [-1, 1]) {
              const nd = D.addDays(d, delta);
              const na = get(e.id, nd);
              if (!na || na.kind !== 'trabalho' || na._fixed || !inMonth(nd) || !na.branch_id) continue;
              const ncc = cellCounts(nd, na.branch_id);
              const nk = `${fnOf(na)}|${na.shift_id}`;
              if (!ncc.surplus(nk)) continue;
              const saved = { shift_id: na.shift_id, start_time: na.start_time, end_time: na.end_time, break_minutes: na.break_minutes };
              let fixed = false;
              for (const alt of anyShiftIds.filter((x) => x !== na.shift_id && shiftAllowed(e, x))) {
                if (ncc.reqMap.get(`${fnOf(na)}|${alt}`) === undefined && ncc.reqMap.size && !anyShiftIds.includes(alt)) continue;
                Object.assign(na, { shift_id: alt, ...shiftTimes(e, alt, nd, na.branch_id) });
                if (restOk(e, nd, na) && restOk(e, d, target)) { fixed = true; break; }
              }
              if (fixed) { apply(); break; }
              Object.assign(na, saved);
            }
            if (done) break;
          }
          if (!done) break;
          deficit--;
        }
      }
    }
  }

  // ------------------------------------------------------------ Fase 7: remanejamento automático
  let autoMoves = 0;
  if (rules.gen_allow_cross_branch !== false) {
    for (const d of days) {
      const state = new Map(); // b -> {req, cnt}
      for (const b of scopeBranches) {
        const info = ctx.dayInfo(b, d);
        const reqMap = new Map(), cntMap = new Map();
        for (const r of info.req) reqMap.set(`${r.function_id}|${r.shift_id}`, (reqMap.get(`${r.function_id}|${r.shift_id}`) || 0) + r.min_qty);
        for (const a of working(d, b)) cntMap.set(`${fnOf(a)}|${a.shift_id}`, (cntMap.get(`${fnOf(a)}|${a.shift_id}`) || 0) + 1);
        state.set(b, { info, reqMap, cntMap });
      }
      for (const [b, st] of state) {
        for (const [key, required] of st.reqMap) {
          let deficit = required - (st.cntMap.get(key) || 0);
          const [fn, s] = key.split('|').map(Number);
          while (deficit > 0) {
            let best = null, bestScore = Infinity;
            for (const e of scope) {
              const a = plan.get(e.id).get(d);
              if (!a || a.kind !== 'trabalho' || a._fixed || a.branch_id === b || !e.can_float) continue;
              if (!ctx.eligibleBranches(e, d).has(b) || !ctx.canCover(e.function_id, fn, allowSubst) || !shiftAllowed(e, s)) continue;
              const src = state.get(a.branch_id);
              if (!src) continue;
              const k2 = `${fnOf(a)}|${a.shift_id}`;
              if ((src.cntMap.get(k2) || 0) <= (src.reqMap.get(k2) || 0)) continue; // sem excedente na origem
              if (!restOk(e, d, shiftTimes(e, s, d, b))) continue;
              const score = (e.function_id === fn ? 0 : 10) + (a.shift_id === s ? 0 : 3) + (ctx.homeBranchOn(e, d) === a.branch_id ? 0 : 1) + hash(e.id, d);
              if (score < bestScore) { bestScore = score; best = { e, a, src, k2 }; }
            }
            if (!best) break;
            const { e, a, src, k2 } = best;
            src.cntMap.set(k2, src.cntMap.get(k2) - 1);
            const fromName = ctx.branches.get(a.branch_id)?.name;
            Object.assign(a, { branch_id: b, function_id: fn, shift_id: s, ...shiftTimes(e, s, d, b), notes: `Remanejamento automático (origem: ${fromName})` });
            st.cntMap.set(key, (st.cntMap.get(key) || 0) + 1);
            deficit--;
            autoMoves++;
          }
        }
      }
    }
  }

  // ------------------------------------------------------------ Resultado e gravação
  const rowsOut = [];
  for (const e of scope) {
    for (const [d, a] of plan.get(e.id)) {
      if (a.kind === '_none' || a._fixed) continue;
      rowsOut.push({
        employee_id: e.id, date: d, kind: a.kind, branch_id: a.branch_id || ctx.homeBranchOn(e, d),
        function_id: a.kind === 'trabalho' ? (a.function_id || e.function_id) : null,
        shift_id: a.kind === 'trabalho' ? a.shift_id : null,
        start_time: a.kind === 'trabalho' ? a.start_time : null, end_time: a.kind === 'trabalho' ? a.end_time : null,
        break_minutes: a.kind === 'trabalho' ? a.break_minutes : null, notes: a.notes || null,
      });
    }
  }

  // Atualiza o contexto para validar o resultado
  for (const e of scope) {
    const m = ctx.assignments.get(e.id) || new Map();
    for (const d of days) m.delete(d);
    for (const [d, a] of plan.get(e.id)) if (a.kind !== '_none') m.set(d, a);
    ctx.assignments.set(e.id, m);
  }
  const branchList = [...scopeBranches];
  const { issues, summary } = validate(ctx, { start, end, branchIds: branchList });
  const cov = coverageMatrix(ctx, start, end, branchList);
  const required = cov.byDayBranch.reduce((s, x) => s + x.required, 0);
  const covered = cov.byDayBranch.reduce((s, x) => s + x.covered, 0);
  const stats = {
    period: { year, month, start, end },
    employees: scope.length,
    workDays: rowsOut.filter((r) => r.kind === 'trabalho').length,
    offDays: rowsOut.filter((r) => ['folga', 'folga_feriado', 'compensacao'].includes(r.kind)).length,
    sundaysWorked: rowsOut.filter((r) => r.kind === 'trabalho' && D.weekday(r.date) === 0).length,
    autoMoves,
    repairs,
    coverage: { required, covered, pct: required ? Math.round((covered / required) * 1000) / 10 : 100 },
    issues: summary,
    deficits: issues.filter((i) => i.code === 'cobertura').length,
    preservedManual: scope.reduce((s, e) => s + [...plan.get(e.id).values()].filter((a) => a._fixed).length, 0),
    setup: setupIssues(ctx, branchList),
  };

  if (!dryRun) {
    db.transaction(() => {
      const ids = [...scopeIds];
      const del = db.prepare(`DELETE FROM assignments WHERE employee_id = ? AND date BETWEEN ? AND ? ${keepManual ? 'AND locked = 0' : ''}`);
      for (const id of ids) del.run(id, start, end);
      const ins = db.prepare(`INSERT INTO assignments (employee_id,date,kind,branch_id,function_id,shift_id,start_time,end_time,break_minutes,notes,source,locked,updated_by)
        VALUES (@employee_id,@date,@kind,@branch_id,@function_id,@shift_id,@start_time,@end_time,@break_minutes,@notes,'auto',0,@updated_by)
        ON CONFLICT(employee_id,date) DO NOTHING`);
      for (const r of rowsOut) ins.run({ ...r, updated_by: userId });
      const up = db.prepare(`INSERT INTO schedule_periods (branch_id,year,month,status,generated_at,generated_by,stats)
        VALUES (?,?,?,'rascunho',datetime('now'),?,?)
        ON CONFLICT(branch_id,year,month) DO UPDATE SET generated_at=datetime('now'), generated_by=excluded.generated_by, stats=excluded.stats,
        status=CASE WHEN status='fechada' THEN status ELSE 'rascunho' END`);
      for (const b of branchList) {
        const bc = cov.byDayBranch.filter((x) => x.branch_id === b);
        const rq = bc.reduce((s, x) => s + x.required, 0), cv = bc.reduce((s, x) => s + x.covered, 0);
        up.run(b, year, month, userId, JSON.stringify({ required: rq, covered: cv, pct: rq ? Math.round((cv / rq) * 1000) / 10 : 100 }));
      }
      audit(db, { userId, userName, action: 'generate', entity: 'escala', entityId: `${year}-${String(month).padStart(2, '0')}`,
        summary: `Escala gerada automaticamente (${D.MONTH_NAMES[month - 1]}/${year}) para ${branchList.length} filial(is), ${scope.length} funcionários. Cobertura ${stats.coverage.pct}%.`,
        after: stats });
    })();
  }

  return { stats, issues, log };
}

module.exports = { generateSchedule };
