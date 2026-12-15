"""Lesson indexing for retrieval. Re-runnable: unchanged lessons are skipped by ingest()."""
from __future__ import annotations

import asyncio
import logging

import psycopg

from .ai.retrieval import DocIn, ingest
from .config import get_settings

log = logging.getLogger("indexer")
POLICY = "A certificate is issued when all lessons are complete, every assessment is passed and every assignment is graded at or above its pass mark."


def _load_docs() -> list[DocIn]:
    with psycopg.connect(get_settings().database_url.replace("postgres://", "postgresql://", 1), connect_timeout=15) as c:
        rows = c.execute("SELECT c.tenant_id::text, l.course_id::text, l.id::text, l.title, l.content FROM lessons l JOIN courses c ON c.id = l.course_id WHERE c.deleted_at IS NULL").fetchall()
    docs = [DocIn(tenant_id=t, course_id=cid, source_type="lesson", source_id=lid, title=ti, content=co, access_scope="enrolled") for t, cid, lid, ti, co in rows]
    if rows:
        docs.append(DocIn(tenant_id=rows[0][0], source_type="policy", source_id="certificate-policy", title="Certificate policy", content=POLICY, access_scope="tenant"))
    return docs


async def index_all() -> dict:
    docs = await asyncio.to_thread(_load_docs)
    if not docs:
        return {"indexed": 0, "reason": "no lessons"}
    return await ingest(docs)


async def index_on_startup(attempts: int = 30, wait_s: float = 60) -> None:
    """Used when INDEX_ON_STARTUP=true (e.g. Render): waits for migrations/seed, then indexes once."""
    for i in range(attempts):
        try:
            res = await index_all()
            if res.get("reason") != "no lessons":
                log.info("startup indexing done: %s", res)
                return
            log.info("startup indexing: no lessons yet (attempt %d)", i + 1)
        except Exception as e:  # DB asleep or schema not migrated yet
            log.warning("startup indexing failed (attempt %d): %s", i + 1, e)
        await asyncio.sleep(wait_s)
