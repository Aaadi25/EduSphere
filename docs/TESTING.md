# Test report (real runs, clean copy, 2026-12-15)

All numbers below come from running the exact CI commands in a clean checkout in the build sandbox. GitHub Actions run: Pending (first push by repo owner).

| Suite | Tooling | Command | Result |
|---|---|---|---|
| API unit + API + integration (real Postgres+pgvector, migrations from empty DB) | Vitest + Supertest | `npx vitest run` | **67 passed / 67**, 5 files, 7.8 s |
| Web component tests | Vitest + React Testing Library + jsdom | `npx vitest run` | **10 passed / 10**, 3 files |
| Python unit + API (HTTPX TestClient) + retrieval integration | pytest | `pytest` | **47 passed / 47** |
| AI evaluation gate (15 golden cases) | `evals/run_eval.py` | `python -m evals.run_eval` | task 1.0, groundedness 1.0, abstain 1.0, refusal 1.0, no-leak 1.0, schema 1.0, p95 12.6 ms → **pass** |
| Benchmark | `scripts/benchmark.py` | `python -m scripts.benchmark` | 12,000 MCQ gradings in 29.6 ms (all correct); analytics for 10,000 learners in 91.8 ms |
| Lint / typecheck | ESLint, tsc, ruff | `npm run lint`, `npm run typecheck`, `ruff check .` | clean (api, web, py) |
| Builds | tsc, next build | `npm run build` | api ok, web ok (17 routes) |
| Docker images | docker build | — | api image built + `/ready` ok + runs as `node`; web image built + `/login` 200 + runs as `node`; py image **Not run** locally (Docker Hub rate limit) — built in CI `images` job |
| End-to-end (Playwright) | Playwright + Chrome | screenshot script driving the real UI (login → course → quiz → AI → certificate → analytics → agent approve → admin) | 19 screenshots captured against the running stack; `e2e/` spec **Not run in CI** (optional) |
| Coverage % | — | — | Not measured (no thresholds by design) |

## What the suites prove
- **Capstone** (`apps/api/test/capstone.test.ts`, 22 tests): locked lessons, playback, enrollment, cross-tenant 404, answer keys hidden, concurrent starts, strict submit schema, concurrent duplicate submits, foreign attempt, expired attempt, attempt limit, gate, role checks, certificate forgery + concurrency, enrollment race, prerequisites, signed/duplicate webhooks.
- **Auth** (`auth.test.ts`): bad credentials, validation, role escalation, refresh rotation + reuse detection, logout, forged JWT, admin RBAC, CSRF origin with `x-forwarded-host`, health/ready/metrics, error format, pagination.
- **Workflows** (`workflows.test.ts`): authoring + audit history, invalid questions, re-evaluation (idempotent), idempotent submissions, rubric validation, re-grade reason, notifications + mock email, ICS, presigned upload + tamper, signed video, AI-down degradation, internal token, failed job recording + retry.
- **Incidents** (`incidents.test.ts`): INC-01..05 regressions + OpenAPI served.
- **Engine** (`engine.test.ts`): golden grading parity with Python, rubric, unlock/prerequisite/preview rules, attempt limit, deadline, certificate eligibility.
- **Python**: grading parity + CSV import + metadata + certificate prep + benchmark; transparent analytics; retrieval isolation (tenant, role, enrollment, deleted, revoked, retention), re-index idempotency, guard, grounded answer + audit, abstain, unauthorized course filter, refusal, provider outage fallback, prompt rollback; agent state transitions, approval permission, rejection, failure, retry with same idempotency key, max steps, tool argument validation, MCP schemas; API internal token, SSE stream, MCP adapter, AI disabled; pipeline validation/dedupe/throttling/resume.
