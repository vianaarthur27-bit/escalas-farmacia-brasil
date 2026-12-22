'use strict';
const router = require('express').Router();
const { getDb } = require('../db');
const { loadContext, setupIssues } = require('../lib/context');
const { validate, coverageMatrix } = require('../services/validator');
const { simulate } = require('../services/simulator');
const { scheduleXlsx, schedulePdf, tableXlsx, tablePdf } = require('../services/exporter');
const { ah, HttpError, int } = require('../lib/http');
const D = require('../lib/dates');

const hm = (min) => `${min < 0 ? '-' : ''}${Math.floor(Math.abs(min) / 60)}h${String(Math.abs(min) % 60).padStart(2, '0')}`;
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);

function scope(req) {
  const year = int(req.query.year) || new Date().getFullYear();
  const month = int(req.query.month) || new Date().getMonth() + 1;
  let branchIds = req.query.branch_id ? [int(req.query.branch_id)] : null;
  if (req.user.branchIds) branchIds = branchIds ? branchIds.filter((b) => req.user.branchIds.includes(b)) : req.user.branchIds;
  return { year, month, branchIds, ...D.monthBounds(year, month) };
}

// ------------------------------------------------------------------ painel inicial
router.get('/dashboard', ah(async (req, res) => {
  const { year, month, start, end, branchIds } = scope(req);
  const db = getDb();
  const ctx = loadContext(db, start, end, { historyDays: 42, futureDays: 14 });
  const branches = [...ctx.branches.values()].filter((b) => b.active && (!branchIds || branchIds.includes(b.id)));
  const bIds = branches.map((b) => b.id);
  const emps = [...ctx.employees.values()].filter((e) => bIds.includes(e.branch_id) && e.status !== 'desligado');
  const today = D.fmt(new Date());
  const days = D.range(start, end);

  const cov = coverageMatrix(ctx, start, end, bIds);
  const { issues, summary } = validate(ctx, { start, end, branchIds: bIds });
  const assignments = [];
  for (const e of emps) for (const d of days) { const a = ctx.assignments.get(e.id)?.get(d); if (a) assignments.push(a); }
  const worked = assignments.filter((a) => a.kind === 'trabalho');

  const perDay = days.map((d) => {
    const c = cov.byDayBranch.filter((x) => x.date === d);
    return { date: d, working: c.reduce((s, x) => s + x.working, 0), required: c.reduce((s, x) => s + x.required, 0), covered: c.reduce((s, x) => s + x.covered, 0) };
  });
  const byBranch = branches.map((b) => {
    const c = cov.byDayBranch.filter((x) => x.branch_id === b.id);
    const req = c.reduce((s, x) => s + x.required, 0), covd = c.reduce((s, x) => s + x.covered, 0);
    const team = emps.filter((e) => e.branch_id === b.id);
    const todayC = cov.byDayBranch.find((x) => x.branch_id === b.id && x.date === today);
    return {
      branch_id: b.id, code: b.code, name: b.name, employees: team.length, active: team.filter((e) => e.status === 'ativo').length,
      required: req, covered: covd, coverage: pct(covd, req),
      deficits: issues.filter((i) => i.branch_id === b.id && i.code === 'cobertura').reduce((s, i) => s + (i.deficit || 1), 0),
      conflicts: issues.filter((i) => i.branch_id === b.id && i.severity === 'bloqueio').length,
      today: todayC ? { working: todayC.working, required: todayC.required, covered: todayC.covered, open: todayC.open } : null,
      scheduled: assignments.some((a) => a.branch_id === b.id),
    };
  });
  const byFunction = [...ctx.functions.values()].filter((f) => f.active).map((f) => ({
    function_id: f.id, name: f.name, color: f.color, total: emps.filter((e) => e.function_id === f.id).length,
    active: emps.filter((e) => e.function_id === f.id && e.status === 'ativo').length,
  })).filter((f) => f.total);
  const byStatus = ['ativo', 'ferias', 'afastado'].map((s) => ({ status: s, total: emps.filter((e) => e.status === s).length }));
  const onVacationToday = emps.filter((e) => ctx.absenceOn(e, today) === 'ferias').length;
  const awayToday = emps.filter((e) => ctx.absenceOn(e, today) === 'afastamento').length;

  // domingos por funcionário (mês)
  const sundays = new Map();
  for (const a of worked) if (D.weekday(a.date) === 0) sundays.set(a.employee_id, (sundays.get(a.employee_id) || 0) + 1);
  const sundayDist = {};
  for (const e of emps) { const n = sundays.get(e.id) || 0; sundayDist[n] = (sundayDist[n] || 0) + 1; }

  const planned = worked.reduce((s, a) => s + D.workedMinutes(a) - (a.extra_minutes || 0), 0);
  const overtime = worked.reduce((s, a) => s + (a.extra_minutes || 0), 0);
  const realized = worked.reduce((s, a) => s + (a.worked_minutes || 0), 0);
  const realizedCount = worked.filter((a) => a.worked_minutes != null).length;

  let sim = null;
  try { sim = simulate(db, { branchIds: bIds }).baseline; } catch { sim = null; }

  const upcoming = db.prepare(`SELECT a.*, e.name, e.branch_id FROM employee_absences a JOIN employees e ON e.id = a.employee_id
    WHERE a.end_date >= ? AND a.start_date <= ? ORDER BY a.start_date LIMIT 50`).all(today, D.addDays(today, 30)).filter((a) => bIds.includes(a.branch_id));
  const recent = db.prepare(`SELECT * FROM audit_log ORDER BY id DESC LIMIT 12`).all().filter((r) => !r.branch_id || bIds.includes(r.branch_id));
  const periods = db.prepare('SELECT * FROM schedule_periods WHERE year = ? AND month = ?').all(year, month);

  // alertas prioritários
  const alerts = [];
  const notGenerated = branches.filter((b) => !periods.find((p) => p.branch_id === b.id) && !assignments.some((a) => a.branch_id === b.id));
  if (notGenerated.length) alerts.push({ level: 'alerta', type: 'sem_escala', message: `${notGenerated.length} filial(is) sem escala em ${D.MONTH_NAMES[month - 1]}: ${notGenerated.map((b) => b.code).join(', ')}.`, link: '/escalas' });
  for (const si of setupIssues(ctx, bIds)) alerts.push({ level: 'alerta', type: si.type, message: si.message, link: si.link });
  if (summary.bloqueio) alerts.push({ level: 'bloqueio', type: 'conflitos', message: `${summary.bloqueio} conflito(s) com regras de bloqueio na escala do mês.`, link: '/escalas' });
  const def = issues.filter((i) => i.code === 'cobertura');
  if (def.length) alerts.push({ level: 'alerta', type: 'cobertura', message: `${def.reduce((s, i) => s + (i.deficit || 1), 0)} posto(s)-turno descobertos no mês em ${new Set(def.map((i) => i.branch_id)).size} filial(is).`, link: '/remanejamentos' });
  const sunDef = def.filter((i) => D.weekday(i.date) === 0);
  if (sunDef.length) alerts.push({ level: 'alerta', type: 'domingos', message: `${sunDef.length} posto(s) sem cobertura em domingos.`, link: '/domingos' });
  if (sim && sim.totals.totalHires) alerts.push({ level: 'info', type: 'contratacao', message: `Dimensionamento indica ${sim.totals.totalHires} contratação(ões) recomendada(s) (incluindo reserva técnica).`, link: '/simulador' });
  const ruleAlerts = issues.filter((i) => i.severity === 'alerta' && i.code !== 'cobertura');
  if (ruleAlerts.length) alerts.push({ level: 'alerta', type: 'regras', message: `${ruleAlerts.length} alerta(s) de regras de jornada/folgas.`, link: '/escalas' });

  res.json({
    year, month, today,
    totals: {
      branches: branches.length, employees: emps.length, active: emps.filter((e) => e.status === 'ativo').length,
      onVacationToday, awayToday, floaters: emps.filter((e) => e.can_float).length,
      coverage: pct(cov.byDayBranch.reduce((s, x) => s + x.covered, 0), cov.byDayBranch.reduce((s, x) => s + x.required, 0)),
      workDays: worked.length, offDays: assignments.filter((a) => ['folga', 'folga_feriado', 'compensacao'].includes(a.kind)).length,
      sundaysWorked: worked.filter((a) => D.weekday(a.date) === 0).length,
      plannedMinutes: planned, overtimeMinutes: overtime, realizedMinutes: realized, realizedCount,
      conflicts: summary.bloqueio, alerts: summary.alerta,
      deficit: sim?.totals.deficit ?? null, hires: sim?.totals.totalHires ?? null, required: sim?.totals.required ?? null,
      todayWorking: perDay.find((d) => d.date === today)?.working ?? null,
    },
    perDay, byBranch, byFunction, byStatus, sundayDist: Object.entries(sundayDist).map(([k, v]) => ({ sundays: Number(k), employees: v })),
    alerts, upcoming, recent, simulator: sim ? { byBranch: sim.byBranch, byFunction: sim.byFunction, totals: sim.totals } : null,
  });
}));

