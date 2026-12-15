'use strict';
const { fmt, addDays } = require('./dates');

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher). */
function easter(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return fmt(new Date(Date.UTC(year, month - 1, day)));
}

/**
 * Feriados nacionais (Lei 662/49, 6.802/80, 14.759/23) + Sexta-feira Santa
 * e o feriado estadual do Rio Grande do Sul (20 de setembro).
 * Pontos facultativos (Carnaval, Corpus Christi) não são incluídos: podem ser
 * cadastrados como feriado municipal/filial quando aplicável.
 */
function generateHolidays(year, { includeState = true } = {}) {
  const p = (m, d) => `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const list = [
    { date: p(1, 1), name: 'Confraternização Universal', scope: 'nacional' },
    { date: addDays(easter(year), -2), name: 'Sexta-feira Santa', scope: 'nacional' },
    { date: p(4, 21), name: 'Tiradentes', scope: 'nacional' },
    { date: p(5, 1), name: 'Dia do Trabalho', scope: 'nacional' },
    { date: p(9, 7), name: 'Independência do Brasil', scope: 'nacional' },
    { date: p(10, 12), name: 'Nossa Senhora Aparecida', scope: 'nacional' },
    { date: p(11, 2), name: 'Finados', scope: 'nacional' },
    { date: p(11, 15), name: 'Proclamação da República', scope: 'nacional' },
    { date: p(11, 20), name: 'Dia Nacional de Zumbi e da Consciência Negra', scope: 'nacional' },
    { date: p(12, 25), name: 'Natal', scope: 'nacional' },
  ];
  if (includeState) list.push({ date: p(9, 20), name: 'Revolução Farroupilha (RS)', scope: 'estadual' });
  return list.sort((a, b) => a.date.localeCompare(b.date));
}

module.exports = { easter, generateHolidays };
