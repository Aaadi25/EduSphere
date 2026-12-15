## What changed
## Why
## Type
- [ ] Feature  - [ ] Fix  - [ ] Migration  - [ ] Prompt / agent / tool change  - [ ] Assessment content
## Migration review (if migrations/ changed)
- [ ] Forward-only, runs in a transaction, tested from empty DB in CI
- [ ] Locking impact considered (no long table rewrites on large tables)
- [ ] Rollback / restore plan written below
## Prompt / agent review (if prompts/, tools or evals changed)
- [ ] New version file (never edit an approved version in place), owner + rationale filled
- [ ] Before/after examples pasted below
- [ ] `python -m evals.run_eval` passes; security metrics (refusal, no_leak) at 100%
- [ ] Cost / latency impact noted
## Tests
- [ ] CI green (api, web, py, eval)