// ------------------------------------------------------------------ relatórios tabulares
function buildReport(db, type, s) {
  const { year, month, start, end, branchIds } = s;
  const ctx = loadContext(db, start, end, { historyDays: 26 * 7, futureDays: 14 });
  const bIds = [...ctx.branches.values()].filter((b) => b.active && (!branchIds || branchIds.includes(b.id))).map((b) => b.id);
  const emps = [...ctx.employees.values()].filter((e) => bIds.includes(e.branch_id)).sort((a, b) => a.branch_id - b.branch_id || a.name.localeCompare(b.name));
  const days = D.range(start, end);
  const per = `${D.MONTH_NAMES[month - 1]}/${year}`;
  const bName = (id) => ctx.branches.get(id)?.code || '';
  const fName = (id) => ctx.functions.get(id)?.name || '';
  const monthRows = (e) => days.map((d) => ctx.assignments.get(e.id)?.get(d)).filter(Boolean);

  switch (type) {
    case 'funcionarios': return {
      title: 'Cadastro de funcionários', subtitle: `${emps.length} funcionários`,
      columns: [{ key: 'registration', label: 'Matrícula', width: 9 }, { key: 'name', label: 'Nome', width: 26 }, { key: 'branch', label: 'Filial', width: 8 },
        { key: 'function', label: 'Função', width: 15 }, { key: 'type', label: 'Escala', width: 7 }, { key: 'hours', label: 'Horas/sem', width: 8, align: 'right' },
        { key: 'shift', label: 'Turno', width: 10 }, { key: 'float', label: 'Compartilhado', width: 10 }, { key: 'status', label: 'Situação', width: 9 }, { key: 'admission', label: 'Admissão', width: 10 }],
      rows: emps.map((e) => ({ registration: e.registration, name: e.name, branch: bName(e.branch_id), function: fName(e.function_id),
        type: ctx.scheduleTypes.get(e.schedule_type_id)?.code, hours: e.weekly_hours, shift: ctx.shifts.get(e.default_shift_id)?.name || '',
        float: e.can_float ? 'Sim' : 'Não', status: e.status, admission: e.admission_date ? e.admission_date.split('-').reverse().join('/') : '' })),
    };
    case 'horas': return {
      title: `Horas previstas, realizadas e extras – ${per}`,
      columns: [{ key: 'registration', label: 'Matrícula', width: 8 }, { key: 'name', label: 'Nome', width: 24 }, { key: 'branch', label: 'Filial', width: 7 },
        { key: 'days', label: 'Dias trab.', width: 7, align: 'right' }, { key: 'contract', label: 'Contratadas', width: 9, align: 'right' },
        { key: 'planned', label: 'Previstas', width: 9, align: 'right' }, { key: 'extra', label: 'Extras', width: 8, align: 'right' },
        { key: 'realized', label: 'Realizadas', width: 9, align: 'right' }, { key: 'balance', label: 'Saldo (prev.−contr.)', width: 11, align: 'right' }],
      rows: emps.map((e) => {
        const rows = monthRows(e); const w = rows.filter((a) => a.kind === 'trabalho');
        const absent = rows.filter((a) => ['ferias', 'afastamento'].includes(a.kind)).length;
        const contract = Math.round(ctx.dailyMinutes(e) * (ctx.scheduleTypes.get(e.schedule_type_id)?.work_days || 6) * (days.length - absent) / 7);
        const planned = w.reduce((s2, a) => s2 + D.workedMinutes(a) - (a.extra_minutes || 0), 0);
        const extra = w.reduce((s2, a) => s2 + (a.extra_minutes || 0), 0);
        const realized = w.reduce((s2, a) => s2 + (a.worked_minutes || 0), 0);
        return { registration: e.registration, name: e.name, branch: bName(e.branch_id), days: w.length, contract: hm(contract), planned: hm(planned),
          extra: hm(extra), realized: realized ? hm(realized) : '—', balance: hm(planned - contract), _color: extra > 0 ? '#b45309' : undefined };
      }),
    };
    case 'domingos': {
      const sundays = days.filter((d) => D.weekday(d) === 0);
      const hist = []; for (let x = D.addDays(D.weekStart(D.addDays(start, -26 * 7)), 6); x < start; x = D.addDays(x, 7)) hist.push(x);
      return {
        title: `Domingos trabalhados – ${per}`, subtitle: 'Histórico considera as últimas 26 semanas',
        columns: [{ key: 'name', label: 'Nome', width: 24 }, { key: 'branch', label: 'Filial', width: 7 }, { key: 'function', label: 'Função', width: 13 },
          ...sundays.map((d) => ({ key: d, label: d.slice(8) + '/' + d.slice(5, 7), width: 6, align: 'center' })),
          { key: 'month', label: 'No mês', width: 6, align: 'right' }, { key: 'hist', label: '26 sem.', width: 6, align: 'right' }, { key: 'rate', label: '% dom.', width: 6, align: 'right' }],
        rows: emps.map((e) => {
          const r = { name: e.name, branch: bName(e.branch_id), function: fName(e.function_id) };
          let n = 0;
          for (const d of sundays) { const a = ctx.assignments.get(e.id)?.get(d); r[d] = !a ? '' : a.kind === 'trabalho' ? `T${a.branch_id !== e.branch_id ? '*' : ''}` : a.kind === 'folga' ? 'F' : a.kind.slice(0, 2).toUpperCase(); if (a?.kind === 'trabalho') n++; }
          const h = hist.filter((x) => ctx.assignments.get(e.id)?.get(x)?.kind === 'trabalho').length;
          return { ...r, month: n, hist: h, rate: hist.length ? `${Math.round((h / hist.length) * 100)}%` : '—' };
        }),
      };
    }
    case 'folgas': return {
      title: `Folgas, férias e afastamentos – ${per}`,
      columns: [{ key: 'name', label: 'Nome', width: 24 }, { key: 'branch', label: 'Filial', width: 7 }, { key: 'type', label: 'Escala', width: 6 },
        { key: 'folga', label: 'Folgas', width: 7, align: 'right' }, { key: 'dom', label: 'Folgas dom.', width: 8, align: 'right' }, { key: 'ff', label: 'Folga feriado', width: 8, align: 'right' },
        { key: 'cp', label: 'Compensação', width: 8, align: 'right' }, { key: 'fe', label: 'Férias', width: 7, align: 'right' }, { key: 'af', label: 'Afast.', width: 7, align: 'right' }, { key: 'ft', label: 'Faltas', width: 6, align: 'right' }],
      rows: emps.map((e) => {
        const rows = monthRows(e); const c = (k) => rows.filter((a) => a.kind === k).length;
        return { name: e.name, branch: bName(e.branch_id), type: ctx.scheduleTypes.get(e.schedule_type_id)?.code, folga: c('folga'),
          dom: rows.filter((a) => a.kind === 'folga' && D.weekday(a.date) === 0).length, ff: c('folga_feriado'), cp: c('compensacao'), fe: c('ferias'), af: c('afastamento'), ft: c('falta') };
      }),
    };
    case 'cobertura': {
      const cov = coverageMatrix(ctx, start, end, bIds);
      return {
        title: `Cobertura dos postos de trabalho – ${per}`,
        columns: [{ key: 'date', label: 'Data', width: 9 }, { key: 'wd', label: 'Dia', width: 5 }, { key: 'branch', label: 'Filial', width: 22 },
          { key: 'status', label: 'Situação', width: 10 }, { key: 'required', label: 'Postos', width: 7, align: 'right' }, { key: 'covered', label: 'Cobertos', width: 7, align: 'right' },
          { key: 'working', label: 'Trabalhando', width: 8, align: 'right' }, { key: 'pct', label: 'Cobertura', width: 8, align: 'right' }],
        rows: cov.byDayBranch.map((c) => ({ date: c.date.split('-').reverse().join('/'), wd: D.WEEKDAY_SHORT[D.weekday(c.date)], branch: ctx.branches.get(c.branch_id)?.name,
          status: !c.open ? 'Fechada' : c.holiday ? `Feriado` : 'Aberta', required: c.required, covered: c.covered, working: c.working,
          pct: c.required ? `${pct(c.covered, c.required)}%` : '—', _color: c.open && c.covered < c.required ? '#b91c1c' : undefined })),
      };
    }
    case 'conflitos': {
      const { issues } = validate(ctx, { start, end, branchIds: bIds });
      return {
        title: `Conflitos e alertas de regras – ${per}`, subtitle: `${issues.length} ocorrências`,
        columns: [{ key: 'severity', label: 'Gravidade', width: 8 }, { key: 'date', label: 'Data', width: 8 }, { key: 'branch', label: 'Filial', width: 16 },
          { key: 'employee', label: 'Funcionário', width: 20 }, { key: 'message', label: 'Ocorrência', width: 50 }],
        rows: issues.sort((a, b) => (a.date || '').localeCompare(b.date || '')).map((i) => ({ severity: i.severity, date: i.date ? i.date.split('-').reverse().join('/') : '',
          branch: i.branch_name || '', employee: i.employee_name || '', message: i.message, _color: i.severity === 'bloqueio' ? '#b91c1c' : undefined })),
      };
    }
    case 'dimensionamento': {
      const sim = simulate(db, { branchIds: bIds }).baseline;
      return {
        title: 'Dimensionamento de quadro e contratações', subtitle: `Fator de presença ${sim.params.phi} · total recomendado: ${sim.totals.totalHires} contratação(ões) (${sim.totals.reserveHires} de reserva técnica)`,
        columns: [{ key: 'branch', label: 'Filial', width: 20 }, { key: 'function', label: 'Função', width: 14 }, { key: 'weekly', label: 'Postos/sem', width: 8, align: 'right' },
          { key: 'sunday', label: 'Dom.', width: 5, align: 'right' }, { key: 'fte', label: 'FTE', width: 6, align: 'right' }, { key: 'required', label: 'Necessário', width: 8, align: 'right' },
          { key: 'available', label: 'Disponível', width: 8, align: 'right' }, { key: 'balance', label: 'Saldo', width: 6, align: 'right' },
          { key: 'realloc', label: 'Remanej.', width: 7, align: 'right' }, { key: 'hires', label: 'Contratar', width: 7, align: 'right' }, { key: 'binding', label: 'Fator limitante', width: 10 }],
        rows: sim.rows.map((r) => ({ branch: r.branch_name, function: r.function_name, weekly: r.demand.weekly, sunday: r.demand.sunday, fte: r.fte, required: r.required,
          available: r.available, balance: r.balance, realloc: r.coveredByReallocation, hires: r.hires, binding: r.binding, _color: r.balance < 0 ? '#b91c1c' : undefined })),
      };
    }
    case 'remanejamentos': {
      const rows = db.prepare(`SELECT t.*, e.name, e.registration, bf.code from_code, bt.code to_code, u.name created_by_name FROM transfers t
        JOIN employees e ON e.id = t.employee_id JOIN branches bf ON bf.id = t.from_branch_id JOIN branches bt ON bt.id = t.to_branch_id
        LEFT JOIN users u ON u.id = t.created_by WHERE t.start_date <= ? AND COALESCE(t.end_date, '9999-12-31') >= ? ORDER BY t.start_date`).all(end, start)
        .filter((t) => bIds.includes(t.from_branch_id) || bIds.includes(t.to_branch_id));
      return {
        title: `Transferências e remanejamentos – ${per}`,
        columns: [{ key: 'name', label: 'Funcionário', width: 22 }, { key: 'type', label: 'Tipo', width: 9 }, { key: 'from', label: 'De', width: 6 }, { key: 'to', label: 'Para', width: 6 },
          { key: 'start', label: 'Início', width: 8 }, { key: 'end', label: 'Fim', width: 8 }, { key: 'status', label: 'Situação', width: 8 }, { key: 'reason', label: 'Motivo', width: 24 }, { key: 'by', label: 'Responsável', width: 12 }],
        rows: rows.map((t) => ({ name: t.name, type: t.type, from: t.from_code, to: t.to_code, start: t.start_date.split('-').reverse().join('/'),
          end: t.end_date ? t.end_date.split('-').reverse().join('/') : '—', status: t.status, reason: t.reason || '', by: t.created_by_name || '' })),
      };
    }
    default: throw new HttpError(404, 'Relatório inexistente.');
  }
}

router.get('/:type', ah(async (req, res) => {
  const s = scope(req);
  const db = getDb();
  const format = req.query.format || 'json';
  const fname = `${req.params.type}-${s.year}-${String(s.month).padStart(2, '0')}`;
  if (req.params.type === 'escala') {
    if (format === 'xlsx') return sendFile(res, await scheduleXlsx(db, s), `${fname}.xlsx`);
    if (format === 'pdf') return sendFile(res, await schedulePdf(db, s), `${fname}.pdf`);
    throw new HttpError(400, 'Use format=xlsx ou format=pdf.');
  }
  const rep = buildReport(db, req.params.type, s);
  if (format === 'xlsx') return sendFile(res, await tableXlsx([rep]), `${fname}.xlsx`);
  if (format === 'pdf') return sendFile(res, await tablePdf([rep]), `${fname}.pdf`);
  res.json(rep);
}));

function sendFile(res, buf, name) {
  const type = name.endsWith('.pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send(Buffer.from(buf));
}

module.exports = router;
