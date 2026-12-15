import json
from pathlib import Path

import pytest

from app import grading

GOLDEN = json.loads((Path(__file__).resolve().parents[3] / "fixtures" / "grading_golden.json").read_text())
QS = [grading.Question(**q) for q in GOLDEN["questions"]]


@pytest.mark.parametrize("case", GOLDEN["cases"], ids=lambda c: c["name"])
def test_golden_parity_with_node(case):
    g = grading.grade_mcq(QS, case["answers"])
    assert (g["score"], g["max"], g["percent"]) == (case["score"], case["max"], case["percent"])


def test_invalid_question_rejected():
    with pytest.raises(ValueError):
        grading.Question(id="q", type="single", prompt="p", options=[{"id": "a", "text": "A"}, {"id": "b", "text": "B"}], correct=["a", "b"])


def test_rubric():
    r = [grading.Criterion(id="a", criterion="A", max=10), grading.Criterion(id="b", criterion="B", max=5)]
    assert grading.aggregate_rubric(r, {"a": 7, "b": 5}) == {"total": 12, "max_total": 15, "percent": 80.0}
    for bad in ({"a": 11, "b": 0}, {"a": 1}, {"a": 1, "b": 1, "z": 1}):
        with pytest.raises(ValueError):
            grading.aggregate_rubric(r, bad)


CSV = """id,type,prompt,option_a,option_b,option_c,option_d,correct,points
q1,single,2+2?,3,4,,,b,1
q2,multi,Immutable?,list,tuple,str,,b;c,2
q3,single,bad,x,y,,,z,1
q1,single,dup,x,y,,,a,1
"""


def test_csv_import_collects_row_errors():
    out = grading.import_questions_csv(CSV)
    assert out["accepted"] == 2 and out["rejected"] == 2
    assert [e["row"] for e in out["errors"]] == [4, 5]


def test_csv_missing_columns():
    with pytest.raises(ValueError):
        grading.import_questions_csv("a,b\n1,2\n")


def test_assignment_metadata_and_late_flag():
    files = [grading.FileMeta(filename="work.py", size_bytes=2048, content_type="text/x-python"), grading.FileMeta(filename="a.exe", size_bytes=10, content_type="x")]
    out = grading.process_assignment_metadata(files, "2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z")
    assert out["late"] is True and out["all_allowed"] is False and out["files"][0]["size_kb"] == 2.0
    with pytest.raises(ValueError):
        grading.FileMeta(filename="../etc/passwd", size_bytes=1, content_type="x")


def test_certificate_prepare():
    c = grading.prepare_certificate("  lara   learner ", "Python", "ES-2026-ABCDEF1234", "2026-12-15T10:00:00Z", [{"best_percent": 80}, {"best_percent": 100}])
    assert c["learner_name"] == "Lara Learner" and c["average_score"] == 90.0 and c["issued_on"] == "2026-12-15"
    with pytest.raises(ValueError):
        grading.prepare_certificate(" ", "x", "s", "2026", [])


def test_benchmark_10k_gradings_is_fast():
    import time
    t = time.perf_counter()
    for _ in range(10_000):
        grading.grade_mcq(QS, {"q1": "b", "q2": ["a", "c"]})
    assert time.perf_counter() - t < 5  # generous bound; real timing printed by scripts/benchmark.py
