'use strict';
const router = require('express').Router();
const { getDb } = require('../db');
const { sundayOverview, employeeSundayHistory } = require('../services/sundays');
const { ah, HttpError, int } = require('../lib/http');

router.get('/', ah(async (req, res) => {
  const year = int(req.query.year), month = int(req.query.month);
  if (!year || !month) throw new HttpError(400, 'Informe ano e mês.');
  const closed = String(req.query.closed || '').split(',').filter(Boolean).map(Number);
  res.json(sundayOverview(getDb(), { year, month, closedBranchIds: closed, branchIds: req.user.branchIds }));
}));
router.get('/employee/:id', ah(async (req, res) => {
  res.json(employeeSundayHistory(getDb(), Number(req.params.id), int(req.query.weeks, 52)));
}));
module.exports = router;
