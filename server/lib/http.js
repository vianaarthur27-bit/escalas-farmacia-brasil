'use strict';
class HttpError extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; Object.assign(this, extra); }
}
/** Envolve handlers assíncronos repassando erros ao middleware. */
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const int = (v, def = null) => (v === undefined || v === null || v === '' ? def : Number.parseInt(v, 10));
const bool = (v) => (v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0);
const json = (v, def = []) => JSON.stringify(Array.isArray(v) || (v && typeof v === 'object') ? v : def);
const required = (obj, fields) => {
  const missing = fields.filter((f) => obj[f] === undefined || obj[f] === null || obj[f] === '');
  if (missing.length) throw new HttpError(400, `Campos obrigatórios: ${missing.join(', ')}`);
};
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
module.exports = { HttpError, ah, int, bool, json, required, isDate, isTime };
