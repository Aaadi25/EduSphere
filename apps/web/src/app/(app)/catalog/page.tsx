"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search, Users, Layers } from "lucide-react";
import { api } from "@/lib/api";
import { Badge, EmptyState, ErrorState, PageHeader, Skeleton, money } from "@/components/ui";

export default function Catalog() {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const r = useQuery({ queryKey: ["catalog", q, page], queryFn: () => api<{ data: any[]; meta: any }>(`/v1/courses?pageSize=9&page=${page}${q ? `&q=${encodeURIComponent(q)}` : ""}`) });
  return (
    <>
      <PageHeader title="Course catalog" subtitle="Published courses in your organization" />
      <div className="relative mb-6 max-w-md"><Search className="absolute left-3 top-2.5 text-slate-400" size={18} aria-hidden /><label htmlFor="search" className="sr-only">Search courses</label><input id="search" className="input pl-10" placeholder="Search courses…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
      {r.isLoading ? <div className="grid gap-4 md:grid-cols-3">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-48" />)}</div> : r.error ? <ErrorState error={r.error} retry={() => r.refetch()} /> : r.data!.data.length === 0 ? <EmptyState title="No courses found" text="Try a different search." /> : (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            {r.data!.data.map((c) => (
              <Link key={c.id} href={`/courses/${c.id}`} className="card group overflow-hidden transition hover:-translate-y-0.5 hover:shadow-lg">
                <div className="h-24 bg-gradient-to-br from-brand-500 via-ocean-500 to-accent-500 opacity-90 group-hover:opacity-100" aria-hidden />
                <div className="space-y-2 p-5">
                  <div className="flex items-center justify-between"><Badge tone="violet">{c.category}</Badge><Badge tone={c.price_cents ? "amber" : "green"}>{money(c.price_cents)}</Badge></div>
                  <h3 className="font-semibold">{c.title}</h3>
                  <p className="line-clamp-2 text-sm text-slate-500">{c.description}</p>
                  <div className="flex gap-4 text-xs text-slate-500"><span className="flex items-center gap-1"><Layers size={14} />{c.lesson_count} lessons</span><span className="flex items-center gap-1"><Users size={14} />{c.enrolled_count}</span></div>
                </div>
              </Link>
            ))}
          </div>
          <div className="mt-6 flex items-center justify-center gap-3 text-sm">
            <button className="btn-ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
            <span>Page {r.data!.meta.page} of {Math.max(1, r.data!.meta.totalPages)}</span>
            <button className="btn-ghost" disabled={page >= r.data!.meta.totalPages} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        </>
      )}
    </>
  );
}
