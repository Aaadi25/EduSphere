"use client";
import { useEffect, useState } from "react";
import { Timer as TimerIcon } from "lucide-react";
import clsx from "clsx";

export const fmt = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };

/** Display only: the server enforces the deadline (plus grace) regardless of what the browser shows. */
export function Timer({ deadline, onExpire }: { deadline: string; onExpire?: () => void }) {
  const [left, setLeft] = useState(() => new Date(deadline).getTime() - Date.now());
  useEffect(() => {
    const t = setInterval(() => {
      const l = new Date(deadline).getTime() - Date.now();
      setLeft(l);
      if (l <= 0) { clearInterval(t); onExpire?.(); }
    }, 1000);
    return () => clearInterval(t);
  }, [deadline, onExpire]);
  return <span role="timer" aria-label="Time remaining" className={clsx("inline-flex items-center gap-1 rounded-full px-3 py-1 font-mono text-sm font-bold", left < 60000 ? "bg-rose-100 text-rose-700" : "bg-brand-100 text-brand-700")}><TimerIcon size={14} />{fmt(left)}</span>;
}
