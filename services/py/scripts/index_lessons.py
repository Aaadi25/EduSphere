"""Index all lesson content of all tenants for retrieval (re-runnable: unchanged lessons are skipped).
Usage: python -m scripts.index_lessons  (DATABASE_URL = target DB)"""
import asyncio
import json

import psycopg

from app.ai.retrieval import DocIn, ingest
from app.config import get_settings

with psycopg.connect(get_settings().database_url.replace("postgres://", "postgresql://", 1)) as c:
    rows = c.execute("SELECT c.tenant_id::text, l.course_id::text, l.id::text, l.title, l.content FROM lessons l JOIN courses c ON c.id = l.course_id WHERE c.deleted_at IS NULL").fetchall()
docs = [DocIn(tenant_id=t, course_id=cid, source_type="lesson", source_id=lid, title=ti, content=co, access_scope="enrolled") for t, cid, lid, ti, co in rows]
docs.append(DocIn(tenant_id=rows[0][0], source_type="policy", source_id="certificate-policy", title="Certificate policy",
                  content="A certificate is issued when all lessons are complete, every assessment is passed and every assignment is graded at or above its pass mark.", access_scope="tenant") if rows else None)
print(json.dumps(asyncio.run(ingest([d for d in docs if d]))))
