import { describe, it, expect, beforeAll } from "vitest";
import { api, auth, login, resetAndSeed, courseId, lessonsOf, sql, newLearner } from "./helpers";

let author: string, instructor: string, assessor: string, py: string;
beforeAll(async () => {
  await resetAndSeed();
  [author, instructor, assessor] = await Promise.all(["author", "instructor", "assessor"].map((r) => login(`${r}@edusphere.dev`)));
  py = await courseId("Python Foundations");
});

describe("course authoring + change history (A10 governance)", () => {
  it("author builds a course; every change is versioned and audited", async () => {
    const c = await api().post("/v1/courses").set(auth(author)).send({ title: "Testing 101", description: "d", category: "qa" });
    expect(c.status).toBe(201);
    const id = c.body.data.id;
    expect((await api().post(`/v1/courses/${id}/publish`).set(auth(author)).send({})).body.error.code).toBe("EMPTY_COURSE");
    const t = await api().post(`/v1/courses/${id}/topics`).set(auth(author)).send({ title: "Basics" });
    const l = await api().post(`/v1/courses/${id}/lessons`).set(auth(author)).send({ topicId: t.body.data.id, title: "Intro", content: "hello" });
    expect(l.status).toBe(201);
    await api().patch(`/v1/lessons/${l.body.data.id}`).set(auth(author)).send({ content: "updated" });
    expect((await api().post(`/v1/courses/${id}/publish`).set(auth(author)).send({})).body.data.status).toBe("published");
    const h = await api().get(`/v1/courses/${id}/history`).set(auth(author));
    expect(h.body.data.map((x: any) => x.action)).toEqual(expect.arrayContaining(["course.create", "lesson.create", "lesson.update", "course.published"]));
    // other author (not staff) cannot edit
    const other = await api().patch(`/v1/courses/${id}`).set(auth(instructor)).send({ title: "Hijack" });
    expect(other.body.error.code).toBe("NOT_COURSE_STAFF");
  });
  it("rejects invalid question definitions", async () => {
    const bad = await api().post(`/v1/courses/${py}/assessments`).set(auth(author)).send({ title: "Bad", questions: [{ id: "q", type: "single", prompt: "p", options: [{ id: "a", text: "A" }, { id: "b", text: "B" }], correct: ["z"] }] });
    expect(bad.body.error.code).toBe("VALIDATION_ERROR");
  });
});

