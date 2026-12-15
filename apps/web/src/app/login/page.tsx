"use client";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useState } from "react";
import { GraduationCap } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { loginSchema, LoginInput } from "@/lib/schemas";
import { ApiError, warmUp } from "@/lib/api";
import { Spinner } from "@/components/ui";

const DEMOS = ["learner", "instructor", "author", "assessor", "admin"];

export default function LoginPage() {
  const { login } = useAuth();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const { register, handleSubmit, setValue, formState: { errors, isSubmitting } } = useForm<LoginInput>({ resolver: zodResolver(loginSchema) });
  useEffect(() => { warmUp(); }, []);
  const onSubmit = async (v: LoginInput) => {
    setErr(null);
    try { await login(v.email, v.password); router.push("/dashboard"); }
    catch (e) { setErr(e instanceof ApiError ? e.message : "Cannot reach the server. It may be waking up; try again in a few seconds."); }
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-ink-900 via-[#2e1065] to-[#1e3a8a] p-4">
      <div className="card w-full max-w-md p-8">
        <div className="mb-6 flex items-center gap-2 text-xl font-bold"><span className="rounded-xl bg-gradient-to-br from-brand-500 to-ocean-500 p-2 text-white"><GraduationCap size={20} /></span>EduSphere</div>
        <h1 className="text-2xl font-bold">Welcome back</h1>
        <p className="mb-6 text-sm text-slate-500">Sign in to continue learning.</p>
        <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
          <div><label className="label" htmlFor="email">Email</label><input id="email" className="input" type="email" autoComplete="email" aria-invalid={!!errors.email} {...register("email")} />{errors.email && <p className="mt-1 text-xs text-rose-600">{errors.email.message}</p>}</div>
          <div><label className="label" htmlFor="password">Password</label><input id="password" className="input" type="password" autoComplete="current-password" aria-invalid={!!errors.password} {...register("password")} />{errors.password && <p className="mt-1 text-xs text-rose-600">{errors.password.message}</p>}</div>
          {err && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-sm text-rose-700">{err}</p>}
          <button className="btn-primary w-full" disabled={isSubmitting}>{isSubmitting && <Spinner />} Sign in</button>
        </form>
        <div className="mt-6">
          <p className="mb-2 text-xs font-semibold uppercase text-slate-500">Demo accounts (synthetic) · password Demo@1234</p>
          <div className="flex flex-wrap gap-2">{DEMOS.map((r) => <button key={r} type="button" className="btn-ghost px-3 py-1 text-xs capitalize" onClick={() => { setValue("email", `${r}@edusphere.dev`); setValue("password", "Demo@1234"); }}>{r}</button>)}</div>
        </div>
        <p className="mt-6 text-center text-sm">New here? <Link className="font-semibold text-brand-600" href="/register">Create an account</Link></p>
      </div>
    </div>
  );
}
