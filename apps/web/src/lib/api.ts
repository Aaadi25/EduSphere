"use client";
/** API client: bearer auth with silent refresh, consistent error type, and cold-start tolerance (Render free tier sleeps). */
export type ApiErrorBody = { code: string; message: string; requestId?: string; details?: unknown };
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public requestId?: string) { super(message); }
}

declare global { interface Window { __API_URL__?: string } }
export const apiBase = () => (typeof window !== "undefined" && window.__API_URL__) || process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

const K = { access: "es_access", refresh: "es_refresh", user: "es_user" };
export const tokens = {
  get access() { return typeof window === "undefined" ? null : localStorage.getItem(K.access); },
  get refresh() { return typeof window === "undefined" ? null : localStorage.getItem(K.refresh); },
  set(a: string, r: string) { localStorage.setItem(K.access, a); localStorage.setItem(K.refresh, r); },
  clear() { Object.values(K).forEach((k) => localStorage.removeItem(k)); }
};

type Listener = (waking: boolean) => void;
const listeners = new Set<Listener>();
export const onWaking = (l: Listener) => { listeners.add(l); return () => { listeners.delete(l); }; };
const setWaking = (w: boolean) => listeners.forEach((l) => l(w));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function rawFetch(path: string, init: RequestInit, retries = 6): Promise<Response> {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(`${apiBase()}${path}`, init);
      if ((r.status === 502 || r.status === 503 || r.status === 504) && i < retries && !path.startsWith("/v1/ai")) { setWaking(true); await sleep(Math.min(2000 * 2 ** i, 10000)); continue; }
      setWaking(false);
      return r;
    } catch (e) {
      if ((e as Error).name === "AbortError" || i >= retries) { setWaking(false); throw e; }
      setWaking(true);
      await sleep(Math.min(2000 * 2 ** i, 10000));
    }
  }
}

let refreshing: Promise<boolean> | null = null;
async function refresh(): Promise<boolean> {
  const rt = tokens.refresh;
  if (!rt) return false;
  refreshing ??= rawFetch("/v1/auth/refresh", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken: rt }) })
    .then(async (r) => { if (!r.ok) { tokens.clear(); return false; } const j = await r.json(); tokens.set(j.accessToken, j.refreshToken); return true; })
    .finally(() => { refreshing = null; });
  return refreshing;
}

export async function apiFetch(path: string, init: RequestInit & { json?: unknown } = {}, retried = false): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.json !== undefined) { headers.set("content-type", "application/json"); init.body = JSON.stringify(init.json); }
  if (tokens.access) headers.set("authorization", `Bearer ${tokens.access}`);
  const r = await rawFetch(path, { ...init, headers });
  if (r.status === 401 && !retried && tokens.refresh && !path.startsWith("/v1/auth/")) {
    if (await refresh()) return apiFetch(path, init, true);
    if (typeof window !== "undefined") window.location.href = "/login";
  }
  return r;
}

export async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const r = await apiFetch(path, init);
  if (r.status === 204) return undefined as T;
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e: ApiErrorBody = body.error ?? { code: "HTTP_" + r.status, message: "Request failed" };
    throw new ApiError(r.status, e.code, e.message, e.requestId);
  }
  return body as T;
}

/** Wake the API early (free tier cold start). */
export function warmUp() { fetch(`${apiBase()}/health`).catch(() => undefined); }
