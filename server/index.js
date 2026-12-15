'use strict';
const path = require('path');
const fs = require('fs');
const express = require('express');
const { getDb, DB_FILE } = require('./db');
const { requireAuth } = require('./middleware/auth');
const D = require('./lib/dates');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '5mb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

app.get('/api/health', (req, res) => res.json({ ok: true, db: path.basename(DB_FILE) }));
app.use('/api/auth', require('./routes/auth'));
app.use('/api', requireAuth);
app.use('/api/users', require('./routes/users'));
app.use('/api/catalog', require('./routes/catalog'));
app.use('/api/branches', require('./routes/branches'));
app.use('/api/employees', require('./routes/employees'));
app.use('/api/schedules', require('./routes/schedules'));
app.use('/api/sundays', require('./routes/sundays'));
app.use('/api/reallocation', require('./routes/reallocation'));
app.use('/api/simulator', require('./routes/simulator'));
app.use('/api/reports', require('./routes/reports'));
app.use('/api/imports', require('./routes/imports'));
app.use('/api/audit', require('./routes/audit'));
app.use('/api', (req, res) => res.status(404).json({ error: 'Rota não encontrada.' }));

// Frontend compilado
const dist = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.get(/^\/(?!api).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

// Erros
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || (err.code === 'SQLITE_CONSTRAINT_FOREIGNKEY' ? 409 : err.code?.startsWith?.('SQLITE_CONSTRAINT') ? 409 : 500);
  if (status >= 500) console.error(err);
  const msg = status >= 500 ? 'Erro interno. Tente novamente ou contate o suporte.'
    : err.code === 'SQLITE_CONSTRAINT_FOREIGNKEY' ? 'Registro vinculado a outros dados: não pode ser removido.' : err.message;
  res.status(status).json({ error: msg, issues: err.issues, canForce: err.canForce });
});

/** Efetiva transferências definitivas cuja data chegou e encerra temporárias vencidas. */
function applyDueTransfers() {
  const db = getDb();
  const today = D.fmt(new Date());
  const due = db.prepare("SELECT * FROM transfers WHERE type = 'definitiva' AND status = 'ativa' AND start_date <= ?").all(today);
  for (const t of due) {
    db.prepare('UPDATE employees SET branch_id = ? WHERE id = ? AND branch_id != ?').run(t.to_branch_id, t.employee_id, t.to_branch_id);
    db.prepare("UPDATE transfers SET status = 'concluida' WHERE id = ?").run(t.id);
  }
  db.prepare("UPDATE transfers SET status = 'concluida' WHERE type = 'temporaria' AND status = 'ativa' AND end_date < ?").run(today);
}

if (require.main === module) {
  getDb();
  applyDueTransfers();
  setInterval(applyDueTransfers, 60 * 60 * 1000).unref();
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, () => console.log(`Farmácia Brasil – Gestão de Escalas em http://localhost:${port}`));
}

module.exports = { app, applyDueTransfers };
