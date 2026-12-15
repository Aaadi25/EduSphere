# Coverage matrix (brief sections 6–9)

Status: **Done** = implemented and tested here · **Mock** = works end-to-end against a labelled mock provider · **Partial** = part done, rest listed · **Not done**.

| # | Assessment | Status | Proof |
|---|---|---|---|
| A01 | Learner + author frontend: dashboard, catalog, lesson player, quiz with timer, assignment submission, course builder, admin reporting, responsive, accessible | Done | `apps/web/src/app/(app)/*`, RTL tests (10), screenshots 01–19 (incl. mobile + dark mode) |
| A02 | Backend APIs: hierarchy, enrollment, progress, attempts, submissions, grading, feedback, certificates | Done | `apps/api/src/modules/*`, 60 endpoints in `openapi.yaml`, Supertest suites |
| A03 | Data model: courses, topics, lessons, prerequisites, enrollments, progress, assessment versions, attempts, submissions, rubric scores, certificates | Done | `apps/api/migrations/001–003`, ER diagram in ARCHITECTURE.md, constraint tests |
| A04 | Authorization: roles, ownership, enrollment checks, eligibility, attempt limits, server-side certificate auth | Done | `lib/access.ts`, `middleware/auth.ts`, capstone + auth tests |
| A05 | Python grading + rubric aggregation + CSV import + assignment metadata + certificate data + benchmark | Done | `services/py/app/grading.py`, `test_grading.py`, golden parity fixture, `scripts/benchmark.py` |
| A06 | FastAPI analytics: completion, progress, cohort, transparent at-risk rules on synthetic data | Done | `app/analytics.py`, `test_analytics.py`, screenshot 12 |
| A07 | Progress + assessment engine: sequential unlocks, prerequisites, deadlines, attempt policies, grading states, re-evaluation, certificate eligibility | Done | `engine/*.ts`, ASSESSMENT_ENGINE.md, engine + workflow tests |
| A08 | Integrations: video, object storage, email/calendar, payment sandbox | **Mock** | mock video (signed URLs), mock storage (presigned PUT), mock email (outbox) + ICS, mockpay (HMAC webhooks, dedupe) — all labelled MOCK in UI/API |
| A09 | Docker environment (UI, API, Python, Postgres, Redis, worker) | Done / Partial | Dockerfiles ×3 (non-root, healthchecks), `docker-compose.yml` (limits, networks, health deps) validated with `docker compose config`; api + web images built and run here; full `compose up` Not run in sandbox |
| A10 | Git + content governance: reviewed branches, versioned assessment content, change history, protected branches, migration review | Partial | versioned assessments + audit history (Done), CODEOWNERS, PR template, GOVERNANCE.md; branch protection is a GitHub setting the owner must enable; commit history created on push |
| A11 | CI/CD: frontend/backend/Python checks, regression tests, security scan, image builds, staging, controlled release | Partial | `.github/workflows/ci.yml` (api, web, py+eval, images, non-blocking security, manual release via deploy hooks). Separate staging environment Not done |
| A12 | Workflow testing: grading, persistence, bypass, limits, duplicates, eligibility, enrollment conflicts | Done | capstone.test.ts, workflows.test.ts, incidents.test.ts |
| A13 | API documentation with examples | Done | `apps/api/openapi.yaml` (served at `/docs`), `docs/postman_collection.json`, `docs/openapi-py.json` |
| A14 | Deployment: HTTPS, object storage, video, backups, monitoring, private DB networking | Partial | Render + Neon guide (OPERATIONS.md); backup/restore evidence; health/ready/metrics. Live URLs Pending owner deploy; Redis/worker not deployed; storage/video are mocks; no external alerting |
| A15 | Incident simulation + RCA | Done | INCIDENTS.md (INC-01..05 + AI drill with real output), `incidents.test.ts` |
| Capstone | Learner cannot unlock, exceed attempts, alter grades, or get certificate via browser/API manipulation | Done | 22 capstone tests (see ASSESSMENT_ENGINE.md table) |

