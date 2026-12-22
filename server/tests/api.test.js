'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { setupDemoDb } = require('./helpers');

setupDemoDb();
process.env.PORT = '0';
const { getDb } = require('../db');
const { app } = require('../index');

let server, base;
test.before(async () => {
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());

const call = async (method, path, token, body) => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = res.headers.get('content-type') || '';
  return { status: res.status, body: ct.includes('json') ? await res.json() : await res.arrayBuffer() };
};
const login = async (email, password) => (await call('POST', '/auth/login', null, { email, password })).body.token;

test('autenticação e permissões por perfil', async () => {
  assert.strictEqual((await call('GET', '/branches')).status, 401);
  assert.strictEqual((await call('POST', '/auth/login', null, { email: 'admin@farmaciabrasil.local', password: 'errada' })).status, 401);
  const admin = await login('admin@farmaciabrasil.local', 'admin123');
  assert.ok(admin);
  const created = await call('POST', '/users', admin, { name: 'Consulta Teste', email: 'consulta@teste.local', password: 'senha-forte-1', role: 'consulta' });
  assert.strictEqual(created.status, 201);
  const ro = await login('consulta@teste.local', 'senha-forte-1');
  assert.strictEqual((await call('GET', '/branches', ro)).status, 200);
  assert.strictEqual((await call('POST', '/schedules/generate', ro, { year: 2027, month: 4 })).status, 403);
  assert.strictEqual((await call('PUT', '/catalog/rules', ro, { rules: [] })).status, 403);
  assert.strictEqual((await call('GET', '/users', ro)).status, 403);
});

test('ajuste manual que viola regra de bloqueio é recusado e o forçado exige justificativa', async () => {
  const admin = await login('admin@farmaciabrasil.local', 'admin123');
  const gen = await call('POST', '/schedules/generate', admin, { year: 2027, month: 5 });
  assert.strictEqual(gen.status, 200);
  const db = getDb();
  const a = db.prepare(`SELECT * FROM assignments WHERE date = '2027-05-12' AND kind = 'trabalho' AND shift_id IS NOT NULL LIMIT 1`).get();
  const payload = { employee_id: a.employee_id, date: a.date, kind: 'trabalho', branch_id: a.branch_id, function_id: a.function_id, shift_id: a.shift_id,
    start_time: a.start_time, end_time: a.end_time, break_minutes: a.break_minutes, extra_minutes: 240 };
  const blocked = await call('PUT', '/schedules/assignment', admin, payload);
  assert.strictEqual(blocked.status, 409);
  const noReason = await call('PUT', '/schedules/assignment', admin, { ...payload, force: true });
  assert.strictEqual(noReason.status, 400);
  const forced = await call('PUT', '/schedules/assignment', admin, { ...payload, force: true, justification: 'Teste automatizado' });
  assert.strictEqual(forced.status, 200);
  const log = db.prepare(`SELECT * FROM audit_log WHERE summary LIKE '%Teste automatizado%'`).get();
  assert.ok(log, 'alteração forçada registrada no histórico');
});

test('relatórios exportam PDF e Excel', async () => {
  const admin = await login('admin@farmaciabrasil.local', 'admin123');
  for (const t of ['escala', 'horas', 'domingos', 'dimensionamento']) {
    for (const f of ['pdf', 'xlsx']) {
      const r = await call('GET', `/reports/${t}?year=2027&month=5&format=${f}`, admin);
      assert.strictEqual(r.status, 200, `${t}.${f}`);
      assert.ok(r.body.byteLength > 1000);
    }
  }
});

test('exclusão de funcionário: só admin/gestor, remove escalas e fica no histórico', async () => {
  const admin = await login('admin@farmaciabrasil.local', 'admin123');
  const db = getDb();
  const e = db.prepare(`SELECT e.* FROM employees e WHERE EXISTS (SELECT 1 FROM assignments a WHERE a.employee_id = e.id) LIMIT 1`).get();
  const ro = await login('consulta@teste.local', 'senha-forte-1');
  assert.strictEqual((await call('DELETE', `/employees/${e.id}`, ro)).status, 403);
  const r = await call('DELETE', `/employees/${e.id}`, admin);
  assert.strictEqual(r.status, 200);
  assert.ok(r.body.removed.escalas > 0);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM employees WHERE id = ?').get(e.id).c, 0);
  assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM assignments WHERE employee_id = ?').get(e.id).c, 0);
  assert.ok(db.prepare(`SELECT 1 FROM audit_log WHERE entity = 'funcionario' AND action = 'delete' AND entity_id = ?`).get(String(e.id)));
  assert.strictEqual((await call('DELETE', `/employees/${e.id}`, admin)).status, 404);
});
