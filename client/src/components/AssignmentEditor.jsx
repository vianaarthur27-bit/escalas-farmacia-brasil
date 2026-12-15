import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, History, Lock, ShieldAlert, Trash2, XCircle } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth, useCatalog } from '../lib/auth';
import { fmtDate, fmtDateTime, hm, KINDS, WEEKDAYS, weekday, span } from '../lib/format';
import { Field, Modal, Switch, useToast } from './ui';

/** Edição manual de um dia da escala, com validação das regras antes de gravar. */
export default function AssignmentEditor({ employee, date, assignment, onClose, onSaved }) {
  const cat = useCatalog();
  const toast = useToast();
  const { user, can } = useAuth();
  const a = assignment || {};
  const [f, setF] = useState({
    kind: a.kind || 'trabalho', shift_id: a.shift_id || employee.default_shift_id || cat.shifts[0]?.id,
    branch_id: a.branch_id || employee.branch_id, function_id: a.function_id || employee.function_id,
    start_time: a.start_time || '', end_time: a.end_time || '', break_minutes: a.break_minutes ?? '', extra_minutes: a.extra_minutes || 0,
    worked_minutes: a.worked_minutes ?? '', notes: a.notes || '', locked: a.locked ?? 1, custom: false,
  });
  const [check, setCheck] = useState(null);
  const [busy, setBusy] = useState(false);
  const [forceMode, setForceMode] = useState(false);
  const [justification, setJustification] = useState('');
  const [history, setHistory] = useState(null);
  const readOnly = !can('schedules:write');
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  const payload = useMemo(() => {
    const p = { employee_id: employee.id, date, kind: f.kind, branch_id: f.branch_id, notes: f.notes || null, locked: !!f.locked,
      worked_minutes: f.worked_minutes === '' ? null : Number(f.worked_minutes) };
    if (f.kind === 'trabalho') {
      Object.assign(p, { shift_id: f.shift_id, function_id: f.function_id, extra_minutes: Number(f.extra_minutes) || 0 });
      if (f.custom && f.start_time && f.end_time) Object.assign(p, { start_time: f.start_time, end_time: f.end_time, break_minutes: Number(f.break_minutes) || 0 });
    }
    return p;
  }, [f, employee.id, date]);

  useEffect(() => {
    const t = setTimeout(() => {
      api.post('/schedules/check', payload).then((r) => {
        setCheck(r);
        if (!f.custom && r.suggested?.start_time) setF((x) => ({ ...x, start_time: r.suggested.start_time, end_time: r.suggested.end_time, break_minutes: r.suggested.break_minutes }));
      }).catch(() => setCheck(null));
    }, 250);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(payload)]);

  const save = async (opts = {}) => {
    setBusy(true);
    try {
      const r = await api.put('/schedules/assignment', { ...payload, ...opts });
      if (r.warnings?.length) toast(`Salvo com alerta: ${r.warnings.join(' ')}`); else toast.success('Escala atualizada.');
      onSaved?.();
    } catch (e) {
      if (e.status === 409 && e.body?.canForce) setForceMode(true);
      toast.error(e);
    } finally { setBusy(false); }
  };
  const clear = async () => {
    setBusy(true);
    try { await api.post('/schedules/bulk', { changes: [{ employee_id: employee.id, date, clear: true }] }); toast.success('Lançamento removido.'); onSaved?.(); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const loadHistory = async () => setHistory(await api.get(`/schedules/history?employee_id=${employee.id}&date=${date}`));

  const net = f.start_time && f.end_time ? span(f.start_time, f.end_time) - (Number(f.break_minutes) || 0) : 0;
  const branches = cat.branches.filter((b) => b.active);
  const blocking = check?.blocking || [];
  const warnings = check?.warnings || [];

  return (
    <Modal size="lg" onClose={onClose}
      title={<span>{employee.name}<span className="muted" style={{ fontWeight: 500 }}> · {WEEKDAYS[weekday(date)]}, {fmtDate(date)}</span></span>}
      footer={readOnly ? <button className="btn" onClick={onClose}>Fechar</button> : <>
        {assignment && <button className="btn ghost" style={{ marginRight: 'auto', color: 'var(--red)' }} onClick={clear} disabled={busy}><Trash2 size={15} />Remover lançamento</button>}
        <button className="btn" onClick={onClose}>Cancelar</button>
        {forceMode && ['admin', 'gestor'].includes(user.role)
          ? <button className="btn danger" disabled={busy || !justification.trim()} onClick={() => save({ force: true, justification })}><ShieldAlert size={15} />Forçar e registrar</button>
          : <button className="btn primary" disabled={busy || (blocking.length > 0 && !['admin', 'gestor'].includes(user.role))} onClick={() => save()}>Salvar</button>}
      </>}>
      <div className="col gap-16">
        <div className="chips" role="radiogroup" aria-label="Tipo">
          {Object.entries(KINDS).map(([k, v]) => (
            <button key={k} type="button" disabled={readOnly} className={`chip-toggle ${f.kind === k ? 'on' : ''}`} onClick={() => set('kind', k)}>{v.label}</button>
          ))}
        </div>

        {f.kind === 'trabalho' && (
          <div className="form-grid">
            <Field label="Turno">
              <select className="input" disabled={readOnly} value={f.shift_id || ''} onChange={(e) => { set('shift_id', Number(e.target.value)); set('custom', false); }}>
                {cat.shifts.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name} ({s.start_time}–{s.end_time})</option>)}
              </select>
            </Field>
            <Field label="Filial onde trabalha">
              <select className="input" disabled={readOnly} value={f.branch_id || ''} onChange={(e) => set('branch_id', Number(e.target.value))}>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}{b.id === employee.branch_id ? ' (lotação)' : ''}</option>)}
              </select>
            </Field>
            <Field label="Função exercida no dia">
              <select className="input" disabled={readOnly} value={f.function_id || ''} onChange={(e) => set('function_id', Number(e.target.value))}>
                {cat.functions.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </Field>
            <Field label="Entrada"><input className="input" type="time" disabled={readOnly} value={f.start_time} onChange={(e) => setF({ ...f, start_time: e.target.value, custom: true })} /></Field>
            <Field label="Saída"><input className="input" type="time" disabled={readOnly} value={f.end_time} onChange={(e) => setF({ ...f, end_time: e.target.value, custom: true })} /></Field>
            <Field label="Intervalo (min)"><input className="input" type="number" min="0" disabled={readOnly} value={f.break_minutes} onChange={(e) => setF({ ...f, break_minutes: e.target.value, custom: true })} /></Field>
            <Field label="Horas extras (min)" hint="Somadas ao fim da jornada."><input className="input" type="number" min="0" step="10" disabled={readOnly} value={f.extra_minutes} onChange={(e) => set('extra_minutes', e.target.value)} /></Field>
            <Field label="Horas realizadas (min)" hint="Apontamento real, opcional."><input className="input" type="number" min="0" disabled={readOnly} value={f.worked_minutes} onChange={(e) => set('worked_minutes', e.target.value)} /></Field>
            <div className="field"><label>Jornada prevista</label><div className="input" style={{ display: 'flex', alignItems: 'center', background: 'var(--surface-2)' }}>{hm(net + (Number(f.extra_minutes) || 0))}{f.extra_minutes > 0 && <span className="muted small">&nbsp;(+{hm(Number(f.extra_minutes))} extra)</span>}</div></div>
          </div>
        )}
        <Field label="Observação"><input className="input" disabled={readOnly} value={f.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Ex.: troca solicitada pelo funcionário" /></Field>
        {!readOnly && <Switch checked={f.locked} onChange={(v) => set('locked', v ? 1 : 0)} label={<span><Lock size={13} style={{ verticalAlign: -2 }} /> Travar este dia (preservado ao gerar a escala novamente)</span>} />}

        {blocking.length > 0 && (
          <div className="alert red"><XCircle size={16} /><div><b>Este ajuste viola regras de bloqueio:</b><ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{blocking.map((b, i) => <li key={i}>{b.date && b.date !== date ? `${fmtDate(b.date)}: ` : ''}{b.message}</li>)}</ul>
            {['admin', 'gestor'].includes(user.role) ? <div className="mt-4 small">Como {user.role}, você pode forçar o ajuste informando uma justificativa (fica registrada no histórico).</div> : <div className="mt-4 small">Solicite a um gestor caso o ajuste seja indispensável.</div>}</div></div>
        )}
        {warnings.length > 0 && (
          <div className="alert amber"><AlertTriangle size={16} /><div><b>Alertas:</b><ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{warnings.map((b, i) => <li key={i}>{b.date && b.date !== date ? `${fmtDate(b.date)}: ` : ''}{b.message}</li>)}</ul></div></div>
        )}
        {check && !blocking.length && !warnings.length && <div className="alert green">Nenhum conflito com as regras cadastradas.</div>}
        {(forceMode || blocking.length > 0) && ['admin', 'gestor'].includes(user.role) && !readOnly && (
          <Field label="Justificativa para forçar"><input className="input" value={justification} onChange={(e) => { setJustification(e.target.value); setForceMode(true); }} placeholder="Ex.: inventário, cobertura emergencial…" /></Field>
        )}

        <div>
          {!history ? <button className="btn ghost sm" onClick={loadHistory}><History size={14} />Ver histórico deste dia</button> : (
            <div className="card"><div className="card-head"><h3><History size={15} />Histórico do dia</h3></div>
              {history.length ? <ul className="list-plain" style={{ padding: '0 16px' }}>{history.map((h) => <li key={h.id} className="small"><span className="muted nowrap">{fmtDateTime(h.created_at)}</span><b className="nowrap">{h.user_name}</b><span>{h.summary}</span></li>)}</ul>
                : <div className="card-body small muted">Sem alterações manuais registradas (lançamento {a.source === 'auto' ? 'gerado automaticamente' : a.source || 'inexistente'}).</div>}</div>
          )}
        </div>
      </div>
    </Modal>
  );
}
