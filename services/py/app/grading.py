"""Deterministic grading + content utilities (A05). Parity with apps/api/src/engine/grading.ts via fixtures/grading_golden.json."""
from __future__ import annotations

import csv
import io
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator


class Option(BaseModel):
    id: str = Field(min_length=1, max_length=40)
    text: str = Field(min_length=1, max_length=500)


class Question(BaseModel):
    id: str = Field(min_length=1, max_length=40)
    type: Literal["single", "multi"]
    prompt: str = Field(min_length=1)
    options: list[Option] = Field(min_length=2, max_length=10)
    correct: list[str] = Field(min_length=1)
    points: int = Field(default=1, ge=1, le=100)

    @model_validator(mode="after")
    def _check(self) -> "Question":
        ids = {o.id for o in self.options}
        if not set(self.correct) <= ids:
            raise ValueError("correct must reference option ids")
        if self.type == "single" and len(self.correct) != 1:
            raise ValueError("single questions need exactly one correct option")
        return self


def _round2(x: float) -> float:
    # match JS Math.round(x*100)/100 (half up for positive numbers)
    import math
    return math.floor(x * 100 + 0.5) / 100


def grade_mcq(questions: list[Question], answers: dict[str, str | list[str]]) -> dict:
    score = 0
    max_score = 0
    per = []
    for q in questions:
        max_score += q.points
        raw = answers.get(q.id)
        given = [] if raw is None else (raw if isinstance(raw, list) else [raw])
        ok = sorted(set(given)) == sorted(set(q.correct))
        if ok:
            score += q.points
        per.append({"question_id": q.id, "correct": ok, "points": q.points if ok else 0})
    percent = 0 if max_score == 0 else _round2(score / max_score * 100)
    return {"score": score, "max": max_score, "percent": percent, "per_question": per}


class Criterion(BaseModel):
    id: str
    criterion: str
    max: int = Field(ge=1, le=100)


def aggregate_rubric(rubric: list[Criterion], scores: dict[str, float]) -> dict:
    unknown = set(scores) - {c.id for c in rubric}
    if unknown:
        raise ValueError(f"unknown criteria: {','.join(sorted(unknown))}")
    for c in rubric:
        if c.id not in scores:
            raise ValueError(f"missing score for {c.id}")
        if not (0 <= scores[c.id] <= c.max):
            raise ValueError(f"score for {c.id} must be 0..{c.max}")
    total = sum(scores[c.id] for c in rubric)
    mx = sum(c.max for c in rubric)
    return {"total": total, "max_total": mx, "percent": _round2(total / mx * 100) if mx else 0}


class CsvRowError(BaseModel):
    row: int
    error: str


def import_questions_csv(text: str) -> dict:
    """CSV columns: id,type,prompt,option_a,option_b,option_c,option_d,correct(;-separated letters),points"""
    reader = csv.DictReader(io.StringIO(text))
    required = {"id", "type", "prompt", "option_a", "option_b", "correct"}
    if not reader.fieldnames or not required <= set(reader.fieldnames):
        raise ValueError(f"CSV must have columns: {', '.join(sorted(required))}")
    questions, errors, seen = [], [], set()
    for i, row in enumerate(reader, start=2):
        try:
            opts = [Option(id=k[-1], text=row[k].strip()) for k in ("option_a", "option_b", "option_c", "option_d") if row.get(k) and row[k].strip()]
            q = Question(id=row["id"].strip(), type=row["type"].strip(), prompt=row["prompt"].strip(), options=opts,
                         correct=[c.strip() for c in row["correct"].split(";") if c.strip()], points=int(row.get("points") or 1))
            if q.id in seen:
                raise ValueError(f"duplicate id {q.id}")
            seen.add(q.id)
            questions.append(q)
        except Exception as e:  # collect row errors, never abort whole import
            errors.append(CsvRowError(row=i, error=str(e).splitlines()[0][:200]))
    return {"questions": [q.model_dump() for q in questions], "errors": [e.model_dump() for e in errors], "accepted": len(questions), "rejected": len(errors)}


ALLOWED_EXT = {"pdf", "txt", "png", "jpg", "jpeg", "zip", "py", "md"}


class FileMeta(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    size_bytes: int = Field(ge=1, le=2_097_152)
    content_type: str

    @field_validator("filename")
    @classmethod
    def _safe(cls, v: str) -> str:
        if "/" in v or "\\" in v or ".." in v:
            raise ValueError("filename must not contain path separators")
        return v


def process_assignment_metadata(files: list[FileMeta], due_at: str | None, submitted_at: str) -> dict:
    from datetime import datetime
    out = []
    for f in files:
        ext = f.filename.rsplit(".", 1)[-1].lower() if "." in f.filename else ""
        out.append({"filename": f.filename, "extension": ext, "allowed": ext in ALLOWED_EXT, "size_kb": round(f.size_bytes / 1024, 1)})
    late = False
    if due_at:
        late = datetime.fromisoformat(submitted_at.replace("Z", "+00:00")) > datetime.fromisoformat(due_at.replace("Z", "+00:00"))
    return {"files": out, "all_allowed": all(f["allowed"] for f in out), "total_kb": round(sum(f.size_bytes for f in files) / 1024, 1), "late": late}


def prepare_certificate(learner_name: str, course_title: str, serial: str, issued_at: str, scores: list[dict]) -> dict:
    if not learner_name.strip() or not course_title.strip():
        raise ValueError("learner_name and course_title are required")
    avg = round(sum(s.get("best_percent", 0) for s in scores) / len(scores), 1) if scores else None
    return {"learner_name": " ".join(learner_name.split()).title(), "course_title": course_title.strip(), "serial": serial,
            "issued_on": issued_at[:10], "average_score": avg, "verify_path": f"/verify/{serial}"}
