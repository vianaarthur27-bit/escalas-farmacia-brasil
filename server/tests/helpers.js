'use strict';
/** Prepara um banco temporário com a base de demonstração (uma vez por processo). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

function setupDemoDb() {
  if (process.env.DATA_DIR && process.env.__TEST_DB_READY) return process.env.DATA_DIR;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escalas-test-'));
  process.env.DATA_DIR = dir;
  process.env.ADMIN_PASSWORD = 'admin123';
  execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'seed-demo.js')], { env: process.env, stdio: 'ignore' });
  process.env.__TEST_DB_READY = '1';
  process.on('exit', () => {
    try { require('../db').closeDb(); } catch { /* já fechado */ }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}
module.exports = { setupDemoDb };
