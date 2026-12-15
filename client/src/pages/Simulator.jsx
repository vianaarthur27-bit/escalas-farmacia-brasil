import { useEffect, useState } from 'react';
import { Calculator, Info, Play, Plus, Save, Trash2, TrendingDown, TrendingUp } from 'lucide-react';
import { api, download, qs } from '../lib/api';
import { useAuth, useCatalog } from '../lib/auth';
import { fmtDateTime, num } from '../lib/format';
import { Badge, ChipToggle, Empty, ErrorBox, Field, Loading, Modal, Stat, Tabs, useApi, useConfirm, useToast } from '../components/ui';

const delta = (v) => (v > 0 ? <span style={{ color: 'var(--red)' }}><TrendingUp size={12} /> +{v}</span> : v < 0 ? <span style={{ color: 'var(--green)' }}><TrendingDown size={12} /> {v}</span> : <span className="muted">0</span>);

function Results({ r, cat }) {
  const [view, setView] = useState('filial');
  return (
    <div className="col gap-16">
      <div className="grid g4">
        <Stat label="Necessidade nas lojas" value={num(r.totals.required)} sub={`FTE com ausências: ${num(r.totals.fte, 1)}`} />
        <Stat label="Quadro disponível" value={num(r.totals.available)} sub={`${r.totals.current} no cadastro`} />
        <Stat label="Déficit / excesso" value={<span><span style={{ color: 'var(--red)' }}>-{r.totals.deficit}</span> / <span style={{ color: 'var(--blue)' }}>+{r.totals.surplus}</span></span>} sub={`${r.totals.reallocations} déficit(s) resolvíveis por remanejamento`} />
        <Stat label="Contratações recomendadas" value={num(r.totals.totalHires)} tone={r.totals.totalHires ? 'amber' : 'green'} sub={`${r.totals.hires} para lojas + ${r.totals.reserveHires} reserva técnica`} />
      </div>
      <Tabs value={view} onChange={setView} tabs={[{ id: 'filial', label: 'Por filial' }, { id: 'funcao', label: 'Por função' }, { id: 'detalhe', label: 'Filial × função' }, { id: 'reserva', label: 'Reserva técnica e remanejamentos' }]} />
      {view === 'filial' && <div className="card table-wrap"><table className="table">
        <thead><tr><th>Filial</th><th>Domingo</th><th className="right">Necessário</th><th className="right">Disponível</th><th className="right">Saldo</th><th className="right">Por remanejamento</th><th className="right">Contratar</th><th>Situação</th></tr></thead>
        <tbody>{r.byBranch.map((b) => <tr key={b.branch_id}><td><b>{b.code}</b> <span className="small muted">{b.name}</span></td><td>{b.opens_sunday ? <Badge tone="violet">abre</Badge> : <Badge>fecha</Badge>}</td>
          <td className="num">{b.required}</td><td className="num">{b.available}</td><td className="num">{b.balance > 0 ? `+${b.balance}` : b.balance}</td><td className="num">{b.reallocation || '—'}</td>
          <td className="num">{b.hires ? <Badge tone="amber">{b.hires}</Badge> : '—'}</td>
          <td>{b.deficit ? <Badge tone="red">Déficit {b.deficit}</Badge> : b.surplus ? <Badge tone="blue">Excesso {b.surplus}</Badge> : <Badge tone="green">Equilibrada</Badge>}</td></tr>)}</tbody>
        <tfoot><tr><td colSpan={2}>Total</td><td className="num">{r.totals.required}</td><td className="num">{r.totals.available}</td><td className="num">{r.totals.available - r.totals.required}</td><td className="num">{r.totals.reallocations}</td><td className="num">{r.totals.hires}</td><td /></tr></tfoot></table></div>}
      {view === 'funcao' && <div className="card table-wrap"><table className="table">
        <thead><tr><th>Função</th><th className="right">Necessário</th><th className="right">Disponível</th><th className="right">Déficit</th><th className="right">Excesso</th><th className="right">Contratar (lojas)</th><th className="right">Reserva técnica</th><th className="right">Contratar (reserva)</th></tr></thead>
        <tbody>{r.byFunction.map((f) => <tr key={f.function_id}><td><span className="dot" style={{ background: cat.fn[f.function_id]?.color, marginRight: 6 }} />{f.name}</td><td className="num">{f.required}</td><td className="num">{f.available}</td>
          <td className="num">{f.deficit || '—'}</td><td className="num">{f.surplus || '—'}</td><td className="num">{f.hires || '—'}</td><td className="num">{f.reserve || '—'}</td><td className="num">{f.reserveHires ? <Badge tone="amber">{f.reserveHires}</Badge> : '—'}</td></tr>)}</tbody></table></div>}
      {view === 'detalhe' && <div className="card table-wrap" style={{ maxHeight: 600 }}><table className="table compact">
        <thead><tr><th>Filial</th><th>Função</th><th className="right">Postos/sem</th><th className="right">Dom.</th><th className="right">Pico</th><th className="right">Por semana</th><th className="right">Por domingo</th><th className="right">Por pico</th><th className="right">Necessário</th><th className="right">Disp.</th><th className="right">Saldo</th><th>Limitante</th><th className="right">Cobertura semanal</th></tr></thead>
        <tbody>{r.rows.map((x) => <tr key={`${x.branch_id}-${x.function_id}`}><td>{x.branch_code}</td><td>{x.function_name}</td><td className="num">{x.demand.weekly}</td><td className="num">{x.demand.sunday}</td><td className="num">{x.demand.peak}</td>
          <td className="num">{num(x.drivers.byDays, 2)}</td><td className="num">{num(x.drivers.bySunday, 2)}</td><td className="num">{num(x.drivers.byPeak, 2)}</td><td className="num bold">{x.required}</td><td className="num">{x.available}{x.unavailable ? <span className="xs muted"> (+{x.unavailable} afast.)</span> : ''}</td>
          <td className="num">{x.balance < 0 ? <Badge tone="red">{x.balance}</Badge> : x.balance > 0 ? <Badge tone="blue">+{x.balance}</Badge> : '0'}</td><td><Badge>{x.binding}</Badge></td><td className="num">{x.weeklyCoverage == null ? '—' : `${num(x.weeklyCoverage, 0)}%`}</td></tr>)}</tbody></table></div>}
      {view === 'reserva' && <div className="grid g2">
        <div className="card"><div className="card-head"><h3>Reserva técnica (cobertura de férias e ausências)</h3></div><table className="table">
          <thead><tr><th>Função</th><th className="right">Fração</th><th className="right">Recomendado</th><th className="right">Excedente aproveitável</th><th className="right">Contratar</th></tr></thead>
          <tbody>{r.reserve.map((x) => <tr key={x.function_id}><td>{x.name}</td><td className="num">{num(x.fraction, 2)}</td><td className="num">{x.recommended}</td><td className="num">{x.spareSurplus}</td><td className="num">{x.hires || '—'}</td></tr>)}</tbody></table>
          <div className="card-body xs muted">Folguistas/volantes compartilhados pela rede, recomendados para cobrir férias ({r.params.vacDays} dias/ano) e absenteísmo ({num(r.params.absRate * 100, 1)}%).</div></div>
        <div className="card"><div className="card-head"><h3>Déficits resolvidos por remanejamento</h3></div>
          {r.moves.length ? <table className="table"><tbody>{r.moves.map((m, i) => <tr key={i}><td>{m.name}</td><td>{cat.fn[m.function_id]?.name}</td><td>{cat.branch[m.from_branch_id]?.code} → {cat.branch[m.to_branch_id]?.code}</td></tr>)}</tbody></table>
            : <div className="card-body small muted">Nenhum déficit pode ser resolvido com excedentes compartilhados.</div>}</div>
      </div>}
    </div>
  );
}

