from datetime import datetime, timedelta, timezone

from app.analytics import CourseAnalyticsIn, course_analytics

NOW = datetime(2026, 12, 15, tzinfo=timezone.utc)


def L(i, done, days_enrolled, last_days, attempts=(), missed=0):
    return {"learner_id": f"u{i}", "name": f"L{i}", "enrolled_at": NOW - timedelta(days=days_enrolled), "total_lessons": 5, "completed_lessons": done,
            "last_activity": None if last_days is None else NOW - timedelta(days=last_days), "attempts": [{"percent": p, "passed": p >= 60} for p in attempts], "missed_assignments": missed}


def test_rules_are_transparent_and_deterministic():
    inp = CourseAnalyticsIn(course_id="c", as_of=NOW, learners=[L(1, 5, 30, 1, [100]), L(2, 1, 30, 20, [25, 25], 1), L(3, 2, 20, 2, [50])])
    out = course_analytics(inp)
    assert out == course_analytics(inp)
    by = {r["learner_id"]: r for r in out["at_risk"]}
    assert "u1" not in by
    assert by["u2"]["risk_level"] == "high" and {x["rule"] for x in by["u2"]["reasons"]} == {"LOW_PROGRESS", "INACTIVE_7D", "LOW_QUIZ_SCORE", "MISSED_ASSIGNMENT"}
    assert by["u2"]["risk_score"] == 7
    assert by["u3"]["risk_level"] == "medium" and [x["rule"] for x in by["u3"]["reasons"]] == ["LOW_QUIZ_SCORE"]
    assert out["completion_rate"] == 33.3 and out["risk_counts"] == {"high": 1, "medium": 1, "low": 1}


def test_new_learner_not_flagged_for_low_progress():
    out = course_analytics(CourseAnalyticsIn(course_id="c", as_of=NOW, learners=[L(1, 0, 3, None)]))
    assert out["at_risk"][0]["reasons"] == [{"rule": "INACTIVE_7D", "explanation": "No lesson completed in the last 7 days (or never)"}]
    assert out["at_risk"][0]["risk_level"] == "medium"


def test_empty_cohort():
    out = course_analytics(CourseAnalyticsIn(course_id="c", learners=[]))
    assert out["learners"] == 0 and out["avg_best_quiz"] is None


def test_invalid_input_rejected():
    import pytest
    from pydantic import ValidationError
    with pytest.raises(ValidationError):
        CourseAnalyticsIn(course_id="c", learners=[{"learner_id": "x", "enrolled_at": "nope", "total_lessons": -1, "completed_lessons": 0}])
