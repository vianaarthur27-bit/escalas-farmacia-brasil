import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, getToken, setToken, setUnauthorizedHandler } from './api';

const AuthCtx = createContext(null);
const CatalogCtx = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  const logout = useCallback(() => { setToken(null); setUser(null); }, []);
  useEffect(() => {
    setUnauthorizedHandler(logout);
    if (!getToken()) { setReady(true); return; }
    api.get('/auth/me').then(setUser).catch(() => setToken(null)).finally(() => setReady(true));
  }, [logout]);
  const login = async (email, password) => {
    const r = await api.post('/auth/login', { email, password });
    setToken(r.token);
    const me = await api.get('/auth/me');
    setUser(me);
    return me;
  };
  const refresh = async () => setUser(await api.get('/auth/me'));
  const can = useCallback((perm) => !!user && (user.permissions.includes('*') || user.permissions.includes(perm)), [user]);
  const canBranch = useCallback((id) => !!user && (['admin', 'gestor'].includes(user.role) || !user.branchIds || user.branchIds.includes(Number(id))), [user]);
  return <AuthCtx.Provider value={{ user, ready, login, logout, refresh, can, canBranch }}>{children}</AuthCtx.Provider>;
}
export const useAuth = () => useContext(AuthCtx);

/** Catálogo (funções, turnos, tipos de escala, filiais) compartilhado por todas as telas. */
export function CatalogProvider({ children }) {
  const [catalog, setCatalog] = useState(null);
  const reload = useCallback(() => api.get('/catalog').then(setCatalog), []);
  useEffect(() => { reload(); }, [reload]);
  if (!catalog) return null;
  const maps = {
    fn: Object.fromEntries(catalog.functions.map((x) => [x.id, x])),
    shift: Object.fromEntries(catalog.shifts.map((x) => [x.id, x])),
    type: Object.fromEntries(catalog.scheduleTypes.map((x) => [x.id, x])),
    branch: Object.fromEntries(catalog.branches.map((x) => [x.id, x])),
  };
  return <CatalogCtx.Provider value={{ ...catalog, ...maps, reload }}>{children}</CatalogCtx.Provider>;
}
export const useCatalog = () => useContext(CatalogCtx);
