'use strict';
/**
 * Carga OPCIONAL de dados de demonstração (para treinamento/testes).
 * Uso: npm run seed:demo   (não executa se já houver filiais cadastradas,
 * a menos que seja passado --force, que APAGA filiais/funcionários/escalas).
 */
const { getDb } = require('../db');

const db = getDb();
const force = process.argv.includes('--force');
if (db.prepare('SELECT COUNT(*) c FROM branches').get().c && !force) {
  console.log('Já existem filiais cadastradas. Use --force para substituir pelos dados de demonstração.');
  process.exit(0);
}

const fn = Object.fromEntries(db.prepare('SELECT code,id FROM job_functions').all().map((r) => [r.code, r.id]));
const sh = Object.fromEntries(db.prepare('SELECT code,id FROM shifts').all().map((r) => [r.code, r.id]));
const st = Object.fromEntries(db.prepare('SELECT code,id FROM schedule_types').all().map((r) => [r.code, r.id]));

const FIRST = ['Ana', 'Bruno', 'Carla', 'Daniel', 'Eduarda', 'Felipe', 'Gabriela', 'Henrique', 'Isabela', 'João', 'Karina', 'Lucas', 'Mariana',
  'Nicolas', 'Otávio', 'Patrícia', 'Rafael', 'Sabrina', 'Tiago', 'Vanessa', 'William', 'Yasmin', 'Leonardo', 'Camila', 'Diego', 'Fernanda',
  'Gustavo', 'Juliana', 'Marcelo', 'Paula', 'Rodrigo', 'Simone', 'Vinícius', 'Letícia', 'André', 'Bianca', 'César', 'Débora', 'Eduardo', 'Franciele'];
const LAST = ['Silva', 'Souza', 'Oliveira', 'Pereira', 'Costa', 'Rodrigues', 'Almeida', 'Nascimento', 'Lima', 'Araújo', 'Fernandes', 'Carvalho',
  'Gomes', 'Martins', 'Rocha', 'Ribeiro', 'Alves', 'Monteiro', 'Mendes', 'Barros', 'Freitas', 'Barbosa', 'Pinto', 'Moura', 'Cavalcanti', 'Dias'];

const BRANCHES = [
  { code: 'FB01', name: 'Farmácia Brasil Centro', city: 'Porto Alegre', district: 'Centro Histórico', sunday: 1, holiday: 1, size: 'G' },
  { code: 'FB02', name: 'Farmácia Brasil Moinhos', city: 'Porto Alegre', district: 'Moinhos de Vento', sunday: 1, holiday: 1, size: 'M' },
  { code: 'FB03', name: 'Farmácia Brasil Cidade Baixa', city: 'Porto Alegre', district: 'Cidade Baixa', sunday: 1, holiday: 0, size: 'M' },
  { code: 'FB04', name: 'Farmácia Brasil Canoas', city: 'Canoas', district: 'Centro', sunday: 0, holiday: 0, size: 'M' },
  { code: 'FB05', name: 'Farmácia Brasil Gravataí', city: 'Gravataí', district: 'Centro', sunday: 1, holiday: 0, size: 'P' },
  { code: 'FB06', name: 'Farmácia Brasil Novo Hamburgo', city: 'Novo Hamburgo', district: 'Centro', sunday: 0, holiday: 0, size: 'P' },
];

