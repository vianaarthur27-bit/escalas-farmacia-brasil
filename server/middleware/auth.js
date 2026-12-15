'use strict';
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getDb } = require('../db');

/** Segredo JWT: variável de ambiente ou arquivo gerado na primeira execução. */
function secret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const dir = process.env.DATA_DIR || path.join(__dirname, '..', '..', 'data');
  const f = path.join(dir, '.jwt_secret');
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(48).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(f, 'utf8').trim();
}
const SECRET = secret();

/**
 * Perfis de acesso:
 *  admin      – tudo, inclusive usuários e regras.
 *  gestor     – todas as filiais: cadastros, escalas, remanejamentos, simulador, relatórios.
 *  supervisor – edita escalas, funcionários e ausências das filiais atribuídas; consulta as demais.
 *  consulta   – somente leitura das filiais atribuídas.
 */
const PERMISSIONS = {
  admin: ['*'],
  gestor: ['branches:write', 'employees:write', 'schedules:write', 'schedules:generate', 'schedules:publish',
    'transfers:write', 'simulator:write', 'import', 'settings:write', 'reports'],
  supervisor: ['employees:write', 'schedules:write', 'schedules:generate', 'transfers:write', 'simulator:write', 'reports'],
  consulta: ['reports'],
};

function sign(user) {
  return jwt.sign({ uid: user.id }, SECRET, { expiresIn: '12h' });
}

function loadUser(id) {
  const db = getDb();
  const u = db.prepare('SELECT id,name,email,role,all_branches,active,must_change_password FROM users WHERE id=?').get(id);
  if (!u || !u.active) return null;
  u.branchIds = u.all_branches ? null : db.prepare('SELECT branch_id FROM user_branches WHERE user_id=?').all(id).map((r) => r.branch_id);
  u.permissions = PERMISSIONS[u.role] || [];
  return u;
}

function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : req.query.token;
  if (!token) return res.status(401).json({ error: 'Não autenticado.' });
  try {
    const payload = jwt.verify(token, SECRET);
    const user = loadUser(payload.uid);
    if (!user) return res.status(401).json({ error: 'Usuário inativo ou inexistente.' });
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: 'Sessão expirada. Entre novamente.' });
  }
}

function can(user, perm) {
  return user.permissions.includes('*') || user.permissions.includes(perm);
}
/** Usuário pode alterar dados desta filial? */
function canBranch(user, branchId) {
  if (user.role === 'admin' || user.role === 'gestor') return true;
  if (!user.branchIds) return true;
  return user.branchIds.includes(Number(branchId));
}
function requirePerm(perm) {
  return (req, res, next) => (can(req.user, perm) ? next() : res.status(403).json({ error: 'Você não tem permissão para esta operação.' }));
}
function requireRole(...roles) {
  return (req, res, next) => (roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Acesso restrito.' }));
}
/** Lista de filiais visíveis (null = todas). */
function visibleBranches(user) {
  return user.branchIds;
}

module.exports = { sign, requireAuth, requirePerm, requireRole, can, canBranch, visibleBranches, PERMISSIONS };
