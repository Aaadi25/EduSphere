import asyncio
from pathlib import Path

from app.pipeline import Throttled, load_jsonl, prepare, run_batches

DATA = Path(__file__).resolve().parents[1] / "data" / "sample_dataset_v1.jsonl"


def resolve(r):
    return ("t-" + r.tenant_slug, None)


def test_validation_dedupe_empty():
    good, bad = load_jsonl(DATA)
    assert len(bad) == 2  # malformed json + invalid source_type
    docs, st = prepare(good, resolve)
    assert st == {"duplicates": 1, "empty": 1, "unresolved": 0}
    assert len(docs) == 5


def test_throttling_retry_partial_failure_and_resume(tmp_path):
    good, _ = load_jsonl(DATA)
    docs, _ = prepare(good, resolve)
    calls = {"n": 0}

    async def flaky(batch):
        calls["n"] += 1
        if calls["n"] in (1, 2):
            raise Throttled()
        return {"indexed": len(batch)}

    cp = tmp_path / "cp.json"
    s1 = asyncio.run(run_batches(docs, flaky, cp, batch_size=2, retries=3))
    assert s1["retries"] == 2 and s1["batches_ok"] == 3 and s1["indexed"] == 5

    async def always_throttled(batch):
        raise Throttled()

    s2 = asyncio.run(run_batches(docs, always_throttled, cp, batch_size=2))
    assert s2["skipped_by_checkpoint"] == 3 and s2["batches_failed"] == 0  # resumable: nothing re-sent
