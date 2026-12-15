-- =====================================================================
-- Farmácia Brasil – Gestão de Escalas
-- Esquema do banco de dados (SQLite). Todas as datas em ISO (YYYY-MM-DD),
-- horários em HH:MM. Dias da semana: 0=Domingo … 6=Sábado; 7=Feriado.
-- =====================================================================

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ------------------------------------------------------------ usuários
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','gestor','supervisor','consulta')),
  all_branches INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- filiais que um usuário (supervisor/consulta) pode acessar quando all_branches = 0
CREATE TABLE IF NOT EXISTS user_branches (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, branch_id)
);

-- ------------------------------------------------------------ cadastros base
CREATE TABLE IF NOT EXISTS job_functions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#2563eb',
  level INTEGER NOT NULL DEFAULT 1,          -- hierarquia (maior = mais sênior)
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- Função X pode cobrir posto da função Y (ex.: Subgerente cobre Balconista)
CREATE TABLE IF NOT EXISTS function_coverage (
  function_id INTEGER NOT NULL REFERENCES job_functions(id) ON DELETE CASCADE,
  covers_function_id INTEGER NOT NULL REFERENCES job_functions(id) ON DELETE CASCADE,
  PRIMARY KEY (function_id, covers_function_id)
);

CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,                     -- se menor que início, cruza a meia-noite
  break_minutes INTEGER NOT NULL DEFAULT 60,
  color TEXT NOT NULL DEFAULT '#0ea5e9',
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS schedule_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,                  -- 5x2, 6x1, 12x36 …
  name TEXT NOT NULL,
  work_days INTEGER NOT NULL,                 -- dias de trabalho por semana
  rest_days INTEGER NOT NULL,                 -- folgas por semana
  weekly_hours REAL NOT NULL DEFAULT 44,
  daily_hours REAL NOT NULL DEFAULT 7.33,
  description TEXT,
  active INTEGER NOT NULL DEFAULT 1
);

-- ------------------------------------------------------------ filiais
CREATE TABLE IF NOT EXISTS branches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  cnpj TEXT,
  address TEXT,
  district TEXT,
  city TEXT,
  state TEXT DEFAULT 'RS',
  zip TEXT,
  phone TEXT,
  region TEXT,
  manager_name TEXT,
  opens_sunday INTEGER NOT NULL DEFAULT 0,
  opens_holiday INTEGER NOT NULL DEFAULT 0,
  is_24h INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS branch_hours (
  branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 7),  -- 7 = feriado
  closed INTEGER NOT NULL DEFAULT 0,
  open_time TEXT,
  close_time TEXT,
  PRIMARY KEY (branch_id, weekday)
);

-- Postos de trabalho necessários: quantidade mínima por dia/turno/função
CREATE TABLE IF NOT EXISTS branch_requirements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 7),  -- 7 = feriado
  shift_id INTEGER NOT NULL REFERENCES shifts(id) ON DELETE CASCADE,
  function_id INTEGER NOT NULL REFERENCES job_functions(id) ON DELETE CASCADE,
  min_qty INTEGER NOT NULL DEFAULT 0,
  UNIQUE (branch_id, weekday, shift_id, function_id)
);

-- ------------------------------------------------------------ funcionários
CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  registration TEXT NOT NULL UNIQUE,          -- matrícula
  name TEXT NOT NULL,
  cpf TEXT,
  phone TEXT,
  email TEXT,
  gender TEXT,                                -- usado em regras opcionais
  branch_id INTEGER NOT NULL REFERENCES branches(id),
  function_id INTEGER NOT NULL REFERENCES job_functions(id),
  schedule_type_id INTEGER NOT NULL REFERENCES schedule_types(id),
  weekly_hours REAL NOT NULL DEFAULT 44,
  default_shift_id INTEGER REFERENCES shifts(id),
  work_start TEXT,                            -- horário individual (sobrepõe o turno)
  work_end TEXT,
  break_minutes INTEGER,
  fixed_off_weekdays TEXT NOT NULL DEFAULT '[]',   -- JSON [1,3]: folgas fixas
  unavailable_weekdays TEXT NOT NULL DEFAULT '[]', -- JSON: não pode trabalhar
  allowed_shift_ids TEXT NOT NULL DEFAULT '[]',    -- JSON: [] = qualquer turno
  preferred_shift_ids TEXT NOT NULL DEFAULT '[]',
  avoid_sundays INTEGER NOT NULL DEFAULT 0,
  max_sundays_month INTEGER,                  -- limite individual (null = regra geral)
  can_float INTEGER NOT NULL DEFAULT 0,       -- pode trabalhar em outras filiais
  status TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','afastado','ferias','desligado')),
  admission_date TEXT,
  termination_date TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_employees_branch ON employees(branch_id);

