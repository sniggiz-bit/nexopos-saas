import React, { createContext, useContext, useState, useEffect } from 'react';
import api from '../lib/api';
import { restoreSession, saveSession, updateSessionUser, forgetSession } from '../lib/session-storage';
import { useQueryClient } from '@tanstack/react-query';
interface User {
  id: string; email: string; name: string | null;
  role: 'TENANT_ADMIN' | 'CASHIER' | 'MANAGER' | 'SUPER_ADMIN';
  tenantId: string; branchId: string | null; modules?: string[];
}
interface AuthContextType {
  user: User | null; token: string | null; login: (token: string, user: User) => void;
  logout: () => void; isAuthenticated: boolean; isLoading: boolean;
}
const AuthContext = createContext<AuthContextType | undefined>(undefined);
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  useEffect(() => {
    const saved = restoreSession();
    if (saved) {
      const parsed = saved.user as unknown as User;
      if ((parsed.role as string) === 'ADMIN') parsed.role = 'TENANT_ADMIN';
      if ((parsed.role as string) === 'USER') parsed.role = 'MANAGER';
      setToken(saved.token); setUser(parsed);
    }
    setIsLoading(false);
  }, []);
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    let pending = false;
    const refresh = async () => {
      if (pending || document.visibilityState !== 'visible') return;
      pending = true;
      try {
        const res = await api.get('/auth/me', { signal: controller.signal });
        if (!controller.signal.aborted && sessionStorage.getItem('token') === token) {
          const updated = res.data.user as User;
          setUser(prev => JSON.stringify(prev) === JSON.stringify(updated) ? prev : updated);
          updateSessionUser(token, updated);
        }
      } catch { /* Network failures preserve the current view; the server authorizes every operation. */ }
      finally { pending = false; }
    };
    refresh();
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('focus', refresh); document.addEventListener('visibilitychange', refresh);
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [token]);
  const login = (newToken: string, newUser: User) => {
    if (user?.id !== newUser.id || user?.tenantId !== newUser.tenantId) { void queryClient.cancelQueries(); queryClient.clear(); }
    saveSession(newToken, newUser);
    setToken(newToken); setUser(newUser);
  };
  const logout = () => {
    void queryClient.cancelQueries(); queryClient.clear();
    forgetSession();
    setToken(null); setUser(null);
  };
  return <AuthContext.Provider value={{ user, token, login, logout, isAuthenticated: !!user, isLoading }}>{children}</AuthContext.Provider>;
}
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
}
