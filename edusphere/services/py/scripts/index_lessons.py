"""Index all lesson content of all tenants for retrieval (re-runnable: unchanged lessons are skipped).
Usage: python -m scripts.index_lessons  (DATABASE_URL = target DB)"""
import asyncio
import json

from app.indexer import index_all

print(json.dumps(asyncio.run(index_all())))
