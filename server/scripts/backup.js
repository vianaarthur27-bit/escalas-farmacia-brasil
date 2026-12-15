'use strict';
/**
 * Cópia de segurança consistente do banco (API de backup online do SQLite: pode
 * rodar com o sistema em uso). Uso: npm run backup [-- pasta-destino]
 * Mantém as últimas BACKUP_KEEP cópias (padrão 30).
 */
const fs = require('fs');
const path = require('path');
const { getDb, closeDb, DB_FILE } = require('../db');

(async () => {
  const dir = process.argv[2] || process.env.BACKUP_DIR || path.join(path.dirname(DB_FILE), 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const file = path.join(dir, `escalas-${stamp}.db`);
  await getDb().backup(file);
  closeDb();
  const keep = Number(process.env.BACKUP_KEEP) || 30;
  const old = fs.readdirSync(dir).filter((f) => /^escalas-\d{8}-\d{6}\.db$/.test(f)).sort().reverse().slice(keep);
  for (const f of old) fs.unlinkSync(path.join(dir, f));
  console.log(`Backup gravado em ${file}${old.length ? ` (${old.length} cópia(s) antiga(s) removida(s))` : ''}.`);
})().catch((e) => { console.error('Falha no backup:', e.message); process.exit(1); });
