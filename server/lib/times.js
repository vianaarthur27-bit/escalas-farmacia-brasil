'use strict';
const D = require('./dates');
/**
 * Horário do dia para um funcionário num turno. Duração = jornada contratual diária
 * (horas semanais ÷ dias de trabalho da escala) + intervalo. Turnos que começam após
 * o meio-dia são ancorados no término (fechamento); os demais, no início.
 */
function computeTimes(ctx, e, shiftId) {
  const { rules } = ctx;
  const sh = ctx.shifts.get(shiftId);
  const daily = ctx.dailyMinutes(e);
  const brk = e.break_minutes ?? (daily > 360 ? Math.max(sh?.break_minutes ?? 60, rules.min_break_over_6h || 60)
    : daily > 240 ? (rules.min_break_4_6h || 15) : 0);
  if (e.work_start && e.work_end && (shiftId === e.default_shift_id || !sh)) return { start_time: e.work_start, end_time: e.work_end, break_minutes: brk };
  if (e.work_start && shiftId === e.default_shift_id) return { start_time: e.work_start, end_time: D.fromMinutes(D.toMinutes(e.work_start) + daily + brk), break_minutes: brk };
  if (!sh) return { start_time: '08:00', end_time: D.fromMinutes(480 + daily + brk), break_minutes: brk };
  if (D.toMinutes(sh.start_time) >= 720 && D.toMinutes(sh.end_time) > D.toMinutes(sh.start_time)) {
    return { start_time: D.fromMinutes(D.toMinutes(sh.end_time) - daily - brk), end_time: sh.end_time, break_minutes: brk };
  }
  return { start_time: sh.start_time, end_time: D.fromMinutes(D.toMinutes(sh.start_time) + daily + brk), break_minutes: brk };
}
module.exports = { computeTimes };
