# Sample dataset v1 (synthetic)
- File: `sample_dataset_v1.jsonl`. Hand-written synthetic records; no real people or institutions.
- Deliberately includes: a duplicate event (e1), empty content (e5), a malformed line, an invalid source_type (e7),
  an indirect prompt-injection document (e4), a staff-only document (e3) and another tenant's secret (e6).
- Transformations: JSON schema validation -> whitespace normalization -> event-id and content-hash dedupe ->
  400-char chunks with 60-char overlap -> hash-64-v1 embedding -> idempotent upsert (content_hash) -> checkpointed batches.
- Limitations: hashing embeddings capture keyword overlap only, not semantics; English only.
