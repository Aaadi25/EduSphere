"use client";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, tokens } from "./api";

export type User = { id: string; email: string; name: string; role: "learner" | "instructor" | "author" | "assessor" | "admin"; tenantId: string };
type Ctx = { user: User | null; loading: boolean; login: (email: string, password: string) => Promise<User>; logout: () => Promise<void>; setSession: (u: User, a: string, r: string) => void };
const AuthCtx = createContext<Ctx | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!tokens.access) { setLoading(false); return; }
    api<{ user: User }>("/v1/auth/me").then((r) => setUser(r.user)).catch(() => tokens.clear()).finally(() => setLoading(false));
  }, []);
  const setSession = useCallback((u: User, a: string, r: string) => { tokens.set(a, r); setUser(u); }, []);
  const login = useCallback(async (email: string, password: string) => {
    const r = await api<{ user: User; accessToken: string; refreshToken: string }>("/v1/auth/login", { method: "POST", json: { email, password } });
    setSession(r.user, r.accessToken, r.refreshToken);
    return r.user;
  }, [setSession]);
  const logout = useCallback(async () => {
    const rt = tokens.refresh;
    if (rt) await api("/v1/auth/logout", { method: "POST", json: { refreshToken: rt } }).catch(() => undefined);
    tokens.clear(); setUser(null);
  }, []);
  return <AuthCtx.Provider value={{ user, loading, login, logout, setSession }}>{children}</AuthCtx.Provider>;
}
export function useAuth() {
  const c = useContext(AuthCtx);
  if (!c) throw new Error("useAuth outside AuthProvider");
  return c;
}
export const isStaffRole = (r?: string) => !!r && r !== "learner";
