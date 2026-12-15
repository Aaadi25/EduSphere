"use client";
import { useRef, useState } from "react";
import { Bot, Send, Square, ThumbsDown, ThumbsUp, X } from "lucide-react";
import { apiFetch, api } from "@/lib/api";
import { parseSSE } from "@/lib/sse";
import { Badge } from "./ui";

type Source = { n: number; title: string; source_type: string; score: number };
type Msg = { role: "user" | "assistant"; content: string; meta?: { request_id: string; sources: Source[]; grounded: boolean; refused: boolean; confidence: number; prompt_version: string; fallback: boolean; disclaimer: string }; error?: string; feedback?: 1 | -1 };

export function Assistant({ courseId }: { courseId?: string }) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const ctl = useRef<AbortController | null>(null);

  const update = (fn: (m: Msg) => Msg) => setMsgs((all) => [...all.slice(0, -1), fn(all[all.length - 1])]);

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    const question = q.trim();
    if (question.length < 3 || busy) return;
    const history = msgs.slice(-6).map((m) => ({ role: m.role, content: m.content.slice(0, 2000) }));
    setMsgs((m) => [...m, { role: "user", content: question }, { role: "assistant", content: "" }]);
    setQ(""); setBusy(true);
    ctl.current = new AbortController();
    try {
      const r = await apiFetch("/v1/ai/ask", { method: "POST", json: { question, courseId, history }, signal: ctl.current.signal });
      if (!r.ok || !r.body) {
        const j = await r.json().catch(() => ({}));
        update((m) => ({ ...m, error: j.error?.message ?? "Assistant unavailable. All course features still work." }));
        return;
      }
      const reader = r.body.getReader(), dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const p = parseSSE(buf + dec.decode(value, { stream: true }));
        buf = p.rest;
        for (const ev of p.events) {
          if (ev.event === "meta") { const meta = JSON.parse(ev.data); update((m) => ({ ...m, meta })); }
          if (ev.event === "token") { const t = JSON.parse(ev.data) as string; update((m) => ({ ...m, content: m.content + t })); }
        }
      }
    } catch (err) {
      update((m) => ({ ...m, error: (err as Error).name === "AbortError" ? "Cancelled." : "Assistant unavailable. All course features still work." }));
    } finally { setBusy(false); }
  }

  async function feedback(i: number, rating: 1 | -1) {
    const m = msgs[i];
    if (!m.meta?.request_id) return;
    const correction = rating === -1 ? window.prompt("What should the correct answer be? (optional)") ?? undefined : undefined;
    await api("/v1/ai/feedback", { method: "POST", json: { aiRequestId: m.meta.request_id, rating, correction: correction || undefined } }).catch(() => undefined);
    setMsgs((all) => all.map((x, j) => (j === i ? { ...x, feedback: rating } : x)));
  }

  if (!open) return <button className="no-print btn-primary fixed bottom-5 right-5 z-40 rounded-full px-5 py-3 shadow-lg" onClick={() => setOpen(true)} aria-label="Open study assistant"><Bot size={18} /> Ask AI</button>;
  return (
    <section aria-label="Study assistant" className="no-print card fixed bottom-5 right-5 z-50 flex h-[32rem] w-[min(26rem,calc(100vw-2.5rem))] flex-col overflow-hidden">
      <header className="flex items-center justify-between bg-gradient-to-r from-brand-500 to-ocean-500 px-4 py-3 text-white">
        <div className="flex items-center gap-2 font-semibold"><Bot size={18} /> Study assistant <span className="rounded bg-white/20 px-1.5 text-[10px]">MOCK LLM</span></div>
        <button aria-label="Close assistant" onClick={() => setOpen(false)}><X size={18} /></button>
      </header>
      <div className="flex-1 space-y-3 overflow-y-auto p-4 text-sm" aria-live="polite">
        {msgs.length === 0 && <p className="text-slate-500">Ask about your course material, e.g. “Are tuples immutable?”. Answers only use courses you can access and show their sources.</p>}
        {msgs.map((m, i) => (
          <div key={i} className={m.role === "user" ? "ml-8 rounded-2xl bg-brand-50 p-3 dark:bg-brand-500/20" : "mr-4 rounded-2xl bg-slate-100 p-3 dark:bg-ink-700"}>
            {m.content && <p className="whitespace-pre-wrap">{m.content}</p>}
            {m.role === "assistant" && !m.content && !m.error && <p className="animate-pulse text-slate-500">Thinking…</p>}
            {m.error && <p className="text-rose-600">{m.error}</p>}
            {m.meta && (
              <div className="mt-2 space-y-1 border-t border-slate-200 pt-2 text-xs dark:border-ink-800">
                <div className="flex flex-wrap gap-1">
                  {m.meta.refused ? <Badge tone="red">Refused (safety)</Badge> : m.meta.grounded ? <Badge tone="green">Grounded · confidence {m.meta.confidence}</Badge> : <Badge tone="amber">No supporting material</Badge>}
                  <Badge tone="slate">{m.meta.prompt_version}</Badge>{m.meta.fallback && <Badge tone="amber">fallback model</Badge>}
                </div>
                {m.meta.sources?.length > 0 && <ol className="list-inside list-decimal text-slate-500">{m.meta.sources.map((s) => <li key={s.n}>{s.title} <span className="opacity-60">({s.source_type}, {s.score})</span></li>)}</ol>}
                <p className="italic text-slate-500">{m.meta.disclaimer}</p>
                <div className="flex gap-2">
                  <button aria-label="Helpful" className={m.feedback === 1 ? "text-emerald-600" : ""} onClick={() => feedback(i, 1)}><ThumbsUp size={14} /></button>
                  <button aria-label="Not helpful, suggest correction" className={m.feedback === -1 ? "text-rose-600" : ""} onClick={() => feedback(i, -1)}><ThumbsDown size={14} /></button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
      <form onSubmit={ask} className="flex gap-2 border-t border-slate-200 p-3 dark:border-ink-700">
        <label htmlFor="ai-q" className="sr-only">Question</label>
        <input id="ai-q" className="input" value={q} maxLength={1000} onChange={(e) => setQ(e.target.value)} placeholder="Ask about this course…" />
        {busy ? <button type="button" className="btn-ghost" onClick={() => ctl.current?.abort()} aria-label="Cancel"><Square size={16} /></button> : <button className="btn-primary" aria-label="Send"><Send size={16} /></button>}
      </form>
    </section>
  );
}
