"""Transparent learning analytics (A06). Every risk point has a named, documented rule; no ML, no hidden weights."""
from __future__ import annotations

from datetime import datetime, timezone

from pydantic import BaseModel, Field

RULES = {
    "LOW_PROGRESS": {"points": 2, "desc": "Progress below 40% after 14+ days enrolled"},
    "INACTIVE_7D": {"points": 2, "desc": "No lesson completed in the last 7 days (or never)"},
    "LOW_QUIZ_SCORE": {"points": 2, "desc": "Best quiz score below 60% or 2+ failed attempts"},
    "MISSED_ASSIGNMENT": {"points": 1, "desc": "Each assignment past due without submission (max 2)"},
}
HIGH, MEDIUM = 4, 2


class AttemptIn(BaseModel):
    percent: float = Field(ge=0, le=100)
    passed: bool


class LearnerIn(BaseModel):
    learner_id: str
    name: str = ""
    enrolled_at: datetime
    status: str = "active"
    total_lessons: int = Field(ge=0)
    completed_lessons: int = Field(ge=0)
    last_activity: datetime | None = None
    attempts: list[AttemptIn] = []
    missed_assignments: int = Field(default=0, ge=0)


class CourseAnalyticsIn(BaseModel):
    course_id: str
    as_of: datetime | None = None
    learners: list[LearnerIn] = Field(max_length=50_000)


def _aware(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def assess_learner(l: LearnerIn, now: datetime) -> dict:
    progress = 0.0 if l.total_lessons == 0 else min(100.0, l.completed_lessons / l.total_lessons * 100)
    days = (now - _aware(l.enrolled_at)).days
    reasons: list[str] = []
    if progress < 40 and days >= 14:
        reasons.append("LOW_PROGRESS")
    if progress < 100 and (l.last_activity is None or (now - _aware(l.last_activity)).days >= 7):
        reasons.append("INACTIVE_7D")
    best = max((a.percent for a in l.attempts), default=None)
    failed = sum(1 for a in l.attempts if not a.passed)
    if (best is not None and best < 60) or failed >= 2:
        reasons.append("LOW_QUIZ_SCORE")
    score = sum(RULES[r]["points"] for r in reasons) + min(l.missed_assignments, 2) * RULES["MISSED_ASSIGNMENT"]["points"]
    if l.missed_assignments:
        reasons.append("MISSED_ASSIGNMENT")
    level = "high" if score >= HIGH else "medium" if score >= MEDIUM else "low"
    return {"learner_id": l.learner_id, "name": l.name, "progress_percent": round(progress, 1), "best_quiz_percent": best,
            "risk_score": score, "risk_level": level, "reasons": [{"rule": r, "explanation": RULES[r]["desc"]} for r in reasons]}


def course_analytics(inp: CourseAnalyticsIn) -> dict:
    now = _aware(inp.as_of) if inp.as_of else datetime.now(timezone.utc)
    rows = [assess_learner(l, now) for l in inp.learners]
    n = len(rows)
    completed = sum(1 for l in inp.learners if l.total_lessons and l.completed_lessons >= l.total_lessons)
    bests = [r["best_quiz_percent"] for r in rows if r["best_quiz_percent"] is not None]
    buckets = {"0-25": 0, "25-50": 0, "50-75": 0, "75-100": 0}
    for r in rows:
        p = r["progress_percent"]
        buckets["0-25" if p < 25 else "25-50" if p < 50 else "50-75" if p < 75 else "75-100"] += 1
    return {
        "course_id": inp.course_id,
        "as_of": now.isoformat(),
        "learners": n,
        "completion_rate": round(completed / n * 100, 1) if n else 0,
        "avg_progress": round(sum(r["progress_percent"] for r in rows) / n, 1) if n else 0,
        "avg_best_quiz": round(sum(bests) / len(bests), 1) if bests else None,
        "progress_distribution": buckets,
        "risk_counts": {lvl: sum(1 for r in rows if r["risk_level"] == lvl) for lvl in ("high", "medium", "low")},
        "at_risk": sorted([r for r in rows if r["risk_level"] != "low"], key=lambda r: -r["risk_score"]),
        "rules": RULES,
        "thresholds": {"high": HIGH, "medium": MEDIUM},
        "data_note": "Computed on synthetic data with transparent rules; indicators support, not replace, instructor judgement.",
    }
