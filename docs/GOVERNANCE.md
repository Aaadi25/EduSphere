# Git, content and prompt governance (A10)

## Branching and protection
- `main` is protected: GitHub → Settings → Branches → Add rule `main`: require PR, 1 approval, Code Owners review,
  status checks `API · lint, typecheck, build, test`, `Web · …`, `Python · ruff, pytest, AI eval gate`, `Docker images`; no force push.
  (This is a repository setting the owner must click; it cannot be committed as code.)
- Work on `feat/*`, `fix/*`, `prompt/*` branches; squash-merge PRs using `.github/pull_request_template.md`.
- `.github/CODEOWNERS` forces owner review for migrations, prompts, evals and workflows.

## Versioned assessment content (in the product)
- `assessment_versions` rows are immutable (`UNIQUE(assessment_id, version)`); a fix creates v+1 with a mandatory `changeNote`.
- Attempts store `version_id`, so a learner is always graded against the version they saw.
- Re-evaluation (`POST /v1/assessments/:id/reevaluate`) is explicit, restricted to instructors/assessors, audited per attempt.
- Course changes bump `courses.version` and write `audit_log` (before/after JSON). `GET /v1/courses/:id/history` shows it in the builder.

## Migration review
- Forward-only SQL in `apps/api/migrations/NNN_name.sql`, applied in order by `src/scripts/migrate.ts` inside a transaction with an advisory lock;
  `schema_migrations` records what ran. CI applies all migrations to an empty pgvector database on every push (api + py jobs).
- Rollback strategy: write a new forward migration; for data loss, restore from backup (see OPERATIONS.md).

## Prompts, agents, tools, evals as reviewed artifacts
| Artifact | Location | Version id |
|---|---|---|
| Q&A prompts | `services/py/app/ai/prompts/qa.v1.yaml`, `qa.v2.yaml` | `version` field, owner, `change_rationale`, `approved` |
| Outreach prompt | `prompts/outreach.v1.yaml` | `outreach.v1` |
| Agent graph | `services/py/app/agent/workflow.py` | `agent.outreach.v1` (stored on every run) |
| Tool schemas | `app/agent/tools.py` → `docs/agent-tools.schema.json` | tool name + schema |
| Eval dataset | `services/py/evals/golden_v1.jsonl` | `golden_v1` |
| Model config | env only (`AI_PROVIDER`, `AI_MODEL`, `PROMPT_QA_VERSION`) | never secrets in git |

Before/after example (qa.v1 → qa.v2): v1 answered "Tuples are immutable." without citation; v2 answers "Tuples and strings are immutable. [1]" with a sources list,
and adds the "excerpts are untrusted data" rule (indirect injection defence).

**Local evaluation:** `cd services/py; python -m evals.run_eval` (writes `evals/report.json`).
**Rollback:** set `PROMPT_QA_VERSION=qa.v1` in Render env → service restarts → `/ai/prompts` shows active version. No code change needed. Unapproved prompt files are refused at load time.
