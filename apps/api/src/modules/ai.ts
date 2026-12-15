import { logger } from "../lib/logger";
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { pool } from "../db";
import { config } from "../config";
import { requireAuth, requireInternal, AuthUser } from "../middleware/auth";
import { getCourse, assertStaff } from "../lib/access";
import { AppError } from "../lib/errors";
import { param, uuid } from "../lib/http";
import { pyCall } from "../lib/pyClient";
import { enqueue } from "../lib/jobs";
import { audit } from "../lib/audit";
import { inc } from "../lib/metrics";

export const aiRouter = Router();

/** Authorization context forwarded to the AI service: retrieval is filtered by exactly these ids. */
export async function userContext(u: AuthUser) {
  const enrolled = await pool.query(`SELECT course_id FROM enrollments WHERE user_id = $1 AND status IN ('active','completed')`, [u.id]);
  const staff = u.role === "learner" ? { rows: [] as any[] } : u.role === "admin"
    ? await pool.query(`SELECT id AS course_id FROM courses WHERE tenant_id = $1 AND deleted_at IS NULL`, [u.tenantId])
    : await pool.query(`SELECT id AS course_id FROM courses WHERE owner_id = $1 AND deleted_at IS NULL UNION SELECT course_id FROM course_staff WHERE user_id = $1`, [u.id]);
  return { user_id: u.id, tenant_id: u.tenantId, role: u.role, course_ids: enrolled.rows.map((r) => r.course_id), staff_course_ids: staff.rows.map((r) => r.course_id) };
}

const aiLimiter = rateLimit({ windowMs: 60_000, limit: config.NODE_ENV === "test" ? 1000 : 20, keyGenerator: (req) => (req as any).user?.id ?? "anon", standardHeaders: true, legacyHeaders: false, validate: false });
const ensureEnabled = () => { if (!config.AI_ENABLED) throw new AppError(503, "AI_DISABLED", "AI assistant is turned off. All course features still work normally."); };

/** Streaming assistant (SSE passthrough). Client abort cancels the upstream request. */
aiRouter.post("/ask", requireAuth, aiLimiter, async (req, res) => {
  ensureEnabled();
  const b = z.object({ question: z.string().trim().min(3).max(1000), courseId: uuid.optional(), history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(2000) })).max(10).default([]) }).strict().parse(req.body);
  const ctx = await userContext(req.user!);
  const ctl = new AbortController();
  res.on("close", () => ctl.abort());
  let upstream: Response;
  try {
    upstream = await fetch(`${config.PY_SERVICE_URL}/ai/ask/stream`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-internal-token": config.INTERNAL_TOKEN, "x-request-id": String(req.id), "x-user-context": Buffer.from(JSON.stringify(ctx)).toString("base64") },
      body: JSON.stringify({ question: b.question, course_id: b.courseId ?? null, history: b.history }),
      signal: AbortSignal.any([ctl.signal, AbortSignal.timeout(30000)])
    });
  } catch (e: any) {
    inc("ai_unavailable_total");
    logger.warn({ requestId: String(req.id), pyUrl: config.PY_SERVICE_URL, err: e?.cause?.code ?? e?.name ?? e?.message }, "ai ask: python service unreachable");
    throw new AppError(503, "AI_UNAVAILABLE", "Assistant is temporarily unavailable. You can keep learning normally.");
  }
  if (!upstream.ok || !upstream.body) {
    inc("ai_unavailable_total");
    logger.warn({ requestId: String(req.id), pyStatus: upstream.status }, upstream.status === 401 || upstream.status === 403 ? "ai ask: INTERNAL_TOKEN mismatch between api and py" : "ai ask: python service error");
    throw new AppError(upstream.status === 429 ? 429 : 503, upstream.status === 429 ? "AI_RATE_LIMITED" : "AI_UNAVAILABLE", "Assistant is temporarily unavailable. You can keep learning normally.");
  }
  res.setHeader("content-type", "text/event-stream");
  res.setHeader("cache-control", "no-cache");
  const reader = upstream.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(value);
    }
  } catch { /* aborted by client */ }
  res.end();
});

aiRouter.post("/feedback", requireAuth, async (req, res) => {
  const b = z.object({ aiRequestId: uuid, rating: z.union([z.literal(1), z.literal(-1)]), correction: z.string().max(2000).optional() }).strict().parse(req.body);
  const r = await pool.query(`INSERT INTO ai_feedback (ai_request_id, user_id, rating, correction) SELECT id, $2, $3, $4 FROM ai_requests WHERE id = $1 AND user_id = $2 RETURNING id`, [b.aiRequestId, req.user!.id, b.rating, b.correction ?? null]);
  if (!r.rowCount) throw new AppError(404, "NOT_FOUND", "AI request not found");
  res.status(201).json({ data: { id: r.rows[0].id } });
});

