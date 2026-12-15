import { useState } from 'react';
import { ArrowRight, ArrowLeftRight, CheckCircle2, AlertTriangle, Download } from 'lucide-react';
import { api, download, qs } from '../lib/api';
import { useAuth, useCatalog } from '../lib/auth';
import { addDays, fmtDate, monthDays, num, pct, today, WD_SHORT, weekday } from '../lib/format';
import { Badge, Empty, ErrorBox, Loading, Progress, Stat, Tabs, useApi, useMonth, MonthNav, useToast, useConfirm } from '../components/ui';

function Impact({ c, cat }) {
  const row = (side, label) => (
    <div className="col gap-4" style={{ minWidth: 0 }}>
      <span className="xs muted">{label}: <b>{cat.branch[side.branch_id]?.code}</b></span>
      <span className="num small">{side.before.covered}/{side.before.required} <ArrowRight size={11} style={{ verticalAlign: -1 }} /> <b style={{ color: side.after.covered < side.before.covered ? 'var(--red)' : side.after.covered > side.before.covered ? 'var(--green)' : undefined }}>{side.after.covered}/{side.after.required}</b></span>
    </div>
  );
  return <div className="row gap-16">{row(c.impact.source, 'Origem')}{row(c.impact.target, 'Destino')}</div>;
}

