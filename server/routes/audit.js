'use strict';
const router = require('express').Router();
const { getDb } = require('../db');
const { requireRole } = require('../middleware/auth');
const { int } = require('../lib/http');

router.get('/', requireRole('admin', 'gestor', 'supervisor'), (req, res) => {
  const { entity, action, user_id, q, from, to, branch_id } = req.query;
  const where = []; const args = [];
  if (entity) { where.push('entity = ?'); args.push(entity); }
  if (action) { where.push('action = ?'); args.push(action); }
  if (user_id) { where.push('user_id = ?'); args.push(user_id); }
  if (branch_id) { where.push('branch_id = ?'); args.push(branch_id); }
  if (q) { where.push('(summary LIKE ? OR user_name LIKE ?)'); args.push(`%${q}%`, `%${q}%`); }
  if (from) { where.push('created_at >= ?'); args.push(from); }
  if (to) { where.push('created_at <= ?'); args.push(`${to} 23:59:59`); }
  if (req.user.branchIds) { where.push(`(branch_id IS NULL OR branch_id IN (${req.user.branchIds.map(() => '?').join(',') || 'NULL'}))`); args.push(...req.user.branchIds); }
  const limit = Math.min(int(req.query.limit, 100), 500), offset = int(req.query.offset, 0);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDb();
  res.json({
    total: db.prepare(`SELECT COUNT(*) c FROM audit_log ${w}`).get(...args).c,
    rows: db.prepare(`SELECT * FROM audit_log ${w} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset),
  });
});
module.exports = router;
