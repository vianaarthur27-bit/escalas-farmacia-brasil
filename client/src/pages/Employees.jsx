import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Download, Plus, Search, Share2, Upload, Users } from 'lucide-react';
import { api, download, qs } from '../lib/api';
import { useAuth, useCatalog } from '../lib/auth';
import { STATUS, WD_SHORT } from '../lib/format';
import { Badge, ChipToggle, Empty, ErrorBox, Field, Loading, Modal, SelectBranch, Switch, useApi, useToast } from '../components/ui';

const WEEK_OPTS = [1, 2, 3, 4, 5, 6, 0].map((v) => ({ value: v, label: WD_SHORT[v] }));

export function EmployeeForm({ initial, onClose, onSaved }) {
  const cat = useCatalog();
  const toast = useToast();
  const def6 = cat.scheduleTypes.find((t) => t.code === '6x1') || cat.scheduleTypes[0];
  const [f, setF] = useState(initial || {
    registration: '', name: '', branch_id: cat.branches[0]?.id, function_id: cat.functions.find((x) => x.code === 'BAL')?.id || cat.functions[0]?.id,
    schedule_type_id: def6?.id, weekly_hours: def6?.weekly_hours || 44, default_shift_id: cat.shifts[0]?.id, fixed_off_weekdays: [], unavailable_weekdays: [],
    allowed_shift_ids: [], preferred_shift_ids: [], extra_branch_ids: [], can_float: 0, avoid_sundays: 0, status: 'ativo',
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e });
  const save = async () => {
    setBusy(true);
    try {
      let id = f.id;
      if (id) await api.put(`/employees/${id}`, f); else id = (await api.post('/employees', f)).id;
      toast.success('Funcionário salvo.');
      onSaved?.(id);
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const type = cat.type[f.schedule_type_id];
  return (
    <Modal size="lg" title={f.id ? `Editar ${f.name}` : 'Novo funcionário'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy} onClick={save}>Salvar</button></>}>
      <h3 className="mb-12">Identificação</h3>
      <div className="form-grid">
        <Field label="Matrícula *"><input className="input" value={f.registration} onChange={set('registration')} /></Field>
        <Field label="Nome completo *" className="full"><input className="input" value={f.name} onChange={set('name')} /></Field>
        <Field label="CPF"><input className="input" value={f.cpf || ''} onChange={set('cpf')} /></Field>
        <Field label="Telefone"><input className="input" value={f.phone || ''} onChange={set('phone')} /></Field>
        <Field label="E-mail"><input className="input" type="email" value={f.email || ''} onChange={set('email')} /></Field>
        <Field label="Admissão"><input className="input" type="date" value={f.admission_date || ''} onChange={set('admission_date')} /></Field>
        <Field label="Situação">
          <select className="input" value={f.status} onChange={set('status')}>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
        </Field>
        {f.status === 'desligado' && <Field label="Data de desligamento"><input className="input" type="date" value={f.termination_date || ''} onChange={set('termination_date')} /></Field>}
      </div>
      <div className="divider" />
      <h3 className="mb-12">Lotação e jornada</h3>
      <div className="form-grid">
        <Field label="Filial de origem *" hint={f.id ? 'Para mudar use "Transferir" na ficha do funcionário.' : undefined}>
          <SelectBranch branches={cat.branches} value={f.branch_id} onChange={(v) => setF({ ...f, branch_id: v })} />
        </Field>
        <Field label="Função *"><select className="input" value={f.function_id} onChange={(e) => setF({ ...f, function_id: Number(e.target.value) })}>{cat.functions.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        <Field label="Tipo de escala *"><select className="input" value={f.schedule_type_id} onChange={(e) => { const t = cat.type[e.target.value]; setF({ ...f, schedule_type_id: Number(e.target.value), weekly_hours: t?.weekly_hours || f.weekly_hours }); }}>
          {cat.scheduleTypes.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.code} – {x.name}</option>)}</select></Field>
        <Field label="Jornada semanal (h)" hint={type ? `≈ ${(f.weekly_hours / type.work_days).toFixed(2).replace('.', ',')} h/dia em ${type.work_days} dias` : ''}><input className="input" type="number" step="0.5" value={f.weekly_hours} onChange={set('weekly_hours')} /></Field>
        <Field label="Turno padrão"><select className="input" value={f.default_shift_id || ''} onChange={(e) => setF({ ...f, default_shift_id: Number(e.target.value) || null })}>
          <option value="">—</option>{cat.shifts.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name} ({s.start_time}–{s.end_time})</option>)}</select></Field>
        <Field label="Entrada individual" hint="Opcional: sobrepõe o turno padrão."><input className="input" type="time" value={f.work_start || ''} onChange={set('work_start')} /></Field>
        <Field label="Saída individual"><input className="input" type="time" value={f.work_end || ''} onChange={set('work_end')} /></Field>
        <Field label="Intervalo (min)" hint="Vazio = conforme turno/regra."><input className="input" type="number" value={f.break_minutes ?? ''} onChange={set('break_minutes')} /></Field>
      </div>
      <div className="divider" />
      <h3 className="mb-12">Folgas, restrições e preferências</h3>
      <div className="col gap-12">
        <Field label="Dias de folga fixos" hint="O gerador sempre concede folga nesses dias."><ChipToggle options={WEEK_OPTS} value={f.fixed_off_weekdays} onChange={(v) => setF({ ...f, fixed_off_weekdays: v })} /></Field>
        <Field label="Dias em que NÃO pode trabalhar" hint="Restrição individual (ex.: estudo)."><ChipToggle options={WEEK_OPTS} value={f.unavailable_weekdays} onChange={(v) => setF({ ...f, unavailable_weekdays: v })} /></Field>
        <Field label="Turnos permitidos" hint="Nenhum selecionado = qualquer turno."><ChipToggle options={cat.shifts.map((s) => ({ value: s.id, label: s.name }))} value={f.allowed_shift_ids} onChange={(v) => setF({ ...f, allowed_shift_ids: v })} /></Field>
        <Field label="Turnos preferidos"><ChipToggle options={cat.shifts.map((s) => ({ value: s.id, label: s.name }))} value={f.preferred_shift_ids} onChange={(v) => setF({ ...f, preferred_shift_ids: v })} /></Field>
        <div className="form-grid">
          <Field label="Máx. de domingos no mês" hint="Vazio = regra geral."><input className="input" type="number" min="0" max="5" value={f.max_sundays_month ?? ''} onChange={set('max_sundays_month')} /></Field>
          <div className="field" style={{ justifyContent: 'flex-end' }}><Switch checked={f.avoid_sundays} onChange={(v) => setF({ ...f, avoid_sundays: v ? 1 : 0 })} label="Evitar escalar aos domingos" /></div>
        </div>
      </div>
      <div className="divider" />
      <h3 className="mb-12">Compartilhamento entre filiais</h3>
      <Switch checked={f.can_float} onChange={(v) => setF({ ...f, can_float: v ? 1 : 0 })} label="Pode trabalhar em outras filiais (funcionário compartilhado)" />
      {!!f.can_float && <div className="mt-12"><Field label="Filiais autorizadas"><ChipToggle options={cat.branches.filter((b) => b.id !== f.branch_id && b.active).map((b) => ({ value: b.id, label: b.code }))} value={f.extra_branch_ids || []} onChange={(v) => setF({ ...f, extra_branch_ids: v })} /></Field></div>}
      <div className="divider" />
      <Field label="Observações"><textarea className="input" value={f.notes || ''} onChange={set('notes')} /></Field>
    </Modal>
  );
}

