import { Router, raw } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { pool, tx } from "../db";
import { config } from "../config";
import { requireAuth, requireRole } from "../middleware/auth";
import { getVisibleCourse } from "../lib/access";
import { audit } from "../lib/audit";
import { AppError, forbidden, notFound } from "../lib/errors";
import { param } from "../lib/http";
import { enqueue } from "../lib/jobs";
import { inc } from "../lib/metrics";

export const enrollRouter = Router();

/** Enrollment: idempotent (UNIQUE(course_id,user_id) + ON CONFLICT), prerequisite courses checked server-side. */
enrollRouter.post("/courses/:id/enroll", requireAuth, requireRole("learner"), async (req, res) => {
  const u = req.user!;
  const out = await tx(async (db) => {
    const c = await getVisibleCourse(db, param(req, "id"), u);
    if (c.status !== "published") throw forbidden("COURSE_NOT_PUBLISHED", "Course is not open for enrollment");
    const missing = await db.query(
      `SELECT p.prereq_course_id FROM course_prerequisites p WHERE p.course_id = $1
         AND NOT EXISTS (SELECT 1 FROM certificates ct WHERE ct.course_id = p.prereq_course_id AND ct.user_id = $2 AND ct.revoked_at IS NULL)`, [c.id, u.id]);
    if (missing.rowCount) throw forbidden("PREREQUISITE_COURSE", "Complete the prerequisite course(s) first");
    const status = c.price_cents > 0 ? "pending_payment" : "active";
    const ins = await db.query(`INSERT INTO enrollments (course_id, user_id, status) VALUES ($1,$2,$3) ON CONFLICT (course_id, user_id) DO NOTHING RETURNING *`, [c.id, u.id, status]);
    const created = !!ins.rowCount;
    const { rows: [enr] } = await db.query(`SELECT * FROM enrollments WHERE course_id = $1 AND user_id = $2`, [c.id, u.id]);
    let checkout = null;
    if (enr.status === "pending_payment") {
      const ref = `mockpay_cs_${crypto.randomBytes(8).toString("hex")}`;
      await db.query(`INSERT INTO payments (enrollment_id, checkout_ref, amount_cents) VALUES ($1,$2,$3) ON CONFLICT (enrollment_id) DO NOTHING`, [enr.id, ref, c.price_cents]);
      const { rows: [p] } = await db.query(`SELECT * FROM payments WHERE enrollment_id = $1`, [enr.id]);
      checkout = { provider: "mockpay (MOCK)", checkoutRef: p.checkout_ref, amountCents: p.amount_cents, status: p.status };
    }
    if (created) await audit(db, { tenantId: u.tenantId, actorId: u.id, action: "enrollment.create", entity: "enrollment", entityId: enr.id, after: enr, requestId: String(req.id) });
    return { enr, created, checkout, course: c };
  });
  if (out.created && out.enr.status === "active") await enqueue("notify", { userId: u.id, type: "enrolled", title: `Enrolled: ${out.course.title}`, body: "Welcome! Your first lesson is unlocked.", dedupeKey: `enrolled:${out.enr.id}`, email: true });
  res.status(out.created ? 201 : 200).json({ data: { enrollment: out.enr, checkout: out.checkout } });
});

enrollRouter.get("/me/enrollments", requireAuth, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT e.id, e.status, e.enrolled_at, e.completed_at, c.id AS course_id, c.title, c.category,
            (SELECT count(*)::int FROM lessons l WHERE l.course_id = c.id) AS total_lessons,
            (SELECT count(*)::int FROM lesson_progress lp WHERE lp.enrollment_id = e.id) AS done_lessons
       FROM enrollments e JOIN courses c ON c.id = e.course_id
      WHERE e.user_id = $1 AND c.deleted_at IS NULL ORDER BY e.enrolled_at DESC`, [req.user!.id]);
  res.json({ data: rows.map((r) => ({ ...r, progressPercent: r.total_lessons ? Math.round((r.done_lessons / r.total_lessons) * 100) : 0 })) });
});

// ---------- MOCK payment provider (mockpay). Signed webhooks, dedupe, idempotent activation ----------
export function signWebhook(body: string, ts = Math.floor(Date.now() / 1000)) {
  const sig = crypto.createHmac("sha256", config.PAYMENT_WEBHOOK_SECRET).update(`${ts}.${body}`).digest("hex");
  return `t=${ts},v1=${sig}`;
}
function verifyWebhook(body: string, header: string | undefined) {
  const m = /^t=(\d+),v1=([a-f0-9]{64})$/.exec(header ?? "");
  if (!m) return false;
  if (Math.abs(Date.now() / 1000 - Number(m[1])) > 300) return false;
  const expected = crypto.createHmac("sha256", config.PAYMENT_WEBHOOK_SECRET).update(`${m[1]}.${body}`).digest("hex");
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(m[2]));
}

const eventSchema = z.object({ id: z.string().min(3).max(100), type: z.enum(["payment.succeeded", "payment.failed"]), data: z.object({ checkoutRef: z.string().min(3) }) });

export async function processPaymentEvent(evt: z.infer<typeof eventSchema>) {
  return tx(async (db) => {
    const dup = await db.query(`INSERT INTO webhook_events (provider, event_id, type) VALUES ('mockpay',$1,$2) ON CONFLICT DO NOTHING RETURNING event_id`, [evt.id, evt.type]);
    if (!dup.rowCount) { inc("webhook_duplicates_total"); return { duplicate: true }; }
    const { rows: [p] } = await db.query(`SELECT * FROM payments WHERE checkout_ref = $1 FOR UPDATE`, [evt.data.checkoutRef]);
    if (!p) throw notFound("Payment");
    if (evt.type === "payment.succeeded" && p.status !== "paid") {
      await db.query(`UPDATE payments SET status = 'paid', updated_at = now() WHERE id = $1`, [p.id]);
      await db.query(`UPDATE enrollments SET status = 'active' WHERE id = $1 AND status = 'pending_payment'`, [p.enrollment_id]);
      await audit(db, { action: "payment.paid", entity: "payment", entityId: p.id, after: { checkoutRef: p.checkout_ref } });
    } else if (evt.type === "payment.failed" && p.status === "pending") {
      await db.query(`UPDATE payments SET status = 'failed', updated_at = now() WHERE id = $1`, [p.id]);
    }
    return { duplicate: false };
  });
}

enrollRouter.post("/webhooks/mockpay", raw({ type: "*/*", limit: "50kb" }), async (req, res) => {
  const body = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
  if (!verifyWebhook(body, req.headers["x-mockpay-signature"] as string)) throw new AppError(401, "BAD_SIGNATURE", "Invalid webhook signature");
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { throw new AppError(400, "MALFORMED_JSON", "Malformed JSON body"); }
  const r = await processPaymentEvent(eventSchema.parse(parsed));
  res.json({ received: true, ...r });
});

/** Demo helper: simulates the hosted checkout page of the MOCK provider sending a signed webhook. */
enrollRouter.post("/payments/:ref/mock-complete", requireAuth, async (req, res) => {
  const ref = z.string().regex(/^mockpay_cs_[a-f0-9]{16}$/).parse(req.params.ref);
  const { rows: [p] } = await pool.query(`SELECT p.* FROM payments p JOIN enrollments e ON e.id = p.enrollment_id WHERE p.checkout_ref = $1 AND e.user_id = $2`, [ref, req.user!.id]);
  if (!p) throw notFound("Payment");
  const r = await processPaymentEvent({ id: `evt_${ref}_succeeded`, type: "payment.succeeded", data: { checkoutRef: ref } });
  res.json({ data: { status: "paid", ...r } });
});