## AI & Agentic extensions (one per assessment)
| # | Extension | Status | Proof |
|---|---|---|---|
| A01 | AI-assisted UX: streaming, loading/error, cancel, history, sources, feedback/correction, app works without AI | Done (Mock LLM) | `Assistant.tsx`, `Assistant.test.tsx`, screenshots 07–08 |
| A02 | LLM-backed APIs: provider-agnostic boundary, structured I/O, prompt versions, token/timeout limits, bounded retries, safe errors, request metadata, correlation ids | Done (Mock; live provider Not run) | `provider.py`, `service.py`, `ai_requests` table |
| A03 | AI-ready data model: tenant/role-aware chunks, embedding version, source ref, access scope, retention; ingestion, chunking, re-index; isolation | Done (pgvector) | `003_ops_ai.sql`, `retrieval.py`, `test_ai.py` |
| A04 | AI security: injection, indirect injection, exfiltration, output rendering, permission bypass; redaction, secret isolation, rate limits, allow-lists, human confirmation | Done | AI.md threat model, guard + eval cases g07–g15 |
| A05 | Python knowledge pipeline: typed ingestion, normalize, dedupe, chunk, embed, batch, idempotent retry, resumable, versioned dataset + provenance | Done | `pipeline.py`, `data/sample_dataset_v1.jsonl`, `PROVENANCE.md`, `test_pipeline.py` |
| A06 | FastAPI model/retrieval service: Pydantic contracts, async, health/ready, DI, bounded concurrency, timeouts, retry, rate limit, fallback, metrics, confidence | Done | `app/main.py`, `/metrics`, `test_api.py` |
| A07 | Stateful agent: explicit states, typed state, bounded iteration, escalation, tool validation, checkpoints, HITL, idempotency | Done (Mock LLM) | `workflow.py`, `test_agent.py`, screenshots 13–14 |
| A08 | Tool calling + MCP: schemas, scopes, timeouts, error contracts, read vs write, ≥2 tools, no arbitrary URL/SQL/shell, approval + idempotency + audit | Done | `tools.py`, `POST /mcp`, `docs/agent-tools.schema.json` |
| A09 | Containerized AI runtime: health checks, non-root, limits, networks, externalized config, mock provider, disable/degrade docs | Done | py Dockerfile, compose, AI.md |
| A10 | Versioned prompts/agents with owners, rationale, PR review, eval command, rollback | Done | `prompts/*.yaml`, GOVERNANCE.md, `test_prompt_rollback` |
| A11 | CI quality gates for AI: mocked contract tests, eval with thresholds, live tests optional, block on safety failures | Done | `py` job + `evals/run_eval.py` (exit 1 on miss) |
| A12 | AI evaluation harness: golden dataset, task/groundedness/schema/latency/cost, hallucination, injection, tool failures, repeats, human rubric | Done | `evals/golden_v1.jsonl`, report, AI.md rubric |
| A13 | AI/agent/tool API docs: OpenAPI, tool JSON schemas, versions, retrieval sources, citation, retention, limits, approval points, sequence diagram | Done | `openapi-py.json`, `agent-tools.schema.json`, AI.md |
| A14 | Production AI observability: secrets, TLS, health, env model settings, latency/error/cost/fallback metrics, flags, rollback, budgets | Partial | metrics + flags + rollback Done; budgets/thresholds documented; alerting Not done; live deploy Pending |
| A15 | Agentic incident response: simulate outage/runaway/regression, detect via logs/metrics/ids, contain, recover, report | Done | INCIDENTS.md AI-INC-01 (real drill output), AI-INC-02/03 tests |

## Section 8 (non-functional) and Section 9 (submission package)
| Item | Status | Where |
|---|---|---|
| Security: server-side authz, validation, secrets, HTTPS, least privilege, log redaction | Done (HTTPS via Render) | middleware, pino redact, OPERATIONS.md |
| Reliability: timeouts, retries, duplicates, restarts, outages, no blind retry of non-idempotent calls | Done | pyClient (retries only on 5xx/network), webhooks dedupe, waitForDb |
| Performance: pagination, indexes, no N+1, evidence | Done | `pageQuery`, indexes in migrations, `loadCourseState` fixed queries, benchmark |
| Accessibility: semantic controls, keyboard, visible validation, loading/empty/error, responsive | Done | skip link, labels, aria, focus rings, skeletons, screenshot 19 |
| Maintainability: modules, typed contracts, lint, migrations, config docs | Done | |
| Observability: structured logs, request ids, health, metrics | Done | |
| Data integrity: constraints, transactions, state transitions, audit, backup/restore | Done | |
| README, diagrams, OpenAPI + Postman, tests, Dockerfiles + Compose, workflows | Done | repo |
| Live URLs, CI run evidence, HTTPS evidence | Pending owner push + deploy | |
| Demo recording | Not done (Loom excluded at owner's request) | |
