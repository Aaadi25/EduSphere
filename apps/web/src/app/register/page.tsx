"use client";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useState } from "react";
import { z } from "zod";
import { useAuth } from "@/lib/auth";
import { registerSchema } from "@/lib/schemas";
import { api, ApiError } from "@/lib/api";
import { Spinner } from "@/components/ui";

export default function RegisterPage() {
  const { setSession } = useAuth();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<z.infer<typeof registerSchema>>({ resolver: zodResolver(registerSchema) });
  const onSubmit = async (v: z.infer<typeof registerSchema>) => {
    setErr(null);
    try { const r = await api("/v1/auth/register", { method: "POST", json: v }); setSession(r.user, r.accessToken, r.refreshToken); router.push("/catalog"); }
    catch (e) { setErr(e instanceof ApiError ? e.message : "Server unreachable"); }
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-ink-900 via-[#2e1065] to-[#1e3a8a] p-4">
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="card w-full max-w-md space-y-4 p-8">
        <h1 className="text-2xl font-bold">Create your learner account</h1>
        {(["name", "email", "password"] as const).map((f) => (
          <div key={f}><label className="label capitalize" htmlFor={f}>{f}</label><input id={f} className="input" type={f === "password" ? "password" : f === "email" ? "email" : "text"} aria-invalid={!!errors[f]} {...register(f)} />{errors[f] && <p className="mt-1 text-xs text-rose-600">{errors[f]?.message}</p>}</div>
        ))}
        {err && <p role="alert" className="text-sm text-rose-600">{err}</p>}
        <button className="btn-primary w-full" disabled={isSubmitting}>{isSubmitting && <Spinner />} Register</button>
        <p className="text-center text-sm"><Link className="text-brand-600" href="/login">Back to sign in</Link></p>
      </form>
    </div>
  );
}
