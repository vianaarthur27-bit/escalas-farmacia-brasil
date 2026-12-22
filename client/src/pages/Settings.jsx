import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, History, KeyRound, Plus, RefreshCw, Save, Trash2, Upload } from 'lucide-react';
import { api, download, qs } from '../lib/api';
import { useAuth, useCatalog } from '../lib/auth';
import { fmtDate, fmtDateTime, hm, ROLES, MONTHS } from '../lib/format';
import { Badge, ChipToggle, Empty, ErrorBox, Field, Loading, Modal, Switch, Tabs, useApi, useConfirm, useMonth, useToast } from '../components/ui';

const SEV = { bloqueio: { label: 'Bloqueio', tone: 'red' }, alerta: { label: 'Alerta', tone: 'amber' }, info: { label: 'Parâmetro', tone: 'gray' } };

/* ------------------------------------------------------------------ regras */
function Rules() {
  const { user } = useAuth();
  const toast = useToast();
  const { data, loading, error, reload } = useApi('/catalog/rules');
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(false);
  const editable = ['admin', 'gestor'].includes(user.role);
  const cats = useMemo(() => {
    const m = new Map();
    for (const r of data || []) { if (!m.has(r.category)) m.set(r.category, []); m.get(r.category).push(r); }
    return [...m.entries()];
  }, [data]);
  const val = (r, k) => (draft[r.key]?.[k] !== undefined ? draft[r.key][k] : r[k]);
  const set = (r, k, v) => setDraft((d) => ({ ...d, [r.key]: { ...d[r.key], [k]: v } }));
  const dirty = Object.keys(draft).length;
  const save = async () => {
    setSaving(true);
    try {
      await api.put('/catalog/rules', { rules: Object.entries(draft).map(([key, c]) => { const r = data.find((x) => x.key === key); return { key, value: c.value ?? r.value, severity: c.severity ?? r.severity }; }) });
      toast.success('Regras atualizadas. As próximas gerações e validações já usam os novos valores.');
      setDraft({}); reload();
    } catch (e) { toast.error(e); } finally { setSaving(false); }
  };
  if (loading && !data) return <Loading />;
  return (
    <div className="col gap-16">
      <ErrorBox error={error} onRetry={reload} />
      <div className="alert blue small"><div><b>Bloqueio</b>: impede salvar ajustes manuais (exceto gestores, com justificativa registrada) e nunca é violado pelo gerador automático. <b>Alerta</b>: permite, mas sinaliza o conflito. Durações em minutos.</div></div>
      {cats.map(([c, rules]) => (
        <div key={c} className="card">
          <div className="card-head"><h3>{c}</h3></div>
          <div className="table-wrap"><table className="table">
            <tbody>{rules.map((r) => (
              <tr key={r.key} style={draft[r.key] ? { background: 'var(--amber-bg)' } : undefined}>
                <td style={{ width: '55%' }}><div className="bold small">{r.label}</div>{r.description && <div className="xs muted">{r.description}</div>}</td>
                <td style={{ width: 170 }}>
                  {r.type === 'boolean' ? <Switch checked={val(r, 'value')} disabled={!editable} onChange={(v) => set(r, 'value', v)} label={val(r, 'value') ? 'Ativa' : 'Inativa'} />
                    : r.options ? <select className="input sm" disabled={!editable} value={val(r, 'value')} onChange={(e) => set(r, 'value', e.target.value)}>{r.options.map((o) => <option key={o.value ?? o} value={o.value ?? o}>{o.label ?? o}</option>)}</select>
                      : <div className="row gap-4"><input className="input sm" type="number" min="0" style={{ width: 100 }} disabled={!editable} value={val(r, 'value')} onChange={(e) => set(r, 'value', e.target.value)} />
                        {/minutes/.test(r.key) && <span className="xs muted nowrap">{hm(Number(val(r, 'value')))}</span>}</div>}
                </td>
                <td style={{ width: 140 }}>
                  {editable && r.severity !== 'info' ? <select className="input sm" value={val(r, 'severity')} onChange={(e) => set(r, 'severity', e.target.value)}>
                    <option value="bloqueio">Bloqueio</option><option value="alerta">Alerta</option></select> : <Badge tone={SEV[r.severity]?.tone}>{SEV[r.severity]?.label}</Badge>}
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        </div>
      ))}
      {editable && dirty > 0 && (
        <div className="sticky-actions"><span className="small">{dirty} regra(s) alterada(s)</span><button className="btn" onClick={() => setDraft({})}>Descartar</button>
          <button className="btn primary" disabled={saving} onClick={save}><Save size={14} />Salvar regras</button></div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ cadastros simples */
function CrudTable({ title, rows, columns, onEdit, onNew, canWrite }) {
  return (
    <div className="card">
      <div className="card-head"><h3>{title}</h3>{canWrite && <button className="btn primary sm" onClick={onNew}><Plus size={14} />Novo</button>}</div>
      <div className="table-wrap"><table className="table">
        <thead><tr>{columns.map((c) => <th key={c.label} className={c.right ? 'right' : ''}>{c.label}</th>)}<th /></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id} style={r.active === 0 ? { opacity: 0.5 } : undefined}>{columns.map((c) => <td key={c.label} className={c.right ? 'num' : ''}>{c.render(r)}</td>)}
            <td className="right">{canWrite && <button className="btn sm ghost" onClick={() => onEdit(r)}>Editar</button>}</td></tr>
        ))}</tbody>
      </table></div>
    </div>
  );
}

function EditModal({ title, fields, initial, onSave, onClose }) {
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const submit = async (e) => {
    e.preventDefault(); setBusy(true);
    try { await onSave(f); onClose(); } catch (err) { toast.error(err); } finally { setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy} form="edit-form">Salvar</button></>}>
      <form id="edit-form" onSubmit={submit} className="form-grid">
        {fields.map((x) => (
          <Field key={x.key} label={x.label} hint={x.hint} className={x.wide ? 'span-2' : ''}>
            {x.type === 'switch' ? <Switch checked={f[x.key]} onChange={(v) => setF({ ...f, [x.key]: v ? 1 : 0 })} label={f[x.key] ? 'Ativo' : 'Inativo'} />
              : x.type === 'chips' ? <ChipToggle options={x.options} value={f[x.key] || []} onChange={(v) => setF({ ...f, [x.key]: v })} />
                : x.type === 'select' ? <select className="input" value={f[x.key] ?? ''} onChange={(e) => setF({ ...f, [x.key]: e.target.value })}>{x.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                  : <input className="input" type={x.type || 'text'} required={x.required} value={f[x.key] ?? ''} onChange={(e) => setF({ ...f, [x.key]: e.target.value })} {...x.attrs} />}
          </Field>
        ))}
      </form>
    </Modal>
  );
}

function Functions() {
  const cat = useCatalog();
  const { can } = useAuth();
  const [edit, setEdit] = useState(null);
  const covers = (id) => cat.coverage.filter((c) => c.function_id === id).map((c) => c.covers_function_id);
  const save = async (f) => {
    const body = { ...f, covers: f.covers };
    if (f.id) await api.put(`/catalog/functions/${f.id}`, body); else await api.post('/catalog/functions', body);
    await cat.reload();
  };
  return (
    <>
      <CrudTable title="Funções" canWrite={can('settings:write')} rows={cat.functions} onNew={() => setEdit({ code: '', name: '', color: '#2563eb', level: 1, sort_order: 99, active: 1, covers: [] })}
        onEdit={(r) => setEdit({ ...r, covers: covers(r.id) })}
        columns={[{ label: 'Código', render: (r) => <b>{r.code}</b> }, { label: 'Função', render: (r) => <><span className="dot" style={{ background: r.color, marginRight: 6 }} />{r.name}</> },
          { label: 'Nível', right: true, render: (r) => r.level }, { label: 'Pode cobrir', render: (r) => covers(r.id).map((c) => cat.fn[c]?.name).join(', ') || '—' },
          { label: 'Situação', render: (r) => (r.active ? <Badge tone="green">Ativa</Badge> : <Badge>Inativa</Badge>) }]} />
      <p className="xs muted mt-8">"Pode cobrir" define substituições aceitas pelo gerador e pelos remanejamentos (ex.: Gerente pode cobrir posto de Subgerente).</p>
      {edit && <EditModal title={edit.id ? `Editar ${edit.name}` : 'Nova função'} initial={edit} onSave={save} onClose={() => setEdit(null)} fields={[
        { key: 'code', label: 'Código', required: true }, { key: 'name', label: 'Nome', required: true },
        { key: 'color', label: 'Cor', type: 'color' }, { key: 'level', label: 'Nível hierárquico', type: 'number', hint: 'Maior = mais sênior.' },
        { key: 'sort_order', label: 'Ordem', type: 'number' }, { key: 'active', label: 'Situação', type: 'switch' },
        { key: 'covers', label: 'Pode cobrir as funções', type: 'chips', wide: true, options: cat.functions.filter((x) => x.id !== edit.id).map((x) => ({ value: x.id, label: x.name })) },
      ]} />}
    </>
  );
}

function Shifts() {
  const cat = useCatalog();
  const { can } = useAuth();
  const [edit, setEdit] = useState(null);
  const save = async (f) => { if (f.id) await api.put(`/catalog/shifts/${f.id}`, f); else await api.post('/catalog/shifts', f); await cat.reload(); };
  return (
    <>
      <CrudTable title="Turnos" canWrite={can('settings:write')} rows={cat.shifts} onNew={() => setEdit({ code: '', name: '', start_time: '08:00', end_time: '16:20', break_minutes: 60, color: '#0ea5e9', sort_order: 99, active: 1 })} onEdit={setEdit}
        columns={[{ label: 'Código', render: (r) => <b>{r.code}</b> }, { label: 'Turno', render: (r) => <><span className="dot" style={{ background: r.color, marginRight: 6 }} />{r.name}</> },
          { label: 'Início', render: (r) => r.start_time }, { label: 'Fim', render: (r) => r.end_time }, { label: 'Intervalo', right: true, render: (r) => `${r.break_minutes} min` },
          { label: 'Situação', render: (r) => (r.active ? <Badge tone="green">Ativo</Badge> : <Badge>Inativo</Badge>) }]} />
      <p className="xs muted mt-8">O horário do turno é a referência do posto; o horário de cada funcionário é calculado pela jornada contratual (turnos da tarde ancorados no horário de fechamento).</p>
      {edit && <EditModal title={edit.id ? `Editar ${edit.name}` : 'Novo turno'} initial={edit} onSave={save} onClose={() => setEdit(null)} fields={[
        { key: 'code', label: 'Código', required: true }, { key: 'name', label: 'Nome', required: true },
        { key: 'start_time', label: 'Início', type: 'time', required: true }, { key: 'end_time', label: 'Fim', type: 'time', required: true },
        { key: 'break_minutes', label: 'Intervalo (min)', type: 'number' }, { key: 'color', label: 'Cor', type: 'color' },
        { key: 'sort_order', label: 'Ordem', type: 'number' }, { key: 'active', label: 'Situação', type: 'switch' },
      ]} />}
    </>
  );
}

function ScheduleTypes() {
  const cat = useCatalog();
  const { can } = useAuth();
  const [edit, setEdit] = useState(null);
  const save = async (f) => { if (f.id) await api.put(`/catalog/schedule-types/${f.id}`, f); else await api.post('/catalog/schedule-types', f); await cat.reload(); };
  return (
    <>
      <CrudTable title="Tipos de escala" canWrite={can('settings:write')} rows={cat.scheduleTypes} onNew={() => setEdit({ code: '', name: '', work_days: 6, rest_days: 1, weekly_hours: 44, description: '', active: 1 })} onEdit={setEdit}
        columns={[{ label: 'Código', render: (r) => <b>{r.code}</b> }, { label: 'Nome', render: (r) => r.name }, { label: 'Trabalho', right: true, render: (r) => `${r.work_days} dias` },
          { label: 'Folgas', right: true, render: (r) => `${r.rest_days} dia(s)` }, { label: 'Horas/semana', right: true, render: (r) => `${r.weekly_hours}h` },
          { label: 'Jornada diária', right: true, render: (r) => hm(Math.round((r.weekly_hours * 60) / r.work_days)) },
          { label: 'Situação', render: (r) => (r.active ? <Badge tone="green">Ativo</Badge> : <Badge>Inativo</Badge>) }]} />
      {edit && <EditModal title={edit.id ? `Editar ${edit.code}` : 'Novo tipo de escala'} initial={edit} onSave={save} onClose={() => setEdit(null)} fields={[
        { key: 'code', label: 'Código', required: true, hint: 'Ex.: 6x1, 5x2, 12x36' }, { key: 'name', label: 'Nome', required: true },
        { key: 'work_days', label: 'Dias de trabalho por semana', type: 'number', attrs: { min: 1, max: 7 } }, { key: 'rest_days', label: 'Folgas por semana', type: 'number', attrs: { min: 0, max: 6 } },
        { key: 'weekly_hours', label: 'Horas semanais', type: 'number', attrs: { step: '0.5' } }, { key: 'active', label: 'Situação', type: 'switch' },
        { key: 'description', label: 'Descrição', wide: true },
      ]} />}
    </>
  );
}

function Holidays() {
  const cat = useCatalog();
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const [year, setYear] = useState(new Date().getFullYear());
  const { data, loading, error, reload } = useApi(`/catalog/holidays?year=${year}`);
  const [edit, setEdit] = useState(null);
  const w = can('settings:write');
  const SCOPE = { nacional: 'blue', estadual: 'violet', municipal: 'teal', filial: 'orange' };
  const gen = async () => {
    try { const r = await api.post('/catalog/holidays/generate', { year }); toast.success(`${r.created} feriado(s) gerado(s) para ${year}.`); reload(); } catch (e) { toast.error(e); }
  };
  const del = async (h) => {
    if (!(await confirm({ message: `Remover o feriado ${h.name} (${fmtDate(h.date)})?`, danger: true, confirmText: 'Remover' }))) return;
    try { await api.del(`/catalog/holidays/${h.id}`); reload(); } catch (e) { toast.error(e); }
  };
  const cities = [...new Set(cat.branches.map((b) => b.city).filter(Boolean))];
  return (
    <div className="card">
      <div className="card-head"><h3>Feriados</h3>
        <div className="toolbar">
          <select className="input sm" value={year} onChange={(e) => setYear(Number(e.target.value))}>{[year - 1, year, year + 1, year + 2].filter((v, i, a) => a.indexOf(v) === i).map((y) => <option key={y}>{y}</option>)}</select>
          {w && <button className="btn sm" onClick={gen}><RefreshCw size={13} />Gerar nacionais/RS</button>}
          {w && <button className="btn primary sm" onClick={() => setEdit({ date: `${year}-01-01`, name: '', scope: 'municipal', city: cities[0] || '', branch_id: cat.branches[0]?.id })}><Plus size={13} />Novo</button>}
        </div></div>
      <ErrorBox error={error} />
      {loading && !data ? <Loading /> : data?.length ? (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Data</th><th>Feriado</th><th>Abrangência</th><th>Local</th><th /></tr></thead>
          <tbody>{data.map((h) => (
            <tr key={h.id}><td className="nowrap">{fmtDate(h.date)}</td><td>{h.name}</td><td><Badge tone={SCOPE[h.scope]}>{h.scope}</Badge></td>
              <td className="small">{h.scope === 'municipal' ? h.city : h.scope === 'filial' ? h.branch_name : h.scope === 'estadual' ? 'RS' : 'Brasil'}</td>
              <td className="right">{w && <button className="btn ghost sm icon" onClick={() => del(h)} aria-label="Remover"><Trash2 size={13} /></button>}</td></tr>
          ))}</tbody>
        </table></div>
      ) : <Empty title={`Nenhum feriado em ${year}`}>{w && 'Use "Gerar nacionais/RS" para criar o calendário do ano.'}</Empty>}
      {edit && <EditModal title="Novo feriado" initial={edit} onClose={() => setEdit(null)} onSave={async (f) => { await api.post('/catalog/holidays', f); reload(); }} fields={[
        { key: 'date', label: 'Data', type: 'date', required: true }, { key: 'name', label: 'Nome', required: true },
        { key: 'scope', label: 'Abrangência', type: 'select', options: [{ value: 'nacional', label: 'Nacional' }, { value: 'estadual', label: 'Estadual' }, { value: 'municipal', label: 'Municipal' }, { value: 'filial', label: 'Somente uma filial' }] },
        { key: 'city', label: 'Cidade (municipal)', attrs: { list: 'cities' } },
        { key: 'branch_id', label: 'Filial (abrangência filial)', type: 'select', options: cat.branches.map((b) => ({ value: b.id, label: `${b.code} · ${b.name}` })) },
      ]} />}
      <datalist id="cities">{cities.map((c) => <option key={c} value={c} />)}</datalist>
    </div>
  );
}

/* ------------------------------------------------------------------ usuários */
function Users() {
  const cat = useCatalog();
  const toast = useToast();
  const { data, loading, error, reload } = useApi('/users');
  const [edit, setEdit] = useState(null);
  const save = async (e) => {
    e.preventDefault();
    try {
      const body = { ...edit, all_branches: edit.all_branches ? 1 : 0 };
      if (!body.password) delete body.password;
      if (edit.id) await api.put(`/users/${edit.id}`, body); else await api.post('/users', body);
      toast.success('Usuário salvo.'); setEdit(null); reload();
    } catch (err) { toast.error(err); }
  };
  if (loading && !data) return <Loading />;
  return (
    <div className="card">
      <div className="card-head"><h3>Usuários e permissões</h3><button className="btn primary sm" onClick={() => setEdit({ name: '', email: '', password: '', role: 'supervisor', all_branches: 0, branch_ids: [], active: 1 })}><Plus size={13} />Novo usuário</button></div>
      <ErrorBox error={error} />
      <div className="table-wrap"><table className="table">
        <thead><tr><th>Nome</th><th>E-mail</th><th>Perfil</th><th>Filiais</th><th>Último acesso</th><th>Situação</th><th /></tr></thead>
        <tbody>{data?.map((u) => (
          <tr key={u.id} style={!u.active ? { opacity: 0.55 } : undefined}><td className="bold">{u.name}</td><td className="small">{u.email}</td><td>{ROLES[u.role]}</td>
            <td className="small">{u.all_branches || ['admin', 'gestor'].includes(u.role) ? 'Todas' : u.branch_ids.map((b) => cat.branch[b]?.code).join(', ') || '—'}</td>
            <td className="small">{u.last_login_at ? fmtDateTime(u.last_login_at) : 'Nunca'}</td>
            <td>{u.active ? <Badge tone="green">Ativo</Badge> : <Badge>Inativo</Badge>}</td>
            <td className="right"><button className="btn sm ghost" onClick={() => setEdit({ ...u, password: '' })}>Editar</button></td></tr>
        ))}</tbody>
      </table></div>
      <div className="card-body xs muted">
        <b>Administrador</b>: acesso total, usuários e regras. <b>Gestor</b>: todas as filiais, cadastros, regras, geração/publicação de escalas, importação. <b>Supervisor de loja</b>: edita funcionários e escalas apenas das filiais vinculadas. <b>Consulta</b>: somente leitura e relatórios.
      </div>
      {edit && (
        <Modal title={edit.id ? `Editar ${edit.name}` : 'Novo usuário'} onClose={() => setEdit(null)} footer={<><button className="btn" onClick={() => setEdit(null)}>Cancelar</button><button className="btn primary" form="user-form">Salvar</button></>}>
          <form id="user-form" onSubmit={save} className="form-grid">
            <Field label="Nome"><input className="input" required value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="E-mail"><input className="input" type="email" required value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></Field>
            <Field label="Perfil"><select className="input" value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value })}>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label={edit.id ? 'Redefinir senha' : 'Senha inicial'} hint="Mínimo 8 caracteres. O usuário deverá trocá-la no primeiro acesso.">
              <div className="row"><KeyRound size={15} className="muted" /><input className="input" type="password" minLength={8} required={!edit.id} value={edit.password} onChange={(e) => setEdit({ ...edit, password: e.target.value })} autoComplete="new-password" /></div></Field>
            <Field label="Situação"><Switch checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v ? 1 : 0 })} label={edit.active ? 'Ativo' : 'Inativo'} /></Field>
            {['supervisor', 'consulta'].includes(edit.role) && <Field label="Abrangência"><Switch checked={edit.all_branches} onChange={(v) => setEdit({ ...edit, all_branches: v ? 1 : 0 })} label="Todas as filiais" /></Field>}
            {['supervisor', 'consulta'].includes(edit.role) && !edit.all_branches && (
              <Field label="Filiais permitidas" className="span-2"><ChipToggle options={cat.branches.map((b) => ({ value: b.id, label: b.code }))} value={edit.branch_ids} onChange={(v) => setEdit({ ...edit, branch_ids: v })} /></Field>)}
          </form>
        </Modal>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ importação */
const IMPORTS = [
  { id: 'branches', tpl: 'filiais', title: '1. Filiais', desc: 'Cria ou atualiza pelo código: nome, endereço, cidade, horários e abertura aos domingos/feriados.' },
  { id: 'employees', tpl: 'funcionarios', title: '2. Funcionários', desc: 'Cria ou atualiza pelo número de matrícula: filial, função, escala, jornada, turno, folgas fixas, restrições e situação.' },
  { id: 'assignments', tpl: 'escalas', tpl2: 'escalas-grade', title: '3. Escalas', desc: 'Formato lista (matrícula, data, código) ou grade (matrícula × dias do mês). Códigos: turno (M, I, T…), F, FF, CP, FE, AF, FT.', month: true },
];
function ImportCard({ it }) {
  const toast = useToast();
  const [year, month] = useMonth();
  const [file, setFile] = useState(null);
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [lock, setLock] = useState(true);
  const [ym, setYm] = useState({ year, month });
  const send = async (dry) => {
    if (!file) return;
    const form = new FormData();
    form.append('file', file); form.append('dry_run', dry ? 'true' : 'false');
    if (it.month) { form.append('year', ym.year); form.append('month', ym.month); form.append('lock', lock ? 'true' : 'false'); }
    setBusy(true);
    try {
      const r = await api(`/imports/${it.id}`, { method: 'POST', form });
      setRes(r);
      if (!dry) toast.success(`Importação concluída: ${r.created} novo(s), ${r.updated} atualizado(s).`);
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  return (
    <div className="card card-pad col gap-12">
      <div className="row between wrap"><h3>{it.title}</h3>
        <div className="row wrap gap-4"><button className="btn sm ghost" onClick={() => download(`/imports/templates/${it.tpl}`).catch(toast.error)}><Download size={13} />Modelo{it.tpl2 ? ' (lista)' : ''}</button>
          {it.tpl2 && <button className="btn sm ghost" onClick={() => download(`/imports/templates/${it.tpl2}`).catch(toast.error)}><Download size={13} />Modelo (grade)</button>}</div></div>
      <p className="small muted">{it.desc}</p>
      {it.month && (
        <div className="row wrap">
          <select className="input sm" style={{ width: 130 }} value={ym.month} onChange={(e) => setYm({ ...ym, month: Number(e.target.value) })}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
          <input className="input sm" type="number" style={{ width: 90 }} value={ym.year} onChange={(e) => setYm({ ...ym, year: Number(e.target.value) })} />
          <Switch checked={lock} onChange={setLock} label="Travar lançamentos importados" />
        </div>
      )}
      <input className="input" style={{ height: 'auto', padding: 6 }} type="file" accept=".xlsx" onChange={(e) => { setFile(e.target.files[0] || null); setRes(null); }} />
      <div className="row wrap">
        <button className="btn" disabled={!file || busy} onClick={() => send(true)}>Validar (simulação)</button>
        <button className="btn primary" disabled={!file || busy || !res?.dryRun || res.errors.length === res.total} onClick={() => send(false)}><Upload size={14} />Importar</button>
      </div>
      {res && (
        <div className={`alert ${res.errors.length ? 'amber' : 'green'} small`}>
          <div className="grow">
            <b>{res.dryRun ? 'Validação' : 'Importação'}:</b> {res.total} linha(s) · {res.created} {res.dryRun ? 'seriam criadas' : 'criadas'} · {res.updated} {res.dryRun ? 'seriam atualizadas' : 'atualizadas'} · {res.errors.length} com erro
            {res.format && ` · formato ${res.format}`}
            {res.errors.length > 0 && <ul className="list-plain mt-8" style={{ maxHeight: 180, overflow: 'auto' }}>{res.errors.slice(0, 100).map((e, i) => <li key={i}>Linha {e.row}{e.registration ? ` (mat. ${e.registration})` : ''}: {e.errors.join('; ')}</li>)}</ul>}
            {res.dryRun && <div className="xs mt-4">Nada foi gravado. Confira e clique em Importar. Linhas com erro são ignoradas.</div>}
          </div>
        </div>
      )}
    </div>
  );
}
function Imports() {
  const { can } = useAuth();
  if (!can('import')) return <div className="card"><Empty title="Sem permissão para importar dados" /></div>;
  return <div className="grid g-auto" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))' }}>{IMPORTS.map((it) => <ImportCard key={it.id} it={it} />)}</div>;
}

/* ------------------------------------------------------------------ histórico */
const ENTITIES = { assignment: 'Escala', escala: 'Escala', funcionario: 'Funcionário', filial: 'Filial', regra: 'Regra', usuario: 'Usuário', funcao: 'Função', turno: 'Turno', tipo_escala: 'Tipo de escala', feriado: 'Feriado', transferencia: 'Transferência', ausencia: 'Ausência', cenario: 'Cenário', filial_horario: 'Horário de filial', filial_postos: 'Postos de filial' };
const ACTIONS = { create: 'Criação', update: 'Alteração', delete: 'Exclusão', generate: 'Geração', import: 'Importação', login: 'Acesso', publish: 'Publicação', reallocate: 'Remanejamento', force: 'Forçado', transfer: 'Transferência' };
function Audit() {
  const [f, setF] = useState({ q: '', entity: '', action: '', from: '', to: '' });
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(null);
  const limit = 50;
  const { data, loading, error } = useApi(`/audit${qs({ ...f, limit, offset: page * limit })}`);
  useEffect(() => setPage(0), [f]);
  const pretty = (s) => { try { return JSON.stringify(JSON.parse(s), null, 2); } catch { return s; } };
  return (
    <div className="card">
      <div className="card-head"><h3><History size={16} />Histórico de alterações</h3>
        <div className="toolbar">
          <input className="input sm" placeholder="Buscar…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} style={{ width: 180 }} />
          <select className="input sm" value={f.entity} onChange={(e) => setF({ ...f, entity: e.target.value })}><option value="">Todos os itens</option>{Object.entries(ENTITIES).filter(([k]) => k !== 'assignment').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <input className="input sm" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
          <input className="input sm" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
        </div></div>
      <ErrorBox error={error} />
      {loading && !data ? <Loading /> : data?.rows.length ? (
        <>
          <div className="table-wrap"><table className="table compact">
            <thead><tr><th>Data/hora</th><th>Usuário</th><th>Ação</th><th>Item</th><th>Descrição</th><th /></tr></thead>
            <tbody>{data.rows.map((r) => (
              <tr key={r.id}><td className="nowrap small">{fmtDateTime(r.created_at)}</td><td className="small">{r.user_name || 'Sistema'}</td>
                <td><Badge tone={r.action === 'delete' ? 'red' : r.action === 'create' ? 'green' : r.action === 'generate' ? 'violet' : 'blue'}>{ACTIONS[r.action] || r.action}</Badge></td>
                <td className="small">{ENTITIES[r.entity] || r.entity}</td><td className="small">{r.summary}</td>
                <td className="right">{(r.before_data || r.after_data) && <button className="btn sm ghost" onClick={() => setOpen(r)}>Detalhes</button>}</td></tr>
            ))}</tbody>
          </table></div>
          <div className="card-body row between small"><span className="muted">{data.total} registro(s)</span>
            <div className="row"><button className="btn sm" disabled={!page} onClick={() => setPage(page - 1)}>Anterior</button><span>Página {page + 1} de {Math.max(1, Math.ceil(data.total / limit))}</span>
              <button className="btn sm" disabled={(page + 1) * limit >= data.total} onClick={() => setPage(page + 1)}>Próxima</button></div></div>
        </>
      ) : <Empty title="Nenhum registro encontrado" />}
      {open && <Modal title="Detalhes da alteração" onClose={() => setOpen(null)} size="lg">
        <p className="small"><b>{open.summary}</b><br /><span className="muted">{fmtDateTime(open.created_at)} · {open.user_name}</span></p>
        <div className="grid g2 mt-12">
          <div><div className="label mb-8">Antes</div><pre className="xs" style={{ background: 'var(--gray-bg)', padding: 10, borderRadius: 8, overflow: 'auto', maxHeight: 360 }}>{open.before_data ? pretty(open.before_data) : '—'}</pre></div>
          <div><div className="label mb-8">Depois</div><pre className="xs" style={{ background: 'var(--gray-bg)', padding: 10, borderRadius: 8, overflow: 'auto', maxHeight: 360 }}>{open.after_data ? pretty(open.after_data) : '—'}</pre></div>
        </div>
      </Modal>}
    </div>
  );
}

/* ------------------------------------------------------------------ página */
export default function Settings() {
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const tabs = [
    { id: 'regras', label: 'Regras' }, { id: 'funcoes', label: 'Funções' }, { id: 'turnos', label: 'Turnos' }, { id: 'escalas', label: 'Tipos de escala' },
    { id: 'feriados', label: 'Feriados' }, ...(user.role === 'admin' ? [{ id: 'usuarios', label: 'Usuários' }] : []), { id: 'importacao', label: 'Importação' },
    ...(user.role !== 'consulta' ? [{ id: 'historico', label: 'Histórico' }] : []),
  ];
  const tab = tabs.find((t) => t.id === sp.get('tab'))?.id || 'regras';
  return (
    <>
      <div className="page-head"><div><h1>Configurações</h1><p>Regras trabalhistas e da empresa, cadastros base, usuários, importação de planilhas e histórico de alterações.</p></div></div>
      <Tabs tabs={tabs} value={tab} onChange={(t) => setSp({ tab: t }, { replace: true })} />
      <div className="mt-16">
        {tab === 'regras' && <Rules />}
        {tab === 'funcoes' && <Functions />}
        {tab === 'turnos' && <Shifts />}
        {tab === 'escalas' && <ScheduleTypes />}
        {tab === 'feriados' && <Holidays />}
        {tab === 'usuarios' && <Users />}
        {tab === 'importacao' && <Imports />}
        {tab === 'historico' && <Audit />}
      </div>
    </>
  );
}
