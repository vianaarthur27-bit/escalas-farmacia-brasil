import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useCatalog } from '../lib/auth';
import { hm, KINDS, monthDays, weekday, WD_SHORT, num } from '../lib/format';
import { ErrorBox, Loading, Stat, useApi, Badge } from './ui';
import AssignmentEditor from './AssignmentEditor';
import { cellStyle } from './Legend';

/** Calendário mensal de um funcionário (visão por funcionário). */
export default function EmployeeCalendar({ employeeId, year, month, onChanged }) {
  const cat = useCatalog();
  const { data, loading, error, reload } = useApi(`/schedules/employee/${employeeId}?year=${year}&month=${month}`);
  const [edit, setEdit] = useState(null);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const days = monthDays(year, month);
  const byDate = Object.fromEntries(data.assignments.map((a) => [a.date, a]));
  const hol = Object.fromEntries(data.days.map((d) => [d.date, d.holiday]));
  const issuesBy = {};
  data.issues.forEach((i) => { (issuesBy[i.date] ||= []).push(i); });
  const lead = (weekday(days[0]) + 6) % 7; // semana começando na segunda
  const t = data.totals;
  return (
    <div className="col gap-16">
      <div className="grid g4">
        <Stat label="Dias trabalhados" value={t.work} sub={`${t.off} folgas · ${t.awayDays} em outra filial`} />
        <Stat label="Domingos / feriados" value={`${t.sundays} / ${t.holidays}`} sub="trabalhados no mês" />
        <Stat label="Horas previstas" value={hm(t.minutes)} sub={`Contrato ≈ ${hm(t.expected)} · extras ${hm(t.extra)}`} />
        <Stat label="Ocorrências" value={num(data.issues.filter((i) => i.severity !== 'info').length)} tone={data.issues.some((i) => i.severity === 'bloqueio') ? 'red' : data.issues.length ? 'amber' : 'green'} sub="conflitos e alertas" />
      </div>
      <div className="card card-pad">
        <div className="cal">
          {[1, 2, 3, 4, 5, 6, 0].map((w) => <div key={w} className="cal-h">{WD_SHORT[w]}</div>)}
          {Array.from({ length: lead }).map((_, i) => <div key={`x${i}`} className="cal-d out" />)}
          {days.map((d) => {
            const a = byDate[d];
            const iss = issuesBy[d]?.filter((i) => i.severity !== 'info') || [];
            const st = cellStyle(a, { date: d, homeBranchId: data.employee.branch_id, conflict: iss.some((i) => i.severity === 'bloqueio'), shiftMap: cat.shift });
            return (
              <div key={d} className={`cal-d ${st.cls}`} onClick={() => setEdit(d)} title={iss.map((i) => i.message).join('\n')}>
                <div className="row between"><span className="n">{Number(d.slice(8))}</span>{iss.length > 0 && <AlertTriangle size={13} color={iss.some((i) => i.severity === 'bloqueio') ? 'var(--red)' : 'var(--amber)'} />}</div>
                {hol[d] && <div className="hol">{hol[d]}</div>}
                {a ? (
                  a.kind === 'trabalho' ? <>
                    <div className="what">{cat.shift[a.shift_id]?.name || 'Trabalho'}</div>
                    <div className="when num">{a.start_time}–{a.end_time}{a.extra_minutes ? ` +${hm(a.extra_minutes)}` : ''}</div>
                    {a.branch_id !== data.employee.branch_id && <div className="where">@ {cat.branch[a.branch_id]?.code}</div>}
                  </> : <div className="what">{KINDS[a.kind]?.label}</div>
                ) : <div className="xs faint">sem escala</div>}
              </div>
            );
          })}
        </div>
      </div>
      {data.issues.length > 0 && (
        <div className="card"><div className="card-head"><h3>Ocorrências do mês</h3></div>
          <ul className="list-plain" style={{ padding: '0 18px' }}>
            {data.issues.map((i, k) => <li key={k} className="small"><Badge tone={i.severity === 'bloqueio' ? 'red' : i.severity === 'alerta' ? 'amber' : 'blue'}>{i.severity}</Badge><span className="muted nowrap">{i.date?.split('-').reverse().join('/')}</span><span>{i.message}</span></li>)}
          </ul></div>
      )}
      {edit && <AssignmentEditor employee={data.employee} date={edit} assignment={byDate[edit]} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); onChanged?.(); }} />}
    </div>
  );
}
