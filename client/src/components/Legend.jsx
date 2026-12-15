export default function Legend({ extra = [] }) {
  const items = [
    ['k-work', 'Trabalho'], ['k-sun', 'Domingo trabalhado'], ['k-off', 'Folga'], ['k-hol', 'Folga de feriado'], ['k-comp', 'Folga compensatória'],
    ['k-vac', 'Férias'], ['k-leave', 'Afastamento'], ['k-extra', 'Horas extras'], ['k-miss', 'Falta'], ['k-away', 'Em outra filial'], ['k-conflict', 'Conflito'], ...extra,
  ];
  return (
    <div className="legend">
      {items.map(([c, l]) => <span key={c}><span className={`sw ${c}`} style={c === 'k-conflict' ? { background: '#fff' } : undefined} />{l}</span>)}
    </div>
  );
}

/** Classe CSS e rótulo de uma célula de escala. */
export function cellStyle(a, { date, homeBranchId, viewBranchId, conflict, shiftMap }) {
  if (!a) return { cls: '', code: '' };
  const wd = new Date(`${date}T12:00:00`).getDay();
  let cls = '', code = '';
  if (a.kind === 'trabalho') {
    const away = viewBranchId ? a.branch_id !== viewBranchId : a.branch_id !== homeBranchId;
    cls = away && viewBranchId ? 'k-away' : a.extra_minutes ? 'k-extra' : wd === 0 ? 'k-sun' : 'k-work';
    code = shiftMap[a.shift_id]?.code || a.start_time?.slice(0, 5) || 'T';
    if (away) code += '*';
    if (a.extra_minutes) code += '+';
  } else {
    cls = { folga: 'k-off', folga_feriado: 'k-hol', compensacao: 'k-comp', ferias: 'k-vac', afastamento: 'k-leave', falta: 'k-miss' }[a.kind];
    code = { folga: 'F', folga_feriado: 'FF', compensacao: 'CP', ferias: 'FÉ', afastamento: 'AF', falta: 'FT' }[a.kind];
  }
  if (conflict) cls += ' k-conflict';
  return { cls, code };
}
