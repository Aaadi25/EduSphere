"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, XCircle } from "lucide-react";
import { api } from "@/lib/api";
import { Badge, ErrorState, PageHeader, PageSkeleton, Spinner } from "@/components/ui";
import { Timer } from "@/components/Timer";

export default function QuizPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const info = useQuery({ queryKey: ["assessment", id], queryFn: () => api<{ data: any }>(`/v1/assessments/${id}`) });
  const [attempt, setAttempt] = useState<any>(null);
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const submitKey = useRef(typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now()));
  const start = useMutation({ mutationFn: () => api<{ data: any }>(`/v1/assessments/${id}/attempts`, { method: "POST" }), onSuccess: (r) => { setAttempt(r.data); setAnswers({}); } });
  const submit = useMutation({
    mutationFn: () => api<{ data: any }>(`/v1/attempts/${attempt.id}/submit`, { method: "POST", json: { answers, submitKey: submitKey.current } }),
    onSettled: () => { qc.invalidateQueries({ queryKey: ["assessment", id] }); qc.invalidateQueries({ queryKey: ["course"] }); }
  });
  const onExpire = useCallback(() => { if (!submit.isPending && !submit.data) submit.mutate(); }, [submit]);
  if (info.isLoading) return <PageSkeleton />;
  if (info.error) return <ErrorState error={info.error} />;
  const a = info.data!.data, e = a.eligibility;
  const toggle = (qid: string, oid: string, multi: boolean) => setAnswers((s) => {
    if (!multi) return { ...s, [qid]: oid };
    const cur = new Set((s[qid] as string[]) ?? []);
    if (cur.has(oid)) cur.delete(oid); else cur.add(oid);
    return { ...s, [qid]: [...cur] };
  });
  const result = submit.data?.data;
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={a.title} subtitle={`${a.questionCount} questions · pass ${a.pass_percent}% · ${e.attemptsUsed}/${a.max_attempts} attempts used`} actions={attempt && !result ? <Timer deadline={attempt.deadlineAt} onExpire={onExpire} /> : <Link href={`/courses/${a.course_id}`} className="btn-ghost">Back to course</Link>} />
      {!attempt && !result && (
        <div className="card space-y-3 p-6">
          <p className="text-sm text-slate-500">The timer starts when you begin. The server records the deadline; answers sent after it are not accepted.</p>
          {e.canStart || e.hasOpenAttempt ? <button className="btn-primary" disabled={start.isPending} onClick={() => start.mutate()}>{start.isPending && <Spinner />}{e.hasOpenAttempt ? "Resume attempt" : `Start attempt ${e.attemptsUsed + 1}`}</button> : <Badge tone="slate">{(e.reason ?? "").replaceAll("_", " ")}</Badge>}
          {start.error && <ErrorState error={start.error} />}
        </div>
      )}
      {attempt && !result && (
        <form onSubmit={(ev) => { ev.preventDefault(); submit.mutate(); }} className="space-y-4">
          {attempt.questions.map((q: any, i: number) => (
            <fieldset key={q.id} className="card p-5">
              <legend className="mb-3 font-semibold">{i + 1}. {q.prompt} {q.type === "multi" && <span className="text-xs font-normal text-slate-500">(select all that apply)</span>}</legend>
              <div className="space-y-2">{q.options.map((o: any) => {
                const checked = q.type === "multi" ? ((answers[q.id] as string[]) ?? []).includes(o.id) : answers[q.id] === o.id;
                return <label key={o.id} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 ${checked ? "border-brand-500 bg-brand-50 dark:bg-brand-500/10" : "border-slate-200 dark:border-ink-700"}`}>
                  <input type={q.type === "multi" ? "checkbox" : "radio"} name={q.id} checked={checked} onChange={() => toggle(q.id, o.id, q.type === "multi")} className="accent-brand-500" />{o.text}
                </label>;
              })}</div>
            </fieldset>
          ))}
          {submit.error && <ErrorState error={submit.error} />}
          <button className="btn-primary" disabled={submit.isPending}>{submit.isPending && <Spinner />} Submit answers</button>
        </form>
      )}
      {result && (
        <div className="card p-6 text-center">
          {result.passed ? <CheckCircle2 className="mx-auto text-emerald-500" size={48} /> : <XCircle className="mx-auto text-rose-500" size={48} />}
          <h2 className="mt-2 text-xl font-bold">{result.passed ? "Passed!" : "Not passed yet"}</h2>
          <p className="text-3xl font-bold">{result.score} / {result.maxScore}</p>
          <p className="text-sm text-slate-500">Graded by the server. Attempt {result.attemptNo}.</p>
          <Link href={`/courses/${a.course_id}`} className="btn-primary mt-4">Back to course</Link>
        </div>
      )}
    </div>
  );
}
