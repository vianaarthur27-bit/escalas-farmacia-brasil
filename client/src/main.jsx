import { StrictMode, lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, Navigate } from 'react-router-dom';
import './styles.css';
import { AuthProvider, CatalogProvider, useAuth } from './lib/auth';
import { ConfirmProvider, Loading, ToastProvider } from './components/ui';
import Layout from './components/Layout';
import Login from './pages/Login';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const Branches = lazy(() => import('./pages/Branches'));
const BranchDetail = lazy(() => import('./pages/BranchDetail'));
const Employees = lazy(() => import('./pages/Employees'));
const EmployeeDetail = lazy(() => import('./pages/EmployeeDetail'));
const Schedules = lazy(() => import('./pages/Schedules'));
const Sundays = lazy(() => import('./pages/Sundays'));
const Reallocation = lazy(() => import('./pages/Reallocation'));
const Simulator = lazy(() => import('./pages/Simulator'));
const Reports = lazy(() => import('./pages/Reports'));
const Settings = lazy(() => import('./pages/Settings'));

function Root() {
  const { user, ready } = useAuth();
  if (!ready) return <Loading />;
  if (!user) return <Login />;
  return (
    <CatalogProvider>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Dashboard />} />
            <Route path="filiais" element={<Branches />} />
            <Route path="filiais/:id" element={<BranchDetail />} />
            <Route path="funcionarios" element={<Employees />} />
            <Route path="funcionarios/:id" element={<EmployeeDetail />} />
            <Route path="escalas" element={<Schedules />} />
            <Route path="domingos" element={<Sundays />} />
            <Route path="remanejamentos" element={<Reallocation />} />
            <Route path="simulador" element={<Simulator />} />
            <Route path="relatorios" element={<Reports />} />
            <Route path="configuracoes" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Suspense>
    </CatalogProvider>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <ConfirmProvider>
          <AuthProvider><Root /></AuthProvider>
        </ConfirmProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
