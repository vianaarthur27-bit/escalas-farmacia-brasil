import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Info, Inbox, X, XCircle } from 'lucide-react';
import { api } from '../lib/api';
import { MONTHS } from '../lib/format';

/* ------------------------------------------------------------------ dados */
/** Carrega dados da API com estado de carregamento/erro e recarga. */
export function useApi(path, deps = []) {
  const [state, setState] = useState({ data: null, loading: !!path, error: null });
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!path) { setState({ data: null, loading: false, error: null }); return; }
    const my = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await api.get(path);
      if (my === seq.current) setState({ data, loading: false, error: null });
    } catch (e) {
      if (my === seq.current) setState((s) => ({ ...s, loading: false, error: e }));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load, setData: (d) => setState((s) => ({ ...s, data: typeof d === 'function' ? d(s.data) : d })) };
}

/* ------------------------------------------------------------------ toast */
const ToastCtx = createContext(null);
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((msg, type = 'info', ms = 4500) => {
    const id = Math.random();
    setItems((x) => [...x, { id, msg, type }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), ms);
  }, []);
  const toast = useCallback((m) => push(m, 'info'), [push]);
  toast.success = (m) => push(m, 'success');
  toast.error = (m) => push(typeof m === 'string' ? m : m?.message || 'Erro inesperado.', 'error', 7000);
  return (
    <ToastCtx.Provider value={toast}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.type}`}>
            {t.type === 'error' ? <XCircle size={18} /> : t.type === 'success' ? <CheckCircle2 size={18} /> : <Info size={18} />}
            <span className="grow">{t.msg}</span>
            <button className="btn ghost sm icon" style={{ color: '#fff', height: 20 }} onClick={() => setItems((x) => x.filter((i) => i.id !== t.id))} aria-label="Fechar"><X size={14} /></button>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/* ------------------------------------------------------------------ modal */
export function Modal({ title, onClose, children, footer, size = '', icon }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${size}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
        <div className="modal-head">
          {icon}
          <h2>{title}</h2>
          <button className="btn ghost icon" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

const ConfirmCtx = createContext(null);
export function ConfirmProvider({ children }) {
  const [st, setSt] = useState(null);
  const confirm = useCallback((opts) => new Promise((resolve) => setSt({ ...opts, resolve })), []);
  const close = (v) => { st?.resolve(v); setSt(null); };
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      {st && (
        <Modal size="sm" title={st.title || 'Confirmar'} onClose={() => close(false)}
          footer={<><button className="btn" onClick={() => close(false)}>Cancelar</button>
            <button className={`btn ${st.danger ? 'danger' : 'primary'}`} onClick={() => close(true)} autoFocus>{st.confirmText || 'Confirmar'}</button></>}>
          <p>{st.message}</p>
        </Modal>
      )}
    </ConfirmCtx.Provider>
  );
}
export const useConfirm = () => useContext(ConfirmCtx);

/* ------------------------------------------------------------------ básicos */
export const Spinner = () => <span className="spinner" aria-label="Carregando" />;
export const Loading = ({ text = 'Carregando…' }) => <div className="loading-block"><div className="row"><Spinner /><span className="muted">{text}</span></div></div>;
export function Empty({ title = 'Nada por aqui', children, icon }) {
  return <div className="empty">{icon || <Inbox size={34} />}<div className="bold" style={{ color: 'var(--text-2)' }}>{title}</div>{children && <div className="small">{children}</div>}</div>;
}
export function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  return <div className="alert red"><AlertTriangle size={16} /><div className="grow">{error.message}</div>{onRetry && <button className="btn sm" onClick={onRetry}>Tentar novamente</button>}</div>;
}
export const Badge = ({ tone = 'gray', children, title }) => <span className={`badge ${tone}`} title={title}>{children}</span>;

export function Field({ label, hint, children, className = '' }) {
  return <div className={`field ${className}`}><label>{label}</label>{children}{hint && <span className="hint">{hint}</span>}</div>;
}
export function Switch({ checked, onChange, label, disabled }) {
  return (
    <label className="check">
      <span className="switch"><input type="checkbox" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /><span /></span>
      {label && <span>{label}</span>}
    </label>
  );
}
export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} className={value === t.id ? 'on' : ''} onClick={() => onChange(t.id)}>
          {t.icon}{t.label}{t.count != null && <Badge tone={t.tone || 'gray'}>{t.count}</Badge>}
        </button>
      ))}
    </div>
  );
}
export function Stat({ label, value, sub, tone, icon }) {
  return (
    <div className={`card stat ${tone ? `tone-${tone}` : ''}`}>
      <div className="stat-label">{icon}{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}
export function Progress({ value }) {
  const v = Math.max(0, Math.min(100, value ?? 0));
  return <div className={`progress ${v < 90 ? 'bad' : v < 98 ? 'warn' : ''}`}><span style={{ width: `${v}%` }} /></div>;
}

export function MonthNav({ year, month, onChange }) {
  const go = (d) => { let m = month + d, y = year; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } onChange(y, m); };
  return (
    <div className="row gap-4">
      <button className="btn icon" onClick={() => go(-1)} aria-label="Mês anterior"><ChevronLeft size={16} /></button>
      <div className="btn" style={{ minWidth: 150, cursor: 'default' }}>{MONTHS[month - 1]} {year}</div>
      <button className="btn icon" onClick={() => go(1)} aria-label="Próximo mês"><ChevronRight size={16} /></button>
    </div>
  );
}

export function SelectBranch({ branches, value, onChange, all = false, allLabel = 'Todas as filiais', className = 'input' }) {
  return (
    <select className={className} value={value || ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)} style={{ minWidth: 200, width: 'auto' }}>
      {all && <option value="">{allLabel}</option>}
      {!all && !value && <option value="">Selecione a filial…</option>}
      {(branches || []).filter((b) => b.active !== 0).map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}
    </select>
  );
}

export function ChipToggle({ options, value = [], onChange }) {
  const set = new Set(value);
  return (
    <div className="chips">
      {options.map((o) => (
        <button type="button" key={o.value} className={`chip-toggle ${set.has(o.value) ? 'on' : ''}`}
          onClick={() => { const s = new Set(value); s.has(o.value) ? s.delete(o.value) : s.add(o.value); onChange([...s]); }}>{o.label}</button>
      ))}
    </div>
  );
}

/** Persistência simples de preferências de tela (mês, filial…). */
export function usePersistent(key, initial) {
  const [v, setV] = useState(() => {
    try { const s = sessionStorage.getItem(key); return s ? JSON.parse(s) : initial; } catch { return initial; }
  });
  useEffect(() => { sessionStorage.setItem(key, JSON.stringify(v)); }, [key, v]);
  return [v, setV];
}
export function useMonth() {
  const now = new Date();
  const [p, setP] = usePersistent('fb.period', { year: now.getFullYear(), month: now.getMonth() + 1 });
  return [p.year, p.month, (year, month) => setP({ year, month })];
}
