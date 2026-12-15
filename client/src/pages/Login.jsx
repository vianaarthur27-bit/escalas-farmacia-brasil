import { useState } from 'react';
import { CalendarCheck2, ShieldCheck, Sun, Users, Calculator } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { Field } from '../components/ui';
import { Logo } from '../components/Layout';

export default function Login() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try { await login(email, password); } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <div className="login-page">
      <section className="login-hero">
        <div className="row gap-12"><div className="brand-logo" style={{ width: 44, height: 44 }}><Logo size={26} /></div>
          <div><div className="brand-name" style={{ color: '#fff', fontSize: 18 }}>Farmácia Brasil</div><div className="brand-sub">Gestão de Escalas</div></div></div>
        <div>
          <h1>Escalas, folgas e cobertura de todas as lojas em um só lugar.</h1>
          <ul>
            <li><CalendarCheck2 size={20} /> Geração automática de escalas mensais com regras de jornada</li>
            <li><Sun size={20} /> Rodízio e cobertura dominical por loja</li>
            <li><Users size={20} /> Remanejamento entre filiais e funcionários compartilhados</li>
            <li><Calculator size={20} /> Dimensionamento de quadro e simulação de contratações</li>
            <li><ShieldCheck size={20} /> Controle de acesso e histórico de alterações</li>
          </ul>
        </div>
        <div className="small" style={{ color: '#8fc1b6' }}>© {new Date().getFullYear()} Farmácia Brasil</div>
      </section>
      <section className="login-form">
        <form className="login-box" onSubmit={submit}>
          <div><h1>Entrar</h1><p className="muted mt-4">Use seu e-mail corporativo e senha.</p></div>
          {err && <div className="alert red">{err}</div>}
          <Field label="E-mail"><input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></Field>
          <Field label="Senha"><input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <button className="btn primary" style={{ height: 40 }} disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
        </form>
      </section>
    </div>
  );
}