export default function Employees() {
  const cat = useCatalog();
  const { can } = useAuth();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [flt, setFlt] = useState({ q: '', branch_id: sp.get('branch') ? Number(sp.get('branch')) : null, function_id: '', status: '', can_float: '' });
  const [form, setForm] = useState(false);
  const path = `/employees${qs({ q: flt.q, branch_id: flt.branch_id, function_id: flt.function_id, status: flt.status, can_float: flt.can_float })}`;
  const { data, loading, error, reload } = useApi(path);
  const counts = useMemo(() => Object.fromEntries(Object.keys(STATUS).map((s) => [s, (data || []).filter((e) => e.status === s).length])), [data]);
  return (
    <>
      <div className="page-head">
        <div><h1>Funcionários</h1><p>Cadastro, jornada, restrições, compartilhamento entre lojas e situação.</p></div>
        <div className="toolbar">
          <button className="btn" onClick={() => download(`/reports/funcionarios${qs({ format: 'xlsx', branch_id: flt.branch_id })}`)}><Download size={15} />Excel</button>
          {can('import') && <Link className="btn" to="/configuracoes?tab=importacao"><Upload size={15} />Importar planilha</Link>}
          {can('employees:write') && <button className="btn primary" onClick={() => setForm(true)}><Plus size={16} />Novo funcionário</button>}
        </div>
      </div>
      <ErrorBox error={error} onRetry={reload} />
      <div className="card">
        <div className="card-head">
          <div className="toolbar grow">
            <div className="search" style={{ width: 260 }}><Search size={15} /><input className="input" placeholder="Nome, matrícula ou CPF" value={flt.q} onChange={(e) => setFlt({ ...flt, q: e.target.value })} /></div>
            <SelectBranch all branches={cat.branches} value={flt.branch_id} onChange={(v) => setFlt({ ...flt, branch_id: v })} />
            <select className="input" style={{ width: 'auto' }} value={flt.function_id} onChange={(e) => setFlt({ ...flt, function_id: e.target.value })}><option value="">Todas as funções</option>{cat.functions.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
            <select className="input" style={{ width: 'auto' }} value={flt.status} onChange={(e) => setFlt({ ...flt, status: e.target.value })}><option value="">Situação: ativos/férias/afastados</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
            <label className="check small"><input type="checkbox" checked={!!flt.can_float} onChange={(e) => setFlt({ ...flt, can_float: e.target.checked ? '1' : '' })} />Só compartilhados</label>
          </div>
          <div className="row wrap small">{Object.entries(STATUS).filter(([k]) => counts[k]).map(([k, v]) => <Badge key={k} tone={v.tone}>{v.label}: {counts[k]}</Badge>)}</div>
        </div>
        {loading && !data ? <Loading /> : !data?.length ? <Empty title="Nenhum funcionário encontrado" icon={<Users size={34} />} /> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Matrícula</th><th>Nome</th><th>Filial</th><th>Função</th><th>Escala</th><th>Turno</th><th>Folga fixa</th><th>Situação</th></tr></thead>
              <tbody>
                {data.map((e) => (
                  <tr key={e.id} className="clickable" onClick={() => nav(`/funcionarios/${e.id}`)}>
                    <td className="num">{e.registration}</td>
                    <td><div className="bold">{e.name}</div>{e.can_float ? <span className="xs muted"><Share2 size={11} style={{ verticalAlign: -1 }} /> compartilhado · {e.extra_branch_ids.length} filial(is)</span> : null}</td>
                    <td>{e.branch_code}</td>
                    <td><span className="dot" style={{ background: cat.fn[e.function_id]?.color, marginRight: 6 }} />{e.function_name}</td>
                    <td>{e.schedule_code} · {e.weekly_hours}h</td>
                    <td>{cat.shift[e.default_shift_id]?.name || '—'}</td>
                    <td>{e.fixed_off_weekdays.map((d) => WD_SHORT[d]).join(', ') || '—'}</td>
                    <td><Badge tone={STATUS[e.status]?.tone}>{STATUS[e.status]?.label}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {form && <EmployeeForm onClose={() => setForm(false)} onSaved={(id) => { setForm(false); nav(`/funcionarios/${id}`); }} />}
    </>
  );
}
