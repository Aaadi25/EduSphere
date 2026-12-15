import { Router } from "express";
import { z } from "zod";
import { pool, tx } from "../db";
import { requireAuth, requireRole } from "../middleware/auth";
import { getCourse, getVisibleCourse, assertStaff, isStaff, activeEnrollment } from "../lib/access";
import { loadCourseState } from "../lib/courseState";
import { audit } from "../lib/audit";
import { forbidden, notFound, badRequest } from "../lib/errors";
import { pageQuery, paged, param, uuid } from "../lib/http";
import { onLessonChanged } from "../lib/pyClient";

export const coursesRouter = Router();
coursesRouter.use(requireAuth);

const courseBody = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().max(5000).default(""),
  category: z.string().trim().min(2).max(50).default("general"),
  priceCents: z.number().int().min(0).max(1_000_000).default(0),
  sequential: z.boolean().default(true)
}).strict();

coursesRouter.get("/", async (req, res) => {
  const q = pageQuery.extend({ q: z.string().max(100).optional(), category: z.string().max(50).optional(), mine: z.enum(["true", "false"]).optional() }).parse(req.query);
  const u = req.user!;
  const where = [`c.tenant_id = $1`, `c.deleted_at IS NULL`];
  const args: unknown[] = [u.tenantId];
  if (q.mine === "true") {
    if (u.role !== "admin") { args.push(u.id); where.push(`(c.owner_id = $${args.length} OR EXISTS (SELECT 1 FROM course_staff s WHERE s.course_id = c.id AND s.user_id = $${args.length}))`); }
  }
  else where.push(`c.status = 'published'`);
  if (q.q) { args.push(`%${q.q}%`); where.push(`(c.title ILIKE $${args.length} OR c.description ILIKE $${args.length})`); }
  if (q.category) { args.push(q.category); where.push(`c.category = $${args.length}`); }
  const w = where.join(" AND ");
  const total = await pool.query(`SELECT count(*)::int AS n FROM courses c WHERE ${w}`, args);
  args.push(q.pageSize, (q.page - 1) * q.pageSize);
  const { rows } = await pool.query(
    `SELECT c.id, c.title, c.description, c.category, c.price_cents, c.status, c.version, c.created_at, u.name AS owner_name,
            (SELECT count(*)::int FROM lessons l WHERE l.course_id = c.id) AS lesson_count,
            (SELECT count(*)::int FROM enrollments e WHERE e.course_id = c.id AND e.status IN ('active','completed')) AS enrolled_count
       FROM courses c JOIN users u ON u.id = c.owner_id WHERE ${w} ORDER BY c.created_at DESC LIMIT $${args.length - 1} OFFSET $${args.length}`, args);
  res.json(paged(rows, total.rows[0].n, q.page, q.pageSize));
});

