import { Router } from "express";
import { z } from "zod";
import { pool, tx } from "../db";
import { requireAuth } from "../middleware/auth";
import { getCourse, getVisibleCourse, assertStaff, isStaff, activeEnrollment } from "../lib/access";
import { audit } from "../lib/audit";
import { badRequest, forbidden, notFound } from "../lib/errors";
import { param } from "../lib/http";
import { aggregateRubric } from "../engine/grading";
import { enqueue } from "../lib/jobs";

export const assignmentsRouter = Router();
assignmentsRouter.use(requireAuth);

const rubricSchema = z.array(z.object({ id: z.string().min(1).max(40), criterion: z.string().min(2).max(300), max: z.number().int().min(1).max(100) }).strict()).min(1).max(20)
  .refine((r) => new Set(r.map((c) => c.id)).size === r.length, "criterion ids must be unique");

assignmentsRouter.post("/courses/:id/assignments", async (req, res) => {
  const b = z.object({ title: z.string().trim().min(2).max(200), description: z.string().max(10000).default(""), rubric: rubricSchema, passPercent: z.number().int().min(0).max(100).default(50), dueAt: z.coerce.date().nullable().default(null) }).strict().parse(req.body);
  const u = req.user!;
  const c = await getCourse(pool, param(req, "id"), u);
  await assertStaff(pool, c, u, ["author", "instructor"]);
  const { rows: [a] } = await pool.query(`INSERT INTO assignments (course_id, title, description, rubric, pass_percent, due_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [c.id, b.title, b.description, JSON.stringify(b.rubric), b.passPercent, b.dueAt]);
  await audit(pool, { tenantId: u.tenantId, actorId: u.id, action: "assignment.create", entity: "assignment", entityId: a.id, after: a, requestId: String(req.id) });
  res.status(201).json({ data: a });
});

async function loadAssignment(id: string, user: any, db: any = pool) {
  const { rows: [a] } = await db.query(`SELECT * FROM assignments WHERE id = $1`, [id]);
  if (!a) throw notFound("Assignment");
  return { a, course: await getVisibleCourse(db, a.course_id, user) };
}

assignmentsRouter.get("/assignments/:id", async (req, res) => {
  const { a } = await loadAssignment(param(req, "id"), req.user!);
  res.json({ data: a });
});

/** Idempotent submit: UNIQUE(user_id, idempotency_key). A retry with the same key returns the original row. */
assignmentsRouter.post("/assignments/:id/submissions", async (req, res) => {
  const b = z.object({ textAnswer: z.string().min(1).max(20000), fileKey: z.string().max(200).nullable().optional(), idempotencyKey: z.string().min(8).max(100).optional() }).strict().parse(req.body);
  const key = (req.headers["idempotency-key"] as string | undefined) ?? b.idempotencyKey;
  if (!key || key.length < 8 || key.length > 100) throw badRequest("IDEMPOTENCY_KEY_REQUIRED", "Provide an Idempotency-Key header (8-100 chars)");
  const u = req.user!;
  const { a, course } = await loadAssignment(param(req, "id"), u);
  const enr = await activeEnrollment(pool, course.id, u.id);
  if (b.fileKey) {
    const f = await pool.query(`SELECT 1 FROM stored_objects WHERE key = $1 AND owner_id = $2`, [b.fileKey, u.id]);
    if (!f.rowCount) throw forbidden("FILE_NOT_OWNED", "Uploaded file not found for this user");
  }
  const late = !!a.due_at && new Date() > new Date(a.due_at);
  const ins = await pool.query(`INSERT INTO submissions (assignment_id, user_id, enrollment_id, text_answer, file_key, idempotency_key, late) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (user_id, idempotency_key) DO NOTHING RETURNING *`, [a.id, u.id, enr.id, b.textAnswer, b.fileKey ?? null, key, late]);
  if (ins.rowCount) return res.status(201).json({ data: ins.rows[0], duplicate: false });
  const { rows: [s] } = await pool.query(`SELECT * FROM submissions WHERE user_id = $1 AND idempotency_key = $2`, [u.id, key]);
  if (s.assignment_id !== a.id) throw badRequest("IDEMPOTENCY_KEY_REUSED", "Idempotency key already used for another request");
  res.status(200).json({ data: s, duplicate: true });
});

assignmentsRouter.get("/assignments/:id/submissions", async (req, res) => {
  const { a, course } = await loadAssignment(param(req, "id"), req.user!);
  const staff = await isStaff(pool, course, req.user!);
  const { rows } = await pool.query(
    `SELECT s.*, u.name AS learner, rs.total, rs.max_total, rs.feedback, rs.revision FROM submissions s JOIN users u ON u.id = s.user_id
       LEFT JOIN LATERAL (SELECT * FROM rubric_scores WHERE submission_id = s.id ORDER BY revision DESC LIMIT 1) rs ON true
      WHERE s.assignment_id = $1 ${staff ? "" : "AND s.user_id = $2"} ORDER BY s.submitted_at DESC LIMIT 200`, staff ? [a.id] : [a.id, req.user!.id]);
  res.json({ data: rows });
});

/** Grade / re-grade. Each grade is a new immutable revision; assessor cannot grade own work. */
assignmentsRouter.post("/submissions/:id/grade", async (req, res) => {
  const b = z.object({ scores: z.record(z.string(), z.number()), feedback: z.string().max(5000).default(""), reason: z.string().max(500).default("initial") }).strict().parse(req.body);
  const u = req.user!;
  const out = await tx(async (db) => {
    const { rows: [s] } = await db.query(`SELECT * FROM submissions WHERE id = $1 FOR UPDATE`, [param(req, "id")]);
    if (!s) throw notFound("Submission");
    const { a, course } = await loadAssignment(s.assignment_id, u, db);
    await assertStaff(db, course, u, ["assessor", "instructor"]);
    if (s.user_id === u.id) throw forbidden("SELF_GRADING", "Cannot grade your own submission");
    const agg = aggregateRubric(a.rubric, b.scores);
    if (!agg.ok) throw badRequest("INVALID_RUBRIC_SCORES", agg.error);
    const prev = await db.query(`SELECT total, revision FROM rubric_scores WHERE submission_id = $1 ORDER BY revision DESC LIMIT 1`, [s.id]);
    const revision = (prev.rows[0]?.revision ?? 0) + 1;
    if (revision > 1 && b.reason === "initial") throw badRequest("REASON_REQUIRED", "Re-grading requires a reason");
    const { rows: [rs] } = await db.query(`INSERT INTO rubric_scores (submission_id, revision, grader_id, scores, total, max_total, feedback, reason) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [s.id, revision, u.id, JSON.stringify(b.scores), agg.total, agg.maxTotal, b.feedback, b.reason]);
    await db.query(`UPDATE submissions SET status = 'graded' WHERE id = $1`, [s.id]);
    await audit(db, { tenantId: u.tenantId, actorId: u.id, action: revision > 1 ? "submission.regraded" : "submission.graded", entity: "submission", entityId: s.id, before: prev.rows[0] ?? null, after: { total: agg.total, revision, reason: b.reason }, requestId: String(req.id) });
    return { rs, s, title: a.title };
  });
  await enqueue("notify", { userId: out.s.user_id, type: "graded", title: `Assignment graded: ${out.title}`, body: `Score ${out.rs.total}/${out.rs.max_total}`, dedupeKey: `grade:${out.rs.id}`, email: true });
  res.status(201).json({ data: out.rs });
});

/** MOCK calendar integration: ICS file for the due date. */
assignmentsRouter.get("/assignments/:id/calendar.ics", async (req, res) => {
  const { a } = await loadAssignment(param(req, "id"), req.user!);
  if (!a.due_at) throw notFound("Due date");
  const d = new Date(a.due_at).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const safe = String(a.title).replace(/[\r\n,;]/g, " ");
  res.type("text/calendar").send(`BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//EduSphere//EN\r\nBEGIN:VEVENT\r\nUID:${a.id}@edusphere\r\nDTSTAMP:${d}\r\nDTSTART:${d}\r\nSUMMARY:Due: ${safe}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`);
});
