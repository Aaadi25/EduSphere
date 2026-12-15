# EduSphere architecture

## System overview
```mermaid
flowchart LR
  B[Browser<br/>Next.js App Router<br/>TanStack Query, zod] -- HTTPS JSON / SSE --> A[Express API v1<br/>auth, RBAC, engine]
  A -- SQL, transactions --> P[(PostgreSQL 16<br/>+ pgvector)]
  A -- internal token + user context --> Y[FastAPI service<br/>grading utils, analytics,<br/>retrieval, agent]
  Y -- SQL (AI tables + read) --> P
  Y -- allow-listed internal tools --> A
  A -. optional .-> R[(Redis / BullMQ)] -.-> W[Worker]
  A -- MOCK --> M1[mockpay webhooks]
  A -- MOCK --> M2[email outbox / ICS]
  A -- MOCK --> M3[signed video + storage URLs]
  Y -- MOCK default / optional --> L[LLM provider<br/>OpenAI-compatible]
```

## Service boundaries and data ownership
| Entity | Owner (writes) | Readers | Notes |
|---|---|---|---|
| tenants, users, refresh_tokens | API | — | bcrypt hashes, refresh tokens stored as SHA-256 |
| courses, topics, lessons, prerequisites, course_staff | API | Python (read for indexing) | soft delete, version counter, audit |
| enrollments, lesson_progress | API | — | `UNIQUE(course_id,user_id)`, PK(enrollment,lesson) |
| assessments, assessment_versions, attempts | API | — | immutable versions, partial unique index for one open attempt |
| assignments, submissions, rubric_scores | API | — | idempotency key, revisioned grades |
| certificates | API | public verify | `UNIQUE(enrollment_id)` = idempotent issue |
| notifications, email_outbox, payments, webhook_events, stored_objects, failed_jobs, audit_log | API | — | MOCK providers write into tables |
| ai_documents, ai_chunks, ai_requests, ai_feedback, agent_runs, agent_approvals | Python | API (feedback insert) | no prompt/answer text stored in ai_requests |

Analytics: the API assembles the dataset (it owns the data) and posts it to FastAPI, which computes transparent rules and stores nothing.
No authoritative business data is duplicated across services; the vector index is derived data and can be rebuilt (`python -m scripts.index_lessons`).

## Data flow: learner asks the assistant
```mermaid
sequenceDiagram
  participant U as Learner (browser)
  participant A as Express API
  participant Y as FastAPI
  participant D as Postgres/pgvector
  U->>A: POST /v1/ai/ask (Bearer JWT)
  A->>A: verify JWT, rate limit, AI_ENABLED?
  A->>D: enrolled + staff course ids for user
  A->>Y: /ai/ask/stream + x-internal-token + x-user-context
  Y->>Y: guard: injection / exfiltration check, redact PII
  Y->>D: vector search WHERE tenant AND scope AND course IN allowed AND not deleted/revoked/expired
  Y->>Y: drop chunks containing instructions, build versioned prompt
  Y->>Y: provider (timeout, retries, fallback), escape output, validate citations
  Y->>D: ai_requests metadata (latency, tokens, cost, status)
  Y-->>A: SSE meta(sources, confidence) + tokens
  A-->>U: SSE passthrough (abort on client cancel)
```

## ER diagram (core)
```mermaid
erDiagram
  TENANTS ||--o{ USERS : has
  TENANTS ||--o{ COURSES : owns
  USERS ||--o{ COURSES : "owner_id"
  COURSES ||--o{ COURSE_STAFF : staff
  COURSES ||--o{ TOPICS : contains
  TOPICS ||--o{ LESSONS : contains
  LESSONS ||--o{ LESSON_PREREQUISITES : requires
  COURSES ||--o{ COURSE_PREREQUISITES : requires
  COURSES ||--o{ ENROLLMENTS : has
  USERS ||--o{ ENROLLMENTS : makes
  ENROLLMENTS ||--o{ LESSON_PROGRESS : tracks
  COURSES ||--o{ ASSESSMENTS : has
  ASSESSMENTS ||--o{ ASSESSMENT_VERSIONS : versions
  ASSESSMENTS ||--o{ ATTEMPTS : has
  ASSESSMENT_VERSIONS ||--o{ ATTEMPTS : "graded against"
  COURSES ||--o{ ASSIGNMENTS : has
  ASSIGNMENTS ||--o{ SUBMISSIONS : receives
  SUBMISSIONS ||--o{ RUBRIC_SCORES : "revisions"
  ENROLLMENTS ||--o| CERTIFICATES : "at most one"
  ENROLLMENTS ||--o| PAYMENTS : "paid via"
  COURSES ||--o{ AI_DOCUMENTS : indexed
  AI_DOCUMENTS ||--o{ AI_CHUNKS : "vector(64)"
  AGENT_RUNS ||--o{ AGENT_APPROVALS : "human decision"
```

## Key decisions and trade-offs
- **Query layer: `pg` with hand-written SQL** (no ORM). The domain depends on row locks (`FOR UPDATE`), partial unique indexes, `ON CONFLICT`, `LATERAL` and pgvector operators; explicit SQL keeps these visible and reviewable. Cost: no generated types for rows.
- **Concurrency control**
  - Attempt start: lock the learner's enrollment row (`SELECT … FOR UPDATE`) then count attempts; backstop `attempts_one_open` partial unique index.
  - Attempt submit: lock the attempt row; status `graded` → return original result (idempotent duplicate).
  - Lesson completion: enrollment row lock + `ON CONFLICT DO NOTHING`.
  - Certificate: enrollment row lock + `UNIQUE(enrollment_id)` + `ON CONFLICT DO NOTHING`.
  - Enrollment: `UNIQUE(course_id,user_id)` + `ON CONFLICT DO NOTHING`, 201 vs 200.
  - Webhooks: `webhook_events(provider,event_id)` primary key dedupes replays.
- **Auth:** 15-min HS256 access JWT + opaque refresh tokens (hashed, rotated, family revocation on reuse). Bearer header from the SPA means no ambient cookies; the CSRF origin check (allow-list or same host via `x-forwarded-host`) is defence in depth. Trade-off: refresh token in localStorage is readable by XSS; mitigated by React escaping, no `dangerouslySetInnerHTML` of user data, escaped AI output.
- **Tenancy:** every course query filters `tenant_id`; other tenants get 404 (not 403) to avoid existence leaks. Retrieval filters tenant in SQL.
- **Jobs:** BullMQ when `REDIS_URL` is set, otherwise inline with 3 retries; failures go to `failed_jobs` with an admin retry endpoint. Handlers are idempotent via `dedupe_key` UNIQUE.
- **Grading parity:** MCQ grading runs in the API inside the submit transaction (no network hop on the critical path). The Python grader is the batch/import utility. Both are checked against `fixtures/grading_golden.json` in CI so they cannot drift.
- **Vector store:** pgvector `vector(64)` with a deterministic hashing embedder (`hash-64-v1`, MOCK). Neon supports pgvector. Changing `embedding_version` makes old chunks invisible until re-indexed.
- **API conventions:** `/v1` prefix, `{error:{code,message,details,requestId}}`, `x-request-id` propagated to the Python service and logs, pagination `page/pageSize≤100`.
