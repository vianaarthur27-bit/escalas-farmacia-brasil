import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { ArrowLeftRight, BarChart3, Building2, CalendarDays, Calculator, Home, LogOut, Menu, Settings, Sun, Users, KeyRound } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { ROLES } from '../lib/format';
import ChangePassword from '../pages/ChangePassword';

export const NAV = [
  { to: '/', label: 'Início', icon: Home, end: true },
  { to: '/filiais', label: 'Filiais', icon: Building2 },
  { to: '/funcionarios', label: 'Funcionários', icon: Users },
  { to: '/escalas', label: 'Escalas', icon: CalendarDays },
  { to: '/domingos', label: 'Domingos', icon: Sun },
  { to: '/remanejamentos', label: 'Remanejamentos', icon: ArrowLeftRight },
  { to: '/simulador', label: 'Simulador', icon: Calculator },
  { to: '/relatorios', label: 'Relatórios', icon: BarChart3 },
  { to: '/configuracoes', label: 'Configurações', icon: Settings },
];

export function Logo({ size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" fill="#34d399" />
    </svg>
  );
}

export default function Layout() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [pwd, setPwd] = useState(false);
  const loc = useLocation();
  useEffect(() => { setOpen(false); }, [loc.pathname]);
  useEffect(() => { if (user?.must_change_password) setPwd(true); }, [user]);
  const current = NAV.find((n) => (n.end ? loc.pathname === n.to : loc.pathname.startsWith(n.to)));
  const initials = user?.name?.split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return (
    <div className="app">
      {open && <div className="backdrop" onClick={() => setOpen(false)} />}
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="brand">
          <div className="brand-logo"><Logo /></div>
          <div><div className="brand-name">Farmácia Brasil</div><div className="brand-sub">Gestão de Escalas</div></div>
        </div>
        <nav className="nav" aria-label="Módulos">
          {NAV.map((n, i) => (
            <NavLink key={n.to} to={n.to} end={n.end}>
              <n.icon size={18} /> <span>{i + 1}. {n.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div style={{ color: '#fff', fontWeight: 600 }}>{user?.name}</div>
          <div style={{ color: '#8fc1b6' }}>{ROLES[user?.role]}</div>
          <div className="row mt-8">
            <button className="btn sm" style={{ background: 'transparent', color: '#cfe6e1', borderColor: 'rgba(255,255,255,.2)' }} onClick={() => setPwd(true)}><KeyRound size={14} />Senha</button>
            <button className="btn sm" style={{ background: 'transparent', color: '#cfe6e1', borderColor: 'rgba(255,255,255,.2)' }} onClick={logout}><LogOut size={14} />Sair</button>
          </div>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="btn ghost icon menu-btn" onClick={() => setOpen(true)} aria-label="Abrir menu"><Menu size={20} /></button>
          <span className="crumb">{current?.label}</span>
          <div className="user-chip">
            <div className="hide-mobile" style={{ textAlign: 'right' }}>
              <div className="small bold">{user?.name}</div>
              <div className="xs muted">{ROLES[user?.role]}{user?.branchIds ? ` · ${user.branchIds.length} filial(is)` : ''}</div>
            </div>
            <div className="avatar">{initials}</div>
          </div>
        </header>
        <main className="content"><Outlet /></main>
      </div>
      {pwd && <ChangePassword forced={!!user?.must_change_password} onClose={() => setPwd(false)} />}
    </div>
  );
}
