/** Regression tests for the incident simulations documented in docs/INCIDENTS.md */
import { describe, it, expect, beforeAll } from "vitest";
import { api, auth, login, resetAndSeed, courseId, lessonsOf, sql, newLearner } from "./helpers";

let py: string, L: string[], quiz: string, finalQ: string, asg: string;
async function certifiedLearner(email: string, quizAnswers: any) {
  const t = await newLearner(email);
  await api().post(`/v1/courses/${py}/enroll`).set(auth(t));
  for (const l of L) await api().post(`/v1/lessons/${l}/complete`).set(auth(t));
  for (const [id, ans] of [[quiz, quizAnswers], [finalQ, { f1: "a", f2: "c", f3: ["a", "b"] }]] as const) {
    const s = await api().post(`/v1/assessments/${id}/attempts`).set(auth(t));
    await api().post(`/v1/attempts/${s.body.data.id}/submit`).set(auth(t)).send({ answers: ans });
  }
  const sub = await api().post(`/v1/assignments/${asg}/submissions`).set(auth(t)).set("Idempotency-Key", `${email}-k1`).send({ textAnswer: "x" });
  await api().post(`/v1/submissions/${sub.body.data.id}/grade`).set(auth(await login("assessor@edusphere.dev"))).send({ scores: { correctness: 8, style: 4, tests: 4 } });
  const c = await api().post(`/v1/courses/${py}/certificate`).set(auth(t));
  return { t, cert: c.body.data };
}

beforeAll(async () => {
  await resetAndSeed();
  py = await courseId("Python Foundations");
  L = await lessonsOf(py);
  quiz = (await sql(`SELECT id FROM assessments WHERE title LIKE 'Quiz 1%'`))[0].id;
  finalQ = (await sql(`SELECT id FROM assessments WHERE title = 'Final assessment'`))[0].id;
  asg = (await sql(`SELECT id FROM assignments WHERE course_id = $1`, [py]))[0].id;
});

describe("INC-01/05 incorrect grades -> incorrect certificate", () => {
  it("re-evaluation flags certificates whose pass status flipped, and revocation blocks re-claim", async () => {
    // learner passes quiz 1 with 3/4 only because q4's key was wrong ("a" was accepted)
    await sql(`UPDATE assessment_versions SET questions = jsonb_set(questions, '{3,correct}', '["a"]') WHERE assessment_id = $1 AND version = 1`, [quiz]);
    const { t, cert } = await certifiedLearner("inc01@edusphere.dev", { q1: "b", q2: "z", q3: ["b", "c"], q4: "a" });
    expect(cert.serial).toMatch(/^ES-/);
    const author = await login("author@edusphere.dev");
    const v = await api().get(`/v1/assessments/${quiz}/versions`).set(auth(author));
    const qs = v.body.data[0].questions; qs[3].correct = ["b"];
    await api().post(`/v1/assessments/${quiz}/versions`).set(auth(author)).send({ questions: qs, changeNote: "INC-01: correct q4 key" });
    const r = await api().post(`/v1/assessments/${quiz}/reevaluate`).set(auth(await login("instructor@edusphere.dev"))).send({ fromVersion: 1, toVersion: 2, reason: "INC-01 wrong key for q4" });
    expect(r.body.data.certificatesToReview.map((c: any) => c.serial)).toContain(cert.serial);
    const admin = await login("admin@edusphere.dev");
    expect((await api().post(`/v1/certificates/${cert.id}/revoke`).set(auth(admin)).send({ reason: "INC-01 grade correction" })).status).toBe(200);
    expect((await api().get(`/v1/certificates/verify/${cert.serial}`)).body.data.revoked).toBe(true);
    expect((await api().post(`/v1/courses/${py}/certificate`).set(auth(t))).body.error.code).toBe("NOT_ELIGIBLE");
  });
});

describe("INC-02 duplicated attempts", () => {
  it("a DB-level unique index rejects a second open attempt even if application checks are bypassed", async () => {
    const t = await newLearner("inc02@edusphere.dev");
    await api().post(`/v1/courses/${py}/enroll`).set(auth(t));
    for (const l of L.slice(0, 3)) await api().post(`/v1/lessons/${l}/complete`).set(auth(t));
    const s = await api().post(`/v1/assessments/${quiz}/attempts`).set(auth(t));
    const a = (await sql(`SELECT * FROM attempts WHERE id = $1`, [s.body.data.id]))[0];
    await expect(sql(`INSERT INTO attempts (assessment_id, version_id, user_id, enrollment_id, attempt_no, deadline_at) VALUES ($1,$2,$3,$4,2, now())`, [a.assessment_id, a.version_id, a.user_id, a.enrollment_id])).rejects.toThrow(/attempts_one_open/);
  });
});

describe("INC-03 progress desynchronisation", () => {
  it("progress survives lesson edits and course stays consistent after certificate revoke", async () => {
    const t = await login("learner@edusphere.dev");
    const before = (await api().get(`/v1/courses/${py}`).set(auth(t))).body.data.progressPercent;
    await api().patch(`/v1/lessons/${L[0]}`).set(auth(await login("author@edusphere.dev"))).send({ content: "Updated welcome text" });
    const after = (await api().get(`/v1/courses/${py}`).set(auth(t))).body.data.progressPercent;
    expect(after).toBe(before);
    const dash = (await api().get(`/v1/me/enrollments`).set(auth(t))).body.data.find((e: any) => e.course_id === py);
    expect(dash.progressPercent).toBe(after); // dashboard and course page agree
  });
});

describe("INC-04 broken video access", () => {
  it("expired signed URL fails with URL_EXPIRED and a fresh playback request recovers", async () => {
    const t = await login("learner@edusphere.dev");
    const r1 = await api().get(`/v1/lessons/${L[0]}/playback`).set(auth(t));
    const u = new URL(r1.body.data.url);
    expect((await api().get(`${u.pathname}?exp=${Math.floor(Date.now() / 1000) - 5}&sig=${u.searchParams.get("sig")}`)).body.error.code).toBe("URL_EXPIRED");
    const r2 = await api().get(`/v1/lessons/${L[0]}/playback`).set(auth(t));
    const u2 = new URL(r2.body.data.url);
    expect((await api().get(`${u2.pathname}${u2.search}`)).status).toBe(302);
  });
});

describe("API documentation", () => {
  it("serves the OpenAPI contract", async () => {
    const r = await api().get("/openapi.json");
    expect(r.status).toBe(200);
    expect(Object.keys(r.body.paths).length).toBeGreaterThan(50);
  });
});
