'use strict';
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { getDb } = require('../db');
const { requireRole } = require('../middleware/auth');
const { audit } = require('../lib/audit');
const { ah, HttpError, required, bool } = require('../lib/http');

router.use(requireRole('admin'));
const ROLES = ['admin', 'gestor', 'supervisor', 'consulta'];

router.get('/', (req, res) => {
  const db = getDb();
  const users = db.prepare('SELECT id,name,email,role,all_branches,active,last_login_at,created_at FROM users ORDER BY name').all();
  const ub = db.prepare('SELECT * FROM user_branches').all();
  res.json(users.map((u) => ({ ...u, branch_ids: ub.filter((x) => x.user_id === u.id).map((x) => x.branch_id) })));
});

function saveBranches(db, id, branchIds) {
  db.prepare('DELETE FROM user_branches WHERE user_id = ?').run(id);
  for (const b of branchIds || []) db.prepare('INSERT INTO user_branches VALUES (?,?)').run(id, b);
}

router.post('/', ah(async (req, res) => {
  const b = req.body;
  required(b, ['name', 'email', 'password', 'role']);
  if (!ROLES.includes(b.role)) throw new HttpError(400, 'Perfil inválido.');
  if (b.password.length < 8) throw new HttpError(400, 'A senha deve ter pelo menos 8 caracteres.');
  const db = getDb();
  if (db.prepare('SELECT 1 FROM users WHERE email = ? COLLATE NOCASE').get(b.email)) throw new HttpError(409, 'E-mail já cadastrado.');
  const id = db.transaction(() => {
    const id = db.prepare('INSERT INTO users (name,email,password_hash,role,all_branches,must_change_password) VALUES (?,?,?,?,?,1)')
      .run(b.name, b.email.trim(), bcrypt.hashSync(b.password, 10), b.role, bool(b.all_branches ?? 1)).lastInsertRowid;
    saveBranches(db, id, b.branch_ids);
    audit(db, { userId: req.user.id, userName: req.user.name, action: 'create', entity: 'usuario', entityId: id, summary: `Usuário ${b.name} (${b.role}) criado` });
    return id;
  })();
  res.status(201).json({ id });
}));

router.put('/:id', ah(async (req, res) => {
  const b = req.body;
  const db = getDb();
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!u) throw new HttpError(404, 'Usuário não encontrado.');
  if (b.role && !ROLES.includes(b.role)) throw new HttpError(400, 'Perfil inválido.');
  if (u.id === req.user.id && (b.active === 0 || b.active === false || (b.role && b.role !== 'admin'))) throw new HttpError(400, 'Você não pode desativar ou rebaixar o próprio usuário.');
  db.transaction(() => {
    db.prepare(`UPDATE users SET name=?, email=?, role=?, all_branches=?, active=?, updated_at=datetime('now') WHERE id=?`)
      .run(b.name ?? u.name, b.email ?? u.email, b.role ?? u.role, bool(b.all_branches ?? u.all_branches), bool(b.active ?? u.active), u.id);
    if (b.password) {
      if (b.password.length < 8) throw new HttpError(400, 'A senha deve ter pelo menos 8 caracteres.');
      db.prepare('UPDATE users SET password_hash=?, must_change_password=1 WHERE id=?').run(bcrypt.hashSync(b.password, 10), u.id);
    }
    if (b.branch_ids) saveBranches(db, u.id, b.branch_ids);
    audit(db, { userId: req.user.id, userName: req.user.name, action: 'update', entity: 'usuario', entityId: u.id, summary: `Usuário ${u.name} atualizado`,
      before: { role: u.role, active: u.active }, after: { role: b.role, active: b.active, passwordReset: !!b.password } });
  })();
  res.json({ ok: true });
}));

module.exports = router;
