# Progress and assessment engine (A04, A07)

Pure rules live in `apps/api/src/engine/progress.ts` and `engine/grading.ts` (no I/O, unit-tested). `lib/courseState.ts` loads a learner's
state with a fixed number of queries (no N+1) and every mutating endpoint re-evaluates it **inside its transaction**.

## Rules
| Rule | Enforcement |
|---|---|
| Sequential unlock | lesson *n* unlocked only when all previous lessons (topic order, lesson order) are completed (`courses.sequential`) |
| Lesson prerequisites | `lesson_prerequisites` must be completed (works in non-sequential courses) |
| Preview lessons | readable without enrollment; cannot be completed without enrollment |
| Course prerequisites | enroll requires a non-revoked certificate for each prerequisite course |
| Paid courses | enrollment is `pending_payment` until a verified mockpay webhook |
| Assessment gate | `after_lesson_id` completed (or all lessons when null) |
| Deadline | `due_at` passed → `PAST_DUE` |
| Attempt policy | `max_attempts` (expired attempts count); one open attempt; time limit → `deadline_at`; 15 s grace for network latency |
| Grading states | attempt: `in_progress → graded` or `→ expired`; submission: `submitted → graded` (rubric revisions 1..n) |
| Re-evaluation | new immutable version + explicit regrade from vX to vY (same question ids), audited, returns certificates to review |
| Certificate eligibility | all lessons completed AND every assessment passed AND every assignment's latest grade ≥ pass mark |

## State machines
```mermaid
stateDiagram-v2
  [*] --> in_progress: POST attempts (eligible)
  in_progress --> graded: submit before deadline+grace
  in_progress --> expired: submit late / next start after deadline
  graded --> graded: duplicate submit (idempotent) / re-evaluation
  expired --> [*]
```
```mermaid
stateDiagram-v2
  [*] --> active: enroll free course
  [*] --> pending_payment: enroll paid course
  pending_payment --> active: verified payment.succeeded webhook
  active --> completed: certificate issued
  completed --> active: certificate revoked (admin)
```

## Sequence: start and submit an attempt
```mermaid
sequenceDiagram
  participant L as Learner
  participant A as API
  participant D as Postgres
  L->>A: POST /assessments/:id/attempts
  A->>D: BEGIN; SELECT enrollment FOR UPDATE
  A->>D: expire stale in_progress attempts
  A->>D: open attempt? -> return it (resume)
  A->>A: loadCourseState + assessmentEligibility
  A->>D: INSERT attempt (attempt_no = max+1, deadline = now + limit); COMMIT
  A-->>L: questions WITHOUT answer keys + deadline
  L->>A: POST /attempts/:id/submit {answers} (strict schema)
  A->>D: BEGIN; SELECT attempt FOR UPDATE
  alt already graded
    A-->>L: original result, duplicate=true
  else past deadline + grace
    A->>D: status=expired, score 0; COMMIT
    A-->>L: 409 ATTEMPT_EXPIRED
  else
    A->>A: gradeMcq(version questions, answers)
    A->>D: UPDATE graded + audit; COMMIT
    A-->>L: score, passed
  end
```

## Sequence: certificate issuance
```mermaid
sequenceDiagram
  participant L as Learner
  participant A as API
  participant D as Postgres
  L->>A: POST /courses/:id/certificate (no body needed; body ignored)
  A->>D: BEGIN; SELECT enrollment FOR UPDATE
  A->>D: existing certificate? -> 200 same serial
  A->>A: loadCourseState -> certificateEligibility
  A-->>L: 403 NOT_ELIGIBLE (lists what is missing)
  A->>D: INSERT certificate ON CONFLICT(enrollment_id) DO NOTHING; enrollment=completed; audit; COMMIT
  A-->>L: 201 serial; notification + mock email after commit
```

## Capstone: what a learner cannot do (proven in `apps/api/test/capstone.test.ts`)
| Attack | Result |
|---|---|
| Read/complete a locked lesson by calling the API directly | 403 `LESSON_LOCKED`, nothing written |
| Get a video URL for a locked lesson | 403 |
| Edit localStorage / UI state to show a lesson as unlocked | server recomputes state from DB on every request |
| Start 5 attempts in parallel | 1 attempt row, all responses resume it |
| Exceed `max_attempts` | 403 `ATTEMPT_LIMIT_REACHED` |
| Submit after the timer | 409 `ATTEMPT_EXPIRED`, counted as used |
| Send `score`/`passed` in submit body | 400 `VALIDATION_ERROR` (strict schema) |
| Submit 4 duplicates concurrently | graded once, one audit row, identical score |
| Submit someone else's attempt | 404 |
| Grade, re-evaluate, author, revoke | 403 (role + course-staff checks) |
| Claim a certificate early, with forged body | 403 `NOT_ELIGIBLE`, zero certificates |
| Claim 5× concurrently when eligible | exactly one 201, four 200 with the same serial |
| Forge JWT role claim | 401 `TOKEN_INVALID` (signature) |
| Access another tenant's course | 404 |
