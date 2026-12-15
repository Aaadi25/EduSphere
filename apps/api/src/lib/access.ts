import type { Db } from "../db";
import type { AuthUser } from "../middleware/auth";
import { forbidden, notFound } from "./errors";

export type StaffRole = "instructor" | "author" | "assessor";

/** Tenant-scoped course lookup. Other tenants' and deleted courses are indistinguishable from missing (404). */
export async function getCourse(db: Db, courseId: string, user: AuthUser, forUpdate = false) {
  const { rows } = await db.query(`SELECT * FROM courses WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NULL ${forUpdate ? "FOR UPDATE" : ""}`, [courseId, user.tenantId]);
  if (!rows[0]) throw notFound("Course");
  return rows[0];
}

export async function isStaff(db: Db, course: any, user: AuthUser, roles: StaffRole[] = ["instructor", "author", "assessor"]) {
  if (user.role === "admin" && course.tenant_id === user.tenantId) return true;
  if (user.role === "learner") return false;
  if (course.owner_id === user.id && roles.includes(user.role as StaffRole)) return true;
  const { rowCount } = await db.query(`SELECT 1 FROM course_staff WHERE course_id = $1 AND user_id = $2 AND staff_role = ANY($3)`, [course.id, user.id, roles]);
  return (rowCount ?? 0) > 0;
}

export async function assertStaff(db: Db, course: any, user: AuthUser, roles?: StaffRole[]) {
  if (!(await isStaff(db, course, user, roles))) throw forbidden("NOT_COURSE_STAFF", "You are not staff on this course");
}

export async function getVisibleCourse(db: Db, courseId: string, user: AuthUser) {
  const c = await getCourse(db, courseId, user);
  if (c.status !== "published" && !(await isStaff(db, c, user))) throw notFound("Course");
  return c;
}

export async function activeEnrollment(db: Db, courseId: string, userId: string, forUpdate = false) {
  const { rows } = await db.query(`SELECT * FROM enrollments WHERE course_id = $1 AND user_id = $2 ${forUpdate ? "FOR UPDATE" : ""}`, [courseId, userId]);
  const e = rows[0];
  if (!e || !["active", "completed"].includes(e.status)) throw forbidden("NOT_ENROLLED", e?.status === "pending_payment" ? "Payment pending for this course" : "You are not enrolled in this course");
  return e;
}
