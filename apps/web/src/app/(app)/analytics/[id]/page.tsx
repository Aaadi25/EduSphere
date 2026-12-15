"use client";
import { useParams } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle, Bot, CheckCircle2, GraduationCap, Users } from "lucide-react";
import { api } from "@/lib/api";
import { Badge, ErrorState, PageHeader, PageSkeleton, StatCard } from "@/components/ui";

export default function Analytics() {
  const { id } = useParams<{ id: string }>();
  const q = useQuery({ queryKey: ["analytics", id], queryFn: () => api<{ data: any }>(`/v1/ai/analytics/courses/${id}`) });
  const [run, setRun] = useState<any>(null);
  const start = useMutation({ mutationFn: () => api<{ data: any }>("/v1/ai/agent/runs", { method: "POST", json: { courseId: id } }), onSuccess: (r) => setRun(r.data) });
  const decide = useMutation({ mutationFn: (approve: boolean) => api<{ data: any }>(`/v1/ai/agent/runs/${run.id}/decision`, { method: "POST", json: { approve } }), onSuccess: (r) => setRun(r.data) });
  if (q.isLoading) return <PageSkeleton />;
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const a = q.data!.data;
  const dist = Object.entries(a.progress_distribution).map(([k, v]) => ({ bucket: k + "%", learners: v }));
  return (
    <>
      <PageHeader title="Learning analytics" subtitle={a.data_note} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard icon={Users} label="Learners" value={a.learners} />
        <StatCard icon={GraduationCap} label="Completion rate" value={`${a.completion_rate}%`} tone="green" />
        <StatCard icon={CheckCircle2} label="Avg best quiz" value={a.avg_best_quiz == null ? "–" : `${a.avg_best_quiz}%`} tone="blue" />
        <StatCard icon={AlertTriangle} label="High risk" value={a.risk_counts.high} hint={`${a.risk_counts.medium} medium`} tone="red" />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="card p-5">
          <h2 className="mb-3 font-semibold">Progress distribution</h2>
          <div className="h-64"><ResponsiveContainer><BarChart data={dist}><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="bucket" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="learners" fill="#7c3aed" radius={[8, 8, 0, 0]} /></BarChart></ResponsiveContainer></div>
        </section>
        <section className="card p-5">
          <h2 className="mb-3 font-semibold">Transparent risk rules</h2>
          <ul className="space-y-2 text-sm">{Object.entries(a.rules).map(([k, r]: any) => <li key={k} className="flex justify-between gap-2"><span><b>{k}</b>: {r.desc}</span><Badge tone="violet">+{r.points}</Badge></li>)}</ul>
          <p className="mt-3 text-xs text-slate-500">High ≥ {a.thresholds.high} points, medium ≥ {a.thresholds.medium}.</p>
        </section>
      </div>
      <section className="card mt-6 overflow-x-auto p-5">
        <h2 className="mb-3 font-semibold">At-risk learners</h2>
        <table className="w-full text-left text-sm"><thead className="text-xs uppercase text-slate-500"><tr><th className="py-2">Learner</th><th>Progress</th><th>Best quiz</th><th>Risk</th><th>Why</th></tr></thead>
          <tbody>{a.at_risk.map((r: any) => <tr key={r.learner_id} className="border-t border-slate-100 dark:border-ink-700"><td className="py-2">{r.name}</td><td>{r.progress_percent}%</td><td>{r.best_quiz_percent ?? "–"}</td><td><Badge tone={r.risk_level === "high" ? "red" : "amber"}>{r.risk_level} · {r.risk_score}</Badge></td><td className="text-xs">{r.reasons.map((x: any) => x.rule).join(", ")}</td></tr>)}</tbody></table>
      </section>
      <section className="card mt-6 p-5">
        <h2 className="mb-2 flex items-center gap-2 font-semibold"><Bot size={18} /> Outreach agent <Badge tone="amber">MOCK LLM</Badge></h2>
        <p className="mb-3 text-sm text-slate-500">Drafts supportive nudges for high-risk learners. Nothing is sent until you approve.</p>
        {!run && <button className="btn-primary" disabled={start.isPending} onClick={() => start.mutate()}>Run agent</button>}
        {start.error && <ErrorState error={start.error} />}
        {run && (
          <div className="space-y-3">
            <div className="flex gap-2 text-sm"><Badge tone={run.status === "succeeded" ? "green" : run.status === "awaiting_approval" ? "amber" : run.status === "failed" ? "red" : "slate"}>{run.status}</Badge><span className="text-slate-500">node {run.current_node} · {run.steps} steps</span></div>
            {run.state.drafts.map((d: any) => <div key={d.user_id} className="rounded-xl bg-slate-50 p-3 text-sm dark:bg-ink-900"><b>{d.name}</b> <span className="text-xs text-slate-500">({d.reasons.join(", ")})</span><p>{d.body}</p></div>)}
            {run.status === "awaiting_approval" && <div className="flex gap-2"><button className="btn-primary" onClick={() => decide.mutate(true)}>Approve & send</button><button className="btn-ghost" onClick={() => decide.mutate(false)}>Reject</button></div>}
            {run.status === "succeeded" && <p className="text-sm text-emerald-600">Sent {run.state.sent.length} notification(s). Approval recorded in the audit log.</p>}
            {decide.error && <ErrorState error={decide.error} />}
          </div>
        )}
      </section>
    </>
  );
}