const tx = db.transaction(() => {
  if (force) {
    db.exec('DELETE FROM assignments; DELETE FROM schedule_periods; DELETE FROM transfers; DELETE FROM employee_absences; DELETE FROM employee_branches; DELETE FROM employees; DELETE FROM branch_requirements; DELETE FROM branch_hours; DELETE FROM user_branches; DELETE FROM branches;');
  }
  const insB = db.prepare(`INSERT INTO branches (code,name,address,district,city,state,phone,opens_sunday,opens_holiday,region,manager_name)
    VALUES (?,?,?,?,?,'RS',?,?,?,?,?)`);
  const insH = db.prepare('INSERT INTO branch_hours (branch_id,weekday,closed,open_time,close_time) VALUES (?,?,?,?,?)');
  const insR = db.prepare('INSERT INTO branch_requirements (branch_id,weekday,shift_id,function_id,min_qty) VALUES (?,?,?,?,?)');
  const insE = db.prepare(`INSERT INTO employees (registration,name,branch_id,function_id,schedule_type_id,weekly_hours,default_shift_id,
    fixed_off_weekdays,can_float,status,admission_date,avoid_sundays,gender) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insEB = db.prepare('INSERT INTO employee_branches (employee_id,branch_id) VALUES (?,?)');
  const insAbs = db.prepare('INSERT INTO employee_absences (employee_id,type,start_date,end_date,notes) VALUES (?,?,?,?,?)');

  let reg = 1001, n = 0;
  const ids = [];
  BRANCHES.forEach((b, bi) => {
    const id = insB.run(b.code, b.name, `Av. Principal, ${100 + bi * 37}`, b.district, b.city, `(51) 3${bi}00-00${bi}0`, b.sunday, b.holiday,
      b.city === 'Porto Alegre' ? 'Capital' : 'Região Metropolitana', null).lastInsertRowid;
    ids.push(id);
    for (let wd = 0; wd <= 7; wd++) {
      const closed = (wd === 0 && !b.sunday) || (wd === 7 && !b.holiday) ? 1 : 0;
      const [o, c] = wd === 0 || wd === 7 ? ['08:00', '20:00'] : wd === 6 ? ['07:00', '21:00'] : ['07:00', '22:00'];
      insH.run(id, wd, closed, closed ? null : o, closed ? null : c);
    }
    const big = b.size === 'G' ? 1 : 0;
    const small = b.size === 'P';
    for (let wd = 1; wd <= 6; wd++) {
      insR.run(id, wd, sh.M, fn.BAL, small ? 1 : 2 + big);
      insR.run(id, wd, sh.T, fn.BAL, small ? 1 : 2 + big);
      insR.run(id, wd, sh.M, fn.CX, 1);
      insR.run(id, wd, sh.T, fn.CX, 1);
      insR.run(id, wd, sh.M, fn.FAR, 1);
      insR.run(id, wd, sh.T, fn.FAR, 1);
      if (wd <= 5) insR.run(id, wd, sh.I, fn.GER, 1);
      insR.run(id, wd, sh.T, fn.SUB, 1);
      if (big && wd >= 5) insR.run(id, wd, sh.I, fn.BAL, 1);
    }
    for (const wd of [0, 7]) {
      if ((wd === 0 && !b.sunday) || (wd === 7 && !b.holiday)) continue;
      insR.run(id, wd, sh.M, fn.BAL, 1 + big);
      insR.run(id, wd, sh.T, fn.BAL, 1);
      insR.run(id, wd, sh.M, fn.CX, 1);
      insR.run(id, wd, sh.M, fn.FAR, 1);
      insR.run(id, wd, sh.T, fn.FAR, 1);
      if (big) insR.run(id, wd, sh.T, fn.SUB, 1);
    }

    const team = [
      ['GER', 1], ['SUB', 1], ['FAR', small ? 3 : 3], ['CX', small ? 3 : 3], ['BAL', small ? 3 : 6 + big * 2],
    ];
    for (const [code, qty] of team) {
      for (let k = 0; k < qty; k++) {
        const name = `${FIRST[n % FIRST.length]} ${LAST[(n * 7 + bi) % LAST.length]} ${LAST[(n * 3 + 5) % LAST.length]}`;
        const type = code === 'GER' || (code === 'FAR' && k === 2) || (code === 'BAL' && k % 4 === 3) ? '5x2' : '6x1';
        const shift = code === 'GER' ? sh.I : k % 2 === 0 ? sh.M : sh.T;
        const fixed = type === '5x2' && code === 'GER' ? '[6]' : '[]';
        const floats = (code === 'BAL' && k === 0) || (code === 'FAR' && k === 1) || (code === 'CX' && k === 2) ? 1 : 0;
        const eid = insE.run(String(reg++), name, id, fn[code], st[type], 44, shift, fixed, floats, 'ativo',
          `20${18 + (n % 7)}-0${1 + (n % 9)}-1${n % 9}`, code === 'GER' ? 1 : 0, n % 2 ? 'F' : 'M').lastInsertRowid;
        if (floats) {
          for (const other of ids) if (other !== id) insEB.run(eid, other);
        }
        n++;
      }
    }
  });
  // compartilhados criados antes das últimas filiais: completa vínculos
  const floaters = db.prepare('SELECT id, branch_id FROM employees WHERE can_float = 1').all();
  for (const f of floaters) for (const b of ids) if (b !== f.branch_id) db.prepare('INSERT OR IGNORE INTO employee_branches VALUES (?,?)').run(f.id, b);

  // Algumas férias
  const some = db.prepare('SELECT id FROM employees ORDER BY id').all();
  const y = new Date().getFullYear();
  insAbs.run(some[4].id, 'ferias', `${y + 1}-01-05`, `${y + 1}-02-03`, 'Férias programadas');
  insAbs.run(some[20].id, 'ferias', `${y + 1}-01-12`, `${y + 1}-01-31`, 'Férias programadas');
  insAbs.run(some[33].id, 'afastamento', `${y}-12-01`, `${y + 1}-01-20`, 'Licença médica');
});
tx();
console.log('Dados de demonstração carregados:', db.prepare('SELECT COUNT(*) c FROM branches').get().c, 'filiais,',
  db.prepare('SELECT COUNT(*) c FROM employees').get().c, 'funcionários.');
