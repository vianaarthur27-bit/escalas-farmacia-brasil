import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Download, Store, Sun, Users } from 'lucide-react';
import { download, qs } from '../lib/api';
import { useCatalog } from '../lib/auth';
import { fmtDate, fmtDayMonth, MONTHS, num } from '../lib/format';
import { Badge, Empty, ErrorBox, Loading, MonthNav, Stat, Tabs, useApi, useMonth, useToast, ChipToggle } from '../components/ui';

const ST = { ok: ['green', 'Coberta'], deficit: ['red', 'Déficit'], excedente: ['blue', 'Acima do mínimo'], fechada: ['gray', 'Fechada'], sem_postos: ['amber', 'Sem postos'] };

export default function Sundays() {
  const cat = useCatalog();
  const toast = useToast();
  const [year, month, setMonth] = useMonth();
  const [tab, setTab] = useState('cobertura');
  const [closed, setClosed] = useState([]);
  const [simClosed, setSimClosed] = useState([]);
  const [fltBranch, setFltBranch] = useState('');
  const { data, loading, error, reload } = useApi(`/sundays${qs({ year, month, closed: simClosed.join(',') })}`);
  const rotation = useMemo(() => (data?.rotation || []).filter((r) => !fltBranch || r.branch_id === Number(fltBranch)), [data, fltBranch]);
  const openBranches = cat.branches.filter((b) => b.active && b.opens_sunday);
  return (
    <>
      <div className="page-head">
        <div><h1>Domingos</h1><p>Cobertura dominical das lojas, rodízio de domingos trabalhados e simulação de fechamento.</p></div>
        <div className="toolbar"><MonthNav year={year} month={month} onChange={setMonth} />
          <button className="btn" onClick={() => download(`/reports/domingos${qs({ year, month, format: 'xlsx' })}`).catch(toast.error)}><Download size={15} />Excel</button>
          <button className="btn" onClick={() => download(`/reports/domingos${qs({ year, month, format: 'pdf' })}`).catch(toast.error)}><Download size={15} />PDF</button></div>
      </div>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data ? <Loading /> : data && (
        <div className="col gap-16">
          <div className="grid g4">
            <Stat label={<><Sun size={14} />Domingos no mês</>} value={data.totals.sundays} sub={`${data.totals.openBranches} loja(s) abrem aos domingos`} />
            <Stat label="Postos dominicais cobertos" value={`${num(data.totals.covered)}/${num(data.totals.required)}`} tone={data.totals.covered < data.totals.required ? 'red' : 'green'} sub="soma de todos os domingos" />
            <Stat label="Lojas-domingo com déficit" value={data.totals.deficitCells} tone={data.totals.deficitCells ? 'red' : 'green'} />
            <Stat label="Acima do limite mensal" value={data.totals.overLimit} tone={data.totals.overLimit ? 'amber' : 'green'} sub="funcionários com domingos demais" />
          </div>
          <Tabs value={tab} onChange={setTab} tabs={[{ id: 'cobertura', label: 'Cobertura por loja' }, { id: 'rodizio', label: 'Rodízio e histórico' },
            { id: 'remanejaveis', label: 'Remanejáveis' }, { id: 'simulacao', label: 'Simular fechamento' }]} />

          {tab === 'cobertura' && data.coverage.map((c) => (
            <div key={c.date} className="card">
              <div className="card-head"><h3><Sun size={16} />Domingo, {fmtDate(c.date)}{c.branches.find((b) => b.holiday)?.holiday && <Badge tone="orange">{c.branches.find((b) => b.holiday).holiday}</Badge>}</h3>
                <span className="small muted">{c.branches.filter((b) => b.open).length} lojas abertas · {c.branches.reduce((s, b) => s + b.scheduled, 0)} escalados</span></div>
              <div className="card-body sun-grid">
                {c.branches.filter((b) => b.open || b.scheduled).map((b) => (
                  <div key={b.branch_id} className={`sun-card ${b.status === 'deficit' ? 'deficit' : b.status === 'fechada' ? 'closed' : 'ok'}`}>
                    <div className="row between"><b>{b.code}</b><Badge tone={ST[b.status][0]}>{ST[b.status][1]}</Badge></div>
                    <div className="small muted">{b.name}</div>
                    <div className="mt-8 col gap-4">
                      {b.functions.map((f) => (
                        <div key={f.function_id} className="row small"><span className="dot" style={{ background: cat.fn[f.function_id]?.color }} /><span className="grow">{f.name}</span>
                          <b className="num" style={{ color: f.scheduled < f.required ? 'var(--red)' : undefined }}>{f.scheduled}/{f.required}</b></div>
                      ))}
                    </div>
                    {b.staff.length > 0 && <div className="xs muted mt-8">{b.staff.map((s) => `${s.name.split(' ')[0]}${s.from_branch_id ? ` (${cat.branch[s.from_branch_id]?.code})` : ''}`).join(', ')}</div>}
                  </div>
                ))}
                {!c.branches.some((b) => b.open) && <Empty title="Nenhuma loja aberta neste domingo" />}
              </div>
            </div>
          ))}

          {tab === 'rodizio' && (
            <div className="card">
              <div className="card-head"><h3><Users size={16} />Rodízio dominical</h3>
                <div className="toolbar"><select className="input sm" value={fltBranch} onChange={(e) => setFltBranch(e.target.value)} style={{ width: 'auto' }}><option value="">Todas as lojas</option>{openBranches.map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}</select>
                  <span className="legend"><span><span className="sw k-sun" />Trabalha</span><span><span className="sw k-off" />Folga</span><span><span className="sw k-vac" />Férias/afast.</span></span></div></div>
              <div className="table-wrap" style={{ maxHeight: 620 }}>
                <table className="table compact">
                  <thead><tr><th>Funcionário</th><th>Loja</th><th>Função</th>{data.sundays.map((d) => <th key={d} className="center">{fmtDayMonth(d)}</th>)}<th className="right">No mês</th><th className="right">Histórico</th><th className="right">Taxa</th><th>Último</th></tr></thead>
                  <tbody>
                    {rotation.map((r) => (
                      <tr key={r.employee_id}>
                        <td><Link to={`/funcionarios/${r.employee_id}`} className="bold">{r.name}</Link>{r.avoid_sundays && <Badge tone="amber">evitar dom.</Badge>}{r.can_float && <Badge tone="violet">compart.</Badge>}</td>
                        <td>{cat.branch[r.branch_id]?.code}</td><td className="small">{cat.fn[r.function_id]?.name}</td>
                        {r.cells.map((c) => (
                          <td key={c.date} className="center"><span className={`rot-cell ${c.status === 'trabalho' ? 'k-sun' : c.status === 'folga' ? 'k-off' : ['ferias', 'afastamento'].includes(c.status) ? 'k-vac' : ''}`}
                            title={c.status === 'trabalho' ? `Trabalha em ${cat.branch[c.branch_id]?.name}` : c.status}>{c.status === 'trabalho' ? (c.away ? `${cat.branch[c.branch_id]?.code?.slice(-2)}*` : 'T') : c.status === 'folga' ? 'F' : c.status === 'sem_escala' ? '·' : c.status.slice(0, 2).toUpperCase()}</span></td>
                        ))}
                        <td className="num">{r.overLimit ? <Badge tone="red">{r.monthWorked}</Badge> : r.monthWorked}</td>
                        <td className="num">{r.history}</td><td className="num">{r.historyRate}%</td><td className="small">{r.lastWorked ? fmtDate(r.lastWorked) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="card-body xs muted">Histórico = domingos trabalhados nas últimas {data.rotation[0]?.historyWeeks || 26} semanas antes do mês. O gerador prioriza quem trabalhou menos domingos, respeitando o máximo de domingos consecutivos.</div>
            </div>
          )}

          {tab === 'remanejaveis' && data.movable.map((m) => (
            <div key={m.date} className="card">
              <div className="card-head"><h3>Domingo, {fmtDate(m.date)}</h3><span className="small muted">{m.available.length} compartilhados de folga · {m.surplus.length} excedentes escalados</span></div>
              <div className="card-body grid g2">
                <div><div className="label mb-8">Excedentes em outras lojas (podem ser movidos sem custo extra)</div>
                  {m.surplus.length ? <ul className="list-plain">{m.surplus.map((s) => <li key={s.employee_id} className="small"><b>{s.name}</b><span className="muted">{cat.fn[s.function_id]?.name} · em {cat.branch[s.at_branch_id]?.code}</span><span className="grow right xs">pode ir para {s.eligible.filter((b) => b !== s.at_branch_id).map((b) => cat.branch[b]?.code).join(', ')}</span></li>)}</ul> : <p className="small muted">Nenhum excedente compartilhado.</p>}</div>
                <div><div className="label mb-8">Compartilhados de folga (convocação gera troca de folga)</div>
                  {m.available.length ? <ul className="list-plain">{m.available.map((s) => <li key={s.employee_id} className="small"><b>{s.name}</b><span className="muted">{cat.fn[s.function_id]?.name} · {cat.branch[s.home_branch_id]?.code}</span><span className="grow right xs">{s.eligible.map((b) => cat.branch[b]?.code).join(', ')}</span></li>)}</ul> : <p className="small muted">Ninguém disponível.</p>}</div>
              </div>
            </div>
          ))}

          {tab === 'simulacao' && (
            <div className="col gap-16">
              <div className="card card-pad">
                <h3><Store size={16} style={{ verticalAlign: -3 }} /> Quais lojas fechariam aos domingos?</h3>
                <p className="small muted mt-4 mb-12">A simulação libera a equipe dominical dessas lojas e verifica se as lojas que continuam abertas ficam cobertas (usando liberados compartilhados e folguistas compartilhados). Nada é gravado.</p>
                <ChipToggle options={openBranches.map((b) => ({ value: b.id, label: `${b.code} · ${b.name.replace('Farmácia Brasil ', '')}` }))} value={closed} onChange={setClosed} />
                <div className="row mt-12"><button className="btn primary" disabled={!closed.length} onClick={() => setSimClosed(closed)}>Simular</button>
                  {simClosed.length > 0 && <button className="btn" onClick={() => { setClosed([]); setSimClosed([]); }}>Limpar</button>}</div>
              </div>
              {data.simulation && (
                <>
                  <div className="grid g4">
                    <Stat label="Pessoas-domingo liberadas" value={data.simulation.reduce((s, x) => s + x.freedStaff, 0)} sub={`em ${data.sundays.length} domingos`} />
                    <Stat label="Reaproveitadas em outras lojas" value={data.simulation.reduce((s, x) => s + x.reallocated, 0)} />
                    <Stat label="Déficit antes" value={data.simulation.reduce((s, x) => s + x.totalDeficitBefore, 0)} tone={data.simulation.reduce((s, x) => s + x.totalDeficitBefore, 0) ? 'red' : 'green'} sub="postos descobertos nas lojas abertas" />
                    <Stat label="Déficit depois" value={data.simulation.reduce((s, x) => s + x.totalDeficitAfter, 0)} tone={data.simulation.reduce((s, x) => s + x.totalDeficitAfter, 0) ? 'red' : 'green'} />
                  </div>
                  <div className="card"><div className="table-wrap"><table className="table">
                    <thead><tr><th>Domingo</th><th>Loja aberta</th><th className="right">Postos</th><th className="right">Cobertos antes</th><th className="right">Cobertos depois</th><th>Reforços</th></tr></thead>
                    <tbody>{data.simulation.flatMap((s) => s.branches.map((b, i) => (
                      <tr key={`${s.date}-${b.branch_id}`}>
                        {i === 0 && <td rowSpan={s.branches.length} className="bold nowrap" style={{ verticalAlign: 'top' }}>{fmtDate(s.date)}<div className="xs muted">{s.freedStaff} liberados · {s.dispensed} dispensados</div></td>}
                        <td>{b.name}</td><td className="num">{b.required}</td>
                        <td className="num">{b.deficitBefore ? <Badge tone="red">{b.coveredBefore}</Badge> : b.coveredBefore}</td>
                        <td className="num">{b.deficitAfter ? <Badge tone="red">{b.coveredAfter}</Badge> : <span style={{ color: 'var(--green)' }}><CheckCircle2 size={13} style={{ verticalAlign: -2 }} /> {b.coveredAfter}</span>}</td>
                        <td className="small">{b.functions.flatMap((f) => f.reinforcements).map((r) => `${r.name} (${r.origin === 'liberado' ? `de ${cat.branch[r.origin_branch_id]?.code}` : 'folguista'})`).join(', ') || '—'}</td>
                      </tr>)))}</tbody></table></div></div>
                  <div className="alert blue small"><AlertTriangle size={16} />Para efetivar o fechamento, desmarque "Abre aos domingos" no cadastro das lojas e gere novamente a escala. O impacto no quadro total pode ser visto no Simulador (cenário "fechar aos domingos").</div>
                </>
              )}
            </div>
          )}
        </div>
      )}
      <p className="xs muted mt-16">Período: {MONTHS[month - 1]}/{year}.</p>
    </>
  );
}
