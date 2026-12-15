"""Usage: python -m scripts.run_pipeline [path]  (DATABASE_URL must point at a migrated + seeded DB)"""
import asyncio
import json
import sys
from pathlib import Path

import psycopg

from app.ai.retrieval import ingest
from app.config import get_settings
from app.pipeline import load_jsonl, prepare, run_batches


def main() -> None:
    path = Path(sys.argv[1] if len(sys.argv) > 1 else "data/sample_dataset_v1.jsonl")
    good, bad = load_jsonl(path)
    with psycopg.connect(get_settings().database_url) as c:
        tenants = dict(c.execute("SELECT slug, id::text FROM tenants").fetchall())
        courses = {(t, title): cid for t, title, cid in c.execute("SELECT t.slug, c.title, c.id::text FROM courses c JOIN tenants t ON t.id=c.tenant_id").fetchall()}

    def resolve(r):
        tid = tenants.get(r.tenant_slug)
        if not tid:
            return None
        return tid, courses.get((r.tenant_slug, r.course_title)) if r.course_title else None

    docs, prep = prepare(good, resolve)
    stats = asyncio.run(run_batches(docs, ingest, Path(".pipeline_checkpoint.json")))
    print(json.dumps({"malformed": bad, "prepared": len(docs), **prep, **stats}, indent=2))


if __name__ == "__main__":
    main()
