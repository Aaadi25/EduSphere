"use client";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { api } from "@/lib/api";
import { courseSchema } from "@/lib/schemas";
import { Badge, EmptyState, ErrorState, PageHeader, PageSkeleton, money } from "@/components/ui";

export default function Builder() {
  const router = useRouter();
  const mine = useQuery({ queryKey: ["mine"], queryFn: () => api<{ data: any[] }>("/v1/courses?mine=true&pageSize=50") });
  const { register, handleSubmit, formState: { errors } } = useForm<z.input<typeof courseSchema>, unknown, z.output<typeof courseSchema>>({ resolver: zodResolver(courseSchema), defaultValues: { category: "general", priceCents: 0, description: "" } });
  const create = useMutation({ mutationFn: (v: z.output<typeof courseSchema>) => api<{ data: any }>("/v1/courses", { method: "POST", json: v }), onSuccess: (r) => router.push(`/builder/${r.data.id}`) });
  return (
    <>
      <PageHeader title="Course builder" subtitle="Create and manage your courses. Every change is versioned and audited." />
      <form onSubmit={handleSubmit((v) => create.mutate(v))} className="card mb-8 grid gap-3 p-5 md:grid-cols-4" noValidate>
        <div className="md:col-span-2"><label className="label" htmlFor="title">Title</label><input id="title" className="input" {...register("title")} />{errors.title && <p className="text-xs text-rose-600">{errors.title.message}</p>}</div>
        <div><label className="label" htmlFor="category">Category</label><input id="category" className="input" {...register("category")} /></div>
        <div><label className="label" htmlFor="price">Price (paise)</label><input id="price" type="number" className="input" {...register("priceCents")} /></div>
        <div className="md:col-span-4"><label className="label" htmlFor="desc">Description</label><textarea id="desc" className="input" rows={2} {...register("description")} /></div>
        {create.error && <div className="md:col-span-4"><ErrorState error={create.error} /></div>}
        <button className="btn-primary w-fit"><Plus size={16} /> Create course</button>
      </form>
      {mine.isLoading ? <PageSkeleton /> : mine.error ? <ErrorState error={mine.error} /> : !mine.data!.data.length ? <EmptyState title="No courses yet" /> : (
        <div className="card overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-ink-900"><tr><th className="p-3">Course</th><th>Status</th><th>Version</th><th>Price</th><th>Lessons</th><th>Learners</th></tr></thead>
          <tbody>{mine.data!.data.map((c) => <tr key={c.id} className="border-t border-slate-100 dark:border-ink-700"><td className="p-3"><Link className="font-semibold text-brand-600" href={`/builder/${c.id}`}>{c.title}</Link></td><td><Badge tone={c.status === "published" ? "green" : c.status === "draft" ? "amber" : "slate"}>{c.status}</Badge></td><td>v{c.version}</td><td>{money(c.price_cents)}</td><td>{c.lesson_count}</td><td>{c.enrolled_count}</td></tr>)}</tbody></table></div>
      )}
    </>
  );
}
