'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { easter, generateHolidays } = require('../lib/holidays');
const D = require('../lib/dates');

test('Páscoa e feriados móveis', () => {
  assert.strictEqual(easter(2026), '2026-04-05');
  assert.strictEqual(easter(2027), '2027-03-28');
  const h = generateHolidays(2027).map((x) => x.date);
  assert.ok(h.includes('2027-03-26'), 'Sexta-feira Santa');
  assert.ok(h.includes('2027-09-20'), 'Revolução Farroupilha (RS)');
  assert.ok(h.includes('2027-11-20'), 'Consciência Negra');
});

test('Datas utilitárias', () => {
  assert.strictEqual(D.weekday('2026-12-13'), 0);
  assert.strictEqual(D.addDays('2026-12-31', 1), '2027-01-01');
  assert.deepStrictEqual(D.monthBounds(2027, 2), { start: '2027-02-01', end: '2027-02-28' });
});
