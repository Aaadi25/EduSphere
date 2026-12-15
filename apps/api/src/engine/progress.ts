/** Pure progress/assessment engine: no I/O, fully unit-testable. */
export type LessonIn = { id: string; title: string; topicId: string; prereqIds: string[]; isPreview: boolean };
export type LessonState = { id: string; state: "completed" | "unlocked" | "locked"; reason?: string };

export function lessonStates(ordered: LessonIn[], completed: Set<string>, sequential: boolean, enrolled: boolean): LessonState[] {
  let allPrevDone = true;
  return ordered.map((l) => {
    const prereqOk = l.prereqIds.every((p) => completed.has(p));
    let s: LessonState;
    if (completed.has(l.id)) s = { id: l.id, state: "completed" };
    else if (!enrolled) s = l.isPreview ? { id: l.id, state: "unlocked", reason: "PREVIEW" } : { id: l.id, state: "locked", reason: "NOT_ENROLLED" };
    else if (sequential && !allPrevDone) s = { id: l.id, state: "locked", reason: "PREVIOUS_LESSON_INCOMPLETE" };
    else if (!prereqOk) s = { id: l.id, state: "locked", reason: "PREREQUISITE_INCOMPLETE" };
    else s = { id: l.id, state: "unlocked" };
    if (!completed.has(l.id)) allPrevDone = false;
    return s;
  });
}

export type AssessmentIn = { id: string; afterLessonId: string | null; maxAttempts: number; dueAt: Date | null; passPercent: number };
export type AttemptIn = { status: string; passed: boolean | null; percent: number | null };
export type Eligibility = { canStart: boolean; reason?: string; attemptsUsed: number; attemptsLeft: number; passed: boolean; bestPercent: number; hasOpenAttempt: boolean };
export function assessmentEligibility(a: AssessmentIn, states: LessonState[], attempts: AttemptIn[], enrolled: boolean, now = new Date()): Eligibility {
  const used = attempts.length;
  const passed = attempts.some((t) => t.passed === true);
  const open = attempts.some((t) => t.status === "in_progress");
  const best = attempts.reduce((m, t) => Math.max(m, t.percent ?? 0), 0);
  const base = { attemptsUsed: used, attemptsLeft: Math.max(0, a.maxAttempts - used), passed, bestPercent: best, hasOpenAttempt: open };
  const gateDone = a.afterLessonId ? states.find((s) => s.id === a.afterLessonId)?.state === "completed" : states.every((s) => s.state === "completed");
  if (!enrolled) return { ...base, canStart: false, reason: "NOT_ENROLLED" };
  if (!gateDone) return { ...base, canStart: false, reason: "LESSON_GATE_INCOMPLETE" };
  if (a.dueAt && now > a.dueAt) return { ...base, canStart: false, reason: "PAST_DUE" };
  if (open) return { ...base, canStart: false, reason: "ATTEMPT_IN_PROGRESS" };
  if (passed) return { ...base, canStart: used < a.maxAttempts, reason: used < a.maxAttempts ? undefined : "ATTEMPT_LIMIT_REACHED" };
  if (used >= a.maxAttempts) return { ...base, canStart: false, reason: "ATTEMPT_LIMIT_REACHED" };
  return { ...base, canStart: true };
}

export function certificateEligibility(states: LessonState[], assessments: { id: string; passed: boolean }[], assignments: { id: string; passed: boolean }[]) {
  const missing: string[] = [];
  const incomplete = states.filter((s) => s.state !== "completed").length;
  if (incomplete) missing.push(`${incomplete} lesson(s) incomplete`);
  for (const a of assessments) if (!a.passed) missing.push(`assessment ${a.id} not passed`);
  for (const a of assignments) if (!a.passed) missing.push(`assignment ${a.id} not passed`);
  return { eligible: missing.length === 0, missing };
}