export default function Reallocation() {
  const cat = useCatalog();
  const toast = useToast();
  const confirm = useConfirm();
  const { can, canBranch } = useAuth();
  const [year, month, setMonth] = useMonth();
  const days = monthDays(year, month);
  const [range, setRange] = useState('semana');
  const t0 = today();
  const start = range === 'mes' ? days[0] : (t0 >= days[0] && t0 <= days[days.length - 1] ? t0 : days[0]);
  const end = range === 'mes' ? days[days.length - 1] : addDays(start, 6);
  const [tab, setTab] = useState('sugestoes');
  const { data, loading, error, reload } = useApi(`/reallocation${qs({ start, end })}`);
  const [busy, setBusy] = useState(null);

  const apply = async (c) => {
    if (c.createsDeficitAtSource && !(await confirm({ message: `Este remanejamento descobre um posto em ${cat.branch[c.from_branch_id]?.name}. Confirmar mesmo assim?`, confirmText: 'Remanejar' }))) return;
    setBusy(`${c.employee_id}|${c.date}`);
    try {
      await api.post('/reallocation/apply', { employee_id: c.employee_id, date: c.date, to_branch_id: c.to_branch_id, shift_id: c.to_shift_id, function_id: c.to_function_id, reason: 'Cobertura de déficit' });
      toast.success(`${c.name} remanejado(a) para ${cat.branch[c.to_branch_id]?.name}.`);
      reload();
    } catch (e) { toast.error(e); } finally { setBusy(null); }
  };
  const withCands = data?.suggestions.filter((s) => s.candidates.length) || [];
  const noCands = data?.suggestions.filter((s) => !s.candidates.length) || [];
  return (
    <>
      <div className="page-head">
        <div><h1>Remanejamentos</h1><p>Lojas com falta e excesso de cobertura, sugestões de remanejamento entre filiais e impacto nas duas lojas.</p></div>
        <div className="toolbar">
          <MonthNav year={year} month={month} onChange={setMonth} />
          <div className="btn-group"><button className={`btn ${range === 'semana' ? 'on' : ''}`} onClick={() => setRange('semana')}>7 dias</button><button className={`btn ${range === 'mes' ? 'on' : ''}`} onClick={() => setRange('mes')}>Mês inteiro</button></div>
          <button className="btn" onClick={() => download(`/reports/remanejamentos${qs({ year, month, format: 'xlsx' })}`).catch(toast.error)}><Download size={15} />Histórico</button>
        </div>
      </div>
      <p className="small muted mb-12">Período analisado: {fmtDate(start)} a {fmtDate(end)}</p>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data ? <Loading text="Analisando cobertura e validando regras…" /> : data && (
        <div className="col gap-16">
          <div className="grid g4">
            <Stat label="Postos-turno descobertos" value={num(data.deficits.reduce((s, d) => s + d.missing, 0))} tone={data.deficits.length ? 'red' : 'green'} sub={`${data.deficits.length} situações`} />
            <Stat label="Com sugestão de remanejamento" value={withCands.length} tone="green" />
            <Stat label="Sem solução interna" value={noCands.length} tone={noCands.length ? 'amber' : 'green'} sub="exige convocação, extra ou contratação" />
            <Stat label="Pessoas acima do mínimo" value={num(data.surpluses.reduce((s, x) => s + x.extra, 0))} sub="turnos com excedente no período" />
          </div>
          <div className="card">
            <div className="card-head"><h3>Balanço por filial no período</h3></div>
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Filial</th><th>Cobertura</th><th className="right">Postos-turno</th><th className="right">Cobertos</th><th className="right">Dias com déficit</th><th className="right">Excedentes</th><th>Situação</th></tr></thead>
              <tbody>{data.branches.map((b) => (
                <tr key={b.branch_id}><td><b>{b.code}</b> <span className="muted small">{b.name}</span></td>
                  <td style={{ minWidth: 150 }}><div className="row"><div className="grow"><Progress value={b.coverage} /></div><span className="small num">{pct(b.coverage)}</span></div></td>
                  <td className="num">{b.required}</td><td className="num">{b.covered}</td><td className="num">{b.deficitDays || '—'}</td><td className="num">{b.surplusPeople || '—'}</td>
                  <td>{b.deficitDays ? <Badge tone="red">Falta cobertura</Badge> : b.surplusPeople ? <Badge tone="blue">Excesso disponível</Badge> : <Badge tone="green">Equilibrada</Badge>}</td></tr>))}</tbody>
            </table></div>
          </div>
          <Tabs value={tab} onChange={setTab} tabs={[{ id: 'sugestoes', label: 'Sugestões', count: withCands.length, tone: 'green' }, { id: 'sem', label: 'Sem solução interna', count: noCands.length, tone: 'amber' }, { id: 'exc', label: 'Excedentes', count: data.surpluses.length }]} />
          {tab === 'sugestoes' && (withCands.length ? withCands.map((s, i) => (
            <div key={i} className="card">
              <div className="card-head">
                <div><h3><AlertTriangle size={15} color="var(--red)" />{cat.branch[s.deficit.branch_id]?.name} · {WD_SHORT[weekday(s.deficit.date)]} {fmtDate(s.deficit.date)}</h3>
                  <div className="small muted">Falta {s.deficit.missing} {cat.fn[s.deficit.function_id]?.name} no turno {cat.shift[s.deficit.shift_id]?.name} ({s.deficit.scheduled}/{s.deficit.required})</div></div>
              </div>
              <div className="table-wrap"><table className="table">
                <tbody>{s.candidates.map((c) => (
                  <tr key={c.employee_id}>
                    <td><b>{c.name}</b><div className="xs muted">{cat.fn[c.function_id]?.name}{c.function_id !== c.to_function_id ? ` → cobre ${cat.fn[c.to_function_id]?.name}` : ''}</div></td>
                    <td className="small nowrap">{cat.branch[c.from_branch_id]?.code} ({cat.shift[c.from_shift_id]?.code}) <ArrowRight size={12} style={{ verticalAlign: -2 }} /> {cat.branch[c.to_branch_id]?.code} ({cat.shift[c.to_shift_id]?.code}) <span className="muted">{c.proposal.start_time}–{c.proposal.end_time}</span></td>
                    <td><Impact c={c} cat={cat} /></td>
                    <td>{c.createsDeficitAtSource ? <Badge tone="amber">descobre a origem</Badge> : <Badge tone="green"><CheckCircle2 size={11} />sem prejuízo</Badge>}
                      {c.warnings.length > 0 && <div className="xs" style={{ color: 'var(--amber-text)' }}>{c.warnings.join(' ')}</div>}</td>
                    <td className="right">{can('transfers:write') && canBranch(c.to_branch_id) && <button className="btn primary sm" disabled={busy === `${c.employee_id}|${c.date}`} onClick={() => apply(c)}><ArrowLeftRight size={13} />Remanejar</button>}</td>
                  </tr>))}</tbody>
              </table></div>
            </div>
          )) : <div className="card"><Empty title="Nenhuma sugestão no período" icon={<CheckCircle2 size={34} />}>Não há déficits que possam ser resolvidos por remanejamento.</Empty></div>)}
          {tab === 'sem' && <div className="card">{noCands.length ? <table className="table"><thead><tr><th>Data</th><th>Filial</th><th>Função</th><th>Turno</th><th className="right">Faltam</th></tr></thead>
            <tbody>{noCands.map((s, i) => <tr key={i}><td>{WD_SHORT[weekday(s.deficit.date)]} {fmtDate(s.deficit.date)}</td><td>{cat.branch[s.deficit.branch_id]?.name}</td><td>{cat.fn[s.deficit.function_id]?.name}</td><td>{cat.shift[s.deficit.shift_id]?.name}</td><td className="num"><Badge tone="red">{s.deficit.missing}</Badge></td></tr>)}</tbody></table>
            : <Empty title="Todos os déficits têm alternativa interna" />}<div className="card-body xs muted">Sem funcionário compartilhado excedente e compatível (função, filial autorizada, regras de jornada). Avalie troca de folga, hora extra ou contratação (veja o Simulador).</div></div>}
          {tab === 'exc' && <div className="card">{data.surpluses.length ? <table className="table"><thead><tr><th>Data</th><th>Filial</th><th>Função</th><th>Turno</th><th className="right">Escalados</th><th className="right">Mínimo</th><th className="right">Excedente</th></tr></thead>
            <tbody>{data.surpluses.slice(0, 300).map((s, i) => <tr key={i}><td>{WD_SHORT[weekday(s.date)]} {fmtDate(s.date)}</td><td>{cat.branch[s.branch_id]?.code}</td><td>{cat.fn[s.function_id]?.name}</td><td>{cat.shift[s.shift_id]?.name}</td><td className="num">{s.scheduled}</td><td className="num">{s.required}</td><td className="num"><Badge tone="blue">+{s.extra}</Badge></td></tr>)}</tbody></table> : <Empty title="Sem excedentes" />}</div>}
        </div>
      )}
    </>
  );
}
