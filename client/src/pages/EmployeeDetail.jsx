import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowLeftRight, CalendarPlus, Edit3, Trash2, X } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth, useCatalog } from '../lib/auth';
import { fmtDate, fmtDateTime, STATUS, WD_SHORT } from '../lib/format';
import { Badge, Empty, ErrorBox, Field, Loading, Modal, MonthNav, SelectBranch, Tabs, useApi, useConfirm, useMonth, useToast } from '../components/ui';
import EmployeeCalendar from '../components/EmployeeCalendar';
import Legend from '../components/Legend';
import { EmployeeForm } from './Employees';

const ABS = { ferias: 'Férias', afastamento: 'Afastamento', licenca: 'Licença', atestado: 'Atestado', outro: 'Outro' };

function AbsenceForm({ emp, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ type: 'ferias', start_date: '', end_date: '', notes: '' });
  const save = async () => {
    try { await api.post(`/employees/${emp.id}/absences`, f); toast.success('Registrado. A escala do período foi atualizada.'); onSaved(); } catch (e) { toast.error(e); }
  };
  return (
    <Modal size="sm" title="Registrar férias / afastamento" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={save}>Registrar</button></>}>
      <div className="col gap-12">
        <Field label="Tipo"><select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{Object.entries(ABS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <div className="grid g2"><Field label="Início"><input className="input" type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></Field>
          <Field label="Fim"><input className="input" type="date" value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} /></Field></div>
        <Field label="Observação"><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function TransferForm({ emp, onClose, onSaved }) {
  const cat = useCatalog();
  const toast = useToast();
  const [f, setF] = useState({ type: 'temporaria', to_branch_id: null, start_date: '', end_date: '', reason: '' });
  const save = async () => {
    try { await api.post(`/employees/${emp.id}/transfers`, f); toast.success('Transferência registrada.'); onSaved(); } catch (e) { toast.error(e); }
  };
  return (
    <Modal size="sm" title={`Transferir ${emp.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={save}>Confirmar</button></>}>
      <div className="col gap-12">
        <div className="btn-group">
          <button className={`btn ${f.type === 'temporaria' ? 'on' : ''}`} onClick={() => setF({ ...f, type: 'temporaria' })}>Alocação temporária</button>
          <button className={`btn ${f.type === 'definitiva' ? 'on' : ''}`} onClick={() => setF({ ...f, type: 'definitiva', end_date: '' })}>Transferência definitiva</button>
        </div>
        <p className="small muted">{f.type === 'temporaria' ? 'O funcionário passa a ser escalado na filial de destino durante o período e retorna à origem depois.' : 'Muda a filial de lotação a partir da data. O histórico anterior é preservado.'}</p>
        <Field label="Filial de destino"><SelectBranch branches={cat.branches.filter((b) => b.id !== emp.branch_id)} value={f.to_branch_id} onChange={(v) => setF({ ...f, to_branch_id: v })} /></Field>
        <div className="grid g2"><Field label="A partir de"><input className="input" type="date" value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></Field>
          {f.type === 'temporaria' && <Field label="Até"><input className="input" type="date" value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} /></Field>}</div>
        <Field label="Motivo"><input className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        <div className="alert blue small">Dias da escala não travados no período serão liberados para nova geração na filial correta.</div>
      </div>
    </Modal>
  );
}

export default function EmployeeDetail() {
  const { id } = useParams();
  const cat = useCatalog();
  const { can, user } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const { data: e, loading, error, reload } = useApi(`/employees/${id}`);
  const [year, month, setMonth] = useMonth();
  const [tab, setTab] = useState('escala');
  const [modal, setModal] = useState(null);
  if (loading && !e) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const type = cat.type[e.schedule_type_id];
  const delAbs = async (a) => {
    if (!(await confirm({ message: `Remover ${ABS[a.type]} de ${fmtDate(a.start_date)} a ${fmtDate(a.end_date)}? Os dias ficarão sem escala até nova geração.`, danger: true, confirmText: 'Remover' }))) return;
    try { await api.del(`/employees/${e.id}/absences/${a.id}`); toast.success('Removido.'); reload(); } catch (x) { toast.error(x); }
  };
  const cancelT = async (t) => {
    if (!(await confirm({ message: 'Cancelar esta transferência?', danger: true }))) return;
    try { await api.post(`/employees/${e.id}/transfers/${t.id}/cancel`); toast.success('Transferência cancelada.'); reload(); } catch (x) { toast.error(x); }
  };
  const writable = can('employees:write');
  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/funcionarios" className="small"><ArrowLeft size={13} style={{ verticalAlign: -2 }} /> Funcionários</Link>
          <h1 className="mt-4">{e.name}</h1>
          <p>Matrícula {e.registration} · {cat.fn[e.function_id]?.name} · <Link to={`/filiais/${e.branch_id}`}>{cat.branch[e.branch_id]?.name}</Link></p>
          <div className="row wrap mt-8">
            <Badge tone={STATUS[e.status]?.tone}>{STATUS[e.status]?.label}</Badge>
            <Badge tone="blue">{type?.code} · {e.weekly_hours}h/semana</Badge>
            {e.default_shift_id && <Badge>{cat.shift[e.default_shift_id]?.name}{e.work_start ? ` ${e.work_start}–${e.work_end || ''}` : ''}</Badge>}
            {e.fixed_off_weekdays.length > 0 && <Badge tone="gray">Folga fixa: {e.fixed_off_weekdays.map((d) => WD_SHORT[d]).join(', ')}</Badge>}
            {e.unavailable_weekdays.length > 0 && <Badge tone="orange">Não trabalha: {e.unavailable_weekdays.map((d) => WD_SHORT[d]).join(', ')}</Badge>}
            {e.can_float ? <Badge tone="violet">Compartilhado: {e.extra_branch_ids.map((b) => cat.branch[b]?.code).join(', ') || '—'}</Badge> : null}
            {e.avoid_sundays ? <Badge tone="amber">Evitar domingos</Badge> : null}
          </div>
        </div>
        {writable && <div className="toolbar">
          <button className="btn" onClick={() => setModal('abs')}><CalendarPlus size={15} />Férias/afastamento</button>
          {can('transfers:write') && <button className="btn" onClick={() => setModal('transfer')}><ArrowLeftRight size={15} />Transferir</button>}
          <button className="btn primary" onClick={() => setModal('edit')}><Edit3 size={15} />Editar</button>
          {['admin', 'gestor'].includes(user.role) && (
          <button className="btn ghost" style={{ color: 'var(--red)' }} onClick={async () => {
            if (!(await confirm({ title: `Excluir ${e.name}?`, danger: true, confirmText: 'Excluir definitivamente',
              message: 'O cadastro será apagado junto com todas as escalas, férias, afastamentos e transferências deste funcionário. Não é possível desfazer. Se a pessoa saiu da empresa e você quer manter o histórico, use Editar e mude a situação para "Desligado".' }))) return;
            try { await api.del(`/employees/${e.id}`); toast.success(`${e.name} foi excluído(a).`); navigate('/funcionarios', { replace: true }); } catch (err) { toast.error(err); }
          }}><Trash2 size={15} />Excluir</button>
          )}
        </div>}
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[
        { id: 'escala', label: 'Escala do mês' }, { id: 'ausencias', label: 'Férias e afastamentos', count: e.absences.length },
        { id: 'transf', label: 'Transferências', count: e.transfers.length }, { id: 'domingos', label: 'Domingos (26 sem.)', count: e.sundays.filter((s) => s.kind === 'trabalho').length },
        { id: 'hist', label: 'Histórico' }]} />
      {tab === 'escala' && (
        <div className="col gap-12">
          <div className="row between wrap"><MonthNav year={year} month={month} onChange={setMonth} /><Legend /></div>
          <EmployeeCalendar employeeId={e.id} year={year} month={month} />
        </div>
      )}
      {tab === 'ausencias' && (
        <div className="card">{e.absences.length ? <table className="table"><thead><tr><th>Tipo</th><th>Início</th><th>Fim</th><th className="right">Dias</th><th>Observação</th><th /></tr></thead>
          <tbody>{e.absences.map((a) => <tr key={a.id}><td><Badge tone={a.type === 'ferias' ? 'blue' : 'orange'}>{ABS[a.type]}</Badge></td><td>{fmtDate(a.start_date)}</td><td>{fmtDate(a.end_date)}</td>
            <td className="num">{Math.round((new Date(a.end_date) - new Date(a.start_date)) / 86400000) + 1}</td><td className="small">{a.notes}</td>
            <td className="right">{writable && <button className="btn ghost sm icon" onClick={() => delAbs(a)} aria-label="Remover"><Trash2 size={14} /></button>}</td></tr>)}</tbody></table>
          : <Empty title="Sem férias ou afastamentos registrados" />}</div>
      )}
      {tab === 'transf' && (
        <div className="card">{e.transfers.length ? <table className="table"><thead><tr><th>Tipo</th><th>De</th><th>Para</th><th>Período</th><th>Situação</th><th>Motivo</th><th>Por</th><th /></tr></thead>
          <tbody>{e.transfers.map((t) => <tr key={t.id}><td>{t.status === 'registro' ? 'Remanejamento' : t.type === 'definitiva' ? 'Definitiva' : 'Temporária'}</td><td>{t.from_name}</td><td>{t.to_name}</td>
            <td className="nowrap">{fmtDate(t.start_date)}{t.end_date ? ` a ${fmtDate(t.end_date)}` : ''}</td><td><Badge tone={t.status === 'ativa' ? 'green' : t.status === 'cancelada' ? 'red' : 'gray'}>{t.status}</Badge></td>
            <td className="small">{t.reason}</td><td className="small">{t.created_by_name}</td>
            <td>{t.status === 'ativa' && can('transfers:write') && <button className="btn ghost sm" onClick={() => cancelT(t)}><X size={13} />Cancelar</button>}</td></tr>)}</tbody></table>
          : <Empty title="Nenhuma transferência" />}</div>
      )}
      {tab === 'domingos' && (
        <div className="card card-pad">
          {e.sundays.length ? <div className="row wrap">{e.sundays.map((s) => (
            <div key={s.date} className="col center gap-4" style={{ width: 54 }}>
              <span className={`rot-cell ${s.kind === 'trabalho' ? 'k-sun' : s.kind === 'folga' ? 'k-off' : s.kind === 'ferias' ? 'k-vac' : 'k-leave'}`} title={s.branch_name}>{s.kind === 'trabalho' ? 'T' : s.kind === 'folga' ? 'F' : s.kind.slice(0, 2).toUpperCase()}</span>
              <span className="xs muted">{fmtDate(s.date).slice(0, 5)}</span></div>))}</div> : <Empty title="Sem histórico de domingos" />}
        </div>
      )}
      {tab === 'hist' && (
        <div className="card">{e.history.length ? <ul className="list-plain" style={{ padding: '0 18px' }}>{e.history.map((h) => <li key={h.id} className="small"><span className="muted nowrap">{fmtDateTime(h.created_at)}</span><b className="nowrap">{h.user_name}</b><span>{h.summary}</span></li>)}</ul> : <Empty title="Sem alterações registradas" />}</div>
      )}
      {modal === 'edit' && <EmployeeForm initial={e} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} />}
      {modal === 'abs' && <AbsenceForm emp={e} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} />}
      {modal === 'transfer' && <TransferForm emp={e} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} />}
    </>
  );
}
