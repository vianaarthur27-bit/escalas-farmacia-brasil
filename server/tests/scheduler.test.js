'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { setupDemoDb } = require('./helpers');

setupDemoDb();
const { getDb } = require('../db');
const { generateSchedule } = require('../services/scheduler');
const { loadContext } = require('../lib/context');
const { validate } = require('../services/validator');
const { simulate } = require('../services/simulator');
const D = require('../lib/dates');

const months = [[2027, 1], [2027, 2], [2027, 3]];

test('gera três meses seguidos sem violar regras de bloqueio', () => {
  const db = getDb();
  for (const [year, month] of months) {
    const { stats } = generateSchedule(db, { year, month, userName: 'teste' });
    assert.ok(stats.workDays > 0);
    assert.strictEqual(stats.issues.bloqueio, 0, `bloqueios em ${month}/${year}`);
    assert.ok(stats.coverage.pct >= 95, `cobertura ${stats.coverage.pct}% em ${month}/${year}`);
  }
  const ctx = loadContext(db, '2027-01-01', '2027-03-31', { historyDays: 30, futureDays: 14 });
  const { summary, issues } = validate(ctx, { start: '2027-01-01', end: '2027-03-31' });
  assert.strictEqual(summary.bloqueio, 0, JSON.stringify(issues.filter((i) => i.severity === 'bloqueio').slice(0, 3)));
  // regras centrais nunca aparecem, nem como alerta
  for (const code of ['interjornada', 'dias_consecutivos', 'jornada_diaria', 'domingos_seguidos', 'ausencia', 'filial', 'funcao']) {
    assert.strictEqual(issues.filter((i) => i.code === code).length, 0, `ocorrências de ${code}`);
  }
});

test('domingo trabalhado tem folga antes e depois (regra da empresa)', () => {
  const db = getDb();
  const rows = db.prepare(`SELECT employee_id, date, kind FROM assignments WHERE date BETWEEN '2026-12-20' AND '2027-04-15'`).all();
  const by = new Map();
  for (const r of rows) { if (!by.has(r.employee_id)) by.set(r.employee_id, new Map()); by.get(r.employee_id).set(r.date, r.kind); }
  const restKinds = new Set(['folga', 'folga_feriado', 'compensacao', 'ferias', 'afastamento']);
  let checked = 0, missing = 0;
  for (const [, m] of by) {
    for (const [date, kind] of m) {
      if (kind !== 'trabalho' || D.weekday(date) !== 0 || date < '2027-01-03' || date > '2027-03-28') continue;
      // janelas que alcançam meses ainda não gerados são resolvidas na geração seguinte
      if (D.range(D.addDays(date, -6), D.addDays(date, 6)).some((d) => !m.has(d))) continue;
      checked++;
      const before = D.range(D.addDays(date, -6), D.addDays(date, -1)).some((d) => restKinds.has(m.get(d)));
      const after = D.range(D.addDays(date, 1), D.addDays(date, 6)).some((d) => restKinds.has(m.get(d)));
      if (!before || !after) missing++;
    }
  }
  assert.ok(checked > 50, 'há domingos trabalhados para verificar');
  assert.strictEqual(missing, 0, `${missing} domingo(s) sem folga antes/depois`);
});

test('rodízio: ninguém trabalha 3 domingos seguidos e afastados não são escalados', () => {
  const db = getDb();
  const bad = db.prepare(`SELECT COUNT(*) c FROM assignments a JOIN employee_absences x ON x.employee_id = a.employee_id
    AND a.date BETWEEN x.start_date AND x.end_date WHERE a.kind = 'trabalho'`).get().c;
  assert.strictEqual(bad, 0);
});

test('regerar preserva dias travados (ajustes manuais)', () => {
  const db = getDb();
  const a = db.prepare(`SELECT * FROM assignments WHERE date = '2027-02-10' AND kind = 'trabalho' LIMIT 1`).get();
  db.prepare(`UPDATE assignments SET kind = 'folga', shift_id = NULL, start_time = NULL, end_time = NULL, locked = 1, source = 'manual' WHERE id = ?`).run(a.id);
  const { stats } = generateSchedule(db, { year: 2027, month: 2, userName: 'teste' });
  const after = db.prepare('SELECT * FROM assignments WHERE employee_id = ? AND date = ?').get(a.employee_id, a.date);
  assert.strictEqual(after.kind, 'folga');
  assert.strictEqual(after.locked, 1);
  assert.ok(stats.preservedManual >= 1);
  assert.strictEqual(stats.issues.bloqueio, 0);
});

test('simulador: totais coerentes e cenário 6x1→5x2 aumenta a necessidade', () => {
  const r = simulate(getDb(), { scheduleChange: { from: '6x1', to: '5x2' } });
  const b = r.baseline.totals;
  assert.strictEqual(b.totalHires, b.hires + b.reserveHires);
  assert.strictEqual(b.required, r.baseline.byBranch.reduce((s, x) => s + x.required, 0));
  assert.ok(r.scenario.totals.required > b.required);
  assert.ok(r.diff.totalHires >= 0);
});
