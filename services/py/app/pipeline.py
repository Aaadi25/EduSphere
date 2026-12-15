"""Reproducible knowledge pipeline: validate -> normalize -> dedupe -> chunk -> embed -> batch upsert.
Idempotent (content hashes), resumable (checkpoint file), observable (stats), tolerant of malformed rows,
empty content, duplicate events, throttling (bounded retries) and partial failures."""
from __future__ import annotations

import asyncio
import hashlib
import json
from pathlib import Path
from typing import Awaitable, Callable

from pydantic import BaseModel, Field, ValidationError

from .ai.retrieval import DocIn, normalize


class RawRecord(BaseModel, extra="forbid"):
    event_id: str = Field(min_length=2)
    tenant_slug: str
    course_title: str | None = None
    source_type: str = Field(pattern="^(lesson|policy|faq)$")
    source_id: str
    title: str = Field(min_length=1)
    content: str
    access_scope: str = Field(default="enrolled", pattern="^(tenant|enrolled|staff)$")


class Throttled(Exception):
    pass


def load_jsonl(path: Path) -> tuple[list[RawRecord], list[dict]]:
    good, bad = [], []
    for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        if not line.strip():
            continue
        try:
            good.append(RawRecord.model_validate(json.loads(line)))
        except (json.JSONDecodeError, ValidationError) as e:
            bad.append({"line": n, "error": str(e).splitlines()[0][:160]})
    return good, bad


def prepare(records: list[RawRecord], resolve: Callable[[RawRecord], tuple[str, str | None] | None]) -> tuple[list[DocIn], dict]:
    stats = {"duplicates": 0, "empty": 0, "unresolved": 0}
    seen_events, seen_hash, docs = set(), set(), []
    for r in records:
        if r.event_id in seen_events:
            stats["duplicates"] += 1
            continue
        seen_events.add(r.event_id)
        content = normalize(r.content)
        if not content:
            stats["empty"] += 1
            continue
        h = hashlib.sha256(f"{r.tenant_slug}|{r.source_type}|{r.source_id}|{content}".encode()).hexdigest()
        if h in seen_hash:
            stats["duplicates"] += 1
            continue
        seen_hash.add(h)
        ids = resolve(r)
        if not ids:
            stats["unresolved"] += 1
            continue
        docs.append(DocIn(tenant_id=ids[0], course_id=ids[1], source_type=r.source_type, source_id=r.source_id, title=r.title, content=content, access_scope=r.access_scope))
    return docs, stats


async def run_batches(docs: list[DocIn], sink: Callable[[list[DocIn]], Awaitable[dict]], checkpoint: Path, batch_size: int = 5, retries: int = 3) -> dict:
    done = set(json.loads(checkpoint.read_text())) if checkpoint.exists() else set()
    stats = {"batches_ok": 0, "batches_failed": 0, "skipped_by_checkpoint": 0, "retries": 0, "indexed": 0, "skipped_unchanged": 0}
    for i in range(0, len(docs), batch_size):
        batch = docs[i:i + batch_size]
        key = hashlib.sha256("|".join(f"{d.source_type}:{d.source_id}" for d in batch).encode()).hexdigest()[:16]
        if key in done:
            stats["skipped_by_checkpoint"] += 1
            continue
        for attempt in range(retries + 1):
            try:
                r = await sink(batch)
                stats["indexed"] += r.get("indexed", 0)
                stats["skipped_unchanged"] += r.get("skipped_unchanged", 0)
                stats["batches_ok"] += 1
                done.add(key)
                checkpoint.write_text(json.dumps(sorted(done)))
                break
            except Throttled:
                stats["retries"] += 1
                if attempt == retries:
                    stats["batches_failed"] += 1
                else:
                    await asyncio.sleep(0.01 * 2 ** attempt)
    return stats