describe("re-evaluation after an answer-key fix (A07 + incident INC-01)", () => {
  it("regrades attempts of v1 with the corrected v2 key and audits every change", async () => {
    const quiz = (await sql(`SELECT id FROM assessments WHERE title LIKE 'Quiz 1%'`))[0].id;
    const v = await api().get(`/v1/assessments/${quiz}/versions`).set(auth(author));
    const qs = v.body.data[0].questions;
    qs[1].correct = ["c"]; // pretend the original key for q2 was wrong
    const nv = await api().post(`/v1/assessments/${quiz}/versions`).set(auth(author)).send({ questions: qs, changeNote: "Fix q2 key" });
    expect(nv.body.data.version).toBe(2);
    expect((await api().post(`/v1/assessments/${quiz}/reevaluate`).set(auth(author)).send({ fromVersion: 1, toVersion: 2, reason: "key fix" })).status).toBe(403); // authors cannot regrade
    const r = await api().post(`/v1/assessments/${quiz}/reevaluate`).set(auth(instructor)).send({ fromVersion: 1, toVersion: 2, reason: "Answer key for q2 corrected" });
    expect(r.status).toBe(200);
    expect(r.body.data.regraded).toBeGreaterThan(0);
    expect(r.body.data.changed.length).toBeGreaterThan(0);
    const audits = await sql(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'attempt.reevaluated'`);
    expect(audits[0].n).toBe(r.body.data.changed.length);
    // idempotent: running again changes nothing
    const again = await api().post(`/v1/assessments/${quiz}/reevaluate`).set(auth(instructor)).send({ fromVersion: 1, toVersion: 2, reason: "Answer key for q2 corrected" });
    expect(again.body.data.changed).toHaveLength(0);
  });
});

describe("assignments: idempotent submission and rubric grading", () => {
  let asg: string, learner: string, subId: string;
  beforeAll(async () => {
    asg = (await sql(`SELECT id FROM assignments WHERE course_id=$1`, [py]))[0].id;
    learner = await login("learner@edusphere.dev");
  });
  it("requires an idempotency key and dedupes retries", async () => {
    expect((await api().post(`/v1/assignments/${asg}/submissions`).set(auth(learner)).send({ textAnswer: "x" })).body.error.code).toBe("IDEMPOTENCY_KEY_REQUIRED");
    const rs = await Promise.all(Array.from({ length: 3 }, () => api().post(`/v1/assignments/${asg}/submissions`).set(auth(learner)).set("Idempotency-Key", "lara-try-0001").send({ textAnswer: "my answer" })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(new Set(rs.map((r) => r.body.data.id)).size).toBe(1);
    subId = rs[0].body.data.id;
  });
  it("validates rubric scores and enforces assessor role", async () => {
    expect((await api().post(`/v1/submissions/${subId}/grade`).set(auth(assessor)).send({ scores: { correctness: 50, style: 1, tests: 1 } })).body.error.code).toBe("INVALID_RUBRIC_SCORES");
    expect((await api().post(`/v1/submissions/${subId}/grade`).set(auth(author)).send({ scores: { correctness: 5, style: 1, tests: 1 } })).body.error.code).toBe("NOT_COURSE_STAFF");
    const g = await api().post(`/v1/submissions/${subId}/grade`).set(auth(assessor)).send({ scores: { correctness: 5, style: 1, tests: 1 }, feedback: "ok" });
    expect(g.status).toBe(201);
    expect(Number(g.body.data.total)).toBe(7);
  });
  it("re-grading needs a reason and creates a new revision", async () => {
    expect((await api().post(`/v1/submissions/${subId}/grade`).set(auth(assessor)).send({ scores: { correctness: 9, style: 4, tests: 4 } })).body.error.code).toBe("REASON_REQUIRED");
    const g = await api().post(`/v1/submissions/${subId}/grade`).set(auth(assessor)).send({ scores: { correctness: 9, style: 4, tests: 4 }, reason: "Appeal accepted" });
    expect(g.body.data.revision).toBe(2);
    const n = await api().get("/v1/me/notifications").set(auth(learner));
    expect(n.body.data.filter((x: any) => x.type === "graded").length).toBe(2);
    expect((await sql(`SELECT count(*)::int AS n FROM email_outbox`))[0].n).toBeGreaterThan(0);
  });
  it("exports the due date as a calendar file (mock calendar)", async () => {
    const r = await api().get(`/v1/assignments/${asg}/calendar.ics`).set(auth(learner));
    expect(r.text).toContain("BEGIN:VEVENT");
  });
});

describe("integrations (MOCK storage + video)", () => {
  it("presigned upload works, tampered signature fails, file attaches to submission", async () => {
    const t = await newLearner("uploader@edusphere.dev");
    await api().post(`/v1/courses/${py}/enroll`).set(auth(t));
    expect((await api().post("/v1/uploads").set(auth(t)).send({ filename: "a.exe", contentType: "application/x-msdownload", sizeBytes: 10 })).status).toBe(400);
    const p = await api().post("/v1/uploads").set(auth(t)).send({ filename: "work.txt", contentType: "text/plain", sizeBytes: 5 });
    const u = new URL(p.body.data.uploadUrl);
    const bad = await api().put(`${u.pathname}?exp=${u.searchParams.get("exp")}&sig=${"0".repeat(64)}`).set("content-type", "text/plain").send("hello");
    expect(bad.status).toBe(403);
    const ok = await api().put(`${u.pathname}${u.search}`).set("content-type", "text/plain").send("hello");
    expect(ok.body.data.sizeBytes).toBe(5);
    const asg = (await sql(`SELECT id FROM assignments WHERE course_id=$1`, [py]))[0].id;
    expect((await api().post(`/v1/assignments/${asg}/submissions`).set(auth(t)).set("Idempotency-Key", "upl-0000001").send({ textAnswer: "see file", fileKey: p.body.data.key })).status).toBe(201);
    const other = await login("learner2@edusphere.dev");
    expect((await api().post(`/v1/assignments/${asg}/submissions`).set(auth(other)).set("Idempotency-Key", "steal-00001").send({ textAnswer: "x", fileKey: p.body.data.key })).body.error.code).toBe("FILE_NOT_OWNED");
  });
  it("signed playback URL redirects; expired or tampered URLs are refused", async () => {
    const learner = await login("learner@edusphere.dev");
    const L = await lessonsOf(py);
    const r = await api().get(`/v1/lessons/${L[0]}/playback`).set(auth(learner));
    expect(r.body.data.provider).toContain("MOCK");
    const u = new URL(r.body.data.url);
    expect((await api().get(`${u.pathname}${u.search}`)).status).toBe(302);
    expect((await api().get(`${u.pathname}?exp=${u.searchParams.get("exp")}&sig=${"a".repeat(64)}`)).body.error.code).toBe("BAD_SIGNATURE");
    expect((await api().get(`${u.pathname}?exp=1000&sig=${u.searchParams.get("sig")}`)).body.error.code).toBe("URL_EXPIRED");
  });
});

describe("failure paths: jobs and AI degradation", () => {
  it("AI unavailable returns a safe 503 and core APIs keep working", async () => {
    const learner = await login("learner@edusphere.dev");
    const r = await api().post("/v1/ai/ask").set(auth(learner)).send({ question: "What is a tuple?" });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe("AI_UNAVAILABLE");
    expect((await api().get(`/v1/courses/${py}`).set(auth(learner))).status).toBe(200);
  });
  it("internal tool endpoints require the internal token", async () => {
    expect((await api().post("/v1/internal/notifications").send({})).body.error.code).toBe("INTERNAL_ONLY");
  });
  it("failed jobs are recorded and can be retried by an admin", async () => {
    const { runWithRetry } = await import("../src/lib/jobs");
    await runWithRetry("notify", { userId: "00000000-0000-0000-0000-000000000000", type: "x", title: "t", body: "b", dedupeKey: "fail-1" });
    const admin = await login("admin@edusphere.dev");
    const f = await api().get("/v1/admin/failed-jobs").set(auth(admin));
    expect(f.body.data[0]).toMatchObject({ job_name: "notify", attempts: 3 });
    expect((await api().post("/v1/admin/failed-jobs/retry").set(auth(admin))).body.data.retried).toBe(0);
  });
});
