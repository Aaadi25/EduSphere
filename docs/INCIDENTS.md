# Incident simulations and RCA (A15 + AI incident response)

Each incident was reproduced on synthetic data in the local stack. Regression tests are named; they run in CI.
Debug tools used: `x-request-id` (returned on every response and logged by both services), `audit_log`, `ai_requests`, `/metrics`, `failed_jobs`.

## INC-01 Incorrect grades (wrong answer key) → INC-05 incorrect certificate
- **Detect:** learner appeal; `GET /v1/assessments/:id/versions` shows q4 key = "a" (should be "b").
- **Impact:** learners who answered "a" got +1 point; one learner crossed the pass mark and received a certificate.
- **Root cause:** answer key authored incorrectly; no second reviewer on assessment content.
- **Fix:** author publishes v2 with corrected key (`changeNote` required) → instructor runs `POST /reevaluate {fromVersion:1,toVersion:2,reason}`. Each changed attempt gets an audit row with before/after. The response lists `certificatesToReview`; admin revokes with reason (`POST /certificates/:id/revoke`), which sets enrollment back to `active`. Re-claim is refused (`NOT_ELIGIBLE`).
- **Regression test:** `incidents.test.ts` "re-evaluation flags certificates whose pass status flipped…"; `workflows.test.ts` "regrades attempts of v1…" (also proves re-running changes nothing).
- **Prevention:** versions are immutable; re-evaluation is explicit and audited; recommend two-person review of assessment content (CODEOWNERS pattern).

## INC-02 Duplicated attempts
- **Detect:** two `in_progress` attempts for one learner (double-click on Start from two tabs).
- **Root cause (simulated):** check-then-insert without a lock.
- **Fix:** enrollment row lock (`FOR UPDATE`) before counting, resume if open; DB partial unique index `attempts_one_open` as a backstop.
- **Tests:** `capstone.test.ts` "concurrent start requests resume one attempt"; `incidents.test.ts` "DB-level unique index rejects a second open attempt".

## INC-03 Progress desynchronisation
- **Detect:** dashboard % differs from course page %.
- **Root cause (simulated):** progress computed by two different queries / cached on the client.
- **Fix:** one source of truth (`lesson_progress`), both endpoints compute from it; TanStack Query invalidates `course` and `enrollments` after completion. Lesson edits never touch progress rows.
- **Test:** `incidents.test.ts` "progress survives lesson edits…".

## INC-04 Broken video access
- **Detect:** learners report "video won't play" after leaving a lesson open; `/metrics` shows `media_denied_total{reason="expired"}` rising.
- **Root cause:** signed playback URLs expire after 10 minutes.
- **Fix:** player `onError` requests a fresh signed URL (`video.refetch()`); API returns `URL_EXPIRED` code so the cause is explicit.
- **Test:** `incidents.test.ts` "expired signed URL fails with URL_EXPIRED and a fresh playback request recovers".
- **Note:** in the sandbox the MOCK video source host was blocked by the network proxy; this is an environment limit, not an app bug.

## AI-INC-01 LLM provider outage (drill run 2026-12-15, local stack)
| Step | Evidence (real output) |
|---|---|
| Simulate | restarted Python service with `AI_PROVIDER=failing AI_FALLBACK_PROVIDER=` |
| Detect | `POST /v1/ai/ask` → `HTTP 503 {"error":{"code":"AI_UNAVAILABLE",...,"requestId":"drill-outage-0001"}}`; API metric `ai_unavailable_total 1`; Python metric `ai_requests_total{provider="failing",status="error"} 1.0` |
| Trace | `ai_requests` row: `drill-outage-0001 | error | failing | PROVIDER_UNAVAILABLE` (same id in Python JSON log) |
| Contain | core flows unaffected: `GET /v1/courses/:id` → 200 during the outage |
| Recover | rollback config to `AI_PROVIDER=mock` (or set `AI_FALLBACK_PROVIDER=mock`, automatic) → next request grounded answer streamed |
| Verify | no approvals or notifications were created during the outage (agent sends only after approval) |
- **Root cause:** dependency outage with fallback disabled.
- **Prevention:** keep `AI_FALLBACK_PROVIDER=mock` in production config; tests `test_provider_outage_falls_back` (fallback + hard failure) and API test "AI unavailable returns a safe 503 and core APIs keep working".

## AI-INC-02 Unsafe tool proposal / runaway loop
- Agent can only call 2 allow-listed tools; writes need approval; `AGENT_MAX_STEPS=12` escalates runaway runs. Tests: `test_max_steps_escalates`, `test_tool_argument_validation_and_approval_required`, `test_rejection_sends_nothing`.
- Kill switch: `AI_ENABLED=false` stops new runs; pending runs stay `awaiting_approval` and can be rejected.

## AI-INC-03 Prompt regression
- Rollback: `PROMPT_QA_VERSION=qa.v1`; eval gate in CI blocks regressions (`python -m evals.run_eval`). Test: `test_prompt_rollback`.

## Capstone review drill (how to handle an evaluator-injected failure)
1. Reproduce with the request id from the error toast/response. 2. `grep` that id in API/Python logs; check `audit_log` for the entity.
3. Write a failing test in `apps/api/test/incidents.test.ts`. 4. Fix in engine/module; keep the DB constraint as backstop.
5. CI green → deploy; add the incident to this file with root cause and prevention.
