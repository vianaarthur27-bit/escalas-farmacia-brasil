'use strict';
const D = require('./dates');

function breakFor(ctx, e, sh, worked) {
  const { rules } = ctx;
  if (e.break_minutes != null) return e.break_minutes;
  if (worked > 360) return Math.max(sh?.break_minutes ?? 60, rules.min_break_over_6h || 60);
  if (worked > 240) return rules.min_break_4_6h || 15;
  return 0;
}

/**
 * Horário do dia para um funcionário num turno. Duração = jornada contratual diária
 * (horas semanais ÷ dias de trabalho da escala) + intervalo. Turnos que começam após
 * o meio-dia são ancorados no término (fechamento); os demais, no início.
 *
 * Com branchId e date, o horário é encaixado no funcionamento da filial naquele dia:
 * a entrada nunca antes da abertura e a saída nunca depois do fechamento. Se a loja
 * fica aberta menos tempo que a jornada, a jornada do dia é reduzida.
 */
function computeTimes(ctx, e, shiftId, branchId = null, date = null) {
  const sh = ctx.shifts.get(shiftId);
  const daily = ctx.dailyMinutes(e);
  let brk = breakFor(ctx, e, sh, daily);
  let s, en;
  if (e.work_start && e.work_end && (shiftId === e.default_shift_id || !sh)) {
    s = D.toMinutes(e.work_start); en = s + D.spanMinutes(e.work_start, e.work_end);
  } else if (e.work_start && shiftId === e.default_shift_id) {
    s = D.toMinutes(e.work_start); en = s + daily + brk;
  } else if (!sh) {
    s = 480; en = s + daily + brk;
  } else if (D.toMinutes(sh.start_time) >= 720 && D.toMinutes(sh.end_time) > D.toMinutes(sh.start_time)) {
    en = D.toMinutes(sh.end_time); s = en - daily - brk;
  } else {
    s = D.toMinutes(sh.start_time); en = s + daily + brk;
  }

  const win = branchId && date ? storeWindow(ctx, branchId, date) : null;
  if (win) {
    const len = en - s;
    if (s < win.open) { s = win.open; en = s + len; }
    if (en > win.close) { en = win.close; s = Math.max(win.open, en - len); }
    const L = en - s;
    if (L < len && e.break_minutes == null) {
      // jornada encurtada pelo horário da loja: recalcula o intervalo legal (CLT art. 71)
      const b15 = ctx.rules.min_break_4_6h || 15;
      brk = L - b15 > 360 ? brk : L > 240 ? Math.min(brk, b15) : 0;
    }
  }
  return { start_time: D.fromMinutes(s), end_time: D.fromMinutes(en), break_minutes: brk };
}

/** Janela de funcionamento da filial no dia (minutos), ou null se não houver horário definido / 24h. */
function storeWindow(ctx, branchId, date) {
  const b = ctx.branches.get(branchId);
  if (!b || b.is_24h) return null;
  const info = ctx.dayInfo(branchId, date);
  const h = info.hours;
  if (!info.open || !h || !h.open_time || !h.close_time) return null;
  const open = D.toMinutes(h.open_time);
  let close = D.toMinutes(h.close_time);
  if (close <= open) close += 1440; // fecha após a meia-noite
  return { open, close };
}

module.exports = { computeTimes, storeWindow };