-- Filiais adicionais onde o funcionário pode trabalhar (compartilhado)
CREATE TABLE IF NOT EXISTS employee_branches (
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  PRIMARY KEY (employee_id, branch_id)
);

-- Férias, afastamentos, licenças (por período)
CREATE TABLE IF NOT EXISTS employee_absences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('ferias','afastamento','licenca','atestado','outro')),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_absences_emp ON employee_absences(employee_id, start_date, end_date);

-- Transferências (definitivas) e alocações temporárias entre filiais
CREATE TABLE IF NOT EXISTS transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  from_branch_id INTEGER NOT NULL REFERENCES branches(id),
  to_branch_id INTEGER NOT NULL REFERENCES branches(id),
  type TEXT NOT NULL CHECK (type IN ('definitiva','temporaria')),
  start_date TEXT NOT NULL,
  end_date TEXT,                              -- obrigatório para temporária
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa','cancelada','concluida','registro')), -- registro = remanejamento pontual (apenas histórico)
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_transfers_emp ON transfers(employee_id, start_date);

-- ------------------------------------------------------------ calendário
CREATE TABLE IF NOT EXISTS holidays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  name TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'nacional' CHECK (scope IN ('nacional','estadual','municipal','filial')),
  city TEXT,                                  -- para feriados municipais
  branch_id INTEGER REFERENCES branches(id) ON DELETE CASCADE,
  UNIQUE (date, scope, city, branch_id)
);

-- ------------------------------------------------------------ escalas
-- Uma linha por funcionário por dia.
CREATE TABLE IF NOT EXISTS assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('trabalho','folga','ferias','afastamento','folga_feriado','compensacao','falta')),
  branch_id INTEGER REFERENCES branches(id),  -- filial onde trabalha no dia
  function_id INTEGER REFERENCES job_functions(id), -- função exercida no dia
  shift_id INTEGER REFERENCES shifts(id),
  start_time TEXT,
  end_time TEXT,
  break_minutes INTEGER,
  extra_minutes INTEGER NOT NULL DEFAULT 0,   -- horas extras previstas
  worked_minutes INTEGER,                     -- horas realizadas (apontamento)
  locked INTEGER NOT NULL DEFAULT 0,          -- 1 = ajuste manual preservado na regeração
  source TEXT NOT NULL DEFAULT 'auto' CHECK (source IN ('auto','manual','importacao')),
  notes TEXT,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (employee_id, date)
);
CREATE INDEX IF NOT EXISTS idx_assign_date ON assignments(date, branch_id);

-- Controle de publicação mensal por filial
CREATE TABLE IF NOT EXISTS schedule_periods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  branch_id INTEGER NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  year INTEGER NOT NULL,
  month INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','publicada','fechada')),
  generated_at TEXT,
  generated_by INTEGER REFERENCES users(id),
  published_at TEXT,
  published_by INTEGER REFERENCES users(id),
  stats TEXT,                                 -- JSON com resumo da última geração
  UNIQUE (branch_id, year, month)
);

-- ------------------------------------------------------------ regras
CREATE TABLE IF NOT EXISTS rules (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,                        -- JSON
  type TEXT NOT NULL DEFAULT 'number',        -- number | boolean | text | select
  category TEXT NOT NULL,
  label TEXT NOT NULL,
  description TEXT,
  severity TEXT NOT NULL DEFAULT 'bloqueio' CHECK (severity IN ('bloqueio','alerta','info')),
  options TEXT,                               -- JSON (para select)
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ------------------------------------------------------------ simulador
CREATE TABLE IF NOT EXISTS scenarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT,
  params TEXT NOT NULL,                       -- JSON
  result TEXT,                                -- JSON (último cálculo)
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ------------------------------------------------------------ auditoria
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  user_name TEXT,
  action TEXT NOT NULL,                       -- create | update | delete | generate | import | publish | login …
  entity TEXT NOT NULL,
  entity_id TEXT,
  branch_id INTEGER,
  summary TEXT,
  before_data TEXT,
  after_data TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_date ON audit_log(created_at);
