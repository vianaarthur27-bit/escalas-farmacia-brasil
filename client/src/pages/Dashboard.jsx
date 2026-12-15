import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Building2, CalendarDays, CheckCircle2, Clock, Info, Sun, UserPlus, Users, XCircle } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Line, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ErrorBox, Loading, MonthNav, Progress, Stat, useApi, useMonth, Badge, Empty } from '../components/ui';
import { fmtDate, fmtDateTime, hm, MONTHS, num, pct, WD_SHORT, weekday } from '../lib/format';
import { useCatalog } from '../lib/auth';

const S1 = '#257de0';
const S2 = '#f47230';

function ChartTip({ active, payload, label, fmt }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="card card-pad small" style={{ padding: '8px 10px', boxShadow: 'var(--shadow)' }}>
      <div className="bold mb-8" style={{ marginBottom: 4 }}>{fmt ? fmt(label) : label}</div>
      {payload.map((p) => <div key={p.dataKey} className="row"><span className="dot" style={{ background: p.color }} />{p.name}: <b className="num">{num(p.value)}</b></div>)}
    </div>
  );
}

export default function Dashboard() {
  const [year, month, setMonth] = useMonth();
  const { data, loading, error, reload } = useApi(`/reports/dashboard?year=${year}&month=${month}`);
  const cat = useCatalog();
  const nav = useNavigate();
  const t = data?.totals;
  const dayLabel = (d) => `${WD_SHORT[weekday(d)]} ${d.slice(8)}/${d.slice(5, 7)}`;

  return (
    <>
      <div className="page-head">
        <div><h1>Início</h1><p>Resumo da rede, cobertura das lojas e alertas de {MONTHS[month - 1].toLowerCase()} de {year}.</p></div>
        <MonthNav year={year} month={month} onChange={setMonth} />
      </div>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data && <Loading />}
      {data && !t.branches && (
        <div className="card card-pad mb-16">
          <h2>Primeiros passos</h2>
          <p className="small muted mb-12">O sistema está pronto, sem dados cadastrados. Siga a ordem abaixo (ou importe suas planilhas em Configurações → Importação).</p>
          <ol className="col gap-8" style={{ paddingLeft: 18, margin: 0 }}>
            <li><Link to="/configuracoes">Revise as regras</Link>, funções, turnos, tipos de escala e feriados municipais.</li>
            <li><Link to="/filiais">Cadastre as filiais</Link> com horários e a matriz de postos mínimos por dia, turno e função.</li>
            <li><Link to="/funcionarios">Cadastre os funcionários</Link> (ou <Link to="/configuracoes?tab=importacao">importe a planilha</Link>), com escala, turno, folgas fixas e filiais em que podem trabalhar.</li>
            <li>Registre férias e afastamentos programados.</li>
            <li><Link to="/escalas">Gere a escala do mês</Link>, revise, ajuste e publique.</li>
          </ol>
        </div>
      )}
      {data && (
        <div className="col gap-16">
          <div className="grid g4">
            <Stat label={<><Building2 size={14} />Filiais ativas</>} value={num(t.branches)} sub={`${num(t.employees)} funcionários · ${num(t.floaters)} compartilhados`} />
            <Stat label={<><CalendarDays size={14} />Cobertura dos postos no mês</>} value={pct(t.coverage)} tone={t.coverage >= 98 ? 'green' : t.coverage >= 90 ? 'amber' : 'red'}
              sub={`${num(t.workDays)} dias de trabalho · ${num(t.offDays)} folgas`} />
            <Stat label={<><AlertTriangle size={14} />Conflitos de regras</>} value={num(t.conflicts)} tone={t.conflicts ? 'red' : 'green'} sub={`${num(t.alerts)} alertas (inclui cobertura)`} />
            <Stat label={<><UserPlus size={14} />Contratações recomendadas</>} value={t.hires == null ? '—' : num(t.hires)} tone={t.hires ? 'amber' : 'green'}
              sub={t.required != null ? `Necessidade: ${num(t.required)} pessoas nas lojas` : ''} />
          </div>

          {data.alerts.length > 0 && (
            <div className="card">
              <div className="card-head"><h2><AlertTriangle size={17} />Alertas</h2></div>
              <ul className="list-plain" style={{ padding: '0 18px' }}>
                {data.alerts.map((a, i) => (
                  <li key={i}>
                    {a.level === 'bloqueio' ? <XCircle size={17} color="var(--red)" /> : a.level === 'info' ? <Info size={17} color="var(--blue)" /> : <AlertTriangle size={17} color="var(--amber)" />}
                    <span className="grow">{a.message}</span>
                    <Link to={a.link} className="small nowrap">Resolver <ArrowRight size={12} style={{ verticalAlign: -2 }} /></Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid g3">
            <div className="card span-2">
              <div className="card-head"><h3>Pessoas trabalhando por dia × postos exigidos</h3><span className="small muted">Toda a rede</span></div>
              <div className="card-body">
                <div className="legend mb-8"><span><span className="sw" style={{ background: S1 }} />Trabalhando</span><span><span className="sw" style={{ background: S2, height: 3, verticalAlign: 3 }} />Postos exigidos</span></div>
                <div className="chart-box">
                  <ResponsiveContainer>
                    <ComposedChart data={data.perDay} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke="#eef2f7" />
                      <XAxis dataKey="date" tickFormatter={(d) => d.slice(8)} tickLine={false} axisLine={{ stroke: '#e2e8f0' }} interval={1} />
                      <YAxis tickLine={false} axisLine={false} allowDecimals={false} />
                      <Tooltip content={<ChartTip fmt={dayLabel} />} cursor={{ fill: 'rgba(37,125,224,.07)' }} />
                      <Bar dataKey="working" name="Trabalhando" fill={S1} radius={[4, 4, 0, 0]} maxBarSize={18} />
                      <Line dataKey="required" name="Postos exigidos" stroke={S2} strokeWidth={2} dot={false} type="stepAfter" />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
            <div className="card">
              <div className="card-head"><h3><Users size={16} />Quadro por função</h3></div>
              <div className="card-body col gap-12">
                {data.byFunction.map((f) => {
                  const max = Math.max(...data.byFunction.map((x) => x.total));
                  return (
                    <div key={f.function_id}>
                      <div className="row between small"><span>{f.name}</span><span className="num bold">{f.total}{f.total !== f.active && <span className="muted"> ({f.active} ativos)</span>}</span></div>
                      <div className="progress mt-4"><span style={{ width: `${(f.total / max) * 100}%`, background: S1 }} /></div>
                    </div>
                  );
                })}
                <div className="divider" style={{ margin: '4px 0' }} />
                <div className="row wrap small">
                  {data.byStatus.map((s) => <Badge key={s.status} tone={{ ativo: 'green', ferias: 'blue', afastado: 'orange' }[s.status]}>{s.status === 'ferias' ? 'Férias' : s.status[0].toUpperCase() + s.status.slice(1)}: {s.total}</Badge>)}
                </div>
                <div className="small muted">Hoje: {t.onVacationToday} em férias · {t.awayToday} afastados</div>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3><Building2 size={16} />Situação por filial</h3>
              <div className="toolbar"><Link className="btn sm" to="/escalas">Abrir escalas</Link><Link className="btn sm" to="/simulador">Dimensionamento</Link></div></div>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Filial</th><th className="right">Funcionários</th><th>Cobertura do mês</th><th className="right">Postos descobertos</th><th className="right">Conflitos</th>
                  <th className="right">Hoje trabalhando</th><th className="right">Necessário</th><th className="right">Saldo</th></tr></thead>
                <tbody>
                  {data.byBranch.map((b) => {
                    const sim = data.simulator?.byBranch.find((x) => x.branch_id === b.branch_id);
                    return (
                      <tr key={b.branch_id} className="clickable" onClick={() => nav(`/escalas?branch=${b.branch_id}`)}>
                        <td><div className="bold">{b.name}</div><div className="xs muted">{b.code}{!b.scheduled && <Badge tone="amber">sem escala</Badge>}</div></td>
                        <td className="num">{b.employees}</td>
                        <td style={{ minWidth: 170 }}>{b.coverage == null ? <span className="muted">—</span> : <div className="row"><div className="grow"><Progress value={b.coverage} /></div><span className="num small bold" style={{ width: 48, textAlign: 'right' }}>{pct(b.coverage)}</span></div>}</td>
                        <td className="num">{b.deficits ? <Badge tone="red">{b.deficits}</Badge> : <CheckCircle2 size={16} color="var(--green)" />}</td>
                        <td className="num">{b.conflicts ? <Badge tone="red">{b.conflicts}</Badge> : '0'}</td>
                        <td className="num">{b.today ? (b.today.open ? `${b.today.working} / ${b.today.required}` : <span className="muted">fechada</span>) : '—'}</td>
                        <td className="num">{sim?.required ?? '—'}</td>
                        <td className="num">{sim ? <Badge tone={sim.balance < 0 ? 'red' : sim.balance > 0 ? 'blue' : 'green'}>{sim.balance > 0 ? '+' : ''}{sim.balance}</Badge> : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid g3">
            <div className="card">
              <div className="card-head"><h3><Sun size={16} />Domingos trabalhados no mês</h3></div>
              <div className="card-body">
                <p className="small muted mb-8">Funcionários por quantidade de domingos trabalhados ({num(t.sundaysWorked)} no total).</p>
                <div className="chart-box sm">
                  <ResponsiveContainer>
                    <BarChart data={data.sundayDist} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke="#eef2f7" />
                      <XAxis dataKey="sundays" tickFormatter={(v) => `${v} dom.`} tickLine={false} axisLine={{ stroke: '#e2e8f0' }} />
                      <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                      <Tooltip content={<ChartTip fmt={(v) => `${v} domingo(s)`} />} cursor={{ fill: 'rgba(37,125,224,.07)' }} />
                      <Bar dataKey="employees" name="Funcionários" fill={S1} radius={[4, 4, 0, 0]} maxBarSize={36} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
            <div className="card">
              <div className="card-head"><h3><Clock size={16} />Horas do mês</h3></div>
              <div className="card-body">
                <dl className="kv">
                  <dt>Previstas (jornada normal)</dt><dd className="num">{hm(t.plannedMinutes)}</dd>
                  <dt>Horas extras programadas</dt><dd className="num">{hm(t.overtimeMinutes)}</dd>
                  <dt>Realizadas (apontadas)</dt><dd className="num">{t.realizedCount ? hm(t.realizedMinutes) : '—'}</dd>
                  <dt>Dias com apontamento</dt><dd className="num">{num(t.realizedCount)}</dd>
                </dl>
                <p className="xs muted mt-12">As horas realizadas são lançadas na edição de cada dia da escala.</p>
              </div>
            </div>
            <div className="card">
              <div className="card-head"><h3>Férias e afastamentos (próximos 30 dias)</h3></div>
              <div className="card-body" style={{ paddingTop: 4 }}>
                {data.upcoming.length ? (
                  <ul className="list-plain">
                    {data.upcoming.slice(0, 8).map((a) => (
                      <li key={a.id}><Badge tone={a.type === 'ferias' ? 'blue' : 'orange'}>{a.type === 'ferias' ? 'Férias' : 'Afast.'}</Badge>
                        <div className="grow"><Link to={`/funcionarios/${a.employee_id}`} className="small bold">{a.name}</Link>
                          <div className="xs muted">{fmtDate(a.start_date)} a {fmtDate(a.end_date)} · {cat.branch[a.branch_id]?.code}</div></div></li>
                    ))}
                  </ul>
                ) : <Empty title="Nenhuma ausência programada" />}
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><h3>Últimas alterações</h3><Link className="small" to="/configuracoes?tab=historico">Ver histórico completo</Link></div>
            <ul className="list-plain" style={{ padding: '0 18px' }}>
              {data.recent.map((r) => (
                <li key={r.id}><span className="xs muted nowrap" style={{ width: 110 }}>{fmtDateTime(r.created_at)}</span><span className="small bold nowrap">{r.user_name}</span><span className="small grow">{r.summary}</span></li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
