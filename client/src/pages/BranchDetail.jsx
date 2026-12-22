import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Clock, Copy, Edit3, LayoutGrid, Save, Users } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth, useCatalog } from '../lib/auth';
import { Badge, ErrorBox, Loading, Tabs, useApi, useToast, useConfirm, SelectBranch } from '../components/ui';
import { WEEKDAYS, WD_SHORT } from '../lib/format';
import { BranchForm } from './Branches';

const ORDER = [1, 2, 3, 4, 5, 6, 0, 7];

function HoursEditor({ branch, onSaved, readOnly }) {
  const toast = useToast();
  const [rows, setRows] = useState(() => ORDER.map((wd) => branch.hours.find((h) => h.weekday === wd) || { weekday: wd, closed: 1, open_time: '', close_time: '' }));
  const upd = (wd, k, v) => setRows(rows.map((r) => (r.weekday === wd ? { ...r, [k]: v } : r)));
  const save = async () => {
    try { await api.put(`/branches/${branch.id}/hours`, { hours: rows }); toast.success('Horário salvo.'); onSaved(); } catch (e) { toast.error(e); }
  };
  return (
    <div className="card">
      <div className="card-head"><h3><Clock size={16} />Horário de funcionamento</h3>
        {!readOnly && <button className="btn primary sm" onClick={save}><Save size={14} />Salvar horário</button>}</div>
      <div className="table-wrap">
        <table className="table compact">
          <thead><tr><th>Dia</th><th>Funciona</th><th>Abertura</th><th>Fechamento</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.weekday}>
                <td className="bold">{WEEKDAYS[r.weekday]}</td>
                <td><input type="checkbox" className="check" disabled={readOnly} checked={!r.closed} onChange={(e) => upd(r.weekday, 'closed', e.target.checked ? 0 : 1)} /></td>
                <td><input className="input sm" type="time" disabled={readOnly || r.closed} value={r.open_time || ''} onChange={(e) => upd(r.weekday, 'open_time', e.target.value)} /></td>
                <td><input className="input sm" type="time" disabled={readOnly || r.closed} value={r.close_time || ''} onChange={(e) => upd(r.weekday, 'close_time', e.target.value)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Matriz de postos: linhas = turno × função; colunas = dias da semana + feriado. */
function RequirementsMatrix({ branch, onSaved, readOnly }) {
  const cat = useCatalog();
  const toast = useToast();
  const confirm = useConfirm();
  const shifts = cat.shifts.filter((s) => s.active);
  const fns = cat.functions.filter((f) => f.active);
  const key = (wd, s, f) => `${wd}|${s}|${f}`;
  const [m, setM] = useState(() => Object.fromEntries(branch.requirements.map((r) => [key(r.weekday, r.shift_id, r.function_id), r.min_qty])));
  const [copyFrom, setCopyFrom] = useState(null);
  const closed = (wd) => branch.hours.find((h) => h.weekday === wd)?.closed;
  const total = (wd) => Object.entries(m).filter(([k]) => k.startsWith(`${wd}|`)).reduce((s, [, v]) => s + (Number(v) || 0), 0);
  const setV = (wd, s, f, v) => setM({ ...m, [key(wd, s, f)]: v === '' ? '' : Math.max(0, Math.min(50, Number(v))) });
  const sundayOpen = !closed(0);
  const copyDay = (from, to) => { const n = { ...m }; shifts.forEach((s) => fns.forEach((f) => { n[key(to, s.id, f.id)] = m[key(from, s.id, f.id)] ?? ''; })); setM(n); };
  const fillRow = (s, f) => { const v = m[key(1, s, f)] || 0; const n = { ...m }; [2, 3, 4, 5].forEach((wd) => { n[key(wd, s, f)] = v; }); setM(n); };
  const save = async () => {
    const requirements = Object.entries(m).filter(([, v]) => Number(v) > 0).map(([k, v]) => { const [weekday, shift_id, function_id] = k.split('|').map(Number); return { weekday, shift_id, function_id, min_qty: Number(v) }; });
    try { await api.put(`/branches/${branch.id}/requirements`, { requirements }); toast.success('Postos de trabalho salvos.'); onSaved(); } catch (e) { toast.error(e); }
  };
  const doCopy = async () => {
    if (!copyFrom || !(await confirm({ message: 'Substituir horários e postos desta loja pelos da filial selecionada?', confirmText: 'Copiar' }))) return;
    try { await api.post(`/branches/${branch.id}/copy-from/${copyFrom}`); toast.success('Configuração copiada.'); onSaved(true); } catch (e) { toast.error(e); }
  };
  return (
    <div className="card">
      <div className="card-head">
        <div><h3><LayoutGrid size={16} />Postos de trabalho exigidos</h3><p className="small muted mt-4">Quantidade mínima de pessoas por turno e função em cada dia. É a base da geração automática, da cobertura e do dimensionamento.</p></div>
        {!readOnly && <div className="toolbar">
          <SelectBranch className="input sm" branches={cat.branches.filter((b) => b.id !== branch.id)} value={copyFrom} onChange={setCopyFrom} />
          <button className="btn sm" disabled={!copyFrom} onClick={doCopy}><Copy size={14} />Copiar de outra loja</button>
          {sundayOpen && <button className="btn sm" onClick={() => copyDay(6, 0)} title="Copia os valores de sábado para a coluna de domingo (salve em seguida)">Sáb→Dom</button>}
          <button className="btn primary sm" onClick={save}><Save size={14} />Salvar postos</button></div>}
      </div>
      {sundayOpen && !total(0) && (
        <div className="alert amber small" style={{ margin: '0 16px 12px' }}><div className="grow">
          <b>A loja abre aos domingos, mas não há postos para domingo.</b> Sem eles, o gerador não escala ninguém no domingo. Preencha a coluna Dom
          {!readOnly && <> ou <button className="btn sm" onClick={() => copyDay(6, 0)}>copie os postos de sábado para domingo</button></>} e clique em Salvar postos.
        </div></div>
      )}
      <div className="table-wrap">
        <table className="table compact matrix">
          <thead><tr><th>Turno</th><th>Função</th>{ORDER.map((wd) => <th key={wd} className="center" style={closed(wd) ? { opacity: .45 } : {}}>{WD_SHORT[wd]}{closed(wd) ? <div className="xs">fechada</div> : null}</th>)}{!readOnly && <th />}</tr></thead>
          <tbody>
            {shifts.map((s) => fns.map((f, i) => (
              <tr key={`${s.id}-${f.id}`}>
                {i === 0 && <td rowSpan={fns.length} style={{ verticalAlign: 'top', borderRight: '1px solid var(--border)' }}><div className="bold">{s.name}</div><div className="xs muted">{s.start_time}–{s.end_time}</div></td>}
                <td className="nowrap"><span className="dot" style={{ background: f.color, marginRight: 6 }} />{f.name}</td>
                {ORDER.map((wd) => (
                  <td key={wd} className="center">
                    <input className="input" type="number" min="0" disabled={readOnly || closed(wd)} value={m[key(wd, s.id, f.id)] ?? ''} placeholder="0"
                      onChange={(e) => setV(wd, s.id, f.id, e.target.value)} aria-label={`${s.name} ${f.name} ${WEEKDAYS[wd]}`} />
                  </td>
                ))}
                {!readOnly && <td><button className="btn ghost sm" title="Repetir o valor de segunda até sexta" onClick={() => fillRow(s.id, f.id)}>Seg→Sex</button></td>}
              </tr>
            )))}
          </tbody>
          <tfoot><tr><td colSpan={2}>Total de postos no dia</td>{ORDER.map((wd) => <td key={wd} className="center num">{total(wd)}</td>)}{!readOnly && <td />}</tr></tfoot>
        </table>
      </div>
    </div>
  );
}

export default function BranchDetail() {
  const { id } = useParams();
  const { data: b, loading, error, reload } = useApi(`/branches/${id}`);
  const cat = useCatalog();
  const { can, canBranch } = useAuth();
  const [tab, setTab] = useState('postos');
  const [edit, setEdit] = useState(false);
  const [ver, setVer] = useState(0);
  const readOnly = !can('branches:write') || !canBranch(Number(id));
  useEffect(() => { setVer((v) => v + 1); }, [b]);
  const team = useMemo(() => (b?.team || []).filter((t) => t.total), [b]);
  if (loading && !b) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  return (
    <>
      <div className="page-head">
        <div>
          <Link to="/filiais" className="small"><ArrowLeft size={13} style={{ verticalAlign: -2 }} /> Filiais</Link>
          <h1 className="mt-4">{b.name} <span className="muted" style={{ fontWeight: 500 }}>· {b.code}</span></h1>
          <p>{[b.address, b.district, b.city, b.state].filter(Boolean).join(', ')} {b.phone && `· ${b.phone}`}</p>
          <div className="row wrap mt-8">{b.active ? <Badge tone="green">Ativa</Badge> : <Badge>Inativa</Badge>}
            {b.opens_sunday ? <Badge tone="violet">Abre domingo</Badge> : <Badge>Fechada aos domingos</Badge>}
            {b.opens_holiday ? <Badge tone="orange">Abre feriados</Badge> : <Badge>Fechada em feriados</Badge>}
            {b.region && <Badge tone="blue">{b.region}</Badge>}</div>
        </div>
        <div className="toolbar">
          <Link className="btn" to={`/escalas?branch=${b.id}`}>Ver escala</Link>
          {!readOnly && <button className="btn primary" onClick={() => setEdit(true)}><Edit3 size={15} />Editar dados</button>}
        </div>
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'postos', label: 'Postos de trabalho' }, { id: 'horario', label: 'Horário' }, { id: 'equipe', label: 'Equipe', count: team.reduce((s, t) => s + t.total, 0) }]} />
      {tab === 'postos' && <RequirementsMatrix key={ver} branch={b} readOnly={readOnly} onSaved={() => reload()} />}
      {tab === 'horario' && <HoursEditor key={ver} branch={b} readOnly={readOnly} onSaved={reload} />}
      {tab === 'equipe' && (
        <div className="grid g2">
          <div className="card"><div className="card-head"><h3><Users size={16} />Quadro lotado na filial</h3><Link className="small" to={`/funcionarios?branch=${b.id}`}>Ver funcionários</Link></div>
            <table className="table"><thead><tr><th>Função</th><th className="right">Total</th><th className="right">Ativos</th></tr></thead>
              <tbody>{team.map((t) => <tr key={t.function_id}><td>{t.name}</td><td className="num">{t.total}</td><td className="num">{t.active}</td></tr>)}</tbody></table></div>
          <div className="card"><div className="card-head"><h3>Funcionários compartilhados que podem atuar aqui</h3></div>
            {b.shared.length ? <table className="table"><tbody>{b.shared.map((s) => <tr key={s.id}><td><Link to={`/funcionarios/${s.id}`}>{s.name}</Link></td><td>{cat.fn[s.function_id]?.name}</td><td className="muted small">Lotação: {cat.branch[s.branch_id]?.code}</td></tr>)}</tbody></table>
              : <div className="card-body muted small">Nenhum funcionário de outra loja autorizado a trabalhar nesta filial.</div>}</div>
        </div>
      )}
      {edit && <BranchForm initial={b} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); cat.reload(); }} />}
    </>
  );
}
