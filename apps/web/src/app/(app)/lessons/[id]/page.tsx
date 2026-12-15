"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ArrowLeft, ArrowRight } from "lucide-react";
import { api } from "@/lib/api";
import { ErrorState, MockTag, PageSkeleton, Spinner } from "@/components/ui";

export default function LessonPlayer() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const lesson = useQuery({ queryKey: ["lesson", id], queryFn: () => api<{ data: any }>(`/v1/lessons/${id}`), retry: false });
  const courseId = lesson.data?.data.course_id;
  const course = useQuery({ queryKey: ["course", courseId], queryFn: () => api<{ data: any }>(`/v1/courses/${courseId}`), enabled: !!courseId });
  const video = useQuery({ queryKey: ["playback", id], queryFn: () => api<{ data: { url: string } }>(`/v1/lessons/${id}/playback`), enabled: !!lesson.data?.data.video_asset_id, retry: false, staleTime: 5 * 60 * 1000 });
  const complete = useMutation({ mutationFn: () => api(`/v1/lessons/${id}/complete`, { method: "POST" }), onSuccess: () => { qc.invalidateQueries({ queryKey: ["course", courseId] }); qc.invalidateQueries({ queryKey: ["enrollments"] }); } });
  if (lesson.isLoading) return <PageSkeleton />;
  if (lesson.error) return <ErrorState error={lesson.error} retry={() => router.back()} />;
  const l = lesson.data!.data;
  const all: any[] = course.data?.data.lessons ?? [];
  const idx = all.findIndex((x) => x.id === id);
  const me = all[idx], next = all[idx + 1];
  return (
    <div className="mx-auto max-w-3xl">
      <Link href={`/courses/${courseId}`} className="mb-4 inline-flex items-center gap-1 text-sm text-brand-600"><ArrowLeft size={16} /> Back to course</Link>
      <h1 className="mb-4 text-2xl font-bold">{l.title}</h1>
      {l.video_asset_id && (
        <div className="card mb-6 overflow-hidden">
          {video.data ? <video controls className="aspect-video w-full bg-black" src={video.data.data.url} onError={() => video.refetch()}><track kind="captions" /></video> : video.error ? <ErrorState error={video.error} retry={() => video.refetch()} /> : <div className="aspect-video animate-pulse bg-slate-200 dark:bg-ink-700" />}
          <div className="flex items-center justify-between px-4 py-2 text-xs text-slate-500"><span>Signed playback URL (expires in 10 min)</span><MockTag /></div>
        </div>
      )}
      <article className="card prose max-w-none p-6 leading-relaxed dark:prose-invert"><p className="whitespace-pre-wrap">{l.content}</p></article>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        {me?.state === "completed" || complete.isSuccess ? <span className="flex items-center gap-2 font-semibold text-emerald-600"><CheckCircle2 /> Completed</span> : (
          <button className="btn-primary" disabled={complete.isPending || course.data?.data.isStaff} onClick={() => complete.mutate()}>{complete.isPending && <Spinner />} Mark as complete</button>
        )}
        {complete.error && <ErrorState error={complete.error} />}
        {next && <Link href={`/lessons/${next.id}`} className="btn-ghost">Next: {next.title} <ArrowRight size={16} /></Link>}
      </div>
    </div>
  );
}