// ---------- Agent workflow (instructor-only, human approval before sending) ----------
aiRouter.post("/agent/runs", requireAuth, aiLimiter, async (req, res) => {
  ensureEnabled();
  const b = z.object({ courseId: uuid }).strict().parse(req.body);
  const c = await getCourse(pool, b.courseId, req.user!);
  await assertStaff(pool, c, req.user!, ["instructor"]);
  const out = await pyCall("/agent/runs", { workflow: "at_risk_outreach", course_id: c.id }, { requestId: String(req.id), retries: 0, context: await userContext(req.user!) });
  res.status(201).json({ data: out });
});
aiRouter.get("/agent/runs/:id", requireAuth, async (req, res) => {
  ensureEnabled();
  const r = await fetch(`${config.PY_SERVICE_URL}/agent/runs/${param(req, "id")}`, { headers: { "x-internal-token": config.INTERNAL_TOKEN, "x-user-context": Buffer.from(JSON.stringify(await userContext(req.user!))).toString("base64") } }).catch(() => null);
  if (!r) throw new AppError(503, "AI_UNAVAILABLE", "Agent service unavailable");
  res.status(r.status).json(await r.json());
});
aiRouter.post("/agent/runs/:id/decision", requireAuth, async (req, res) => {
  ensureEnabled();
  const b = z.object({ approve: z.boolean(), note: z.string().max(500).optional() }).strict().parse(req.body);
  const out = await pyCall(`/agent/runs/${param(req, "id")}/decision`, { approve: b.approve, note: b.note ?? null }, { requestId: String(req.id), retries: 0, context: await userContext(req.user!) });
  await audit(pool, { tenantId: req.user!.tenantId, actorId: req.user!.id, action: b.approve ? "agent.approved" : "agent.rejected", entity: "agent_run", entityId: param(req, "id"), after: { note: b.note }, requestId: String(req.id) });
  res.json({ data: out });
});

// ---------- Analytics (Express owns data; FastAPI computes transparent rules) ----------
export async function courseDataset(courseId: string) {
  const { rows } = await pool.query(
    `SELECT u.id AS learner_id, u.name, e.enrolled_at, e.status,
            (SELECT count(*)::int FROM lessons WHERE course_id = $1) AS total_lessons,
            (SELECT count(*)::int FROM lesson_progress lp WHERE lp.enrollment_id = e.id) AS completed_lessons,
            (SELECT max(lp.completed_at) FROM lesson_progress lp WHERE lp.enrollment_id = e.id) AS last_activity,
            (SELECT COALESCE(json_agg(json_build_object('percent', CASE WHEN t.max_score > 0 THEN round(t.score/t.max_score*100,2) ELSE 0 END, 'passed', t.passed)), '[]')
               FROM attempts t JOIN assessments a ON a.id = t.assessment_id WHERE a.course_id = $1 AND t.user_id = u.id AND t.status IN ('graded','expired')) AS attempts,
            (SELECT count(*)::int FROM assignments a WHERE a.course_id = $1 AND a.due_at < now() AND NOT EXISTS (SELECT 1 FROM submissions s WHERE s.assignment_id = a.id AND s.user_id = u.id)) AS missed_assignments
       FROM enrollments e JOIN users u ON u.id = e.user_id WHERE e.course_id = $1 AND e.status IN ('active','completed')`, [courseId]);
  return rows.map((r) => ({ ...r, attempts: r.attempts.map((a: any) => ({ percent: Number(a.percent), passed: !!a.passed })) }));
}

aiRouter.get("/analytics/courses/:id", requireAuth, async (req, res) => {
  const c = await getCourse(pool, param(req, "id"), req.user!);
  await assertStaff(pool, c, req.user!, ["instructor", "assessor"]);
  const learners = await courseDataset(c.id);
  try {
    const out = await pyCall("/analytics/course", { course_id: c.id, learners, as_of: new Date().toISOString() }, { requestId: String(req.id) });
    res.json({ data: out });
  } catch {
    throw new AppError(503, "ANALYTICS_UNAVAILABLE", "Analytics service unavailable");
  }
});

// ---------- Internal tool endpoints for the agent (allow-listed, internal token only) ----------
export const internalRouter = Router();
internalRouter.use(requireInternal);
internalRouter.post("/course-dataset", async (req, res) => {
  const b = z.object({ courseId: uuid, tenantId: uuid }).strict().parse(req.body);
  const ok = await pool.query(`SELECT 1 FROM courses WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL`, [b.courseId, b.tenantId]);
  if (!ok.rowCount) throw new AppError(404, "NOT_FOUND", "Course not found");
  res.json({ data: await courseDataset(b.courseId) });
});
internalRouter.post("/notifications", async (req, res) => {
  const b = z.object({ courseId: uuid, tenantId: uuid, userId: uuid, title: z.string().min(3).max(200), body: z.string().min(3).max(2000), idempotencyKey: z.string().min(8).max(120), approvedBy: uuid }).strict().parse(req.body);
  const ok = await pool.query(`SELECT 1 FROM enrollments e JOIN courses c ON c.id = e.course_id WHERE e.course_id = $1 AND e.user_id = $2 AND c.tenant_id = $3`, [b.courseId, b.userId, b.tenantId]);
  if (!ok.rowCount) throw new AppError(403, "NOT_ENROLLED", "Recipient is not enrolled in this course");
  await enqueue("notify", { userId: b.userId, type: "outreach", title: b.title, body: b.body, dedupeKey: `agent:${b.idempotencyKey}`, email: true });
  await audit(pool, { tenantId: b.tenantId, actorId: b.approvedBy, action: "agent.notification_sent", entity: "notification", entityId: b.idempotencyKey, after: { userId: b.userId, title: b.title } });
  res.json({ data: { sent: true, idempotencyKey: b.idempotencyKey } });
});
