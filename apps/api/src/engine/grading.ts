/** Deterministic grading. Parity with services/py (shared fixture: tests/fixtures/grading_golden.json). */
export type Question = { id: string; type: "single" | "multi"; prompt: string; options: { id: string; text: string }[]; correct: string[]; points: number };
export type Answers = Record<string, string | string[]>;

export function gradeMcq(questions: Question[], answers: Answers) {
  let score = 0, max = 0;
  const perQuestion = questions.map((q) => {
    max += q.points;
    const raw = answers[q.id];
    const given = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
    const g = [...new Set(given)].sort(), c = [...new Set(q.correct)].sort();
    const correct = g.length === c.length && g.every((v, i) => v === c[i]);
    if (correct) score += q.points;
    return { questionId: q.id, correct, points: correct ? q.points : 0 };
  });
  return { score, max, percent: max === 0 ? 0 : Math.round((score / max) * 10000) / 100, perQuestion };
}

/** Strip answer keys before sending questions to learners. */
export const publicQuestions = (qs: Question[]) => qs.map(({ correct: _c, ...q }) => q);

export type Criterion = { id: string; criterion: string; max: number };
export function aggregateRubric(rubric: Criterion[], scores: Record<string, number>) {
  const unknown = Object.keys(scores).filter((k) => !rubric.some((r) => r.id === k));
  if (unknown.length) return { ok: false as const, error: `Unknown criteria: ${unknown.join(",")}` };
  for (const r of rubric) {
    const s = scores[r.id];
    if (s === undefined) return { ok: false as const, error: `Missing score for ${r.id}` };
    if (!Number.isFinite(s) || s < 0 || s > r.max) return { ok: false as const, error: `Score for ${r.id} must be 0..${r.max}` };
  }
  const total = rubric.reduce((a, r) => a + scores[r.id], 0);
  const maxTotal = rubric.reduce((a, r) => a + r.max, 0);
  return { ok: true as const, total, maxTotal, percent: maxTotal ? Math.round((total / maxTotal) * 10000) / 100 : 0 };
}
