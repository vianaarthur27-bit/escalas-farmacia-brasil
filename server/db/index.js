'use strict';
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const { DEFAULT_RULES } = require('./defaultRules');
const { generateHolidays } = require('../lib/holidays');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', '..', 'data');
const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'escalas.db');

let db;

function getDb() {
  if (db) return db;
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  db = new Database(DB_FILE);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  seedDefaults(db);
  return db;
}

/** Migrações incrementais. A versão 1 é o esquema base. */
const MIGRATIONS = [
  { version: 1, up: (d) => d.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8')) },
];

function migrate(d) {
  d.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime(\'now\')))');
  const applied = new Set(d.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version));
  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue;
    d.transaction(() => {
      m.up(d);
      d.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(m.version);
    })();
  }
}

function seedDefaults(d) {
  const tx = d.transaction(() => {
    // Funções iniciais
    if (!d.prepare('SELECT COUNT(*) c FROM job_functions').get().c) {
      const ins = d.prepare('INSERT INTO job_functions (code,name,color,level,sort_order) VALUES (?,?,?,?,?)');
      ins.run('GER', 'Gerente', '#7c3aed', 4, 1);
      ins.run('SUB', 'Subgerente', '#2563eb', 3, 2);
      ins.run('BAL', 'Balconista', '#059669', 1, 3);
      ins.run('CX', 'Operador de caixa', '#d97706', 1, 4);
      ins.run('FAR', 'Farmacêutico', '#db2777', 2, 5);
      const id = (c) => d.prepare('SELECT id FROM job_functions WHERE code=?').get(c).id;
      const cov = d.prepare('INSERT OR IGNORE INTO function_coverage (function_id, covers_function_id) VALUES (?,?)');
      cov.run(id('GER'), id('SUB'));
      cov.run(id('GER'), id('BAL'));
      cov.run(id('GER'), id('CX'));
      cov.run(id('SUB'), id('BAL'));
      cov.run(id('SUB'), id('CX'));
      cov.run(id('BAL'), id('CX'));
    }
    // Turnos iniciais
    if (!d.prepare('SELECT COUNT(*) c FROM shifts').get().c) {
      const ins = d.prepare('INSERT INTO shifts (code,name,start_time,end_time,break_minutes,color,sort_order) VALUES (?,?,?,?,?,?,?)');
      ins.run('M', 'Manhã', '07:00', '15:20', 60, '#0ea5e9', 1);
      ins.run('I', 'Intermediário', '10:00', '18:20', 60, '#8b5cf6', 2);
      ins.run('T', 'Tarde/Noite', '13:40', '22:00', 60, '#f59e0b', 3);
    }
    // Tipos de escala
    if (!d.prepare('SELECT COUNT(*) c FROM schedule_types').get().c) {
      const ins = d.prepare('INSERT INTO schedule_types (code,name,work_days,rest_days,weekly_hours,daily_hours,description) VALUES (?,?,?,?,?,?,?)');
      ins.run('6x1', 'Escala 6x1', 6, 1, 44, 7.33, 'Seis dias de trabalho e um dia de descanso semanal (7h20 diárias).');
      ins.run('5x2', 'Escala 5x2', 5, 2, 44, 8.8, 'Cinco dias de trabalho e dois dias de descanso (8h48 diárias).');
      ins.run('5x2-40', 'Escala 5x2 (40h)', 5, 2, 40, 8, 'Cinco dias de trabalho, 40 horas semanais (8h diárias).');
    }
    // Regras
    const insRule = d.prepare(`INSERT OR IGNORE INTO rules (key,value,type,category,label,description,severity,options,sort_order)
      VALUES (@key,@value,@type,@category,@label,@description,@severity,@options,@sort_order)`);
    DEFAULT_RULES.forEach((r, i) => insRule.run({
      ...r, value: JSON.stringify(r.value), options: r.options ? JSON.stringify(r.options) : null, sort_order: i,
    }));
    // EC 141/2026: atualiza valores que ainda estão no padrão antigo (44h semanais)
    d.prepare(`UPDATE rules SET value='2520', label=@label, description=@description WHERE key='max_weekly_minutes' AND value='2640'`)
      .run(DEFAULT_RULES.find((r) => r.key === 'max_weekly_minutes'));
    d.prepare(`UPDATE rules SET label=@label, description=@description WHERE key='enforce_weekly_rest_by_type'`)
      .run(DEFAULT_RULES.find((r) => r.key === 'enforce_weekly_rest_by_type'));
    // Feriados nacionais/estaduais do ano corrente e do próximo
    const y = new Date().getFullYear();
    const insH = d.prepare('INSERT OR IGNORE INTO holidays (date,name,scope,city,branch_id) VALUES (?,?,?,?,?)');
    for (const year of [y, y + 1]) {
      if (d.prepare("SELECT COUNT(*) c FROM holidays WHERE date LIKE ? AND scope IN ('nacional','estadual')").get(`${year}-%`).c) continue;
      for (const h of generateHolidays(year)) insH.run(h.date, h.name, h.scope, null, null);
    }
    // Administrador inicial
    if (!d.prepare('SELECT COUNT(*) c FROM users').get().c) {
      const email = process.env.ADMIN_EMAIL || 'admin@farmaciabrasil.local';
      const pass = process.env.ADMIN_PASSWORD || 'admin123';
      d.prepare('INSERT INTO users (name,email,password_hash,role,all_branches,must_change_password) VALUES (?,?,?,?,1,1)')
        .run('Administrador', email, bcrypt.hashSync(pass, 10), 'admin');
      console.log(`[setup] Usuário administrador criado: ${email} (troque a senha no primeiro acesso)`);
    }
  });
  tx();
}

function closeDb() {
  if (db) { db.close(); db = undefined; }
}

module.exports = { getDb, closeDb, DB_FILE };
