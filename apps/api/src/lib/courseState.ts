import type { Db } from "../db";
import { lessonStates, assessmentEligibility, certificateEligibility, LessonIn } from "../engine/progress";

/** Loads everything needed to evaluate a learner's position in a course with a fixed number of queries (no N+1). */
export async function loadCourseState(db: Db, course: any, userId: string) {
  const [lessonsQ, enrQ] = await Promise.all([
    db.query(
      `SELECT l.id, l.title, l.topic_id, l.is_preview, l.duration_min, l.video_asset_id, t.title AS topic_title, t.position AS tpos, l.position AS lpos,
              COALESCE(array_agg(lp.prereq_lesson_id) FILTER (WHERE lp.prereq_lesson_id IS NOT NULL), '{}') AS prereqs
         FROM lessons l JOIN topics t ON t.id = l.topic_id LEFT JOIN lesson_prerequisites lp ON lp.lesson_id = l.id
        WHERE l.course_id = $1 GROUP BY l.id, t.id ORDER BY t.position, l.position`, [course.id]),
    db.query(`SELECT * FROM enrollments WHERE course_id = $1 AND user_id = $2`, [course.id, userId])
  ]);
  const enrollment = enrQ.rows[0] ?? null;
  const enrolled = !!enrollment && ["active", "completed"].includes(enrollment.status);
  const done = new Set<string>();
  if (enrollment) {
    const p = await db.query(`SELECT lesson_id FROM lesson_progress WHERE enrollment_id = $1`, [enrollment.id]);
    p.rows.forEach((r) => done.add(r.lesson_id));
  }
  const ordered: LessonIn[] = lessonsQ.rows.map((r) => ({ id: r.id, title: r.title, topicId: r.topic_id, prereqIds: r.prereqs, isPreview: r.is_preview }));
  const states = lessonStates(ordered, done, course.sequential, enrolled);

  const [asQ, atQ, agQ] = await Promise.all([
    db.query(`SELECT * FROM assessments WHERE course_id = $1 ORDER BY created_at`, [course.id]),
    db.query(`SELECT assessment_id, status, passed, CASE WHEN max_score > 0 THEN round(score / max_score * 100, 2) END AS percent FROM attempts WHERE user_id = $1 AND assessment_id IN (SELECT id FROM assessments WHERE course_id = $2)`, [userId, course.id]),
    db.query(
      `SELECT a.id, a.title, a.pass_percent, a.due_at,
              (SELECT row_to_json(x) FROM (SELECT s.id, s.status, rs.total, rs.max_total FROM submissions s
                  LEFT JOIN LATERAL (SELECT total, max_total FROM rubric_scores WHERE submission_id = s.id ORDER BY revision DESC LIMIT 1) rs ON true
                 WHERE s.assignment_id = a.id AND s.user_id = $1 ORDER BY s.submitted_at DESC LIMIT 1) x) AS latest
         FROM assignments a WHERE a.course_id = $2 ORDER BY a.created_at`, [userId, course.id])
  ]);
  const assessments = asQ.rows.map((a) => {
    const attempts = atQ.rows.filter((t) => t.assessment_id === a.id).map((t) => ({ status: t.status, passed: t.passed, percent: t.percent === null ? null : Number(t.percent) }));
    const elig = assessmentEligibility({ id: a.id, afterLessonId: a.after_lesson_id, maxAttempts: a.max_attempts, dueAt: a.due_at, passPercent: a.pass_percent }, states, attempts, enrolled);
    return { id: a.id, title: a.title, maxAttempts: a.max_attempts, timeLimitSec: a.time_limit_sec, passPercent: a.pass_percent, dueAt: a.due_at, afterLessonId: a.after_lesson_id, ...elig };
  });
  const assignments = agQ.rows.map((a) => {
    const l = a.latest;
    const percent = l && l.total !== null && Number(l.max_total) > 0 ? (Number(l.total) / Number(l.max_total)) * 100 : null;
    return { id: a.id, title: a.title, dueAt: a.due_at, passPercent: a.pass_percent, submissionStatus: l?.status ?? "not_submitted", percent, passed: percent !== null && percent >= a.pass_percent };
  });
  const cert = certificateEligibility(states, assessments.map((a) => ({ id: `"${a.title}"`, passed: a.passed })), assignments.map((a) => ({ id: `"${a.title}"`, passed: a.passed })));
  const lessons = lessonsQ.rows.map((r, i) => ({ title: r.title, topicId: r.topic_id, topicTitle: r.topic_title, durationMin: r.duration_min, hasVideo: !!r.video_asset_id, isPreview: r.is_preview, ...states[i] }));
  const completedCount = states.filter((s) => s.state === "completed").length;
  return {
    enrollment, enrolled, lessons, assessments, assignments, certificate: cert,
    progressPercent: lessons.length ? Math.round((completedCount / lessons.length) * 100) : 0
  };
}
