"use client";
import clsx from "clsx";
import { AlertTriangle, Inbox, Loader2 } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { ApiError } from "@/lib/api";

const tones = {
  violet: "bg-brand-100 text-brand-700 dark:bg-brand-500/20 dark:text-brand-100",
  green: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200",
  amber: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200",
  red: "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-200",
  slate: "bg-slate-100 text-slate-700 dark:bg-ink-700 dark:text-slate-200",
  blue: "bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-200"
};
export type Tone = keyof typeof tones;
export function Badge({ tone = "slate", children }: { tone?: Tone; children: React.ReactNode }) {
  return <span className={clsx("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold", tones[tone])}>{children}</span>;
}

export function StatCard({ icon: Icon, label, value, hint, tone = "violet" }: { icon: LucideIcon; label: string; value: React.ReactNode; hint?: string; tone?: Tone }) {
  return (
    <div className="card p-5">
      <div className="flex items-center justify-between">
        <span className="text-sm text-slate-500 dark:text-slate-400">{label}</span>
        <span className={clsx("rounded-xl p-2", tones[tone])}><Icon size={18} aria-hidden /></span>
      </div>
      <div className="mt-3 text-3xl font-bold tracking-tight">{value}</div>
      {hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}
    </div>
  );
}

export function ProgressRing({ value, size = 64, stroke = 7, label }: { value: number; size?: number; stroke?: number; label?: string }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, v = Math.max(0, Math.min(100, value));
  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }} role="progressbar" aria-valuenow={v} aria-valuemin={0} aria-valuemax={100} aria-label={label ?? "Progress"}>
      <svg width={size} height={size} className="-rotate-90">
        <defs><linearGradient id="ring" x1="0" x2="1"><stop offset="0%" stopColor="#7c3aed" /><stop offset="100%" stopColor="#2563eb" /></linearGradient></defs>
        <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} className="fill-none stroke-slate-200 dark:stroke-ink-700" />
        <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} fill="none" stroke="url(#ring)" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c - (v / 100) * c} />
      </svg>
      <span className="absolute text-xs font-bold">{Math.round(v)}%</span>
    </div>
  );
}

export const Skeleton = ({ className }: { className?: string }) => <div className={clsx("animate-pulse rounded-xl bg-slate-200 dark:bg-ink-700", className)} aria-hidden />;
export function PageSkeleton() {
  return <div className="space-y-4" aria-busy="true" aria-label="Loading"><Skeleton className="h-8 w-64" /><div className="grid gap-4 md:grid-cols-3"><Skeleton className="h-28" /><Skeleton className="h-28" /><Skeleton className="h-28" /></div><Skeleton className="h-64" /></div>;
}

export function EmptyState({ title, text, action }: { title: string; text?: string; action?: React.ReactNode }) {
  return <div className="card flex flex-col items-center gap-2 p-10 text-center"><Inbox className="text-brand-500" aria-hidden /><h3 className="font-semibold">{title}</h3>{text && <p className="text-sm text-slate-500">{text}</p>}{action}</div>;
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const e = error instanceof ApiError ? error : null;
  return (
    <div role="alert" className="card flex items-start gap-3 border-rose-200 p-5 dark:border-rose-500/30">
      <AlertTriangle className="mt-0.5 text-rose-500" aria-hidden />
      <div className="flex-1">
        <p className="font-semibold">{e?.message ?? "Something went wrong"}</p>
        {e && <p className="text-xs text-slate-500">Code {e.code}{e.requestId ? ` · Request ${e.requestId}` : ""}</p>}
      </div>
      {retry && <button className="btn-ghost" onClick={retry}>Retry</button>}
    </div>
  );
}

export const Spinner = () => <Loader2 className="animate-spin" size={16} aria-hidden />;

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) {
  return <div className="mb-6 flex flex-wrap items-end justify-between gap-3"><div><h1 className="text-2xl font-bold tracking-tight">{title}</h1>{subtitle && <p className="text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}</div>{actions}</div>;
}

export const MockTag = () => <Badge tone="amber">MOCK</Badge>;
export const money = (c: number) => (c === 0 ? "Free" : `₹${(c / 100).toFixed(0)}`);
