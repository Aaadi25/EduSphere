"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BarChart3, Bell, BookOpen, Award, GraduationCap, LayoutDashboard, LogOut, Moon, PenTool, Shield, Sun, Menu } from "lucide-react";
import clsx from "clsx";
import { useAuth } from "@/lib/auth";
import { api, onWaking, warmUp } from "@/lib/api";
import { Assistant } from "./Assistant";

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, roles: "all" },
  { href: "/catalog", label: "Catalog", icon: BookOpen, roles: "all" },
  { href: "/certificates", label: "Certificates", icon: Award, roles: ["learner"] },
  { href: "/builder", label: "Course builder", icon: PenTool, roles: ["author", "instructor", "admin"] },
  { href: "/grading", label: "Grading & analytics", icon: BarChart3, roles: ["instructor", "assessor", "admin"] },
  { href: "/admin", label: "Admin", icon: Shield, roles: ["admin"] }
];

export function Shell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const [dark, setDark] = useState(false);
  const [waking, setW] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => { warmUp(); return onWaking(setW); }, []);
  useEffect(() => { setDark(localStorage.getItem("es_theme") === "dark"); }, []);
  useEffect(() => { document.documentElement.classList.toggle("dark", dark); localStorage.setItem("es_theme", dark ? "dark" : "light"); }, [dark]);
  useEffect(() => { if (!loading && !user) router.replace("/login"); }, [loading, user, router]);
  const notes = useQuery({ queryKey: ["notifications"], queryFn: () => api<{ data: any[]; unread: number }>("/v1/me/notifications"), enabled: !!user, refetchInterval: 60000 });
  if (!user) return <div className="p-10 text-center text-sm text-slate-500">Loading…</div>;
  const nav = NAV.filter((n) => n.roles === "all" || (n.roles as string[]).includes(user.role));
  return (
    <div className="flex min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:p-2">Skip to content</a>
      <aside className={clsx("no-print fixed inset-y-0 left-0 z-40 w-64 bg-gradient-to-b from-ink-900 via-ink-800 to-[#1e1b4b] p-4 text-slate-200 transition-transform md:static md:translate-x-0", open ? "translate-x-0" : "-translate-x-full")}>
        <div className="mb-8 flex items-center gap-2 px-2 text-lg font-bold text-white"><span className="rounded-xl bg-gradient-to-br from-brand-500 to-ocean-500 p-2"><GraduationCap size={18} /></span>EduSphere</div>
        <nav aria-label="Main" className="space-y-1">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} onClick={() => setOpen(false)} className={clsx("flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium hover:bg-white/10", path.startsWith(n.href) && "bg-white/15 text-white")} aria-current={path.startsWith(n.href) ? "page" : undefined}>
              <n.icon size={18} aria-hidden />{n.label}
            </Link>
          ))}
        </nav>
        <div className="absolute bottom-4 left-4 right-4 rounded-xl bg-white/5 p-3 text-xs">
          <div className="font-semibold text-white">{user.name}</div>
          <div className="capitalize text-slate-400">{user.role}</div>
          <button className="mt-2 flex items-center gap-1 text-slate-300 hover:text-white" onClick={async () => { await logout(); router.push("/login"); }}><LogOut size={14} /> Sign out</button>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white/80 px-4 py-3 backdrop-blur dark:border-ink-700 dark:bg-ink-900/80">
          <button className="md:hidden" aria-label="Open menu" onClick={() => setOpen(!open)}><Menu /></button>
          <div className="text-sm text-slate-500">Orion Academy · synthetic demo data</div>
          <div className="flex items-center gap-3">
            <button aria-label="Toggle dark mode" className="rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-ink-700" onClick={() => setDark(!dark)}>{dark ? <Sun size={18} /> : <Moon size={18} />}</button>
            <Link href="/dashboard#notifications" aria-label={`Notifications, ${notes.data?.unread ?? 0} unread`} className="relative rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-ink-700">
              <Bell size={18} />{!!notes.data?.unread && <span className="absolute -right-0.5 -top-0.5 rounded-full bg-accent-500 px-1.5 text-[10px] font-bold text-ink-900">{notes.data.unread}</span>}
            </Link>
          </div>
        </header>
        {waking && <div role="status" className="no-print bg-amber-100 px-4 py-2 text-center text-sm text-amber-900">Waking up the server (free hosting sleeps when idle). This can take up to a minute…</div>}
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 p-4 md:p-8">{children}</main>
      </div>
      <Assistant />
    </div>
  );
}
