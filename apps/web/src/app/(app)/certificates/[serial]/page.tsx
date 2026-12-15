"use client";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Printer, GraduationCap } from "lucide-react";
import { api } from "@/lib/api";
import { ErrorState, PageSkeleton } from "@/components/ui";

export default function PrintableCertificate() {
  const { serial } = useParams<{ serial: string }>();
  const q = useQuery({ queryKey: ["verify", serial], queryFn: () => api<{ data: any }>(`/v1/certificates/verify/${serial}`) });
  if (q.isLoading) return <PageSkeleton />;
  if (q.error) return <ErrorState error={q.error} />;
  const c = q.data!.data;
  return (
    <div>
      <button className="no-print btn-primary mb-4" onClick={() => window.print()}><Printer size={16} /> Print / Save as PDF</button>
      <div className="relative mx-auto aspect-[1.414] max-w-4xl overflow-hidden rounded-3xl border-8 border-double border-brand-500 bg-white p-12 text-center text-ink-900 shadow-xl">
        <div className="absolute inset-x-0 top-0 h-3 bg-gradient-to-r from-brand-500 via-ocean-500 to-accent-500" />
        <div className="mx-auto mb-4 w-fit rounded-2xl bg-gradient-to-br from-brand-500 to-ocean-500 p-3 text-white"><GraduationCap size={32} /></div>
        <p className="text-sm uppercase tracking-[0.3em] text-slate-500">Certificate of completion</p>
        <h1 className="mt-6 text-4xl font-extrabold">{c.learner}</h1>
        <p className="mt-4 text-slate-600">has successfully completed</p>
        <h2 className="mt-2 text-2xl font-bold text-brand-600">{c.course}</h2>
        <p className="mt-8 text-sm text-slate-500">Issued {new Date(c.issued_at).toLocaleDateString()} · Serial <span className="font-mono">{c.serial}</span></p>
        {c.revoked && <p className="mt-4 text-lg font-bold text-rose-600">REVOKED</p>}
        <p className="absolute inset-x-0 bottom-6 text-xs text-slate-400">Verify at /v1/certificates/verify/{c.serial} · EduSphere (synthetic demo)</p>
      </div>
    </div>
  );
}
