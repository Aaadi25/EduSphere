"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Award, BookOpen, Flame, Target } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth, isStaffRole } from "@/lib/auth";
import { Badge, EmptyState, ErrorState, PageHeader, PageSkeleton, ProgressRing, StatCard } from "@/components/ui";

export default function Dashboard() {
  const { user } = useAuth();
  const enr = useQuery({ queryKey: ["enrollments"], queryFn: () => api<{ data: any[] }>("/v1/me/enrollments") });
  const certs = useQuery({ queryKey: ["certs"], queryFn: () => api<{ data: any[] }>("/v1/me/certificates") });
  const notes = useQuery({ queryKey: ["notifications"], queryFn: () => api<{ data: any[]; unread: number }>("/v1/me/notifications") });
  if (enr.isLoading) return <PageSkeleton />;
  if (enr.error) return <ErrorState error={enr.error} retry={() => enr.refetch()} />;
  const list = enr.data!.data;
  const avg = list.length ? Math.round(list.reduce((a, e) => a + e.progressPercent, 0) / list.length) : 0;
  return (
    <>
      <PageHeader title={`Hi ${user?.name.split(" ")[0]} 👋`} subtitle={isStaffRole(user?.role) ? "Your teaching workspace" : "Pick up where you left off"} actions={isStaffRole(user?.role) ? <Link className="btn-primary" href={user?.role === "assessor" ? "/grading" : "/builder"}>Open workspace</Link> : <Link className="btn-primary" href="/catalog">Browse courses</Link>} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard icon={BookOpen} label="Enrolled courses" value={list.length} />
        <StatCard icon={Target} label="Average progress" value={`${avg}%`} tone="blue" />
        <StatCard icon={Award} label="Certificates" value={certs.data?.data.length ?? "–"} tone="green" />
        <StatCard icon={Flame} label="Unread notifications" value={notes.data?.unread ?? "–"} tone="amber" />
      </div>
      <h2 className="mb-3 mt-8 text-lg font-semibold">My courses</h2>
      {list.length === 0 ? <EmptyState title="No enrollments yet" text="Find a course in the catalog to get started." action={<Link className="btn-primary mt-2" href="/catalog">Open catalog</Link>} /> : (
        <div className="grid gap-4 md:grid-cols-2">
          {list.map((e) => (
            <Link key={e.id} href={`/courses/${e.course_id}`} className="card flex items-center gap-4 p-5 transition hover:-translate-y-0.5 hover:shadow-md">
              <ProgressRing value={e.progressPercent} label={`${e.title} progress`} />
              <div className="min-w-0 flex-1"><div className="truncate font-semibold">{e.title}</div><div className="text-xs text-slate-500">{e.done_lessons}/{e.total_lessons} lessons</div></div>
              <Badge tone={e.status === "completed" ? "green" : e.status === "pending_payment" ? "amber" : "violet"}>{e.status.replace("_", " ")}</Badge>
            </Link>
          ))}
        </div>
      )}
      <h2 id="notifications" className="mb-3 mt-8 text-lg font-semibold">Notifications</h2>
      <div className="card divide-y divide-slate-100 dark:divide-ink-700">
        {notes.data?.data.length ? notes.data.data.slice(0, 8).map((n) => (
          <div key={n.id} className="flex items-start justify-between gap-2 p-4 text-sm">
            <div><div className="font-medium">{n.title}</div><div className="text-slate-500">{n.body}</div></div>
            {!n.read_at && <button className="text-xs font-semibold text-brand-600" onClick={() => api(`/v1/notifications/${n.id}/read`, { method: "POST" }).then(() => notes.refetch())}>Mark read</button>}
          </div>
        )) : <p className="p-4 text-sm text-slate-500">You are all caught up.</p>}
      </div>
    </>
  );
}
