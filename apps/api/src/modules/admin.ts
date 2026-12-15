import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { pool } from "../db";
import { requireAuth, requireRole } from "../middleware/auth";
import { pageQuery, paged, param } from "../lib/http";
import { retryFailedJobs } from "../lib/jobs";
import { audit } from "../lib/audit";
import { notFound } from "../lib/errors";

export const adminRouter = Router();
adminRouter.use(requireAuth, requireRole("admin"));

adminRouter.get("/report", async (req, res) => {
  const { rows } = await pool.query(
    `SELECT c.id, c.title, c.status,
            count(DISTINCT e.id) FILTER (WHERE e.status IN ('active','completed'))::int AS enrolled,
            count(DISTINCT e.id) FILTER (WHERE e.status = 'completed')::int AS completed,
            count(DISTINCT ct.id) FILTER (WHERE ct.revoked_at IS NULL)::int AS certificates,
            round(avg(CASE WHEN t.max_score > 0 THEN t.score / t.max_score * 100 END), 1)::float AS avg_quiz_percent
       FROM courses c LEFT JOIN enrollments e ON e.course_id = c.id LEFT JOIN certificates ct ON ct.course_id = c.id
       LEFT JOIN assessments a ON a.course_id = c.id LEFT JOIN attempts t ON t.assessment_id = a.id AND t.status = 'graded'
      WHERE c.tenant_id = $1 AND c.deleted_at IS NULL GROUP BY c.id ORDER BY c.created_at`, [req.user!.tenantId]);
  const totals = await pool.query(`SELECT (SELECT count(*)::int FROM users WHERE tenant_id = $1) AS users, (SELECT count(*)::int FROM failed_jobs WHERE resolved_at IS NULL) AS failed_jobs`, [req.user!.tenantId]);
  res.json({ data: { courses: rows, totals: totals.rows[0] } });
});

adminRouter.get("/users", async (req, res) => {
  const q = pageQuery.parse(req.query);
  const t = await pool.query(`SELECT count(*)::int AS n FROM users WHERE tenant_id = $1`, [req.user!.tenantId]);
  const { rows } = await pool.query(`SELECT id, email, name, role, created_at FROM users WHERE tenant_id = $1 ORDER BY created_at LIMIT $2 OFFSET $3`, [req.user!.tenantId, q.pageSize, (q.page - 1) * q.pageSize]);
  res.json(paged(rows, t.rows[0].n, q.page, q.pageSize));
});

adminRouter.post("/users", async (req, res) => {
  const b = z.object({ email: z.string().email().transform((s) => s.toLowerCase()), name: z.string().min(2).max(100), password: z.string().min(8).max(100), role: z.enum(["learner", "instructor", "author", "assessor", "admin"]) }).strict().parse(req.body);
  const { rows: [u] } = await pool.query(`INSERT INTO users (tenant_id, email, name, password_hash, role) VALUES ($1,$2,$3,$4,$5) RETURNING id, email, name, role`, [req.user!.tenantId, b.email, b.name, await bcrypt.hash(b.password, 10), b.role]);
  await audit(pool, { tenantId: req.user!.tenantId, actorId: req.user!.id, action: "user.create", entity: "user", entityId: u.id, after: u, requestId: String(req.id) });
  res.status(201).json({ data: u });
});

adminRouter.get("/audit", async (req, res) => {
  const q = pageQuery.extend({ entity: z.string().max(40).optional() }).parse(req.query);
  const { rows } = await pool.query(`SELECT a.*, u.name AS actor FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id WHERE (a.tenant_id = $1 OR a.tenant_id IS NULL) AND ($2::text IS NULL OR a.entity = $2) ORDER BY a.id DESC LIMIT $3 OFFSET $4`, [req.user!.tenantId, q.entity ?? null, q.pageSize, (q.page - 1) * q.pageSize]);
  res.json({ data: rows });
});

adminRouter.get("/failed-jobs", async (_req, res) => {
  const { rows } = await pool.query(`SELECT * FROM failed_jobs ORDER BY id DESC LIMIT 100`);
  res.json({ data: rows });
});
adminRouter.post("/failed-jobs/retry", async (_req, res) => res.json({ data: await retryFailedJobs() }));

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);
notificationsRouter.get("/me/notifications", async (req, res) => {
  const { rows } = await pool.query(`SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`, [req.user!.id]);
  res.json({ data: rows, unread: rows.filter((r) => !r.read_at).length });
});
notificationsRouter.post("/notifications/:id/read", async (req, res) => {
  const r = await pool.query(`UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND user_id = $2 RETURNING id`, [param(req, "id"), req.user!.id]);
  if (!r.rowCount) throw notFound("Notification");
  res.status(204).end();
});
