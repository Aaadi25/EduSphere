"""Ingestion, chunking, re-indexing and tenant/role-aware similarity retrieval over pgvector."""
from __future__ import annotations

import hashlib
import re

from pydantic import BaseModel, Field

from ..context import UserContext
from ..db import connect
from .embeddings import VERSION, embed, to_pgvector


class DocIn(BaseModel):
    tenant_id: str
    course_id: str | None = None
    source_type: str = Field(pattern="^(lesson|policy|faq)$")
    source_id: str = Field(min_length=1, max_length=100)
    title: str = Field(min_length=1, max_length=300)
    content: str = Field(max_length=200_000)
    access_scope: str = Field(default="enrolled", pattern="^(tenant|enrolled|staff)$")
    retention_until: str | None = None


def normalize(text: str) -> str:
    return re.sub(r"\s+", " ", text.replace("\x00", "")).strip()


def chunk(text: str, size: int = 400, overlap: int = 60) -> list[str]:
    text = normalize(text)
    if not text:
        return []
    out, i = [], 0
    while i < len(text):
        out.append(text[i:i + size])
        if i + size >= len(text):
            break
        i += size - overlap
    return out


async def ingest(docs: list[DocIn]) -> dict:
    """Idempotent: unchanged content_hash is skipped; changed content replaces chunks (re-index)."""
    stats = {"indexed": 0, "skipped_unchanged": 0, "empty": 0}
    async with await connect() as conn:
        for d in docs:
            content = normalize(d.content)
            h = hashlib.sha256(f"{d.title}\n{content}".encode()).hexdigest()
            cur = await conn.execute("SELECT id, content_hash FROM ai_documents WHERE tenant_id=%s AND source_type=%s AND source_id=%s", (d.tenant_id, d.source_type, d.source_id))
            row = await cur.fetchone()
            if row and row["content_hash"] == h:
                stats["skipped_unchanged"] += 1
                continue
            pieces = chunk(content)
            if not pieces:
                stats["empty"] += 1
                continue
            async with conn.transaction():
                cur = await conn.execute(
                    """INSERT INTO ai_documents (tenant_id, course_id, source_type, source_id, title, access_scope, content_hash, retention_until)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
                       ON CONFLICT (tenant_id, source_type, source_id) DO UPDATE SET title=EXCLUDED.title, access_scope=EXCLUDED.access_scope,
                         content_hash=EXCLUDED.content_hash, updated_at=now(), deleted_at=NULL RETURNING id""",
                    (d.tenant_id, d.course_id, d.source_type, d.source_id, d.title, d.access_scope, h, d.retention_until))
                doc_id = (await cur.fetchone())["id"]
                await conn.execute("DELETE FROM ai_chunks WHERE document_id=%s", (doc_id,))
                for i, p in enumerate(pieces):
                    await conn.execute("INSERT INTO ai_chunks (document_id, tenant_id, chunk_index, content, embedding, embedding_version) VALUES (%s,%s,%s,%s,%s::vector,%s)",
                                       (doc_id, d.tenant_id, i, p, to_pgvector(embed(f"{d.title}. {p}")), VERSION))
            stats["indexed"] += 1
    return stats


async def retrieve(ctx: UserContext, query: str, course_id: str | None = None, k: int = 4, min_score: float = 0.15) -> list[dict]:
    """Authorization is part of the SQL WHERE clause, so unauthorized rows are never even ranked."""
    allowed_enrolled = list(set(ctx.course_ids) | set(ctx.staff_course_ids))
    sql = """
      SELECT c.content, c.chunk_index, d.id AS document_id, d.title, d.source_type, d.source_id, d.course_id,
             1 - (c.embedding <=> %(q)s::vector) AS score
        FROM ai_chunks c JOIN ai_documents d ON d.id = c.document_id
       WHERE c.tenant_id = %(tenant)s AND d.tenant_id = %(tenant)s
         AND d.deleted_at IS NULL AND d.revoked_at IS NULL
         AND (d.retention_until IS NULL OR d.retention_until > now())
         AND c.embedding_version = %(ver)s
         AND ( d.access_scope = 'tenant'
            OR (d.access_scope = 'enrolled' AND d.course_id = ANY(%(enrolled)s::uuid[]))
            OR (d.access_scope = 'staff' AND d.course_id = ANY(%(staff)s::uuid[])) )
         AND (%(course)s::uuid IS NULL OR d.course_id = %(course)s::uuid)
       ORDER BY c.embedding <=> %(q)s::vector LIMIT %(k)s"""
    async with await connect() as conn:
        cur = await conn.execute(sql, {"q": to_pgvector(embed(query)), "tenant": ctx.tenant_id, "ver": VERSION, "enrolled": allowed_enrolled,
                                       "staff": ctx.staff_course_ids, "course": course_id, "k": k})
        rows = await cur.fetchall()
    return [dict(r, score=round(float(r["score"]), 4), document_id=str(r["document_id"]), course_id=str(r["course_id"]) if r["course_id"] else None)
            for r in rows if float(r["score"]) >= min_score]


async def soft_delete(tenant_id: str, source_type: str, source_id: str) -> int:
    async with await connect() as conn:
        cur = await conn.execute("UPDATE ai_documents SET deleted_at = now() WHERE tenant_id=%s AND source_type=%s AND source_id=%s AND deleted_at IS NULL", (tenant_id, source_type, source_id))
        return cur.rowcount
