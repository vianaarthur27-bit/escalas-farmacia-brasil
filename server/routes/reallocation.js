'use strict';
const router = require('express').Router();
const { getDb } = require('../db');
const { requirePerm, canBranch } = require('../middleware/auth');
const { analyze, applyReallocation } = require('../services/reallocation');
const { ah, HttpError, isDate, required } = require('../lib/http');

router.get('/', ah(async (req, res) => {
  const { start, end } = req.query;
  if (!isDate(start) || !isDate(end) || end < start) throw new HttpError(400, 'Período inválido.');
  const days = (new Date(end) - new Date(start)) / 86400000;
  if (days > 62) throw new HttpError(400, 'Selecione no máximo 2 meses.');
  res.json(analyze(getDb(), { start, end }));
}));
router.post('/apply', requirePerm('transfers:write'), ah(async (req, res) => {
  const b = req.body; required(b, ['employee_id', 'date', 'to_branch_id']);
  if (!canBranch(req.user, b.to_branch_id)) throw new HttpError(403, 'Sem acesso à filial de destino.');
  if (b.force && !['admin', 'gestor'].includes(req.user.role)) throw new HttpError(403, 'Apenas gestores podem forçar.');
  res.json(applyReallocation(getDb(), { ...b, user: req.user }));
}));
module.exports = router;
