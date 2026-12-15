import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { gradeMcq, aggregateRubric, publicQuestions } from "../src/engine/grading";
import { lessonStates, assessmentEligibility, certificateEligibility } from "../src/engine/progress";

const golden = JSON.parse(fs.readFileSync(path.join(__dirname, "../../../fixtures/grading_golden.json"), "utf8"));

describe("deterministic MCQ grading (golden parity with Python)", () => {
  for (const c of golden.cases) {
    it(c.name, () => {
      const g = gradeMcq(golden.questions, c.answers);
      expect([g.score, g.max, g.percent]).toEqual([c.score, c.max, c.percent]);
    });
  }
  it("is deterministic across runs", () => {
    const a = { q1: "b", q2: ["a", "c"] };
    expect(gradeMcq(golden.questions, a)).toEqual(gradeMcq(golden.questions, a));
  });
  it("never leaks answer keys", () => {
    expect(JSON.stringify(publicQuestions(golden.questions))).not.toContain("correct");
  });
});

describe("rubric aggregation", () => {
  const r = [{ id: "a", criterion: "A", max: 10 }, { id: "b", criterion: "B", max: 5 }];
  it("sums valid scores", () => expect(aggregateRubric(r, { a: 7, b: 5 })).toMatchObject({ ok: true, total: 12, maxTotal: 15, percent: 80 }));
  it("rejects out-of-range", () => expect(aggregateRubric(r, { a: 11, b: 0 }).ok).toBe(false));
  it("rejects missing and unknown criteria", () => {
    expect(aggregateRubric(r, { a: 1 }).ok).toBe(false);
    expect(aggregateRubric(r, { a: 1, b: 1, c: 1 }).ok).toBe(false);
  });
});

describe("progress engine", () => {
  const ls = [
    { id: "l1", title: "", topicId: "t", prereqIds: [], isPreview: true },
    { id: "l2", title: "", topicId: "t", prereqIds: [], isPreview: false },
    { id: "l3", title: "", topicId: "t", prereqIds: ["l1"], isPreview: false }
  ];
  it("sequential unlock", () => {
    expect(lessonStates(ls, new Set(), true, true).map((s) => s.state)).toEqual(["unlocked", "locked", "locked"]);
    expect(lessonStates(ls, new Set(["l1"]), true, true).map((s) => s.state)).toEqual(["completed", "unlocked", "locked"]);
  });
  it("prerequisites in non-sequential course", () => {
    const s = lessonStates(ls, new Set(), false, true);
    expect(s[2]).toMatchObject({ state: "locked", reason: "PREREQUISITE_INCOMPLETE" });
    expect(s[1].state).toBe("unlocked");
  });
  it("not enrolled: only previews", () => {
    expect(lessonStates(ls, new Set(), true, false).map((s) => s.reason)).toEqual(["PREVIEW", "NOT_ENROLLED", "NOT_ENROLLED"]);
  });
  const done = lessonStates(ls, new Set(["l1", "l2", "l3"]), true, true);
  const a = { id: "a", afterLessonId: null, maxAttempts: 2, dueAt: null, passPercent: 60 };
  it("attempt limit", () => {
    expect(assessmentEligibility(a, done, [], true).canStart).toBe(true);
    expect(assessmentEligibility(a, done, [{ status: "graded", passed: false, percent: 10 }, { status: "expired", passed: false, percent: 0 }], true)).toMatchObject({ canStart: false, reason: "ATTEMPT_LIMIT_REACHED" });
  });
  it("deadline and gate", () => {
    expect(assessmentEligibility({ ...a, dueAt: new Date(Date.now() - 1000) }, done, [], true).reason).toBe("PAST_DUE");
    expect(assessmentEligibility(a, lessonStates(ls, new Set(), true, true), [], true).reason).toBe("LESSON_GATE_INCOMPLETE");
  });
  it("certificate eligibility lists what is missing", () => {
    expect(certificateEligibility(done, [{ id: "a", passed: true }], [{ id: "x", passed: true }]).eligible).toBe(true);
    const r = certificateEligibility(done, [{ id: "a", passed: false }], []);
    expect(r.eligible).toBe(false);
    expect(r.missing[0]).toContain("assessment a");
  });
});
