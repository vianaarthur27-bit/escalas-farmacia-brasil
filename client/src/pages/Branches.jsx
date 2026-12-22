import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Building2, Plus, Search, Sun, Upload } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth, useCatalog } from '../lib/auth';
import { Badge, Empty, ErrorBox, Field, Loading, Modal, Switch, useApi, useToast } from '../components/ui';

export function BranchForm({ initial, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState(initial || { code: '', name: '', state: 'RS', opens_sunday: 0, opens_holiday: 0, active: 1 });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e });
  const save = async () => {
    setBusy(true);
    try {
      if (f.id) await api.put(`/branches/${f.id}`, f); else { const r = await api.post('/branches', f); toast.success('Filial cadastrada.'); onSaved?.(r.id); return; }
      toast.success('Filial salva.');
      onSaved?.(f.id);
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  return (
    <Modal size="lg" title={f.id ? `Editar filial ${f.code}` : 'Nova filial'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy} onClick={save}>Salvar</button></>}>
      <div className="form-grid">
        <Field label="Código *"><input className="input" value={f.code || ''} onChange={set('code')} placeholder="FB07" /></Field>
        <Field label="Nome da loja *" className="full"><input className="input" value={f.name || ''} onChange={set('name')} /></Field>
        <Field label="CNPJ"><input className="input" value={f.cnpj || ''} onChange={set('cnpj')} /></Field>
        <Field label="Telefone"><input className="input" value={f.phone || ''} onChange={set('phone')} /></Field>
        <Field label="Endereço" className="full"><input className="input" value={f.address || ''} onChange={set('address')} /></Field>
        <Field label="Bairro"><input className="input" value={f.district || ''} onChange={set('district')} /></Field>
        <Field label="Cidade"><input className="input" value={f.city || ''} onChange={set('city')} /></Field>
        <Field label="UF"><input className="input" maxLength={2} value={f.state || ''} onChange={set('state')} /></Field>
        <Field label="CEP"><input className="input" value={f.zip || ''} onChange={set('zip')} /></Field>
        <Field label="Região / regional"><input className="input" value={f.region || ''} onChange={set('region')} /></Field>
        <Field label="Responsável"><input className="input" value={f.manager_name || ''} onChange={set('manager_name')} /></Field>
        <div className="full row wrap gap-16">
          <Switch checked={f.opens_sunday} onChange={(v) => setF({ ...f, opens_sunday: v ? 1 : 0 })} label="Abre aos domingos" />
          <Switch checked={f.opens_holiday} onChange={(v) => setF({ ...f, opens_holiday: v ? 1 : 0 })} label="Abre em feriados" />
          <Switch checked={f.is_24h} onChange={(v) => setF({ ...f, is_24h: v ? 1 : 0 })} label="Loja 24 horas" />
          {f.id && <Switch checked={f.active} onChange={(v) => setF({ ...f, active: v ? 1 : 0 })} label="Ativa" />}
        </div>
        <Field label="Observações" className="full"><textarea className="input" value={f.notes || ''} onChange={set('notes')} /></Field>
      </div>
    </Modal>
  );
}

export default function Branches() {
  const { data, loading, error, reload } = useApi('/branches');
  const { can } = useAuth();
  const cat = useCatalog();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [form, setForm] = useState(false);
  const list = (data || []).filter((b) => !q || `${b.code} ${b.name} ${b.city} ${b.region}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <div className="page-head">
        <div><h1>Filiais</h1><p>Cadastro das lojas, horários de funcionamento e postos de trabalho exigidos.</p></div>
        <div className="toolbar">
          {can('import') && <Link className="btn" to="/configuracoes?tab=importacao"><Upload size={15} />Importar planilha</Link>}
          {can('branches:write') && <button className="btn primary" onClick={() => setForm(true)}><Plus size={16} />Nova filial</button>}
        </div>
      </div>
      <ErrorBox error={error} onRetry={reload} />
      <div className="card">
        <div className="card-head">
          <div className="search" style={{ width: 300, maxWidth: '100%' }}><Search size={15} /><input className="input" placeholder="Buscar por código, nome, cidade…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <span className="small muted">{list.length} filial(is)</span>
        </div>
        {loading && !data ? <Loading /> : !list.length ? <Empty title="Nenhuma filial cadastrada" icon={<Building2 size={34} />}>Cadastre a primeira loja ou importe uma planilha em Configurações → Importação.</Empty> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Código</th><th>Loja</th><th>Cidade</th><th>Funcionamento</th><th className="right">Funcionários</th><th className="right">Postos seg–sáb</th><th className="right">Postos domingo</th><th>Situação</th></tr></thead>
              <tbody>
                {list.map((b) => (
                  <tr key={b.id} className="clickable" onClick={() => nav(`/filiais/${b.id}`)}>
                    <td className="bold">{b.code}</td>
                    <td><div className="bold">{b.name}</div><div className="xs muted">{b.address}{b.district ? ` · ${b.district}` : ''}</div></td>
                    <td>{b.city}{b.region && <div className="xs muted">{b.region}</div>}</td>
                    <td><div className="row wrap gap-4">{b.opens_sunday ? <Badge tone="violet"><Sun size={11} />Domingo</Badge> : <Badge>Fecha dom.</Badge>}{b.opens_holiday ? <Badge tone="orange">Feriados</Badge> : null}{b.is_24h ? <Badge tone="blue">24h</Badge> : null}</div></td>
                    <td className="num">{b.employees}{b.away_employees ? <span className="xs muted"> ({b.away_employees} aus.)</span> : ''}</td>
                    <td className="num">{b.weekday_posts}</td>
                    <td className="num">{b.opens_sunday ? b.sunday_posts : '—'}</td>
                    <td>{b.active ? <Badge tone="green">Ativa</Badge> : <Badge>Inativa</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {form && <BranchForm onClose={() => setForm(false)} onSaved={(id) => { setForm(false); cat.reload(); nav(`/filiais/${id}`); }} />}
    </>
  );
}
