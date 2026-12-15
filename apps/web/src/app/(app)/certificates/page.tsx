"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Award } from "lucide-react";
import { api } from "@/lib/api";
import { Badge, EmptyState, ErrorState, PageHeader, PageSkeleton } from "@/components/ui";

export default function Certificates() {
  const q = useQuery({ queryKey: ["certs"], queryFn: () => api<{ data: any[] }>("/v1/me/certificates") });
  if (q.isLoading) return <PageSkeleton />;
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  return (
    <>
      <PageHeader title="My certificates" subtitle="Issued by the server only when every requirement is met" />
      {q.data!.data.length === 0 ? <EmptyState title="No certificates yet" text="Complete all lessons, pass assessments and get assignments graded." /> : (
        <div className="grid gap-4 md:grid-cols-2">{q.data!.data.map((c) => (
          <Link key={c.id} href={`/certificates/${c.serial}`} className="card flex items-center gap-4 p-5 hover:shadow-md">
            <span className="rounded-2xl bg-gradient-to-br from-accent-400 to-accent-500 p-3 text-ink-900"><Award /></span>
            <div className="flex-1"><div className="font-semibold">{c.data.courseTitle}</div><div className="font-mono text-xs text-slate-500">{c.serial}</div></div>
            {c.revoked_at ? <Badge tone="red">revoked</Badge> : <Badge tone="green">valid</Badge>}
          </Link>
        ))}</div>
      )}
    </>
  );
}
