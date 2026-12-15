export const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Feriado'];
export const WD_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Fer'];
export const WD_LETTER = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
export const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

export const KINDS = {
  trabalho: { label: 'Trabalho', code: '', cls: 'k-work' },
  folga: { label: 'Folga', code: 'F', cls: 'k-off' },
  folga_feriado: { label: 'Folga de feriado', code: 'FF', cls: 'k-hol' },
  compensacao: { label: 'Folga compensatória', code: 'CP', cls: 'k-comp' },
  ferias: { label: 'Férias', code: 'FÉ', cls: 'k-vac' },
  afastamento: { label: 'Afastamento', code: 'AF', cls: 'k-leave' },
  falta: { label: 'Falta', code: 'FT', cls: 'k-miss' },
};
export const STATUS = {
  ativo: { label: 'Ativo', tone: 'green' }, ferias: { label: 'Férias', tone: 'blue' },
  afastado: { label: 'Afastado', tone: 'orange' }, desligado: { label: 'Desligado', tone: 'gray' },
};
export const ROLES = { admin: 'Administrador', gestor: 'Gestor', supervisor: 'Supervisor de loja', consulta: 'Consulta' };

export const pad = (n) => String(n).padStart(2, '0');
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => isoDate(new Date());
export const parseIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const weekday = (s) => parseIso(s).getDay();
export const fmtDate = (s) => (s ? s.slice(0, 10).split('-').reverse().join('/') : '');
export const fmtDayMonth = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : '');
export const fmtDateTime = (s) => {
  if (!s) return '';
  const d = new Date(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);
  return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
};
export const addDays = (s, n) => { const d = parseIso(s); d.setDate(d.getDate() + n); return isoDate(d); };
export const monthDays = (y, m) => { const n = new Date(y, m, 0).getDate(); return Array.from({ length: n }, (_, i) => `${y}-${pad(m)}-${pad(i + 1)}`); };
export const hm = (min) => {
  if (min == null) return '—';
  const s = min < 0 ? '-' : ''; const a = Math.abs(Math.round(min));
  return `${s}${Math.floor(a / 60)}h${pad(a % 60)}`;
};
export const toMin = (t) => { if (!t) return 0; const [h, m] = t.split(':').map(Number); return h * 60 + m; };
export const span = (a, b) => { const s = toMin(a), e = toMin(b); return e > s ? e - s : e + 1440 - s; };
export const workedMinutes = (a) => (a && a.kind === 'trabalho' && a.start_time ? Math.max(0, span(a.start_time, a.end_time) - (a.break_minutes || 0)) + (a.extra_minutes || 0) : 0);
export const num = (n, d = 0) => (n == null ? '—' : Number(n).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }));
export const pct = (n) => (n == null ? '—' : `${num(n, 1)}%`);
export const byId = (arr) => Object.fromEntries((arr || []).map((x) => [x.id, x]));
