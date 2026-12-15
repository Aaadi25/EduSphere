"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { BarChart3, FileText } from "lucide-react";
import { api } from "@/lib/api";
import { EmptyState, ErrorState, PageHeader, PageSkeleton } from "@/components/ui";

export default function Grading() {
  const mine = useQuery({ queryKey: ["mine-all"], queryFn: () => api<{ data: any[] }>("/v1/courses?mine=true&pageSize=50") });
  if (mine.isLoading) return <PageSkeleton />;
  if (mine.error) return <ErrorState error={mine.error} />;
  return (
    <>
      <PageHeader title="Grading & analytics" subtitle="Courses where you are staff" />
      {!mine.data!.data.length ? <EmptyState title="No assigned courses" /> : <div className="grid gap-4 md:grid-cols-2">{mine.data!.data.map((c) => <CourseCard key={c.id} c={c} />)}</div>}
    </>
  );
}

function CourseCard({ c }: { c: any }) {
  const d = useQuery({ queryKey: ["course", c.id], queryFn: () => api<{ data: any }>(`/v1/courses/${c.id}`) });
  return (
    <div className="card p-5">
      <div className="mb-3 flex items-center justify-between"><h3 className="font-semibold">{c.title}</h3><Link className="btn-ghost py-1" href={`/analytics/${c.id}`}><BarChart3 size={16} /> Analytics</Link></div>
      <ul className="space-y-1 text-sm">{d.data?.data.assignments.map((a: any) => <li key={a.id}><Link className="flex items-center gap-2 text-brand-600" href={`/assignments/${a.id}`}><FileText size={14} />{a.title}</Link></li>)}</ul>
    </div>
  );
}
