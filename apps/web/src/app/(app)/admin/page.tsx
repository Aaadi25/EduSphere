"use client";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertOctagon, BookOpen, Users, Award } from "lucide-react";
import { api } from "@/lib/api";
import { Badge, ErrorState, PageHeader, PageSkeleton, StatCard } from "@/components/ui";

export default function Admin() {
  const r = useQuery({ queryKey: ["admin-report"], queryFn: () => api<{ data: any }>("/v1/admin/report") });
  const audit = useQuery({ queryKey: ["audit"], queryFn: () => api<{ data: any[] }>("/v1/admin/audit?pageSize=15") });
  const retry = useMutation({ mutationFn: () => api<{ data: { retried: number } }>("/v1/admin/failed-jobs/retry", { method: "POST" }), onSuccess: () => r.refetch() });
  if (r.isLoading) return <PageSkeleton />;
  if (r.error) return <ErrorState error={r.error} retry={() => r.refetch()} />;
  const d = r.data!.data;
  return (
    <>
      <PageHeader title="Admin reporting" subtitle="Organization-wide view" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard icon={Users} label="Users" value={d.totals.users} />
        <StatCard icon={BookOpen} label="Courses" value={d.courses.length} tone="blue" />
        <StatCard icon={Award} label="Certificates" value={d.courses.reduce((a: number, c: any) => a + c.certificates, 0)} tone="green" />
        <StatCard icon={AlertOctagon} label="Failed jobs" value={d.totals.failed_jobs} tone="red" hint="Recoverable via retry" />
      </div>
      <section className="card mt-6 p-5">
        <h2 className="mb-3 font-semibold">Enrollment and completion by course</h2>
        <div className="h-72"><ResponsiveContainer><BarChart data={d.courses}><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="title" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} /><Tooltip /><Legend /><Bar dataKey="enrolled" fill="#7c3aed" radius={[6, 6, 0, 0]} /><Bar dataKey="completed" fill="#f59e0b" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div>
      </section>
      <section className="card mt-6 overflow-x-auto p-5">
        <table className="w-full text-left text-sm"><thead className="text-xs uppercase text-slate-500"><tr><th className="py-2">Course</th><th>Status</th><th>Enrolled</th><th>Completed</th><th>Certificates</th><th>Avg quiz</th></tr></thead>
          <tbody>{d.courses.map((c: any) => <tr key={c.id} className="border-t border-slate-100 dark:border-ink-700"><td className="py-2 font-medium">{c.title}</td><td><Badge tone={c.status === "published" ? "green" : "amber"}>{c.status}</Badge></td><td>{c.enrolled}</td><td>{c.completed}</td><td>{c.certificates}</td><td>{c.avg_quiz_percent ?? "–"}</td></tr>)}</tbody></table>
        <button className="btn-ghost mt-4" onClick={() => retry.mutate()}>Retry failed jobs</button>{retry.data && <span className="ml-2 text-sm">Retried {retry.data.data.retried}</span>}
      </section>
      <section className="card mt-6 p-5">
        <h2 className="mb-3 font-semibold">Recent audit events</h2>
        <ul className="space-y-1 text-sm">{audit.data?.data.map((a) => <li key={a.id} className="flex gap-3"><span className="w-40 text-xs text-slate-500">{new Date(a.created_at).toLocaleString()}</span><Badge tone="violet">{a.action}</Badge><span>{a.actor ?? "system"}</span></li>)}</ul>
      </section>
    </>
  );
}
