"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { History, Plus, Rocket, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { Badge, ErrorState, PageHeader, PageSkeleton } from "@/components/ui";

type Q = { id: string; type: "single" | "multi"; prompt: string; options: { id: string; text: string }[]; correct: string[]; points: number };
const blankQ = (n: number): Q => ({ id: `q${n}`, type: "single", prompt: "", options: [{ id: "a", text: "" }, { id: "b", text: "" }], correct: ["a"], points: 1 });

export default function CourseEditor() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const course = useQuery({ queryKey: ["course", id], queryFn: () => api<{ data: any }>(`/v1/courses/${id}`) });
  const history = useQuery({ queryKey: ["history", id], queryFn: () => api<{ data: any[] }>(`/v1/courses/${id}/history`) });
  const done = () => { qc.invalidateQueries({ queryKey: ["course", id] }); qc.invalidateQueries({ queryKey: ["history", id] }); };
  const [topic, setTopic] = useState("");
  const [lesson, setLesson] = useState({ topicId: "", title: "", content: "" });
  const [quiz, setQuiz] = useState<{ title: string; questions: Q[] }>({ title: "", questions: [blankQ(1)] });
  const addTopic = useMutation({ mutationFn: () => api(`/v1/courses/${id}/topics`, { method: "POST", json: { title: topic } }), onSuccess: () => { setTopic(""); done(); } });
  const addLesson = useMutation({ mutationFn: () => api(`/v1/courses/${id}/lessons`, { method: "POST", json: lesson }), onSuccess: () => { setLesson({ ...lesson, title: "", content: "" }); done(); } });
  const addQuiz = useMutation({ mutationFn: () => api(`/v1/courses/${id}/assessments`, { method: "POST", json: quiz }), onSuccess: () => { setQuiz({ title: "", questions: [blankQ(1)] }); done(); } });
  const publish = useMutation({ mutationFn: (status: string) => api(`/v1/courses/${id}/publish`, { method: "POST", json: { status } }), onSuccess: done });
  if (course.isLoading) return <PageSkeleton />;
  if (course.error) return <ErrorState error={course.error} />;
  const d = course.data!.data, c = d.course;
  const setQ = (i: number, patch: Partial<Q>) => setQuiz({ ...quiz, questions: quiz.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) });
  return (
    <>
      <PageHeader title={c.title} subtitle={`Version ${c.version} · ${d.lessons.length} lessons`} actions={
        <div className="flex gap-2"><Badge tone={c.status === "published" ? "green" : "amber"}>{c.status}</Badge>
          <Link className="btn-ghost" href={`/analytics/${id}`}>Analytics</Link>
          {c.status !== "published" ? <button className="btn-primary" onClick={() => publish.mutate("published")}><Rocket size={16} /> Publish</button> : <button className="btn-ghost" onClick={() => publish.mutate("draft")}>Unpublish</button>}
        </div>} />
      {publish.error && <ErrorState error={publish.error} />}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card space-y-3 p-5">
          <h2 className="font-semibold">Structure</h2>
          {d.topics.map((t: any) => <div key={t.id}><div className="font-medium">{t.position}. {t.title}</div><ul className="ml-4 list-disc text-sm text-slate-500">{d.lessons.filter((l: any) => l.topicId === t.id).map((l: any) => <li key={l.id}><Link href={`/lessons/${l.id}`}>{l.title}</Link></li>)}</ul></div>)}
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); addTopic.mutate(); }}><input className="input" aria-label="New topic title" placeholder="New topic title" value={topic} onChange={(e) => setTopic(e.target.value)} /><button className="btn-ghost"><Plus size={16} /> Topic</button></form>
          {addTopic.error && <ErrorState error={addTopic.error} />}
          <form className="space-y-2 border-t border-slate-100 pt-3 dark:border-ink-700" onSubmit={(e) => { e.preventDefault(); addLesson.mutate(); }}>
            <h3 className="text-sm font-semibold">Add lesson</h3>
            <select className="input" aria-label="Topic" value={lesson.topicId} onChange={(e) => setLesson({ ...lesson, topicId: e.target.value })} required><option value="">Choose topic…</option>{d.topics.map((t: any) => <option key={t.id} value={t.id}>{t.title}</option>)}</select>
            <input className="input" aria-label="Lesson title" placeholder="Lesson title" value={lesson.title} onChange={(e) => setLesson({ ...lesson, title: e.target.value })} required />
            <textarea className="input" aria-label="Lesson content" rows={3} placeholder="Lesson content" value={lesson.content} onChange={(e) => setLesson({ ...lesson, content: e.target.value })} />
            <button className="btn-primary"><Plus size={16} /> Add lesson</button>
            {addLesson.error && <ErrorState error={addLesson.error} />}
          </form>
        </section>
        <section className="card space-y-3 p-5">
          <h2 className="font-semibold">New quiz</h2>
          <input className="input" aria-label="Quiz title" placeholder="Quiz title" value={quiz.title} onChange={(e) => setQuiz({ ...quiz, title: e.target.value })} />
          {quiz.questions.map((q, i) => (
            <div key={i} className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-ink-700">
              <div className="flex gap-2"><input className="input" aria-label={`Question ${i + 1}`} placeholder={`Question ${i + 1}`} value={q.prompt} onChange={(e) => setQ(i, { prompt: e.target.value })} />
                <select className="input w-32" aria-label="Type" value={q.type} onChange={(e) => setQ(i, { type: e.target.value as Q["type"], correct: [q.correct[0]] })}><option value="single">Single</option><option value="multi">Multi</option></select>
                <button type="button" aria-label="Remove question" onClick={() => setQuiz({ ...quiz, questions: quiz.questions.filter((_, j) => j !== i) })}><Trash2 size={16} /></button></div>
              {q.options.map((o, k) => <label key={o.id} className="flex items-center gap-2 text-sm">
                <input type={q.type === "multi" ? "checkbox" : "radio"} name={`c${i}`} checked={q.correct.includes(o.id)} onChange={(e) => setQ(i, { correct: q.type === "multi" ? (e.target.checked ? [...q.correct, o.id] : q.correct.filter((x) => x !== o.id)) : [o.id] })} aria-label={`Mark option ${o.id} correct`} />
                <input className="input" placeholder={`Option ${o.id.toUpperCase()}`} value={o.text} onChange={(e) => setQ(i, { options: q.options.map((x, m) => (m === k ? { ...x, text: e.target.value } : x)) })} /></label>)}
              {q.options.length < 4 && <button type="button" className="text-xs text-brand-600" onClick={() => setQ(i, { options: [...q.options, { id: "abcd"[q.options.length], text: "" }] })}>+ option</button>}
            </div>
          ))}
          <div className="flex gap-2"><button type="button" className="btn-ghost" onClick={() => setQuiz({ ...quiz, questions: [...quiz.questions, blankQ(quiz.questions.length + 1)] })}><Plus size={16} /> Question</button>
            <button className="btn-primary" onClick={() => addQuiz.mutate()} disabled={addQuiz.isPending}>Save quiz (v1)</button></div>
          {addQuiz.error && <ErrorState error={addQuiz.error} />}
          {addQuiz.isSuccess && <p className="text-sm text-emerald-600">Quiz saved as version 1.</p>}
        </section>
      </div>
      <section className="card mt-6 p-5">
        <h2 className="mb-3 flex items-center gap-2 font-semibold"><History size={18} /> Change history</h2>
        <ul className="space-y-1 text-sm">{history.data?.data.map((h) => <li key={h.id} className="flex gap-3"><span className="w-40 text-xs text-slate-500">{new Date(h.created_at).toLocaleString()}</span><Badge tone="violet">{h.action}</Badge><span>{h.actor}</span></li>)}</ul>
      </section>
    </>
  );
}
