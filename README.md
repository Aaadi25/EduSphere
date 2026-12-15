# EduSphere — Learning Management, Course Authoring & Assessment Platform

Learners enroll, progress through sequentially unlocked lessons, take timed quizzes, submit assignments, get rubric grades and earn
certificates — with every rule enforced on the server. Authors build versioned courses, assessors grade, instructors see transparent
at-risk analytics and run an approval-gated AI outreach agent.

**All data is synthetic. Payment, email/calendar, video, object storage and the LLM are MOCK providers and are labelled as such.**

| Part | Stack | Folder |
|---|---|---|
| Web | Next.js 16 App Router, React 19, TypeScript, Tailwind 4, TanStack Query, react-hook-form + zod, Recharts, lucide | `apps/web` |
| API | Node 22, Express 5, `pg` + SQL migrations, zod, JWT + rotating refresh, BullMQ (optional Redis), pino | `apps/api` |
| Python | Python 3.12, FastAPI, Pydantic 2, psycopg 3, pytest, HTTPX | `services/py` |
| Data | PostgreSQL 16 + pgvector (Neon in prod) | `apps/api/migrations` |
| Ops | Docker, Compose, GitHub Actions, Render | `docker-compose.yml`, `.github/workflows/ci.yml` |

Docs: [Coverage matrix](docs/COVERAGE.md) · [Architecture + ER + data flow](docs/ARCHITECTURE.md) · [Assessment engine](docs/ASSESSMENT_ENGINE.md) ·
[AI & agent](docs/AI.md) · [Tests](docs/TESTING.md) · [Operations/deploy/backups](docs/OPERATIONS.md) · [Incidents & RCA](docs/INCIDENTS.md) ·
[Governance](docs/GOVERNANCE.md) · OpenAPI at `GET /docs` (`apps/api/openapi.yaml`) · [Postman](docs/postman_collection.json)

## Prerequisites
Node 22.20+, Python 3.12, Docker Desktop (local Postgres), Git. Windows PowerShell commands are in [RUN.md](RUN.md).

## Environment
Copy `apps/api/.env.example`, `services/py/.env.example`, `apps/web/.env.example`. Never commit real values.
`INTERNAL_TOKEN` must be identical in API and Python service.

## Migrations and seed
```bash
cd apps/api && npm ci
DATABASE_URL=postgres://postgres:postgres@localhost:5432/edusphere npm run migrate
DATABASE_URL=postgres://postgres:postgres@localhost:5432/edusphere npm run seed      # --reset to wipe and reseed
cd ../../services/py && pip install -r requirements.txt && DATABASE_URL=... python -m scripts.index_lessons
```

## Run locally
```bash
cd apps/api && npm run dev                     # :4000  (docs at /docs)
cd services/py && uvicorn app.main:app --port 8000
cd apps/web && npm ci && npm run dev           # :3000
# or everything in containers:
docker compose up --build -d && docker compose run --rm migrate
```

## Test (same as CI)
```bash
cd apps/api && npm run lint && npm run typecheck && npm run build && DATABASE_URL=postgres://postgres:postgres@localhost:5432/edusphere_test npm test
cd apps/web && npm run lint && npm run typecheck && npm test && npm run build
cd services/py && ruff check . && pytest && python -m evals.run_eval
```

## Deploy
Neon (DB) + Render (3 Docker web services). Step-by-step in [docs/OPERATIONS.md](docs/OPERATIONS.md).

## Demo logins (synthetic) — password `Demo@1234`
learner@edusphere.dev · instructor@edusphere.dev · author@edusphere.dev · assessor@edusphere.dev · admin@edusphere.dev · learner@beta.dev (second tenant)

## Known limitations
- Mock providers only (payment, email, calendar ICS, video, storage, LLM, embeddings). Live LLM provider implemented but Not run.
- Redis + worker are not deployed on Render (jobs run inline with retries and a failed-jobs table).
- Hashing embeddings are keyword-based; guardrails are regex-based first-line defences.
- Free hosting: services sleep (first request up to ~60 s); no external alerting; Neon IP allow-list not used.
- Separate staging environment not provisioned; release job uses Render deploy hooks on manual dispatch.
- Refresh token kept in localStorage (trade-off documented in ARCHITECTURE.md).
- Branch protection must be enabled in GitHub settings by the owner.
