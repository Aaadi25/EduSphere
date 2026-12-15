import { Router } from "express";
import { z } from "zod";
import { pool, tx } from "../db";
import { requireAuth } from "../middleware/auth";
import { getCourse, getVisibleCourse, assertStaff, isStaff, activeEnrollment } from "../lib/access";
import { loadCourseState } from "../lib/courseState";
import { audit } from "../lib/audit";
import { AppError, badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { param, uuid } from "../lib/http";
import { gradeMcq, publicQuestions, Question } from "../engine/grading";
import { enqueue } from "../lib/jobs";
import { inc } from "../lib/metrics";

export const assessmentsRouter = Router();
assessmentsRouter.use(requireAuth);

const SUBMIT_GRACE_SEC = 15;

const questionSchema = z.object({
  id: z.string().min(1).max(40),
  type: z.enum(["single", "multi"]),
  prompt: z.string().min(1).max(2000),
  options: z.array(z.object({ id: z.string().min(1).max(40), text: z.string().min(1).max(500) })).min(2).max(10),
  correct: z.array(z.string()).min(1),
  points: z.number().int().min(1).max(100).default(1)
}).strict().refine((q) => q.correct.every((c) => q.options.some((o) => o.id === c)), "correct must reference option ids")
  .refine((q) => q.type === "multi" || q.correct.length === 1, "single questions need exactly one correct option");
const questionsSchema = z.array(questionSchema).min(1).max(100).refine((qs) => new Set(qs.map((q) => q.id)).size === qs.length, "question ids must be unique");

const createBody = z.object({
  title: z.string().trim().min(2).max(200),
  afterLessonId: uuid.nullable().default(null),
  maxAttempts: z.number().int().min(1).max(20).default(3),
  timeLimitSec: z.number().int().min(30).max(14400).default(600),
  passPercent: z.number().int().min(0).max(100).default(60),
  dueAt: z.coerce.date().nullable().default(null),
  questions: questionsSchema
}).strict();

assessmentsRouter.post("/courses/:id/assessments", async (req, res) => {
  const b = createBody.parse(req.body);
  const u = req.user!;
  const out = await tx(async (db) => {
    const c = await getCourse(db, param(req, "id"), u, true);
    await assertStaff(db, c, u, ["author", "instructor"]);
    if (b.afterLessonId) {
      const ok = await db.query(`SELECT 1 FROM lessons WHERE id = $1 AND course_id = $2`, [b.afterLessonId, c.id]);
      if (!ok.rowCount) throw badRequest("LESSON_NOT_IN_COURSE", "Gating lesson must be in this course");
    }
    const { rows: [a] } = await db.query(`INSERT INTO assessments (course_id, after_lesson_id, title, max_attempts, time_limit_sec, pass_percent, due_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [c.id, b.afterLessonId, b.title, b.maxAttempts, b.timeLimitSec, b.passPercent, b.dueAt]);
    const { rows: [v] } = await db.query(`INSERT INTO assessment_versions (assessment_id, version, questions, change_note, created_by) VALUES ($1,1,$2,'initial',$3) RETURNING *`, [a.id, JSON.stringify(b.questions), u.id]);
    await db.query(`UPDATE assessments SET current_version_id = $2 WHERE id = $1`, [a.id, v.id]);
    await audit(db, { tenantId: u.tenantId, actorId: u.id, action: "assessment.create", entity: "assessment", entityId: a.id, after: { ...a, course_id: c.id, version: 1 }, requestId: String(req.id) });
    return { ...a, current_version_id: v.id, version: 1 };
  });
  res.status(201).json({ data: out });
});

async function loadAssessment(id: string, user: any, db: any = pool) {
  const { rows: [a] } = await db.query(`SELECT * FROM assessments WHERE id = $1`, [id]);
  if (!a) throw notFound("Assessment");
  const course = await getVisibleCourse(db, a.course_id, user);
  return { a, course };
}

/** New immutable version; existing attempts keep pointing at the version they were taken on. */
assessmentsRouter.post("/assessments/:id/versions", async (req, res) => {
  const b = z.object({ questions: questionsSchema, changeNote: z.string().min(3).max(500) }).strict().parse(req.body);
  const u = req.user!;
  const out = await tx(async (db) => {
    const { a, course } = await loadAssessment(param(req, "id"), u, db);
    await assertStaff(db, course, u, ["author", "instructor"]);
    await db.query(`SELECT 1 FROM assessments WHERE id = $1 FOR UPDATE`, [a.id]);
    const { rows: [v] } = await db.query(`INSERT INTO assessment_versions (assessment_id, version, questions, change_note, created_by) VALUES ($1,(SELECT max(version)+1 FROM assessment_versions WHERE assessment_id=$1),$2,$3,$4) RETURNING *`, [a.id, JSON.stringify(b.questions), b.changeNote, u.id]);
    await db.query(`UPDATE assessments SET current_version_id = $2 WHERE id = $1`, [a.id, v.id]);
    await audit(db, { tenantId: u.tenantId, actorId: u.id, action: "assessment_version.create", entity: "assessment_version", entityId: v.id, after: { course_id: course.id, assessment_id: a.id, version: v.version, changeNote: b.changeNote }, requestId: String(req.id) });
    return v;
  });
  res.status(201).json({ data: out });
});

assessmentsRouter.get("/assessments/:id/versions", async (req, res) => {
  const { a, course } = await loadAssessment(param(req, "id"), req.user!);
  await assertStaff(pool, course, req.user!);
  const { rows } = await pool.query(`SELECT v.id, v.version, v.change_note, v.created_at, u.name AS created_by, v.questions FROM assessment_versions v JOIN users u ON u.id = v.created_by WHERE assessment_id = $1 ORDER BY version DESC`, [a.id]);
  res.json({ data: rows });
});

assessmentsRouter.get("/assessments/:id", async (req, res) => {
  const { a, course } = await loadAssessment(param(req, "id"), req.user!);
  const staff = await isStaff(pool, course, req.user!);
  const st = await loadCourseState(pool, course, req.user!.id);
  const mine = st.assessments.find((x) => x.id === a.id);
  const { rows: [v] } = await pool.query(`SELECT version, questions FROM assessment_versions WHERE id = $1`, [a.current_version_id]);
  res.json({ data: { ...a, version: v.version, eligibility: mine, questionCount: v.questions.length, ...(staff ? { questions: v.questions } : {}) } });
});

/** Start (or resume) an attempt. Enrollment row lock serialises concurrent starts so the attempt limit can't be raced. */
assessmentsRouter.post("/assessments/:id/attempts", async (req, res) => {
  const u = req.user!;
  const out = await tx(async (db) => {
    const { a, course } = await loadAssessment(param(req, "id"), u, db);
    const enr = await activeEnrollment(db, course.id, u.id, true);
    await db.query(`UPDATE attempts SET status = 'expired', score = 0, passed = false, max_score = COALESCE(max_score,0) WHERE assessment_id = $1 AND user_id = $2 AND status = 'in_progress' AND deadline_at + make_interval(secs => $3) < now()`, [a.id, u.id, SUBMIT_GRACE_SEC]);
    const open = await db.query(`SELECT * FROM attempts WHERE assessment_id = $1 AND user_id = $2 AND status = 'in_progress'`, [a.id, u.id]);
    const { rows: [v] } = await db.query(`SELECT * FROM assessment_versions WHERE id = $1`, [open.rows[0]?.version_id ?? a.current_version_id]);
    if (open.rows[0]) return { attempt: open.rows[0], questions: v.questions, resumed: true };
    const st = await loadCourseState(db, course, u.id);
    const e = st.assessments.find((x) => x.id === a.id)!;
    if (!e.canStart) { const reason = e.reason; inc("attempt_denied_total", { reason: reason ?? "unknown" }); throw forbidden(reason ?? "NOT_ELIGIBLE", `Cannot start attempt: ${reason}`); }
    const { rows: [att] } = await db.query(
      `INSERT INTO attempts (assessment_id, version_id, user_id, enrollment_id, attempt_no, deadline_at)
       VALUES ($1,$2,$3,$4,(SELECT COALESCE(max(attempt_no),0)+1 FROM attempts WHERE assessment_id=$1 AND user_id=$3), now() + make_interval(secs => $5)) RETURNING *`,
      [a.id, v.id, u.id, enr.id, a.time_limit_sec]);
    return { attempt: att, questions: v.questions, resumed: false };
  });
  res.status(out.resumed ? 200 : 201).json({ data: { ...publicAttempt(out.attempt), questions: publicQuestions(out.questions as Question[]), resumed: out.resumed } });
});

function publicAttempt(t: any) {
  return { id: t.id, assessmentId: t.assessment_id, attemptNo: t.attempt_no, status: t.status, startedAt: t.started_at, deadlineAt: t.deadline_at, submittedAt: t.submitted_at, score: t.score === null ? null : Number(t.score), maxScore: t.max_score === null ? null : Number(t.max_score), passed: t.passed };
}

// .strict(): any client-sent score/passed/grade field is rejected outright.
const submitBody = z.object({ answers: z.record(z.string().max(40), z.union([z.string().max(40), z.array(z.string().max(40)).max(10)])), submitKey: z.string().min(8).max(100).optional() }).strict();

/** Submit: row lock on the attempt + status check makes duplicate/concurrent submissions idempotent. */
assessmentsRouter.post("/attempts/:id/submit", async (req, res) => {
  const b = submitBody.parse(req.body);
  const u = req.user!;
  const out = await tx(async (db) => {
    const { rows: [t] } = await db.query(`SELECT * FROM attempts WHERE id = $1 FOR UPDATE`, [param(req, "id")]);
    if (!t || t.user_id !== u.id) throw notFound("Attempt");
    if (t.status === "graded") { inc("duplicate_submissions_total"); return { t, duplicate: true }; }
    if (t.status === "expired") return { t, expired: true };
    if (Date.now() > new Date(t.deadline_at).getTime() + SUBMIT_GRACE_SEC * 1000) {
      const { rows: [x] } = await db.query(`UPDATE attempts SET status = 'expired', score = 0, passed = false, submitted_at = now() WHERE id = $1 RETURNING *`, [t.id]);
      return { t: x, expired: true };
    }
    const { rows: [v] } = await db.query(`SELECT questions FROM assessment_versions WHERE id = $1`, [t.version_id]);
    const { rows: [a] } = await db.query(`SELECT pass_percent, title, course_id FROM assessments WHERE id = $1`, [t.assessment_id]);
    const g = gradeMcq(v.questions, b.answers);
    const { rows: [x] } = await db.query(`UPDATE attempts SET status = 'graded', answers = $2, score = $3, max_score = $4, passed = $5, submitted_at = now(), submit_key = $6 WHERE id = $1 RETURNING *`, [t.id, JSON.stringify(b.answers), g.score, g.max, g.percent >= a.pass_percent, b.submitKey ?? null]);
    await audit(db, { tenantId: u.tenantId, actorId: u.id, action: "attempt.graded", entity: "attempt", entityId: t.id, after: { score: g.score, max: g.max, passed: x.passed }, requestId: String(req.id) });
    return { t: x, perQuestion: g.perQuestion, title: a.title };
  });
  if ("expired" in out && out.expired) throw new AppError(409, "ATTEMPT_EXPIRED", "Time limit exceeded; attempt recorded as expired");
  if (!("duplicate" in out)) await enqueue("notify", { userId: u.id, type: "graded", title: `Quiz graded: ${(out as any).title}`, body: `Score ${out.t.score}/${out.t.max_score}`, dedupeKey: `attempt:${out.t.id}` });
  res.json({ data: { ...publicAttempt(out.t), duplicate: "duplicate" in out, perQuestion: (out as any).perQuestion } });
});

assessmentsRouter.get("/attempts/:id", async (req, res) => {
  const { rows: [t] } = await pool.query(`SELECT * FROM attempts WHERE id = $1`, [param(req, "id")]);
  if (!t) throw notFound("Attempt");
  if (t.user_id !== req.user!.id) {
    const { course } = await loadAssessment(t.assessment_id, req.user!);
    await assertStaff(pool, course, req.user!);
  }
  res.json({ data: publicAttempt(t) });
});

assessmentsRouter.get("/assessments/:id/attempts", async (req, res) => {
  const { a, course } = await loadAssessment(param(req, "id"), req.user!);
  const staff = await isStaff(pool, course, req.user!);
  const { rows } = await pool.query(`SELECT t.*, u.name AS learner FROM attempts t JOIN users u ON u.id = t.user_id WHERE t.assessment_id = $1 ${staff ? "" : "AND t.user_id = $2"} ORDER BY t.started_at DESC LIMIT 200`, staff ? [a.id] : [a.id, req.user!.id]);
  res.json({ data: rows.map((r) => ({ ...publicAttempt(r), learner: r.learner })) });
});

/** Re-evaluation: regrade graded attempts of `fromVersion` against a corrected version's key. Fully audited, single transaction. */
assessmentsRouter.post("/assessments/:id/reevaluate", async (req, res) => {
  const b = z.object({ fromVersion: z.number().int().min(1), toVersion: z.number().int().min(1), reason: z.string().min(5).max(500) }).strict().parse(req.body);
  const u = req.user!;
  const out = await tx(async (db) => {
    const { a, course } = await loadAssessment(param(req, "id"), u, db);
    await assertStaff(db, course, u, ["instructor", "assessor"]);
    const vs = await db.query(`SELECT * FROM assessment_versions WHERE assessment_id = $1 AND version = ANY($2)`, [a.id, [b.fromVersion, b.toVersion]]);
    const from = vs.rows.find((v) => v.version === b.fromVersion), to = vs.rows.find((v) => v.version === b.toVersion);
    if (!from || !to) throw notFound("Assessment version");
    const ids = (qs: Question[]) => qs.map((q) => q.id).sort().join(",");
    if (ids(from.questions) !== ids(to.questions)) throw conflict("QUESTION_SET_MISMATCH", "Versions must contain the same question ids to re-evaluate");
    const { rows: atts } = await db.query(`SELECT * FROM attempts WHERE assessment_id = $1 AND version_id = $2 AND status = 'graded' FOR UPDATE`, [a.id, from.id]);
    const changed: any[] = [];
    for (const t of atts) {
      const g = gradeMcq(to.questions, t.answers ?? {});
      const passed = g.percent >= a.pass_percent;
      if (Number(t.score) !== g.score || t.passed !== passed) {
        await db.query(`UPDATE attempts SET score = $2, max_score = $3, passed = $4 WHERE id = $1`, [t.id, g.score, g.max, passed]);
        await audit(db, { tenantId: u.tenantId, actorId: u.id, action: "attempt.reevaluated", entity: "attempt", entityId: t.id, before: { score: Number(t.score), passed: t.passed }, after: { score: g.score, passed, reason: b.reason, toVersion: b.toVersion }, requestId: String(req.id) });
        changed.push({ attemptId: t.id, userId: t.user_id, before: Number(t.score), after: g.score, passedBefore: t.passed, passedAfter: passed });
      }
    }
    const lostPass = changed.filter((c) => c.passedBefore && !c.passedAfter).map((c) => c.userId);
    const certs = lostPass.length ? await db.query(`SELECT id, user_id, serial FROM certificates WHERE course_id = $1 AND user_id = ANY($2) AND revoked_at IS NULL`, [course.id, lostPass]) : { rows: [] };
    return { regraded: atts.length, changed, certificatesToReview: certs.rows };
  });
  res.json({ data: out });
});
