'use strict';
/** Utilitários de data sem fuso horário (datas ISO YYYY-MM-DD tratadas em UTC). */

function parse(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function fmt(date) {
  return date.toISOString().slice(0, 10);
}
function addDays(iso, n) {
  const d = parse(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return fmt(d);
}
function weekday(iso) {
  return parse(iso).getUTCDay(); // 0 = domingo
}
function diffDays(a, b) {
  return Math.round((parse(b) - parse(a)) / 86400000);
}
function range(start, end) {
  const out = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}
function monthBounds(year, month) {
  const start = `${year}-${String(month).padStart(2, '0')}-01`;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const end = `${year}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
  return { start, end };
}
/** Segunda-feira da semana (semana de segunda a domingo). */
function weekStart(iso) {
  const wd = weekday(iso);
  return addDays(iso, wd === 0 ? -6 : 1 - wd);
}
function toMinutes(hhmm) {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
}
function fromMinutes(min) {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
/** Duração bruta (fim - início), cruzando a meia-noite se necessário. */
function spanMinutes(start, end) {
  const s = toMinutes(start), e = toMinutes(end);
  if (s == null || e == null) return 0;
  return e > s ? e - s : e + 1440 - s;
}
/** Minutos trabalhados = duração - intervalo + extras. */
function workedMinutes(a) {
  if (!a || a.kind !== 'trabalho' || !a.start_time || !a.end_time) return 0;
  return Math.max(0, spanMinutes(a.start_time, a.end_time) - (a.break_minutes || 0)) + (a.extra_minutes || 0);
}
const WEEKDAY_NAMES = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Feriado'];
const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Fer'];
const MONTH_NAMES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

module.exports = {
  parse, fmt, addDays, weekday, diffDays, range, monthBounds, weekStart,
  toMinutes, fromMinutes, spanMinutes, workedMinutes, WEEKDAY_NAMES, WEEKDAY_SHORT, MONTH_NAMES,
};