coursesRouter.post("/", requireRole("author", "instructor", "admin"), async (req, res) => {
  const b = courseBody.parse(req.body);
  const u = req.user!;
  const c = await tx(async (db) => {
    const { rows } = await db.query(`INSERT INTO courses (tenant_id, owner_id, title, description, category, price_cents, sequential) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [u.tenantId, u.id, b.title, b.description, b.category, b.priceCents, b.sequential]);
    await audit(db, { tenantId: u.tenantId, actorId: u.id, action: "course.create", entity: "course", entityId: rows[0].id, after: rows[0], requestId: String(req.id) });
    return rows[0];
  });
  res.status(201).json({ data: c });
});

coursesRouter.get("/:id", async (req, res) => {
  const c = await getVisibleCourse(pool, param(req, "id"), req.user!);
  const [topics, state, staff] = await Promise.all([
    pool.query(`SELECT id, title, position FROM topics WHERE course_id = $1 ORDER BY position`, [c.id]),
    loadCourseState(pool, c, req.user!.id),
    isStaff(pool, c, req.user!)
  ]);
  res.json({ data: { course: c, topics: topics.rows, isStaff: staff, ...state } });
});

coursesRouter.patch("/:id", async (req, res) => {
  const b = courseBody.partial().parse(req.body);
  const u = req.user!;
  const out = await tx(async (db) => {
    const before = await getCourse(db, param(req, "id"), u, true);
    await assertStaff(db, before, u, ["author", "instructor"]);
    const { rows } = await db.query(
      `UPDATE courses SET title = COALESCE($2,title), description = COALESCE($3,description), category = COALESCE($4,category), price_cents = COALESCE($5,price_cents), sequential = COALESCE($6,sequential), version = version + 1, updated_at = now() WHERE id = $1 RETURNING *`,
      [before.id, b.title, b.description, b.category, b.priceCents, b.sequential]);
    await audit(db, { tenantId: u.tenantId, actorId: u.id, action: "course.update", entity: "course", entityId: before.id, before, after: rows[0], requestId: String(req.id) });
    return rows[0];
  });
  res.json({ data: out });
});

coursesRouter.post("/:id/publish", async (req, res) => {
  const u = req.user!;
  const b = z.object({ status: z.enum(["published", "archived", "draft"]).default("published") }).parse(req.body ?? {});
  const out = await tx(async (db) => {
    const c = await getCourse(db, param(req, "id"), u, true);
    await assertStaff(db, c, u, ["author", "instructor"]);
    if (b.status === "published") {
      const n = await db.query(`SELECT count(*)::int AS n FROM lessons WHERE course_id = $1`, [c.id]);
      if (!n.rows[0].n) throw badRequest("EMPTY_COURSE", "Add at least one lesson before publishing");
    }
    const { rows } = await db.query(`UPDATE courses SET status = $2, version = version + 1, updated_at = now() WHERE id = $1 RETURNING *`, [c.id, b.status]);
    await audit(db, { tenantId: u.tenantId, actorId: u.id, action: `course.${b.status}`, entity: "course", entityId: c.id, before: { status: c.status }, after: { status: b.status }, requestId: String(req.id) });
    return rows[0];
  });
  res.json({ data: out });
});

coursesRouter.delete("/:id", async (req, res) => {
  const u = req.user!;
  await tx(async (db) => {
    const c = await getCourse(db, param(req, "id"), u, true);
    if (!(u.role === "admin" || c.owner_id === u.id)) throw forbidden("OWNER_REQUIRED", "Only the owner or an admin can delete");
    await db.query(`UPDATE courses SET deleted_at = now() WHERE id = $1`, [c.id]);
    await db.query(`UPDATE ai_documents SET deleted_at = now() WHERE course_id = $1`, [c.id]);
    await audit(db, { tenantId: u.tenantId, actorId: u.id, action: "course.delete", entity: "course", entityId: c.id, requestId: String(req.id) });
  });
  res.status(204).end();
});

coursesRouter.get("/:id/history", async (req, res) => {
  const c = await getCourse(pool, param(req, "id"), req.user!);
  await assertStaff(pool, c, req.user!);
  const { rows } = await pool.query(
    `SELECT a.id, a.action, a.entity, a.entity_id, a.before, a.after, a.created_at, u.name AS actor FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
      WHERE (a.entity = 'course' AND a.entity_id = $1) OR (a.entity IN ('lesson','topic','assessment','assessment_version') AND a.after->>'course_id' = $1)
      ORDER BY a.id DESC LIMIT 100`, [c.id]);
  res.json({ data: rows });
});

coursesRouter.post("/:id/staff", async (req, res) => {
  const b = z.object({ userId: uuid, staffRole: z.enum(["instructor", "author", "assessor"]) }).strict().parse(req.body);
  const u = req.user!;
  const c = await getCourse(pool, param(req, "id"), u);
  if (!(u.role === "admin" || c.owner_id === u.id)) throw forbidden("OWNER_REQUIRED", "Only the owner or an admin can manage staff");
  const t = await pool.query(`SELECT role FROM users WHERE id = $1 AND tenant_id = $2`, [b.userId, u.tenantId]);
  if (!t.rows[0] || t.rows[0].role === "learner") throw badRequest("INVALID_STAFF", "User must be a staff member of this organization");
  await pool.query(`INSERT INTO course_staff (course_id, user_id, staff_role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [c.id, b.userId, b.staffRole]);
  await audit(pool, { tenantId: u.tenantId, actorId: u.id, action: "course.staff_add", entity: "course", entityId: c.id, after: b, requestId: String(req.id) });
  res.status(201).json({ data: b });
});

coursesRouter.post("/:id/prerequisites", async (req, res) => {
  const b = z.object({ prereqCourseId: uuid }).strict().parse(req.body);
  const c = await getCourse(pool, param(req, "id"), req.user!);
  await assertStaff(pool, c, req.user!, ["author", "instructor"]);
  await getCourse(pool, b.prereqCourseId, req.user!);
  await pool.query(`INSERT INTO course_prerequisites VALUES ($1,$2) ON CONFLICT DO NOTHING`, [c.id, b.prereqCourseId]);
  res.status(201).json({ data: b });
});

coursesRouter.post("/:id/topics", async (req, res) => {
  const b = z.object({ title: z.string().trim().min(2).max(200) }).strict().parse(req.body);
  const u = req.user!;
  const t = await tx(async (db) => {
    const c = await getCourse(db, param(req, "id"), u, true);
    await assertStaff(db, c, u, ["author", "instructor"]);
    const { rows } = await db.query(`INSERT INTO topics (course_id, title, position) VALUES ($1,$2,(SELECT COALESCE(max(position),0)+1 FROM topics WHERE course_id=$1)) RETURNING *`, [c.id, b.title]);
    await audit(db, { tenantId: u.tenantId, actorId: u.id, action: "topic.create", entity: "topic", entityId: rows[0].id, after: rows[0], requestId: String(req.id) });
    return rows[0];
  });
  res.status(201).json({ data: t });
});

const lessonBody = z.object({
  topicId: uuid,
  title: z.string().trim().min(2).max(200),
  content: z.string().max(50000).default(""),
  durationMin: z.number().int().min(1).max(600).default(5),
  isPreview: z.boolean().default(false),
  videoAssetId: uuid.nullable().optional(),
  prereqLessonIds: z.array(uuid).max(20).default([])
}).strict();

coursesRouter.post("/:id/lessons", async (req, res) => {
  const b = lessonBody.parse(req.body);
  const u = req.user!;
  const l = await tx(async (db) => {
    const c = await getCourse(db, param(req, "id"), u, true);
    await assertStaff(db, c, u, ["author", "instructor"]);
    const t = await db.query(`SELECT id FROM topics WHERE id = $1 AND course_id = $2`, [b.topicId, c.id]);
    if (!t.rowCount) throw badRequest("TOPIC_NOT_IN_COURSE", "Topic does not belong to this course");
    const { rows } = await db.query(
      `INSERT INTO lessons (course_id, topic_id, title, content, duration_min, is_preview, video_asset_id, position)
       VALUES ($1,$2,$3,$4,$5,$6,$7,(SELECT COALESCE(max(position),0)+1 FROM lessons WHERE topic_id=$2)) RETURNING *`,
      [c.id, b.topicId, b.title, b.content, b.durationMin, b.isPreview, b.videoAssetId ?? null]);
    for (const p of b.prereqLessonIds) {
      const ok = await db.query(`SELECT 1 FROM lessons WHERE id = $1 AND course_id = $2`, [p, c.id]);
      if (!ok.rowCount) throw badRequest("PREREQ_NOT_IN_COURSE", "Prerequisite lesson must be in the same course");
      await db.query(`INSERT INTO lesson_prerequisites VALUES ($1,$2)`, [rows[0].id, p]);
    }
    await db.query(`UPDATE courses SET version = version + 1, updated_at = now() WHERE id = $1`, [c.id]);
    await audit(db, { tenantId: u.tenantId, actorId: u.id, action: "lesson.create", entity: "lesson", entityId: rows[0].id, after: rows[0], requestId: String(req.id) });
    return rows[0];
  });
  void onLessonChanged(l.id, String(req.id));
  res.status(201).json({ data: l });
});

export const lessonsRouter = Router();
lessonsRouter.use(requireAuth);

async function lessonWithCourse(id: string, req: any) {
  const { rows } = await pool.query(`SELECT * FROM lessons WHERE id = $1`, [id]);
  if (!rows[0]) throw notFound("Lesson");
  const c = await getVisibleCourse(pool, rows[0].course_id, req.user);
  return { lesson: rows[0], course: c };
}

lessonsRouter.get("/:id", async (req, res) => {
  const { lesson, course } = await lessonWithCourse(param(req, "id"), req);
  if (!(await isStaff(pool, course, req.user!))) {
    const st = await loadCourseState(pool, course, req.user!.id);
    const s = st.lessons.find((l) => l.id === lesson.id)!;
    if (s.state === "locked") throw forbidden("LESSON_LOCKED", `Lesson is locked: ${s.reason}`);
  }
  res.json({ data: lesson });
});

lessonsRouter.patch("/:id", async (req, res) => {
  const b = lessonBody.omit({ topicId: true, prereqLessonIds: true }).partial().parse(req.body);
  const u = req.user!;
  const out = await tx(async (db) => {
    const { rows: [before] } = await db.query(`SELECT * FROM lessons WHERE id = $1 FOR UPDATE`, [param(req, "id")]);
    if (!before) throw notFound("Lesson");
    const c = await getCourse(db, before.course_id, u, true);
    await assertStaff(db, c, u, ["author", "instructor"]);
    const { rows } = await db.query(`UPDATE lessons SET title = COALESCE($2,title), content = COALESCE($3,content), duration_min = COALESCE($4,duration_min), is_preview = COALESCE($5,is_preview) WHERE id = $1 RETURNING *`, [before.id, b.title, b.content, b.durationMin, b.isPreview]);
    await db.query(`UPDATE courses SET version = version + 1, updated_at = now() WHERE id = $1`, [c.id]);
    await audit(db, { tenantId: u.tenantId, actorId: u.id, action: "lesson.update", entity: "lesson", entityId: before.id, before, after: rows[0], requestId: String(req.id) });
    return rows[0];
  });
  void onLessonChanged(out.id, String(req.id));
  res.json({ data: out });
});

/** Server-side unlock enforcement. Enrollment row lock serialises concurrent progress writes for a learner. */
lessonsRouter.post("/:id/complete", async (req, res) => {
  const u = req.user!;
  const out = await tx(async (db) => {
    const { rows: [lesson] } = await db.query(`SELECT * FROM lessons WHERE id = $1`, [param(req, "id")]);
    if (!lesson) throw notFound("Lesson");
    const c = await getVisibleCourse(db, lesson.course_id, u);
    const enr = await activeEnrollment(db, c.id, u.id, true);
    const st = await loadCourseState(db, c, u.id);
    const s = st.lessons.find((l) => l.id === lesson.id)!;
    if (s.state === "locked") throw forbidden("LESSON_LOCKED", `Lesson is locked: ${s.reason}`);
    await db.query(`INSERT INTO lesson_progress (enrollment_id, lesson_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [enr.id, lesson.id]);
    return loadCourseState(db, c, u.id);
  });
  res.json({ data: { progressPercent: out.progressPercent, lessons: out.lessons, certificate: out.certificate } });
});
