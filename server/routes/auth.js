'use strict';
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { getDb } = require('../db');
const { sign, requireAuth } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { ah, HttpError } = require('../lib/http');

const attempts = new Map(); // proteção simples contra força bruta
router.post('/login', ah(async (req, res) => {
  const { email, password } = req.body || {};
  const key = `${req.ip}|${String(email).toLowerCase()}`;
  const a = attempts.get(key) || { n: 0, until: 0 };
  if (a.until > Date.now()) throw new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos.');
  const db = getDb();
  const u = db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').get(String(email || '').trim());
  if (!u || !u.active || !bcrypt.compareSync(String(password || ''), u.password_hash)) {
    a.n++; if (a.n >= 5) { a.until = Date.now() + 5 * 60000; a.n = 0; }
    attempts.set(key, a);
    throw new HttpError(401, 'E-mail ou senha inválidos.');
  }
  attempts.delete(key);
  db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(u.id);
  audit(db, { userId: u.id, userName: u.name, action: 'login', entity: 'usuario', entityId: u.id, summary: 'Acesso ao sistema' });
  res.json({ token: sign(u), mustChangePassword: !!u.must_change_password });
}));

router.get('/me', requireAuth, (req, res) => res.json(req.user));

router.post('/change-password', requireAuth, ah(async (req, res) => {
  const { current, password } = req.body || {};
  const db = getDb();
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!bcrypt.compareSync(String(current || ''), u.password_hash)) throw new HttpError(400, 'Senha atual incorreta.');
  if (!password || password.length < 8) throw new HttpError(400, 'A nova senha deve ter pelo menos 8 caracteres.');
  db.prepare("UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = datetime('now') WHERE id = ?").run(bcrypt.hashSync(password, 10), u.id);
  audit(db, { userId: u.id, userName: u.name, action: 'update', entity: 'usuario', entityId: u.id, summary: 'Senha alterada' });
  res.json({ ok: true });
}));

module.exports = router;
