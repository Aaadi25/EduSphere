/**
 * CAPSTONE: a learner must not unlock restricted lessons, exceed attempt limits, alter grades,
 * or obtain a certificate by manipulating browser state or API requests.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { api, auth, login, resetAndSeed, courseId, lessonsOf, sql, newLearner } from "./helpers";

let learner: string, py: string, L: string[], quiz1: string, finalQ: string;

beforeAll(async () => {
  await resetAndSeed();
  learner = await login("learner@edusphere.dev");
  py = await courseId("Python Foundations");
  L = await lessonsOf(py);
  quiz1 = (await sql(`SELECT id FROM assessments WHERE title LIKE 'Quiz 1%'`))[0].id;
  finalQ = (await sql(`SELECT id FROM assessments WHERE title = 'Final assessment'`))[0].id;
});

describe("restricted lessons", () => {
  it("course view reports locked state computed by the server", async () => {
    const r = await api().get(`/v1/courses/${py}`).set(auth(learner));
    expect(r.status).toBe(200);
    expect(r.body.data.lessons.map((l: any) => l.state)).toEqual(["completed", "completed", "unlocked", "locked", "locked"]);
  });
  it("cannot read locked lesson content via API", async () => {
    const r = await api().get(`/v1/lessons/${L[4]}`).set(auth(learner));
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("LESSON_LOCKED");
    expect(JSON.stringify(r.body)).not.toContain("try/except");
  });
  it("cannot mark a locked lesson complete out of order", async () => {
    const r = await api().post(`/v1/lessons/${L[4]}/complete`).set(auth(learner));
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("LESSON_LOCKED");
    expect(await sql(`SELECT 1 FROM lesson_progress lp JOIN enrollments e ON e.id = lp.enrollment_id JOIN users u ON u.id = e.user_id WHERE lp.lesson_id = $1 AND u.email = 'learner@edusphere.dev'`, [L[4]])).toHaveLength(0);
  });
  it("cannot get a playback URL for a locked lesson video", async () => {
    const vid = (await sql(`SELECT id FROM lessons WHERE course_id=$1 AND video_asset_id IS NOT NULL ORDER BY position`, [py]));
    const t = await newLearner("fresh-video@edusphere.dev");
    const r = await api().get(`/v1/lessons/${vid[1].id}/playback`).set(auth(t));
    expect(r.status).toBe(403);
  });
  it("non-enrolled learner cannot complete lessons", async () => {
    const t = await newLearner("notenrolled@edusphere.dev");
    const r = await api().post(`/v1/lessons/${L[0]}/complete`).set(auth(t));
    expect(r.body.error.code).toBe("NOT_ENROLLED");
  });
  it("completing is idempotent and unlocks the next lesson", async () => {
    const a = await api().post(`/v1/lessons/${L[2]}/complete`).set(auth(learner));
    const b = await api().post(`/v1/lessons/${L[2]}/complete`).set(auth(learner));
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(b.body.data.lessons[3].state).toBe("unlocked");
  });
  it("other tenant cannot see the course at all (404, not 403)", async () => {
    const beta = await login("learner@beta.dev");
    const r = await api().get(`/v1/courses/${py}`).set(auth(beta));
    expect(r.status).toBe(404);
  });
});

describe("assessment attempts", () => {
  it("quiz questions never include answer keys", async () => {
    const r = await api().post(`/v1/assessments/${quiz1}/attempts`).set(auth(learner));
    expect(r.status).toBe(201);
    expect(JSON.stringify(r.body)).not.toContain("correct");
  });
  it("concurrent start requests resume one attempt (no duplicates)", async () => {
    const rs = await Promise.all(Array.from({ length: 5 }, () => api().post(`/v1/assessments/${quiz1}/attempts`).set(auth(learner))));
    const ids = new Set(rs.map((r) => r.body.data.id));
    expect(ids.size).toBe(1);
    const n = await sql(`SELECT count(*)::int AS n FROM attempts a JOIN users u ON u.id = a.user_id WHERE u.email = 'learner@edusphere.dev'`);
    expect(n[0].n).toBe(1);
  });
  it("client cannot send its own score/passed fields", async () => {
    const att = (await sql(`SELECT a.id FROM attempts a JOIN users u ON u.id=a.user_id WHERE u.email='learner@edusphere.dev' AND status='in_progress'`))[0].id;
    const r = await api().post(`/v1/attempts/${att}/submit`).set(auth(learner)).send({ answers: { q1: "a" }, score: 4, passed: true });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("VALIDATION_ERROR");
  });
  it("concurrent duplicate submissions grade exactly once", async () => {
    const att = (await sql(`SELECT a.id FROM attempts a JOIN users u ON u.id=a.user_id WHERE u.email='learner@edusphere.dev' AND status='in_progress'`))[0].id;
    const body = { answers: { q1: "a", q2: "b", q3: ["b", "c"], q4: "a" } };
    const rs = await Promise.all(Array.from({ length: 4 }, () => api().post(`/v1/attempts/${att}/submit`).set(auth(learner)).send(body)));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    expect(rs.filter((r) => r.body.data.duplicate === false)).toHaveLength(1);
    expect(new Set(rs.map((r) => r.body.data.score))).toEqual(new Set([2]));
    const audits = await sql(`SELECT count(*)::int AS n FROM audit_log WHERE action='attempt.graded' AND entity_id=$1`, [att]);
    expect(audits[0].n).toBe(1);
  });
  it("learner cannot submit another learner's attempt", async () => {
    const other = await login("learner2@edusphere.dev");
    const att = (await sql(`SELECT a.id FROM attempts a JOIN users u ON u.id=a.user_id WHERE u.email='learner@edusphere.dev'`))[0].id;
    const r = await api().post(`/v1/attempts/${att}/submit`).set(auth(other)).send({ answers: {} });
    expect(r.status).toBe(404);
  });
  it("expired attempt is rejected and still counts toward the limit", async () => {
    const s = await api().post(`/v1/assessments/${quiz1}/attempts`).set(auth(learner));
    await sql(`UPDATE attempts SET deadline_at = now() - interval '1 hour' WHERE id = $1`, [s.body.data.id]);
    const r = await api().post(`/v1/attempts/${s.body.data.id}/submit`).set(auth(learner)).send({ answers: { q1: "b" } });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("ATTEMPT_EXPIRED");
  });
  it("attempt limit is enforced server-side", async () => {
    const s = await api().post(`/v1/assessments/${quiz1}/attempts`).set(auth(learner));
    expect(s.status).toBe(201);
    expect(s.body.data.attemptNo).toBe(3);
    await api().post(`/v1/attempts/${s.body.data.id}/submit`).set(auth(learner)).send({ answers: {} });
    const r = await api().post(`/v1/assessments/${quiz1}/attempts`).set(auth(learner));
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("ATTEMPT_LIMIT_REACHED");
  });
  it("final assessment stays locked until all lessons are complete", async () => {
    const r = await api().post(`/v1/assessments/${finalQ}/attempts`).set(auth(learner));
    expect(r.body.error.code).toBe("LESSON_GATE_INCOMPLETE");
  });
  it("learner cannot grade, re-evaluate or author", async () => {
    const sub = (await sql(`SELECT id FROM submissions LIMIT 1`))[0].id;
    expect((await api().post(`/v1/submissions/${sub}/grade`).set(auth(learner)).send({ scores: { correctness: 10, style: 5, tests: 5 } })).status).toBe(403);
    expect((await api().post(`/v1/assessments/${quiz1}/reevaluate`).set(auth(learner)).send({ fromVersion: 1, toVersion: 1, reason: "please" })).status).toBe(403);
    expect((await api().post(`/v1/assessments/${quiz1}/versions`).set(auth(learner)).send({ changeNote: "hack", questions: [] })).status).toBe(400);
    expect((await api().post(`/v1/courses`).set(auth(learner)).send({ title: "Mine" })).status).toBe(403);
  });
});

describe("certificates", () => {
  it("cannot claim a certificate while ineligible, even with forged body", async () => {
    const r = await api().post(`/v1/courses/${py}/certificate`).set(auth(learner)).send({ eligible: true, score: 100 });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("NOT_ELIGIBLE");
    expect(await sql(`SELECT * FROM certificates`)).toHaveLength(0);
  });
  it("eligible learner gets exactly one certificate under concurrent requests", async () => {
    const t = await newLearner("achiever@edusphere.dev");
    expect((await api().post(`/v1/courses/${py}/enroll`).set(auth(t))).status).toBe(201);
    for (const l of L) expect((await api().post(`/v1/lessons/${l}/complete`).set(auth(t))).status).toBe(200);
    const pass = async (id: string, answers: any) => {
      const s = await api().post(`/v1/assessments/${id}/attempts`).set(auth(t));
      const r = await api().post(`/v1/attempts/${s.body.data.id}/submit`).set(auth(t)).send({ answers });
      expect(r.body.data.passed).toBe(true);
    };
    await pass(quiz1, { q1: "b", q2: "b", q3: ["b", "c"], q4: "b" });
    await pass(finalQ, { f1: "a", f2: "c", f3: ["a", "b"] });
    // assignment still ungraded -> not eligible
    expect((await api().post(`/v1/courses/${py}/certificate`).set(auth(t))).body.error.code).toBe("NOT_ELIGIBLE");
    const asg = (await sql(`SELECT id FROM assignments WHERE course_id=$1`, [py]))[0].id;
    const sub = await api().post(`/v1/assignments/${asg}/submissions`).set(auth(t)).set("Idempotency-Key", "achiever-sub-1").send({ textAnswer: "def grade(s): ..." });
    const assessor = await login("assessor@edusphere.dev");
    expect((await api().post(`/v1/submissions/${sub.body.data.id}/grade`).set(auth(assessor)).send({ scores: { correctness: 8, style: 4, tests: 3 }, feedback: "Good" })).status).toBe(201);
    const rs = await Promise.all(Array.from({ length: 5 }, () => api().post(`/v1/courses/${py}/certificate`).set(auth(t))));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(rs.filter((r) => r.status === 200)).toHaveLength(4);
    expect(new Set(rs.map((r) => r.body.data.serial)).size).toBe(1);
    const v = await api().get(`/v1/certificates/verify/${rs[0].body.data.serial}`);
    expect(v.body.data).toMatchObject({ learner: "Test Learner", course: "Python Foundations", revoked: false });
  });
  it("learner cannot revoke or issue certificates for others", async () => {
    const c = (await sql(`SELECT id FROM certificates LIMIT 1`))[0].id;
    expect((await api().post(`/v1/certificates/${c}/revoke`).set(auth(learner)).send({ reason: "because" })).status).toBe(403);
  });
});

describe("enrollment conflicts and paid enrollment (mock payment)", () => {
  it("parallel enroll requests create one enrollment", async () => {
    const t = await newLearner("racer@edusphere.dev");
    const rs = await Promise.all(Array.from({ length: 5 }, () => api().post(`/v1/courses/${py}/enroll`).set(auth(t))));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    const n = await sql(`SELECT count(*)::int AS n FROM enrollments e JOIN users u ON u.id=e.user_id WHERE u.email='racer@edusphere.dev'`);
    expect(n[0].n).toBe(1);
  });
  it("prerequisite course is enforced", async () => {
    const sqlCourse = await courseId("Data Analytics with SQL");
    const t = await newLearner("noprereq@edusphere.dev");
    expect((await api().post(`/v1/courses/${sqlCourse}/enroll`).set(auth(t))).body.error.code).toBe("PREREQUISITE_COURSE");
  });
  it("paid course stays locked until a verified webhook arrives; duplicates are ignored", async () => {
    const sqlCourse = await courseId("Data Analytics with SQL");
    const t = await login("achiever@edusphere.dev", "Passw0rd!x");
    const e = await api().post(`/v1/courses/${sqlCourse}/enroll`).set(auth(t));
    expect(e.body.data.enrollment.status).toBe("pending_payment");
    const lessons = await lessonsOf(sqlCourse);
    expect((await api().post(`/v1/lessons/${lessons[0]}/complete`).set(auth(t))).body.error.code).toBe("NOT_ENROLLED");
    const { signWebhook } = await import("../src/modules/enrollments");
    const body = JSON.stringify({ id: "evt_test_1", type: "payment.succeeded", data: { checkoutRef: e.body.data.checkout.checkoutRef } });
    expect((await api().post("/v1/webhooks/mockpay").set("content-type", "application/json").set("x-mockpay-signature", "t=1,v1=" + "0".repeat(64)).send(body)).status).toBe(401);
    const ok = await api().post("/v1/webhooks/mockpay").set("content-type", "application/json").set("x-mockpay-signature", signWebhook(body)).send(body);
    expect(ok.body).toMatchObject({ received: true, duplicate: false });
    const dup = await api().post("/v1/webhooks/mockpay").set("content-type", "application/json").set("x-mockpay-signature", signWebhook(body)).send(body);
    expect(dup.body.duplicate).toBe(true);
    expect((await api().post(`/v1/lessons/${lessons[0]}/complete`).set(auth(t))).status).toBe(200);
  });
});
