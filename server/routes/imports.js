'use strict';
const router = require('express').Router();
const multer = require('multer');
const { getDb } = require('../db');
const { requirePerm } = require('../middleware/auth');
const { importEmployees, importBranches, importAssignments, template } = require('../services/importer');
const { ah, HttpError, int } = require('../lib/http');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });
const file = (req) => {
  if (!req.file) throw new HttpError(400, 'Envie um arquivo .xlsx.');
  if (!/\.xlsx$/i.test(req.file.originalname)) throw new HttpError(400, 'Formato não suportado: envie uma planilha .xlsx (Excel).');
  return req.file.buffer;
};
const dry = (req) => req.body.dry_run === 'true' || req.body.dry_run === '1';

router.get('/templates/:kind', ah(async (req, res) => {
  const buf = await template(req.params.kind, getDb());
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="modelo-${req.params.kind}.xlsx"`);
  res.send(Buffer.from(buf));
}));
router.post('/employees', requirePerm('import'), upload.single('file'), ah(async (req, res) => {
  res.json(await importEmployees(getDb(), file(req), { dryRun: dry(req), user: req.user }));
}));
router.post('/branches', requirePerm('import'), upload.single('file'), ah(async (req, res) => {
  res.json(await importBranches(getDb(), file(req), { dryRun: dry(req), user: req.user }));
}));
router.post('/assignments', requirePerm('import'), upload.single('file'), ah(async (req, res) => {
  res.json(await importAssignments(getDb(), file(req), { year: int(req.body.year), month: int(req.body.month), dryRun: dry(req),
    lock: req.body.lock !== 'false', user: req.user }));
}));
module.exports = router;
