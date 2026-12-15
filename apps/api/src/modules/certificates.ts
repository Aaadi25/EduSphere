import { Router } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { pool, tx } from "../db";
import { requireAuth, requireRole } from "../middleware/auth";
import { getVisibleCourse, activeEnrollment } from "../lib/access";
import { loadCourseState } from "../lib/courseState";
import { audit } from "../lib/audit";
import { forbidden, notFound } from "../lib/errors";
import { param } from "../lib/http";
import { enqueue } from "../lib/jobs";

export const certificatesRouter = Router();

/** Server-side eligibility + idempotent issuance (UNIQUE(enrollment_id) + enrollment row lock). Clients send no data. */
certificatesRouter.post("/courses/:id/certificate", requireAuth, async (req, res) => {
  const u = req.user!;
  const out = await tx(async (db) => {
    const c = await getVisibleCourse(db, param(req, "id"), u);
    const enr = await activeEnrollment(db, c.id, u.id, true);
    const existing = await db.query(`SELECT * FROM certificates WHERE enrollment_id = $1`, [enr.id]);
    if (existing.rows[0] && !existing.rows[0].revoked_at) return { cert: existing.rows[0], created: false };
    const st = await loadCourseState(db, c, u.id);
    if (!st.certificate.eligible) throw forbidden("NOT_ELIGIBLE", `Certificate requirements not met: ${st.certificate.missing.join("; ")}`);
    if (existing.rows[0]) throw forbidden("CERTIFICATE_REVOKED", "Certificate was revoked; contact an administrator");
    const { rows: [usr] } = await db.query(`SELECT name FROM users WHERE id = $1`, [u.id]);
    const scores = st.assessments.map((a) => ({ title: a.title, bestPercent: a.bestPercent }));
    const serial = `ES-${new Date().getFullYear()}-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
    const data = { learnerName: usr.name, courseTitle: c.title, courseVersion: c.version, scores, lessons: st.lessons.length };
    const ins = await db.query(`INSERT INTO certificates (enrollment_id, user_id, course_id, serial, data) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (enrollment_id) DO NOTHING RETURNING *`, [enr.id, u.id, c.id, serial, JSON.stringify(data)]);
    await db.query(`UPDATE enrollments SET status = 'completed', completed_at = now() WHERE id = $1`, [enr.id]);
    await audit(db, { tenantId: u.tenantId, actorId: u.id, action: "certificate.issue", entity: "certificate", entityId: ins.rows[0].id, after: { serial }, requestId: String(req.id) });
    return { cert: ins.rows[0], created: true };
  });
  if (out.created) await enqueue("notify", { userId: u.id, type: "certificate", title: "Certificate issued", body: `Serial ${out.cert.serial}`, dedupeKey: `cert:${out.cert.id}`, email: true });
  res.status(out.created ? 201 : 200).json({ data: out.cert });
});

certificatesRouter.get("/me/certificates", requireAuth, async (req, res) => {
  const { rows } = await pool.query(`SELECT * FROM certificates WHERE user_id = $1 ORDER BY issued_at DESC`, [req.user!.id]);
  res.json({ data: rows });
});

/** Public verification (no auth) exposes only non-sensitive fields. */
certificatesRouter.get("/certificates/verify/:serial", async (req, res) => {
  const serial = z.string().regex(/^ES-\d{4}-[A-F0-9]{10}$/).parse(req.params.serial);
  const { rows: [c] } = await pool.query(`SELECT serial, data->>'learnerName' AS learner, data->>'courseTitle' AS course, issued_at, revoked_at IS NOT NULL AS revoked FROM certificates WHERE serial = $1`, [serial]);
  if (!c) throw notFound("Certificate");
  res.json({ data: c });
});

certificatesRouter.post("/certificates/:id/revoke", requireAuth, requireRole("admin"), async (req, res) => {
  const b = z.object({ reason: z.string().min(5).max(500) }).strict().parse(req.body);
  const u = req.user!;
  const out = await tx(async (db) => {
    const { rows: [c] } = await db.query(`SELECT ct.* FROM certificates ct JOIN courses co ON co.id = ct.course_id WHERE ct.id = $1 AND co.tenant_id = $2 FOR UPDATE OF ct`, [param(req, "id"), u.tenantId]);
    if (!c) throw notFound("Certificate");
    const { rows: [x] } = await db.query(`UPDATE certificates SET revoked_at = now(), revoke_reason = $2 WHERE id = $1 RETURNING *`, [c.id, b.reason]);
    await db.query(`UPDATE enrollments SET status = 'active', completed_at = NULL WHERE id = $1`, [c.enrollment_id]);
    await audit(db, { tenantId: u.tenantId, actorId: u.id, action: "certificate.revoke", entity: "certificate", entityId: c.id, before: { revoked: false }, after: { revoked: true, reason: b.reason }, requestId: String(req.id) });
    return x;
  });
  res.json({ data: out });
});
