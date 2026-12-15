import { useState } from 'react';
import { CalendarDays, Clock, FileSpreadsheet, FileText, Users, Sun, Coffee, ShieldAlert, Calculator, ArrowLeftRight, LayoutGrid, Eye } from 'lucide-react';
import { download, qs } from '../lib/api';
import { useAuth, useCatalog } from '../lib/auth';
import { MONTHS } from '../lib/format';
import { Empty, ErrorBox, Loading, MonthNav, SelectBranch, useApi, useMonth, useToast } from '../components/ui';

const REPORTS = [
  { id: 'escala', icon: CalendarDays, title: 'Escala mensal', desc: 'Grade completa por filial (dia × funcionário) com turnos, folgas e totais.', noPreview: true },
  { id: 'funcionarios', icon: Users, title: 'Cadastro de funcionários', desc: 'Matrícula, filial, função, escala, turno, situação.' },
  { id: 'horas', icon: Clock, title: 'Horas trabalhadas', desc: 'Horas contratadas, previstas, extras, realizadas e saldo por funcionário.' },
  { id: 'domingos', icon: Sun, title: 'Domingos trabalhados', desc: 'Domingos do mês e histórico de 26 semanas (rodízio).' },
  { id: 'folgas', icon: Coffee, title: 'Folgas e ausências', desc: 'Folgas, compensações, férias, afastamentos e faltas.' },
  { id: 'cobertura', icon: LayoutGrid, title: 'Cobertura por filial', desc: 'Postos exigidos × escalados por dia e filial.' },
  { id: 'conflitos', icon: ShieldAlert, title: 'Conflitos e alertas', desc: 'Violações de regras trabalhistas e da empresa.' },
  { id: 'dimensionamento', icon: Calculator, title: 'Dimensionamento', desc: 'Necessidade × quadro e contratações recomendadas.' },
  { id: 'remanejamentos', icon: ArrowLeftRight, title: 'Transferências e remanejamentos', desc: 'Histórico de movimentações entre filiais no período.' },
];

function Preview({ type, params }) {
  const { data, loading, error } = useApi(`/reports/${type}${qs(params)}`);
  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  if (!data?.rows?.length) return <Empty title="Sem dados para o período" />;
  return (
    <div className="card">
      <div className="card-head"><div><h3>{data.title}</h3>{data.subtitle && <div className="small muted">{data.subtitle}</div>}</div><span className="small muted">{data.rows.length} linha(s)</span></div>
      <div className="table-wrap" style={{ maxHeight: 560 }}>
        <table className="table compact">
          <thead><tr>{data.columns.map((c) => <th key={c.key} className={c.align === 'right' ? 'right' : c.align === 'center' ? 'center' : ''}>{c.label}</th>)}</tr></thead>
          <tbody>{data.rows.slice(0, 1000).map((r, i) => (
            <tr key={i}>{data.columns.map((c) => <td key={c.key} className={c.align === 'right' ? 'num' : c.align === 'center' ? 'center' : ''} style={r._color ? { color: r._color } : undefined}>{r[c.key] ?? ''}</td>)}</tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}

export default function Reports() {
  const cat = useCatalog();
  const toast = useToast();
  const { canBranch } = useAuth();
  const [year, month, setMonth] = useMonth();
  const [branch, setBranch] = useState('');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(null);
  const params = { year, month, branch_id: branch };
  const get = async (id, format) => {
    setBusy(`${id}-${format}`);
    try { await download(`/reports/${id}${qs({ ...params, format })}`); } catch (e) { toast.error(e); } finally { setBusy(null); }
  };
  return (
    <>
      <div className="page-head">
        <div><h1>Relatórios</h1><p>Exportação em PDF e Excel de escalas, horas, domingos, folgas, cobertura, conflitos e dimensionamento.</p></div>
        <div className="toolbar">
          <MonthNav year={year} month={month} onChange={setMonth} />
          <SelectBranch branches={cat.branches.filter((b) => b.active && canBranch(b.id))} value={branch} onChange={setBranch} all />
        </div>
      </div>
      <div className="grid g3">
        {REPORTS.map((r) => {
          const Icon = r.icon;
          return (
            <div key={r.id} className={`card card-pad col gap-12 ${preview === r.id ? 'selected' : ''}`} style={preview === r.id ? { borderColor: 'var(--brand-600)' } : undefined}>
              <div className="row"><span className="dot" style={{ width: 34, height: 34, borderRadius: 10, background: 'var(--brand-50)', display: 'grid', placeItems: 'center', color: 'var(--brand-700)' }}><Icon size={18} /></span>
                <div className="grow"><div className="bold">{r.title}</div><div className="xs muted">{MONTHS[month - 1]}/{year}{branch ? ` · ${cat.branch[branch]?.code}` : ' · todas as filiais'}</div></div></div>
              <div className="small muted grow">{r.desc}</div>
              <div className="row wrap">
                <button className="btn sm" disabled={busy === `${r.id}-pdf`} onClick={() => get(r.id, 'pdf')}><FileText size={14} />PDF</button>
                <button className="btn sm" disabled={busy === `${r.id}-xlsx`} onClick={() => get(r.id, 'xlsx')}><FileSpreadsheet size={14} />Excel</button>
                {!r.noPreview && <button className={`btn sm ghost ${preview === r.id ? 'on' : ''}`} onClick={() => setPreview(preview === r.id ? null : r.id)}><Eye size={14} />{preview === r.id ? 'Ocultar' : 'Visualizar'}</button>}
              </div>
            </div>
          );
        })}
      </div>
      {preview && <div className="mt-16"><Preview type={preview} params={params} /></div>}
    </>
  );
}
