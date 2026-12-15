"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Award, CheckCircle2, ClipboardList, Lock, PlayCircle, Timer, FileText, CreditCard } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { Badge, ErrorState, MockTag, PageHeader, PageSkeleton, ProgressRing, money } from "@/components/ui";

export default function CoursePage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["course", id], queryFn: () => api<{ data: any }>(`/v1/courses/${id}`) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["course", id] }); qc.invalidateQueries({ queryKey: ["enrollments"] }); };
  const enroll = useMutation({ mutationFn: () => api(`/v1/courses/${id}/enroll`, { method: "POST" }), onSuccess: refresh, onError: (e) => setMsg(e instanceof ApiError ? e.message : "Failed") });
  const pay = useMutation({ mutationFn: (ref: string) => api(`/v1/payments/${ref}/mock-complete`, { method: "POST" }), onSuccess: refresh });
  const cert = useMutation({ mutationFn: () => api(`/v1/courses/${id}/certificate`, { method: "POST" }), onSuccess: () => { refresh(); qc.invalidateQueries({ queryKey: ["certs"] }); }, onError: (e) => setMsg(e instanceof ApiError ? e.message : "Failed") });
  const [checkout, setCheckout] = useState<string | null>(null);
  if (q.isLoading) return <PageSkeleton />;
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const d = q.data!.data;
  const c = d.course;
  const topics: any[] = d.topics;
  const status = d.enrollment?.status;
  return (
    <>
      <PageHeader title={c.title} subtitle={c.description} actions={d.isStaff ? <Link className="btn-ghost" href={`/builder/${c.id}`}>Edit in builder</Link> : undefined} />
      {msg && <p role="alert" className="mb-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-500/10">{msg}</p>}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {topics.map((t) => (
            <section key={t.id} className="card p-5">
              <h2 className="mb-3 font-semibold">{t.position}. {t.title}</h2>
              <ul className="space-y-2">
                {d.lessons.filter((l: any) => l.topicId === t.id).map((l: any) => (
                  <li key={l.id}>
                    {l.state === "locked" && !d.isStaff ? (
                      <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-3 text-slate-400 dark:bg-ink-900" title={l.reason}>
                        <Lock size={18} aria-hidden /><span className="flex-1">{l.title}</span><Badge tone="slate">{l.reason === "NOT_ENROLLED" ? "Enroll to unlock" : "Locked"}</Badge>
                      </div>
                    ) : (
                      <Link href={`/lessons/${l.id}`} className="flex items-center gap-3 rounded-xl p-3 hover:bg-brand-50 dark:hover:bg-ink-700">
                        {l.state === "completed" ? <CheckCircle2 className="text-emerald-500" size={18} aria-label="Completed" /> : <PlayCircle className="text-brand-500" size={18} aria-label="Unlocked" />}
                        <span className="flex-1">{l.title}</span>
                        {l.isPreview && <Badge tone="blue">Preview</Badge>}<span className="text-xs text-slate-500">{l.durationMin} min</span>
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <section className="card p-5">
            <h2 className="mb-3 flex items-center gap-2 font-semibold"><ClipboardList size={18} /> Assessments</h2>
            <ul className="space-y-2">{d.assessments.map((a: any) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-100 p-3 dark:border-ink-700">
                <span className="flex-1 font-medium">{a.title}</span>
                <span className="flex items-center gap-1 text-xs text-slate-500"><Timer size={14} />{Math.round(a.timeLimitSec / 60)} min · {a.attemptsUsed}/{a.maxAttempts} attempts · pass {a.passPercent}%</span>
                {a.passed ? <Badge tone="green">Passed · {a.bestPercent}%</Badge> : a.canStart || a.hasOpenAttempt ? <Link className="btn-primary py-1" href={`/quiz/${a.id}`}>{a.hasOpenAttempt ? "Resume" : "Start"}</Link> : <Badge tone="slate"><Lock size={12} />{(a.reason ?? "").replaceAll("_", " ").toLowerCase()}</Badge>}
              </li>
            ))}</ul>
          </section>
          {d.assignments.length > 0 && <section className="card p-5">
            <h2 className="mb-3 flex items-center gap-2 font-semibold"><FileText size={18} /> Assignments</h2>
            <ul className="space-y-2">{d.assignments.map((a: any) => (
              <li key={a.id}><Link href={`/assignments/${a.id}`} className="flex items-center gap-3 rounded-xl p-3 hover:bg-brand-50 dark:hover:bg-ink-700"><span className="flex-1">{a.title}</span><Badge tone={a.passed ? "green" : a.submissionStatus === "submitted" ? "blue" : "slate"}>{a.passed ? `Graded ${Math.round(a.percent)}%` : a.submissionStatus.replace("_", " ")}</Badge></Link></li>
            ))}</ul>
          </section>}
        </div>
        <aside className="space-y-4">
          <div className="card flex flex-col items-center gap-3 p-6 text-center">
            <ProgressRing value={d.progressPercent} size={110} stroke={10} label="Course progress" />
            <div className="text-sm text-slate-500">{d.lessons.filter((l: any) => l.state === "completed").length} of {d.lessons.length} lessons</div>
            {!d.isStaff && !d.enrollment && <button className="btn-primary w-full" disabled={enroll.isPending} onClick={async () => { setMsg(null); const r: any = await enroll.mutateAsync(); setCheckout(r?.data?.checkout?.checkoutRef ?? null); }}>Enroll · {money(c.price_cents)}</button>}
            {status === "pending_payment" && (
              <div className="w-full space-y-2 rounded-xl bg-amber-50 p-3 text-left text-sm dark:bg-amber-500/10">
                <div className="flex items-center justify-between font-semibold"><span className="flex items-center gap-1"><CreditCard size={16} /> Checkout</span><MockTag /></div>
                <p>Sandbox payment of {money(c.price_cents)}. No real money moves.</p>
                <button className="btn-accent w-full" disabled={pay.isPending} onClick={async () => { const ref = checkout ?? ((await enroll.mutateAsync()) as any).data.checkout.checkoutRef; pay.mutate(ref); }}>Pay with mockpay</button>
              </div>
            )}
            {status && status !== "pending_payment" && <Badge tone="violet">Enrolled</Badge>}
          </div>
          {d.enrollment && !d.isStaff && (
            <div className="card p-5">
              <h3 className="mb-2 flex items-center gap-2 font-semibold"><Award size={18} className="text-accent-500" /> Certificate</h3>
              {d.certificate.eligible ? <button className="btn-accent w-full" disabled={cert.isPending} onClick={() => { setMsg(null); cert.mutate(); }}>{status === "completed" ? "View certificate" : "Claim certificate"}</button> : (
                <ul className="list-inside list-disc text-sm text-slate-500">{d.certificate.missing.map((m: string) => <li key={m}>{m}</li>)}</ul>
              )}
              {cert.data != null && <Link className="mt-2 block text-sm font-semibold text-brand-600" href={`/certificates/${(cert.data as any).data.serial}`}>Open printable certificate →</Link>}
            </div>
          )}
        </aside>
      </div>
    </>
  );
}
