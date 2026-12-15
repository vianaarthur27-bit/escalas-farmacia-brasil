'use strict';
const router = require('express').Router();
const { getDb } = require('../db');
const { requirePerm } = require('../middleware/auth');
const { simulate } = require('../services/simulator');
const { audit } = require('../lib/audit');
const { ah, HttpError, required } = require('../lib/http');

router.post('/run', ah(async (req, res) => res.json(simulate(getDb(), req.body || {}))));

router.get('/scenarios', (req, res) => {
  res.json(getDb().prepare(`SELECT s.id, s.name, s.description, s.params, s.created_at, s.updated_at, u.name created_by_name FROM scenarios s
    LEFT JOIN users u ON u.id = s.created_by ORDER BY s.updated_at DESC`).all().map((s) => ({ ...s, params: JSON.parse(s.params) })));
});
router.post('/scenarios', requirePerm('simulator:write'), ah(async (req, res) => {
  const b = req.body; required(b, ['name', 'params']);
  const db = getDb();
  const result = simulate(db, b.params);
  const id = db.prepare('INSERT INTO scenarios (name, description, params, result, created_by) VALUES (?,?,?,?,?)')
    .run(b.name, b.description || null, JSON.stringify(b.params), JSON.stringify(result.diff || result.baseline.totals), req.user.id).lastInsertRowid;
  audit(db, { userId: req.user.id, userName: req.user.name, action: 'create', entity: 'cenario', entityId: id, summary: `Cenário "${b.name}" salvo` });
  res.status(201).json({ id });
}));
router.delete('/scenarios/:id', requirePerm('simulator:write'), ah(async (req, res) => {
  const db = getDb();
  const s = db.prepare('SELECT * FROM scenarios WHERE id = ?').get(req.params.id);
  if (!s) throw new HttpError(404, 'Cenário não encontrado.');
  db.prepare('DELETE FROM scenarios WHERE id = ?').run(s.id);
  audit(db, { userId: req.user.id, userName: req.user.name, action: 'delete', entity: 'cenario', entityId: s.id, summary: `Cenário "${s.name}" excluído` });
  res.json({ ok: true });
}));
module.exports = router;
