# Operations: deployment, runbooks, backups, monitoring (A09, A11, A14)

## Environments
| | Local | CI | Production-like (Render + Neon) |
|---|---|---|---|
| DB | Docker `pgvector/pgvector:pg16` | Actions service container (health-checked) | Neon Postgres 16 + pgvector, `sslmode=require` |
| Config | `.env` from `.env.example` | workflow `env:` (no secrets) | Render dashboard env vars |
| AI | mock | mock | mock (`AI_PROVIDER=mock`) |
| Redis/worker | Compose | — | **Not deployed** (jobs run inline, documented limitation) |
Same images and code everywhere; only environment variables differ. No secret is committed (`.env*` ignored, CI secret-pattern scan).

## Deploy (Render, one web service per Docker folder)
| Service | Root Directory | Dockerfile | Health check | Key env vars |
|---|---|---|---|---|
| edusphere-api | `apps/api` | `./Dockerfile` | `/health` | `DATABASE_URL` (Neon **pooled**), `JWT_SECRET`, `INTERNAL_TOKEN`, `PAYMENT_WEBHOOK_SECRET`, `MEDIA_SIGNING_SECRET`, `CORS_ORIGIN`=web URL, `APP_URL`=web URL, `API_PUBLIC_URL`=api URL, `PY_SERVICE_URL`=py URL, `AI_ENABLED` |
| edusphere-py | `services/py` | `./Dockerfile` | `/health` | `DATABASE_URL` (pooled), `INTERNAL_TOKEN` (same as API), `API_INTERNAL_URL`=api URL, `AI_PROVIDER=mock`, `INDEX_ON_STARTUP=true` (indexes lessons automatically, no local Python needed) |
| edusphere-web | `apps/web` | `./Dockerfile` | `/login` | `API_URL`=api URL (read at request time, no rebuild) |

Neon notes: remove `channel_binding=require`; app uses the pooled host (`-pooler`), migrations use the direct host. Neon scales to zero: pg `connectionTimeoutMillis=15000`, API starts listening first and retries the DB with backoff (`waitForDb`), `/health` does not touch the DB so Render health checks pass while Neon wakes.
Render free services sleep: the web app calls `/health` on load and the API client retries 502/503/504 and network errors with backoff (up to ~60 s) while showing "Waking up the server…".
CSRF origin check uses `x-forwarded-host` (Render's proxy) and the `CORS_ORIGIN` allow-list.

Migrate + seed live DB (PowerShell, variable lives only in that window):
```powershell
cd apps/api; npm ci; npm run build
$env:DATABASE_URL="<Neon DIRECT url>"; node dist/scripts/migrate.js; node dist/scripts/seed.js; Remove-Item Env:DATABASE_URL
cd ../../services/py; py -3.12 -m venv .venv; .venv\Scripts\pip install -r requirements.txt
$env:DATABASE_URL="<Neon DIRECT url>"; .venv\Scripts\python -m scripts.index_lessons; Remove-Item Env:DATABASE_URL
```

## HTTPS and private networking
Render terminates TLS with managed certificates on `*.onrender.com` (HTTP redirects to HTTPS). Neon only accepts TLS connections.
The database has no public application port of ours; access needs Neon credentials over TLS (Neon IP allow-list is a paid feature: limitation).
The Python service only accepts calls with `x-internal-token`; on a paid plan it would be a Render private service.
HTTPS evidence: Pending (add the live URL screenshot with the padlock after deploy).

## Backup and restore (evidence, local run 2026-12-15T07:50Z)
```
pg_dump -Fc -d edusphere -f edusphere.dump          -> 93,678 bytes
createdb edusphere_restore; pg_restore -d edusphere_restore edusphere.dump
edusphere:         19 users, 4 courses, 11 attempts, 1 certificates, 10 audit rows, 15 chunks
edusphere_restore: 19 users, 4 courses, 11 attempts, 1 certificates, 10 audit rows, 15 chunks
```
Neon additionally provides point-in-time restore / branching (restore window depends on plan). Runbook: create a Neon branch at the timestamp → point `DATABASE_URL` at it → verify counts → promote.

## Monitoring
- `/health` (liveness), `/ready` (DB), `/metrics` on API and Python (request counts/latency, attempt denials, duplicate submissions, webhook duplicates, media denials, jobs processed/failed, AI requests/tokens/cost/fallback/refusals, tool outcomes).
- Structured JSON logs (pino / Python JSON) with request id; secrets and auth headers redacted.
- Render dashboard shows logs, CPU/memory and health status. External alerting: Not done (free tier).

## Runbooks
| Symptom | Check | Action |
|---|---|---|
| Site slow on first open | Render service was asleep | wait for banner to clear; `/health` |
| `/ready` 503 | Neon suspended or URL wrong | open Neon console, check pooled URL / sslmode |
| CORS error in browser | `CORS_ORIGIN` ≠ exact web URL (no trailing slash) | fix env, redeploy |
| 403 `CSRF_ORIGIN` | same as above | fix `CORS_ORIGIN` |
| AI 503 | Python service asleep/down, `AI_ENABLED` | core still works; check py `/health`; set `AI_FALLBACK_PROVIDER=mock` |
| Failed jobs | `GET /v1/admin/failed-jobs` | fix cause → `POST /v1/admin/failed-jobs/retry` |
| Wrong grades | see INCIDENTS.md INC-01 | new version + re-evaluate + review certificates |

## Graceful shutdown
API: SIGTERM → stop accepting, finish in-flight requests, close pool (10 s cap). Worker closes BullMQ. Uvicorn `--timeout-graceful-shutdown 10`.