export default function Simulator() {
  const cat = useCatalog();
  const toast = useToast();
  const confirm = useConfirm();
  const { can } = useAuth();
  const [params, setParams] = useState({ scheduleChange: null, closeSundays: [], hires: [], demandChangePercent: 0, absenceRate: '', safetyMargin: '' });
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState('atual');
  const [save, setSave] = useState(false);
  const [name, setName] = useState('');
  const scenarios = useApi('/simulator/scenarios');
  const clean = (p) => ({ ...p, absenceRate: p.absenceRate === '' ? undefined : Number(p.absenceRate), safetyMargin: p.safetyMargin === '' ? undefined : Number(p.safetyMargin), demandChangePercent: Number(p.demandChangePercent) || 0 });
  const run = async (p = params) => {
    setBusy(true);
    try { setRes(await api.post('/simulator/run', clean(p))); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  useEffect(() => { run({}); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const addHire = () => setParams({ ...params, hires: [...params.hires, { branch_id: cat.branches[0]?.id, function_id: cat.functions[0]?.id, qty: 1, schedule_type_id: cat.scheduleTypes[0]?.id }] });
  const updHire = (i, k, v) => setParams({ ...params, hires: params.hires.map((h, j) => (j === i ? { ...h, [k]: Number(v) } : h)) });
  const doSave = async () => {
    try { await api.post('/simulator/scenarios', { name, params: clean(params) }); toast.success('Cenário salvo.'); setSave(false); scenarios.reload(); } catch (e) { toast.error(e); }
  };
  const hasScenario = res?.scenario;
  return (
    <>
      <div className="page-head">
        <div><h1>Simulador</h1><p>Dimensionamento do quadro por filial e função, necessidade de contratação e simulação de cenários.</p></div>
        <div className="toolbar"><button className="btn" onClick={() => download(`/reports/dimensionamento${qs({ format: 'xlsx' })}`).catch(toast.error)}>Excel</button>
          <button className="btn" onClick={() => download(`/reports/dimensionamento${qs({ format: 'pdf' })}`).catch(toast.error)}>PDF</button></div>
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'atual', label: 'Situação atual' }, { id: 'cenario', label: 'Simular cenário' }, { id: 'salvos', label: 'Cenários salvos', count: scenarios.data?.length }]} />
      {tab === 'atual' && (busy && !res ? <Loading /> : res && (
        <div className="col gap-16">
          <div className="alert blue small"><Info size={16} /><div>Necessidade = maior entre (postos semanais ÷ dias de trabalho da escala), (postos de domingo ÷ fração máxima de domingos por pessoa = {num(res.baseline.params.sundayCap * 100, 0)}%) e (pico diário).
            Férias e absenteísmo (fator de presença {num(res.baseline.params.phi, 3)}) formam a reserva técnica da rede. Afastados não contam como disponíveis.</div></div>
          <Results r={res.baseline} cat={cat} />
        </div>
      ))}
      {tab === 'cenario' && (
        <div className="col gap-16">
          <div className="card"><div className="card-head"><h3><Calculator size={16} />Parâmetros do cenário</h3>
            <div className="toolbar"><button className="btn primary" disabled={busy} onClick={() => run()}><Play size={14} />{busy ? 'Calculando…' : 'Calcular'}</button>
              {can('simulator:write') && hasScenario && <button className="btn" onClick={() => setSave(true)}><Save size={14} />Salvar cenário</button>}</div></div>
            <div className="card-body col gap-16">
              <div className="form-grid">
                <Field label="Mudança de escala" hint="Converte funcionários de um tipo de escala para outro.">
                  <div className="row">
                    <select className="input" value={params.scheduleChange?.from || ''} onChange={(e) => setParams({ ...params, scheduleChange: e.target.value ? { ...(params.scheduleChange || {}), from: e.target.value, to: params.scheduleChange?.to || cat.scheduleTypes.find((t) => t.code !== e.target.value)?.code } : null })}>
                      <option value="">Sem mudança</option>{cat.scheduleTypes.map((t) => <option key={t.id} value={t.code}>{t.code}</option>)}</select>
                    <span>→</span>
                    <select className="input" disabled={!params.scheduleChange} value={params.scheduleChange?.to || ''} onChange={(e) => setParams({ ...params, scheduleChange: { ...params.scheduleChange, to: e.target.value } })}>
                      {cat.scheduleTypes.map((t) => <option key={t.id} value={t.code}>{t.code}</option>)}</select>
                  </div>
                </Field>
                <Field label="Variação da demanda (%)" hint="Ex.: 10 = postos 10% maiores."><input className="input" type="number" value={params.demandChangePercent} onChange={(e) => setParams({ ...params, demandChangePercent: e.target.value })} /></Field>
                <Field label="Absenteísmo (%)" hint="Vazio = valor das regras."><input className="input" type="number" value={params.absenceRate} onChange={(e) => setParams({ ...params, absenceRate: e.target.value })} /></Field>
                <Field label="Margem de segurança (%)"><input className="input" type="number" value={params.safetyMargin} onChange={(e) => setParams({ ...params, safetyMargin: e.target.value })} /></Field>
              </div>
              <Field label="Fechar aos domingos"><ChipToggle options={cat.branches.filter((b) => b.active && b.opens_sunday).map((b) => ({ value: b.id, label: b.code }))} value={params.closeSundays} onChange={(v) => setParams({ ...params, closeSundays: v })} /></Field>
              <div>
                <div className="row between mb-8"><span className="label">Novas contratações simuladas</span><button className="btn sm" onClick={addHire}><Plus size={13} />Adicionar</button></div>
                {params.hires.map((h, i) => (
                  <div key={i} className="row wrap mb-8">
                    <select className="input sm" style={{ width: 200 }} value={h.branch_id} onChange={(e) => updHire(i, 'branch_id', e.target.value)}>{cat.branches.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}</select>
                    <select className="input sm" style={{ width: 170 }} value={h.function_id} onChange={(e) => updHire(i, 'function_id', e.target.value)}>{cat.functions.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
                    <select className="input sm" style={{ width: 90 }} value={h.schedule_type_id} onChange={(e) => updHire(i, 'schedule_type_id', e.target.value)}>{cat.scheduleTypes.map((t) => <option key={t.id} value={t.id}>{t.code}</option>)}</select>
                    <input className="input sm num-in" type="number" min="1" value={h.qty} onChange={(e) => updHire(i, 'qty', e.target.value)} />
                    <button className="btn ghost sm icon" onClick={() => setParams({ ...params, hires: params.hires.filter((_, j) => j !== i) })}><Trash2 size={13} /></button>
                  </div>
                ))}
                {!params.hires.length && <p className="small muted">Nenhuma.</p>}
              </div>
            </div></div>
          {hasScenario && (
            <>
              <div className="card"><div className="card-head"><h3>Comparação: atual × cenário</h3></div>
                <div className="table-wrap"><table className="table">
                  <thead><tr><th>Indicador</th><th className="right">Atual</th><th className="right">Cenário</th><th className="right">Diferença</th></tr></thead>
                  <tbody>{[['Necessidade nas lojas', 'required'], ['Quadro disponível', 'available'], ['Déficit', 'deficit'], ['Excesso', 'surplus'], ['Contratações recomendadas (total)', 'totalHires']].map(([l, k]) => (
                    <tr key={k}><td>{l}</td><td className="num">{res.baseline.totals[k]}</td><td className="num bold">{res.scenario.totals[k]}</td><td className="num">{delta(res.scenario.totals[k] - res.baseline.totals[k])}</td></tr>))}</tbody></table></div>
                <div className="table-wrap"><table className="table compact"><thead><tr><th>Filial</th><th className="right">Δ necessidade</th><th className="right">Δ saldo</th><th className="right">Δ contratações</th></tr></thead>
                  <tbody>{res.diff.byBranch.map((b) => <tr key={b.branch_id}><td>{b.name}</td><td className="num">{delta(b.required)}</td><td className="num">{b.balance > 0 ? `+${b.balance}` : b.balance}</td><td className="num">{delta(b.hires)}</td></tr>)}</tbody></table></div></div>
              <h2>Resultado do cenário</h2>
              <Results r={res.scenario} cat={cat} />
            </>
          )}
          {!hasScenario && res && <div className="card"><Empty title="Defina ao menos um parâmetro e clique em Calcular" icon={<Calculator size={34} />} /></div>}
        </div>
      )}
      {tab === 'salvos' && (scenarios.loading ? <Loading /> : <div className="card">{scenarios.data?.length ? <table className="table">
        <thead><tr><th>Cenário</th><th>Parâmetros</th><th>Criado por</th><th>Data</th><th /></tr></thead>
        <tbody>{scenarios.data.map((s) => (
          <tr key={s.id}><td className="bold">{s.name}</td>
            <td className="small">{[s.params.scheduleChange && `${s.params.scheduleChange.from} → ${s.params.scheduleChange.to}`, s.params.closeSundays?.length && `fecha dom.: ${s.params.closeSundays.map((b) => cat.branch[b]?.code).join(', ')}`,
              s.params.hires?.length && `${s.params.hires.reduce((x, h) => x + h.qty, 0)} contratações`, s.params.demandChangePercent && `demanda ${s.params.demandChangePercent}%`].filter(Boolean).join(' · ')}</td>
            <td className="small">{s.created_by_name}</td><td className="small">{fmtDateTime(s.created_at)}</td>
            <td className="right nowrap"><button className="btn sm" onClick={() => { const p = { scheduleChange: null, closeSundays: [], hires: [], demandChangePercent: 0, absenceRate: '', safetyMargin: '', ...s.params }; setParams(p); setTab('cenario'); run(p); }}>Abrir</button>
              {can('simulator:write') && <button className="btn ghost sm icon" onClick={async () => { if (await confirm({ message: `Excluir "${s.name}"?`, danger: true })) { await api.del(`/simulator/scenarios/${s.id}`); scenarios.reload(); } }}><Trash2 size={13} /></button>}</td></tr>))}</tbody></table>
        : <Empty title="Nenhum cenário salvo" />}<ErrorBox error={scenarios.error} /></div>)}
      {save && <Modal size="sm" title="Salvar cenário" onClose={() => setSave(false)} footer={<><button className="btn" onClick={() => setSave(false)}>Cancelar</button><button className="btn primary" disabled={!name} onClick={doSave}>Salvar</button></>}>
        <Field label="Nome do cenário"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Toda a rede em 5x2" autoFocus /></Field></Modal>}
    </>
  );
}
