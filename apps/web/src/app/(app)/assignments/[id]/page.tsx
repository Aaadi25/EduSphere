"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, Upload } from "lucide-react";
import { api, apiFetch } from "@/lib/api";
import { useAuth, isStaffRole } from "@/lib/auth";
import { submissionSchema } from "@/lib/schemas";
import { Badge, EmptyState, ErrorState, MockTag, PageHeader, PageSkeleton, Spinner } from "@/components/ui";

export default function AssignmentPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const qc = useQueryClient();
  const a = useQuery({ queryKey: ["assignment", id], queryFn: () => api<{ data: any }>(`/v1/assignments/${id}`) });
  const subs = useQuery({ queryKey: ["subs", id], queryFn: () => api<{ data: any[] }>(`/v1/assignments/${id}/submissions`) });
  const key = useRef(`sub-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const [fileKey, setFileKey] = useState<string | null>(null);
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);
  const { register, handleSubmit, reset, formState: { errors } } = useForm<z.infer<typeof submissionSchema>>({ resolver: zodResolver(submissionSchema) });
  const submit = useMutation({
    mutationFn: (v: { textAnswer: string }) => api(`/v1/assignments/${id}/submissions`, { method: "POST", headers: { "Idempotency-Key": key.current }, json: { ...v, fileKey } }),
    onSuccess: () => { key.current = `sub-${Date.now()}`; reset(); setFileKey(null); qc.invalidateQueries({ queryKey: ["subs", id] }); }
  });
  async function upload(f: File) {
    setUploadMsg("Uploading…");
    try {
      const p = await api<{ data: any }>("/v1/uploads", { method: "POST", json: { filename: f.name, contentType: f.type || "text/plain", sizeBytes: f.size } });
      const r = await fetch(p.data.uploadUrl, { method: "PUT", body: f, headers: { "content-type": f.type || "application/octet-stream" } });
      if (!r.ok) throw new Error();
      setFileKey(p.data.key); setUploadMsg(`Attached ${f.name}`);
    } catch { setUploadMsg("Upload failed: allowed PDF, TXT, PNG, JPG, ZIP up to 2 MB"); }
  }
  async function ics() {
    const r = await apiFetch(`/v1/assignments/${id}/calendar.ics`);
    const url = URL.createObjectURL(await r.blob());
    Object.assign(document.createElement("a"), { href: url, download: "assignment.ics" }).click();
  }
  if (a.isLoading) return <PageSkeleton />;
  if (a.error) return <ErrorState error={a.error} />;
  const as = a.data!.data;
  const staff = isStaffRole(user?.role);
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title={as.title} subtitle={as.due_at ? `Due ${new Date(as.due_at).toLocaleString()}` : "No due date"} actions={<div className="flex gap-2">{as.due_at && <button className="btn-ghost" onClick={ics}><CalendarPlus size={16} /> Add to calendar <MockTag /></button>}<Link href={`/courses/${as.course_id}`} className="btn-ghost">Course</Link></div>} />
      <div className="card mb-6 p-5"><p className="whitespace-pre-wrap text-sm">{as.description}</p>
        <h3 className="mt-4 text-sm font-semibold">Rubric</h3>
        <ul className="mt-1 text-sm text-slate-500">{as.rubric.map((r: any) => <li key={r.id}>• {r.criterion} ({r.max} pts)</li>)}</ul>
      </div>
      {!staff && (
        <form onSubmit={handleSubmit((v) => submit.mutate(v))} className="card mb-6 space-y-3 p-5" noValidate>
          <label className="label" htmlFor="answer">Your answer</label>
          <textarea id="answer" rows={6} className="input" aria-invalid={!!errors.textAnswer} {...register("textAnswer")} />
          {errors.textAnswer && <p className="text-xs text-rose-600">{errors.textAnswer.message}</p>}
          <label className="btn-ghost w-fit cursor-pointer"><Upload size={16} /> Attach file <MockTag /><input type="file" className="sr-only" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} /></label>
          {uploadMsg && <p className="text-xs text-slate-500">{uploadMsg}</p>}
          {submit.error && <ErrorState error={submit.error} />}
          <button className="btn-primary" disabled={submit.isPending}>{submit.isPending && <Spinner />} Submit</button>
        </form>
      )}
      <h2 className="mb-3 font-semibold">{staff ? "Submissions to grade" : "My submissions"}</h2>
      {subs.isLoading ? <PageSkeleton /> : !subs.data?.data.length ? <EmptyState title="No submissions yet" /> : (
        <div className="space-y-3">{subs.data.data.map((s) => <SubmissionCard key={s.id} s={s} rubric={as.rubric} staff={staff} onDone={() => subs.refetch()} />)}</div>
      )}
    </div>
  );
}

function SubmissionCard({ s, rubric, staff, onDone }: { s: any; rubric: any[]; staff: boolean; onDone: () => void }) {
  const [scores, setScores] = useState<Record<string, number>>({});
  const [feedback, setFeedback] = useState("");
  const [reason, setReason] = useState("");
  const grade = useMutation({ mutationFn: () => api(`/v1/submissions/${s.id}/grade`, { method: "POST", json: { scores, feedback, reason: s.revision ? reason : "initial" } }), onSuccess: onDone });
  return (
    <div className="card p-5 text-sm">
      <div className="mb-2 flex flex-wrap items-center gap-2"><span className="font-semibold">{s.learner}</span><Badge tone={s.status === "graded" ? "green" : "blue"}>{s.status}</Badge>{s.late && <Badge tone="red">late</Badge>}{s.total != null && <Badge tone="violet">{s.total}/{s.max_total} (rev {s.revision})</Badge>}<span className="text-xs text-slate-500">{new Date(s.submitted_at).toLocaleString()}</span></div>
      <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 dark:bg-ink-900">{s.text_answer}</p>
      {s.feedback && <p className="mt-2 text-slate-500">Feedback: {s.feedback}</p>}
      {staff && (
        <form className="mt-3 grid gap-2 md:grid-cols-3" onSubmit={(e) => { e.preventDefault(); grade.mutate(); }}>
          {rubric.map((r) => <label key={r.id} className="text-xs">{r.criterion} (0–{r.max})<input type="number" min={0} max={r.max} required className="input mt-1" onChange={(e) => setScores({ ...scores, [r.id]: Number(e.target.value) })} /></label>)}
          <input className="input md:col-span-2" placeholder="Feedback" value={feedback} onChange={(e) => setFeedback(e.target.value)} aria-label="Feedback" />
          {s.revision ? <input className="input" placeholder="Re-grade reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Re-grade reason" /> : null}
          <button className="btn-primary">{s.revision ? "Re-grade" : "Grade"}</button>
          {grade.error && <div className="md:col-span-3"><ErrorState error={grade.error} /></div>}
        </form>
      )}
    </div>
  );
}
