import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Download, FileText, Lock, Sparkles, Unlock, Wand2, XCircle } from 'lucide-react';
import { api, download, qs } from '../lib/api';
import { useAuth, useCatalog } from '../lib/auth';
import { addDays, fmtDate, hm, KINDS, MONTHS, num, pct, today, WD_LETTER, WD_SHORT, WEEKDAYS, weekday, workedMinutes } from '../lib/format';
import { Badge, Empty, ErrorBox, Field, Loading, Modal, MonthNav, SelectBranch, Switch, Tabs, useApi, useConfirm, useMonth, usePersistent, useToast } from '../components/ui';
import AssignmentEditor from '../components/AssignmentEditor';
import EmployeeCalendar from '../components/EmployeeCalendar';
import Legend, { cellStyle } from '../components/Legend';

/* ======================================================================= geração */
function GenerateModal({ year, month, branchId, onClose, onDone }) {
  const cat = useCatalog();
  const { canBranch } = useAuth();
  const toast = useToast();
  const [sel, setSel] = useState(branchId ? [branchId] : cat.branches.filter((b) => b.active && canBranch(b.id)).map((b) => b.id));
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const run = async (dry) => {
    setBusy(true);
    try {
      const r = await api.post('/schedules/generate', { year, month, branch_ids: sel, keep_manual: keep, dry_run: dry });
      setResult({ ...r, dry });
      if (!dry) { toast.success('Escala gerada.'); onDone(); }
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const s = result?.stats;
  return (
    <Modal size="lg" title={`Gerar escala automática · ${MONTHS[month - 1]} ${year}`} icon={<Wand2 size={18} />} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>{result && !result.dry ? 'Fechar' : 'Cancelar'}</button>
        <button className="btn" disabled={busy || !sel.length} onClick={() => run(true)}>Simular (sem gravar)</button>
        <button className="btn accent" disabled={busy || !sel.length} onClick={() => run(false)}>{busy ? 'Gerando…' : 'Gerar e gravar'}</button></>}>
      <div className="col gap-16">
        <div className="alert blue small"><Sparkles size={16} /><div>
          O gerador considera postos por turno e função, horários das lojas, jornada e tipo de escala (5x2, 6x1…), folgas fixas, férias e afastamentos,
          rodízio de domingos (com folga antes e depois), feriados, descanso entre jornadas, restrições individuais e remanejamento de funcionários compartilhados.
          Selecionar todas as filiais permite o remanejamento automático entre elas.</div></div>
        <Field label="Filiais">
          <div className="chips">
            <button type="button" className="chip-toggle" onClick={() => setSel(cat.branches.filter((b) => b.active && canBranch(b.id)).map((b) => b.id))}>Todas</button>
            {cat.branches.filter((b) => b.active).map((b) => (
              <button type="button" key={b.id} disabled={!canBranch(b.id)} className={`chip-toggle ${sel.includes(b.id) ? 'on' : ''}`}
                onClick={() => setSel(sel.includes(b.id) ? sel.filter((x) => x !== b.id) : [...sel, b.id])}>{b.code}</button>
            ))}
          </div>
        </Field>
        <Switch checked={keep} onChange={setKeep} label="Preservar ajustes manuais e dias travados (recomendado)" />
        {!keep && <div className="alert amber small"><AlertTriangle size={16} />Todos os lançamentos do mês destas filiais serão substituídos, inclusive ajustes manuais.</div>}
        {s && (
          <div className="card">
            <div className="card-head"><h3>{result.dry ? 'Resultado da simulação' : 'Escala gerada'}</h3><Badge tone={s.coverage.pct >= 98 ? 'green' : s.coverage.pct >= 90 ? 'amber' : 'red'}>Cobertura {pct(s.coverage.pct)}</Badge></div>
            <div className="card-body">
              <div className="grid g4">
                <div><div className="xs muted">Funcionários</div><div className="bold">{s.employees}</div></div>
                <div><div className="xs muted">Dias de trabalho / folgas</div><div className="bold">{num(s.workDays)} / {num(s.offDays)}</div></div>
                <div><div className="xs muted">Domingos trabalhados</div><div className="bold">{s.sundaysWorked}</div></div>
                <div><div className="xs muted">Remanejamentos automáticos</div><div className="bold">{s.autoMoves}</div></div>
                <div><div className="xs muted">Postos cobertos</div><div className="bold">{num(s.coverage.covered)} de {num(s.coverage.required)}</div></div>
                <div><div className="xs muted">Turnos descobertos</div><div className="bold" style={{ color: s.deficits ? 'var(--red)' : undefined }}>{s.deficits}</div></div>
                <div><div className="xs muted">Conflitos (bloqueio)</div><div className="bold" style={{ color: s.issues.bloqueio ? 'var(--red)' : 'var(--green)' }}>{s.issues.bloqueio}</div></div>
                <div><div className="xs muted">Ajustes manuais preservados</div><div className="bold">{s.preservedManual}</div></div>
              </div>
              {s.setup?.length > 0 && (
                <div className="alert amber small mt-12"><AlertTriangle size={16} /><div className="grow">
                  <b>Configuração incompleta das filiais</b>
                  <ul className="list-plain mt-4">{s.setup.map((x, i) => <li key={i}>{x.message} <Link to={x.link} onClick={onClose}>Abrir filial</Link></li>)}</ul>
                </div></div>
              )}
              {s.deficits > 0 && <p className="small muted mt-12">Turnos descobertos indicam falta de pessoal disponível para os postos cadastrados. Veja sugestões em <Link to="/remanejamentos">Remanejamentos</Link> e a necessidade de contratação no <Link to="/simulador">Simulador</Link>.</p>}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ======================================================================= visão por loja */
function BranchGrid({ branchId, year, month, mode, weekStart }) {
  const cat = useCatalog();
  const { can, user } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const { data, loading, error, reload } = useApi(`/schedules/month?year=${year}&month=${month}&branch_id=${branchId}`);
  const [edit, setEdit] = useState(null);
  const [showIssues, setShowIssues] = useState(false);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;

  const allDays = data.days;
  const days = mode === 'semana' ? allDays.filter((d) => d.date >= weekStart && d.date <= addDays(weekStart, 6)) : allDays;
  const byKey = {};
  data.assignments.forEach((a) => { byKey[`${a.employee_id}|${a.date}`] = a; });
  const conflicts = {};
  const warn = {};
  data.issues.forEach((i) => {
    if (!i.employee_id) return;
    const k = `${i.employee_id}|${i.date}`;
    if (i.severity === 'bloqueio') conflicts[k] = [...(conflicts[k] || []), i.message];
    else if (i.severity === 'alerta') warn[k] = [...(warn[k] || []), i.message];
  });
  // agrupado por função
  const groups = [];
  for (const e of data.employees) {
    const key = e.guest ? 'guest' : e.function_id;
    let g = groups.find((x) => x.key === key);
    if (!g) { g = { key, label: e.guest ? 'De outras filiais (compartilhados / remanejados)' : cat.fn[e.function_id]?.name, emps: [] }; groups.push(g); }
    g.emps.push(e);
  }
  // cobertura por turno/dia
  const shiftsUsed = [...new Set(data.coverage.cells.map((c) => c.shift_id))].sort((a, b) => (cat.shift[a]?.sort_order || 0) - (cat.shift[b]?.sort_order || 0));
  const covBy = {};
  data.coverage.cells.forEach((c) => {
    const k = `${c.shift_id}|${c.date}`;
    covBy[k] = covBy[k] || { req: 0, asg: 0, def: 0 };
    covBy[k].req += c.required; covBy[k].asg += c.assigned; covBy[k].def += Math.max(0, c.required - c.assigned);
  });
  const dayCov = Object.fromEntries(data.coverage.byDayBranch.map((c) => [c.date, c]));
  const totals = (e) => {
    const rows = allDays.map((d) => byKey[`${e.id}|${d.date}`]).filter(Boolean);
    const here = rows.filter((a) => a.kind === 'trabalho' && a.branch_id === branchId);
    return { work: here.length, off: rows.filter((a) => ['folga', 'folga_feriado', 'compensacao'].includes(a.kind)).length,
      sun: here.filter((a) => weekday(a.date) === 0).length, min: here.reduce((s, a) => s + workedMinutes(a), 0) };
  };
  const t0 = today();
  const writable = can('schedules:write');
  const p = data.period;
  const setStatus = async (status) => {
    if (status === 'fechada' && !(await confirm({ message: 'Fechar o período impede novos ajustes por supervisores. Continuar?' }))) return;
    try { await api.post('/schedules/period/status', { year, month, branch_id: branchId, status }); toast.success('Status atualizado.'); reload(); } catch (e) { toast.error(e); }
  };
  const lockAll = async (locked) => {
    try { const r = await api.post('/schedules/lock', { year, month, branch_id: branchId, locked }); toast.success(`${r.changed} lançamentos ${locked ? 'travados' : 'destravados'}.`); reload(); } catch (e) { toast.error(e); }
  };
  const big = mode === 'semana';

  return (
    <div className="card">
      <div className="card-head">
        <div className="row wrap">
          <Badge tone={p?.status === 'publicada' ? 'green' : p?.status === 'fechada' ? 'gray' : 'amber'}>{p ? { rascunho: 'Rascunho', publicada: 'Publicada', fechada: 'Fechada' }[p.status] : 'Não gerada'}</Badge>
          {data.summary.bloqueio > 0 ? <Badge tone="red"><XCircle size={12} />{data.summary.bloqueio} conflito(s)</Badge> : <Badge tone="green"><CheckCircle2 size={12} />Sem conflitos</Badge>}
          {data.summary.alerta > 0 && <button className="btn ghost sm" onClick={() => setShowIssues(!showIssues)}><AlertTriangle size={13} color="var(--amber)" />{data.summary.alerta} alerta(s)</button>}
          <span className="small muted">Cobertura: <b>{pct(data.coverage.byDayBranch.reduce((s, x) => s + x.covered, 0) / Math.max(1, data.coverage.byDayBranch.reduce((s, x) => s + x.required, 0)) * 100)}</b></span>
        </div>
        <div className="toolbar">
          {writable && <>
            <button className="btn sm" onClick={() => lockAll(true)} title="Travar todos os dias (preservar na regeração)"><Lock size={13} />Travar mês</button>
            <button className="btn sm" onClick={() => lockAll(false)}><Unlock size={13} />Destravar</button>
            {p?.status !== 'publicada' && <button className="btn sm" onClick={() => setStatus('publicada')}>Publicar</button>}
            {['admin', 'gestor'].includes(user.role) && p?.status !== 'fechada' && <button className="btn sm" onClick={() => setStatus('fechada')}>Fechar período</button>}
            {p?.status && p.status !== 'rascunho' && <button className="btn sm" onClick={() => setStatus('rascunho')}>Reabrir</button>}
          </>}
        </div>
      </div>
      {showIssues && (
        <div className="card-body" style={{ maxHeight: 220, overflow: 'auto', borderBottom: '1px solid var(--border)' }}>
          <ul className="list-plain">{data.issues.filter((i) => i.severity !== 'info').map((i, k) => (
            <li key={k} className="small"><Badge tone={i.severity === 'bloqueio' ? 'red' : 'amber'}>{i.severity}</Badge><span className="muted nowrap">{fmtDate(i.date)}</span><b className="nowrap">{i.employee_name || i.branch_name}</b><span>{i.message}</span></li>))}</ul>
        </div>
      )}
      {!data.employees.length ? <Empty title="Nenhum funcionário lotado nesta filial" /> : (
        <div className="sched-wrap">
          <table className="sched">
            <thead>
              <tr>
                <th className="emp-col">Funcionário</th>
                {days.map((d) => (
                  <th key={d.date} className={`${weekday(d.date) === 0 ? 'sun' : ''} ${d.holiday ? 'hol' : ''} ${d.date === t0 ? 'today' : ''}`}
                    title={d.holiday || (d.open ? '' : 'Loja fechada')} style={big ? { minWidth: 110 } : undefined}>
                    <div>{big ? WD_SHORT[weekday(d.date)] : WD_LETTER[weekday(d.date)]}</div><div style={{ color: 'var(--text)' }}>{d.date.slice(8)}</div>
                    {!d.open && <div className="xs" style={{ fontWeight: 500 }}>fech.</div>}
                  </th>
                ))}
                <th className="tot-col">Trab.</th><th className="tot-col">Folg.</th><th className="tot-col">Dom.</th><th className="tot-col">Horas</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <FragmentRows key={g.key} g={g} days={days} byKey={byKey} conflicts={conflicts} warn={warn} cat={cat} branchId={branchId} totals={totals} big={big}
                  onEdit={(e, d) => setEdit({ e, d })} />
              ))}
              {shiftsUsed.map((s) => (
                <tr key={s} className="cov-row">
                  <td className="emp-col">Cobertura · {cat.shift[s]?.name}</td>
                  {days.map((d) => {
                    const c = covBy[`${s}|${d.date}`];
                    if (!c || !c.req) return <td key={d.date} className="faint">—</td>;
                    return <td key={d.date} className={c.def ? 'cov-bad' : c.asg > c.req ? 'cov-over' : 'cov-ok'} title={`${c.asg} escalados para ${c.req} postos`}>{c.asg}/{c.req}</td>;
                  })}
                  <td colSpan={4} />
                </tr>
              ))}
              <tr className="cov-row">
                <td className="emp-col">Trabalhando no dia</td>
                {days.map((d) => <td key={d.date} className="bold">{dayCov[d.date]?.working ?? 0}</td>)}
                <td colSpan={4} />
              </tr>
            </tbody>
          </table>
        </div>
      )}
      <div className="card-body"><Legend /><p className="xs muted mt-8">Clique em qualquer dia para ajustar. * = trabalhando em outra filial · + = hora extra · 🔒 = ajuste manual travado. As linhas de cobertura comparam escalados × postos exigidos por turno.</p></div>
      {edit && <AssignmentEditor employee={edit.e} date={edit.d} assignment={byKey[`${edit.e.id}|${edit.d}`]} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}

function FragmentRows({ g, days, byKey, conflicts, warn, cat, branchId, totals, onEdit, big }) {
  return (
    <>
      <tr className="fn-row"><td colSpan={days.length + 5}>{g.label} · {g.emps.length}</td></tr>
      {g.emps.map((e) => {
        const t = totals(e);
        return (
          <tr key={e.id}>
            <td className="emp-col">
              <Link to={`/funcionarios/${e.id}`} className="emp-name" style={{ color: 'var(--text)' }}>{e.name}</Link>
              <span className="emp-meta">{e.guest ? `${cat.branch[e.branch_id]?.code} · ` : ''}{cat.fn[e.function_id]?.name} · {e.schedule_code}{e.can_float ? ' · compart.' : ''}</span>
            </td>
            {days.map((d) => {
              const k = `${e.id}|${d.date}`;
              const a = byKey[k];
              const st = cellStyle(a, { date: d.date, homeBranchId: e.branch_id, viewBranchId: branchId, conflict: !!conflicts[k], shiftMap: cat.shift });
              const tip = [a ? (a.kind === 'trabalho' ? `${cat.shift[a.shift_id]?.name || ''} ${a.start_time}–${a.end_time}${a.branch_id !== branchId ? ` @ ${cat.branch[a.branch_id]?.name}` : ''}${a.extra_minutes ? ` · extra ${hm(a.extra_minutes)}` : ''}` : KINDS[a.kind]?.label) : 'Sem escala',
                a?.notes, ...(conflicts[k] || []), ...(warn[k] || [])].filter(Boolean).join('\n');
              return (
                <td key={d.date} className={`cell ${st.cls} ${!a && !d.open ? 'k-closed' : ''}`} title={tip} onClick={() => onEdit(e, d.date)}>
                  {big && a?.kind === 'trabalho' ? <>{st.code}<span className="t">{a.start_time}–{a.end_time}</span></> : st.code}
                  {a?.locked ? <span className="lock">●</span> : null}
                  {warn[k] && !conflicts[k] ? <span style={{ position: 'absolute', bottom: 1, right: 2, width: 5, height: 5, borderRadius: 9, background: 'var(--amber)' }} /> : null}
                </td>
              );
            })}
            <td className="tot-col">{t.work}</td><td className="tot-col">{e.guest ? '—' : t.off}</td><td className="tot-col">{t.sun}</td><td className="tot-col">{hm(t.min)}</td>
          </tr>
        );
      })}
    </>
  );
}

/* ======================================================================= visão geral */
function Overview({ year, month, onPick }) {
  const { data, loading, error, reload } = useApi(`/schedules/overview?year=${year}&month=${month}`);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const t0 = today();
  return (
    <div className="card">
      <div className="card-head"><h3>Cobertura de todas as lojas</h3>
        <div className="legend"><span><span className="sw h-ok" />Coberta</span><span><span className="sw h-over" />Acima do mínimo</span><span><span className="sw h-def" />Déficit</span>
          <span><span className="sw h-none" />Sem escala</span><span><span className="sw h-closed" />Fechada</span></div></div>
      <div className="card-body table-wrap">
        <table className="heat">
          <thead><tr><th className="lbl" />{data.days.map((d) => <th key={d} style={d === t0 ? { color: 'var(--accent-700)' } : undefined}>{WD_LETTER[weekday(d)]}<br />{d.slice(8)}</th>)}<th>Cob.</th><th>Desc.</th><th>Confl.</th></tr></thead>
          <tbody>
            {data.branches.map((b) => (
              <tr key={b.id}>
                <td className="lbl"><button className="btn ghost sm" onClick={() => onPick(b.id)}>{b.code}</button> <span className="small muted hide-mobile">{b.name.replace('Farmácia Brasil ', '')}</span></td>
                {b.days.map((d) => {
                  const cls = { ok: 'h-ok', excedente: 'h-over', deficit: d.required - d.covered > 1 ? 'h-def2' : 'h-def', fechada: 'h-closed', sem_escala: 'h-none' }[d.status];
                  return <td key={d.date} className={`h ${cls}`} onClick={() => onPick(b.id, d.date)}
                    title={`${b.name} · ${fmtDate(d.date)}${d.holiday ? ` (${d.holiday})` : ''}\n${d.open ? `${d.working} trabalhando · ${d.covered}/${d.required} postos cobertos` : 'Fechada'}`}>
                    {d.open ? (d.status === 'deficit' ? `-${d.required - d.covered}` : d.working) : ''}</td>;
                })}
                <td className="num small bold" style={{ paddingLeft: 8 }}>{b.pct == null ? '—' : pct(b.pct)}</td>
                <td className="num small" style={{ color: b.deficits ? 'var(--red)' : undefined }}>{b.deficits}</td>
                <td className="num small" style={{ color: b.conflicts ? 'var(--red)' : undefined }}>{b.conflicts}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="xs muted mt-12">Número na célula = pessoas trabalhando no dia; negativo = postos-turno descobertos. Clique para abrir a loja.</p>
      </div>
    </div>
  );
}

/* ======================================================================= visão diária */
function DayView({ date, setDate }) {
  const cat = useCatalog();
  const { data, loading, error, reload } = useApi(`/schedules/day?date=${date}`);
  return (
    <div className="col gap-12">
      <div className="row">
        <button className="btn icon" onClick={() => setDate(addDays(date, -1))} aria-label="Dia anterior"><ChevronLeft size={16} /></button>
        <input type="date" className="input" style={{ width: 170 }} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        <button className="btn icon" onClick={() => setDate(addDays(date, 1))} aria-label="Próximo dia"><ChevronRight size={16} /></button>
        <span className="bold">{WEEKDAYS[weekday(date)]}</span>
        <button className="btn sm" onClick={() => setDate(today())}>Hoje</button>
      </div>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data ? <Loading /> : data && (
        <div className="grid g-auto" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(330px, 1fr))' }}>
          {data.branches.map((b) => {
            const req = b.cells.reduce((s, c) => s + c.required, 0), cov = b.cells.reduce((s, c) => s + Math.min(c.required, c.assigned), 0);
            const shifts = [...new Set([...b.staff.map((s) => s.shift_id), ...b.cells.map((c) => c.shift_id)])].sort((x, y) => (cat.shift[x]?.sort_order || 0) - (cat.shift[y]?.sort_order || 0));
            return (
              <div key={b.branch_id} className={`card ${b.open && cov < req ? '' : ''}`} style={b.open && cov < req ? { borderColor: '#fca5a5' } : undefined}>
                <div className="card-head"><div><h3>{b.name}</h3><div className="xs muted">{b.open ? `${b.hours?.open_time || ''}–${b.hours?.close_time || ''}${b.holiday ? ` · ${b.holiday}` : ''}` : `Fechada (${b.reason})`}</div></div>
                  {b.open && <Badge tone={cov < req ? 'red' : 'green'}>{cov}/{req} postos</Badge>}</div>
                {b.open && (
                  <div className="card-body col gap-12">
                    {shifts.map((s) => {
                      const staff = b.staff.filter((x) => x.shift_id === s);
                      const cells = b.cells.filter((c) => c.shift_id === s);
                      return (
                        <div key={s}>
                          <div className="row between small"><b>{cat.shift[s]?.name}</b><span className="muted">{cells.map((c) => `${cat.fn[c.function_id]?.code} ${c.assigned}/${c.required}`).join(' · ')}</span></div>
                          <div className="col gap-4 mt-4">
                            {staff.map((x) => <div key={x.employee_id} className="row small"><span className="dot" style={{ background: cat.fn[x.function_id]?.color }} /><span className="grow">{x.name}{x.guest && <Badge tone="violet">remanejado</Badge>}</span><span className="num muted">{x.start_time}–{x.end_time}</span></div>)}
                            {cells.filter((c) => c.assigned < c.required).map((c) => <div key={c.function_id} className="small" style={{ color: 'var(--red)' }}>Falta {c.required - c.assigned} {cat.fn[c.function_id]?.name}</div>)}
                          </div>
                        </div>
                      );
                    })}
                    {b.off.length > 0 && <div className="xs muted">Fora hoje: {b.off.map((o) => `${o.name.split(' ')[0]} (${o.kind === 'outra_filial' ? `@${cat.branch[o.branch_id]?.code}` : KINDS[o.kind]?.label.toLowerCase()})`).join(', ')}</div>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ======================================================================= página */
export default function Schedules() {
  const cat = useCatalog();
  const { can, user } = useAuth();
  const toast = useToast();
  const [sp, setSp] = useSearchParams();
  const [year, month, setMonth] = useMonth();
  const [tab, setTab] = usePersistent('fb.sched.tab', 'loja');
  const firstBranch = user.branchIds?.[0] || cat.branches.find((b) => b.active)?.id;
  const [branchId, setBranchId] = usePersistent('fb.sched.branch', firstBranch);
  const [empId, setEmpId] = usePersistent('fb.sched.emp', null);
  const [mode, setMode] = useState('mes');
  const [weekStart, setWeekStart] = useState(null);
  const [date, setDate] = useState(today());
  const [gen, setGen] = useState(false);
  const [ver, setVer] = useState(0);
  const emps = useApi(tab === 'funcionario' ? `/employees${qs({ branch_id: branchId })}` : null);

  useEffect(() => {
    const b = sp.get('branch');
    if (b) { setBranchId(Number(b)); setTab('loja'); setSp({}, { replace: true }); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const monthStart = `${year}-${String(month).padStart(2, '0')}-01`;
  const weeks = useMemo(() => {
    const out = []; const d0 = new Date(year, month - 1, 1); const off = (d0.getDay() + 6) % 7;
    let s = addDays(monthStart, -off);
    while (s.slice(0, 7) <= monthStart.slice(0, 7) || out.length === 0) { out.push(s); s = addDays(s, 7); if (s.slice(0, 7) > monthStart.slice(0, 7)) break; }
    return out;
  }, [year, month, monthStart]);
  const ws = weekStart && weeks.includes(weekStart) ? weekStart : weeks.find((w) => today() >= w && today() <= addDays(w, 6)) || weeks[0];
  const exp = async (format) => {
    try { await download(`/reports/escala${qs({ year, month, branch_id: tab === 'geral' ? undefined : branchId, format })}`); } catch (e) { toast.error(e); }
  };
  return (
    <>
      <div className="page-head">
        <div><h1>Escalas</h1><p>Criação automática, ajustes manuais validados e acompanhamento da cobertura.</p></div>
        <div className="toolbar">
          {tab !== 'dia' && <MonthNav year={year} month={month} onChange={setMonth} />}
          <button className="btn" onClick={() => exp('pdf')}><FileText size={15} />PDF</button>
          <button className="btn" onClick={() => exp('xlsx')}><Download size={15} />Excel</button>
          {can('schedules:generate') && <button className="btn accent" onClick={() => setGen(true)}><Wand2 size={16} />Gerar escala</button>}
        </div>
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[
        { id: 'loja', label: 'Por loja', icon: <CalendarDays size={15} /> }, { id: 'funcionario', label: 'Por funcionário' },
        { id: 'geral', label: 'Visão geral' }, { id: 'dia', label: 'Dia' }]} />
      {tab === 'loja' && (
        <div className="col gap-12">
          <div className="toolbar">
            <SelectBranch branches={cat.branches} value={branchId} onChange={setBranchId} />
            <div className="btn-group"><button className={`btn ${mode === 'mes' ? 'on' : ''}`} onClick={() => setMode('mes')}>Mês</button><button className={`btn ${mode === 'semana' ? 'on' : ''}`} onClick={() => setMode('semana')}>Semana</button></div>
            {mode === 'semana' && <select className="input" style={{ width: 'auto' }} value={ws} onChange={(e) => setWeekStart(e.target.value)}>
              {weeks.map((w) => <option key={w} value={w}>Semana de {fmtDate(w).slice(0, 5)} a {fmtDate(addDays(w, 6)).slice(0, 5)}</option>)}</select>}
          </div>
          {branchId ? <BranchGrid key={`${branchId}-${year}-${month}-${ver}`} branchId={branchId} year={year} month={month} mode={mode} weekStart={ws} /> : <Empty title="Selecione uma filial" />}
        </div>
      )}
      {tab === 'funcionario' && (
        <div className="col gap-12">
          <div className="toolbar">
            <SelectBranch all branches={cat.branches} value={branchId} onChange={setBranchId} />
            <select className="input" style={{ width: 320 }} value={empId || ''} onChange={(e) => setEmpId(Number(e.target.value) || null)}>
              <option value="">Selecione o funcionário…</option>
              {(emps.data || []).map((e) => <option key={e.id} value={e.id}>{e.name} · {e.function_name} · {e.branch_code}</option>)}
            </select>
            <Legend />
          </div>
          {empId ? <EmployeeCalendar key={`${empId}-${ver}`} employeeId={empId} year={year} month={month} /> : <Empty title="Selecione um funcionário para ver o calendário mensal" />}
        </div>
      )}
      {tab === 'geral' && <Overview key={`${year}-${month}-${ver}`} year={year} month={month} onPick={(b, d) => { setBranchId(b); if (d) { setDate(d); } setTab('loja'); }} />}
      {tab === 'dia' && <DayView date={date} setDate={setDate} />}
      {gen && <GenerateModal year={year} month={month} branchId={tab === 'loja' ? null : null} onClose={() => setGen(false)} onDone={() => setVer((v) => v + 1)} />}
    </>
  );
}

