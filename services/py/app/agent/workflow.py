"""At-risk outreach agent: explicit state machine (LangGraph-equivalent, dependency-free).

  load_dataset -> analyze -> (no at-risk? -> succeeded)
               -> draft -> validate -> (invalid -> escalated)
               -> await_approval [checkpoint, human] -> (rejected -> rejected) -> send -> succeeded
  any node: tool failure after bounded retries -> failed;  steps > AGENT_MAX_STEPS -> escalated
"""
from __future__ import annotations

import json
from typing import Literal

from pydantic import BaseModel

from ..ai import prompts
from ..ai.provider import complete_with_policy
from ..analytics import CourseAnalyticsIn, course_analytics
from ..config import get_settings
from ..context import UserContext
from ..db import connect
from ..metrics import inc
from .tools import ToolClient, ToolError

WORKFLOW, VERSION = "at_risk_outreach", "agent.outreach.v1"
Status = Literal["running", "awaiting_approval", "succeeded", "failed", "escalated", "rejected"]


class AgentState(BaseModel):
    course_id: str
    tenant_id: str
    requested_by: str
    learners: list[dict] = []
    at_risk: list[dict] = []
    drafts: list[dict] = []
    sent: list[str] = []
    errors: list[str] = []
    approval: dict | None = None
    log: list[dict] = []


class Run(BaseModel):
    id: str
    status: Status
    current_node: str
    steps: int
    state: AgentState


async def save(run: Run) -> None:
    async with await connect() as conn:
        await conn.execute(
            """INSERT INTO agent_runs (id, tenant_id, user_id, workflow, workflow_version, status, current_node, steps, state)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
               ON CONFLICT (id) DO UPDATE SET status=EXCLUDED.status, current_node=EXCLUDED.current_node, steps=EXCLUDED.steps, state=EXCLUDED.state, updated_at=now()""",
            (run.id, run.state.tenant_id, run.state.requested_by, WORKFLOW, VERSION, run.status, run.current_node, run.steps, json.dumps(run.state.model_dump())))


async def load(run_id: str, ctx: UserContext) -> Run | None:
    async with await connect() as conn:
        cur = await conn.execute("SELECT * FROM agent_runs WHERE id=%s AND tenant_id=%s", (run_id, ctx.tenant_id))
        r = await cur.fetchone()
    if not r:
        return None
    return Run(id=str(r["id"]), status=r["status"], current_node=r["current_node"], steps=r["steps"], state=AgentState.model_validate(r["state"]))


async def _tool(tools: ToolClient, run: Run, name: str, args: dict, approved_by: str | None = None, retries: int = 2) -> dict:
    for i in range(retries + 1):
        try:
            out = await tools.call(name, args, approved_by=approved_by)
            inc("agent_tool_calls_total", tool=name, outcome="ok")
            return out
        except ToolError as e:
            inc("agent_tool_calls_total", tool=name, outcome=e.code)
            run.state.log.append({"node": run.current_node, "tool": name, "error": e.code, "try": i + 1})
            if not e.retryable or i == retries:
                raise
    raise ToolError("UNREACHABLE")


async def step(run: Run, tools: ToolClient, persist=save) -> Run:
    """Advance until a terminal state or the approval checkpoint. Each node transition is checkpointed."""
    s = get_settings()
    while run.status == "running":
        run.steps += 1
        if run.steps > s.agent_max_steps:
            run.status, run.state.errors = "escalated", run.state.errors + ["MAX_STEPS_EXCEEDED"]
            break
        node = run.current_node
        run.state.log.append({"node": node, "step": run.steps})
        try:
            if node == "load_dataset":
                run.state.learners = (await _tool(tools, run, "get_course_dataset", {"course_id": run.state.course_id}))["learners"]
                run.current_node = "analyze"
            elif node == "analyze":
                res = course_analytics(CourseAnalyticsIn(course_id=run.state.course_id, learners=run.state.learners))
                run.state.at_risk = [r for r in res["at_risk"] if r["risk_level"] == "high"][:20]
                run.current_node = "draft" if run.state.at_risk else "done"
                if not run.state.at_risk:
                    run.status = "succeeded"
            elif node == "draft":
                p = prompts.load("outreach.v1")
                drafts = []
                for r in run.state.at_risk:
                    first = (r["name"] or "there").split(" ")[0]
                    step_txt = "complete your next unlocked lesson" if r["progress_percent"] < 100 else "retake the quiz"
                    c = await complete_with_policy(p["system"], p["template"].format(name=first, reasons=", ".join(x["rule"] for x in r["reasons"]), next_step=step_txt), task="outreach", context=[])
                    drafts.append({"user_id": r["learner_id"], "name": r["name"], "title": "Keep going with your course", "body": c.text[:600],
                                   "reasons": [x["rule"] for x in r["reasons"]], "idempotency_key": f"{run.id}:{r['learner_id']}"})
                run.state.drafts, run.current_node = drafts, "validate"
            elif node == "validate":
                allowed = {r["learner_id"] for r in run.state.at_risk}
                bad = [d for d in run.state.drafts if d["user_id"] not in allowed or not (3 <= len(d["body"]) <= 600) or "%" in d["body"]]
                if bad:
                    run.status, run.state.errors = "escalated", run.state.errors + ["DRAFT_VALIDATION_FAILED"]
                else:
                    run.status, run.current_node = "awaiting_approval", "await_approval"
            elif node == "send":
                approver = (run.state.approval or {}).get("decided_by")
                for d in run.state.drafts:
                    if d["user_id"] in run.state.sent:
                        continue  # resume-safe: already sent
                    await _tool(tools, run, "send_notification", {"course_id": run.state.course_id, "user_id": d["user_id"], "title": d["title"], "body": d["body"],
                                                                 "idempotency_key": d["idempotency_key"]}, approved_by=approver)
                    run.state.sent.append(d["user_id"])
                    await persist(run)
                run.status, run.current_node = "succeeded", "done"
        except ToolError as e:
            run.status, run.state.errors = "failed", run.state.errors + [f"{node}:{e.code}"]
        await persist(run)
    await persist(run)
    return run


async def decide(run: Run, ctx: UserContext, approve: bool, note: str | None, tools: ToolClient, persist=save) -> Run:
    """Human-in-the-loop checkpoint. Only the course's instructor(s) may approve; repeated decisions are idempotent."""
    if run.state.course_id not in ctx.staff_course_ids or ctx.role not in ("instructor", "admin"):
        raise PermissionError("NOT_COURSE_INSTRUCTOR")
    if run.status != "awaiting_approval":
        return run
    async with await connect() as conn:
        cur = await conn.execute(
            """INSERT INTO agent_approvals (run_id, proposed_action, status, decided_by, decided_at, idempotency_key)
               VALUES (%s,%s,%s,%s,now(),%s) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id""",
            (run.id, json.dumps({"tool": "send_notification", "drafts": run.state.drafts}), "approved" if approve else "rejected", ctx.user_id, f"approval:{run.id}"))
        if not await cur.fetchone():
            return run
    run.state.approval = {"approved": approve, "decided_by": ctx.user_id, "note": note}
    if not approve:
        run.status, run.current_node = "rejected", "done"
        await persist(run)
        return run
    run.status, run.current_node = "running", "send"
    return await step(run, tools, persist)
