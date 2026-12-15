"""Grading + analytics micro-benchmark. Usage: python -m scripts.benchmark"""
import json
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from app.analytics import CourseAnalyticsIn, course_analytics
from app.grading import Question, grade_mcq

g = json.loads((Path(__file__).resolve().parents[3] / "fixtures" / "grading_golden.json").read_text())
qs = [Question(**q) for q in g["questions"]]
t = time.perf_counter()
for c in g["cases"] * 2000:
    assert grade_mcq(qs, c["answers"])["score"] == c["score"]
grade_ms = (time.perf_counter() - t) * 1000
now = datetime.now(timezone.utc)
learners = [{"learner_id": str(i), "enrolled_at": now - timedelta(days=i % 40), "total_lessons": 10, "completed_lessons": i % 11, "last_activity": now - timedelta(days=i % 15),
             "attempts": [{"percent": (i * 7) % 100, "passed": (i * 7) % 100 >= 60}], "missed_assignments": i % 3} for i in range(10_000)]
t = time.perf_counter()
course_analytics(CourseAnalyticsIn(course_id="bench", learners=learners))
an_ms = (time.perf_counter() - t) * 1000
print(json.dumps({"mcq_gradings": len(g["cases"]) * 2000, "mcq_total_ms": round(grade_ms, 1), "mcq_correct": True, "analytics_learners": 10_000, "analytics_ms": round(an_ms, 1)}))
