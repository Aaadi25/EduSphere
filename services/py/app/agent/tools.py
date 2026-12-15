"""Allow-listed agent tools with JSON schemas, scopes, timeouts and output validation. No URL/SQL/shell passthrough:
each tool maps to ONE fixed internal endpoint."""
from __future__ import annotations

import httpx
from pydantic import BaseModel, Field, ValidationError

from ..config import get_settings


class ToolError(Exception):
    def __init__(self, code: str, retryable: bool = False):
        super().__init__(code)
        self.code, self.retryable = code, retryable


class DatasetArgs(BaseModel, extra="forbid"):
    course_id: str = Field(pattern=r"^[0-9a-f-]{36}$")


class SendArgs(BaseModel, extra="forbid"):
    course_id: str = Field(pattern=r"^[0-9a-f-]{36}$")
    user_id: str = Field(pattern=r"^[0-9a-f-]{36}$")
    title: str = Field(min_length=3, max_length=200)
    body: str = Field(min_length=3, max_length=600)
    idempotency_key: str = Field(min_length=8, max_length=120)


class LearnerRow(BaseModel):
    learner_id: str
    name: str
    enrolled_at: str
    total_lessons: int
    completed_lessons: int
    last_activity: str | None = None
    attempts: list[dict] = []
    missed_assignments: int = 0
    status: str = "active"


TOOLS = {
    "get_course_dataset": {
        "description": "Read-only: progress/attempt summary for learners of ONE course the caller teaches.",
        "kind": "read", "scope": "course:staff:read", "timeout_sec": 10, "args": DatasetArgs,
        "error_contract": ["NOT_FOUND", "FORBIDDEN", "TIMEOUT", "UPSTREAM_ERROR", "INVALID_OUTPUT"],
    },
    "send_notification": {
        "description": "WRITE: send an in-app + email (mock) nudge to one enrolled learner. Requires human approval and an idempotency key.",
        "kind": "write", "scope": "course:instructor:notify", "timeout_sec": 10, "args": SendArgs, "requires_approval": True,
        "error_contract": ["NOT_ENROLLED", "FORBIDDEN", "TIMEOUT", "UPSTREAM_ERROR"],
        "compensation": "Notifications are deduplicated by idempotency key; a wrong message is corrected by a follow-up notification (no delete).",
    },
}


def schemas() -> list[dict]:
    """MCP-compatible tool descriptors (name, description, inputSchema)."""
    return [{"name": n, "description": t["description"], "inputSchema": t["args"].model_json_schema(), "annotations": {"kind": t["kind"], "scope": t["scope"],
             "timeout_sec": t["timeout_sec"], "requires_approval": t.get("requires_approval", False), "errors": t["error_contract"]}} for n, t in TOOLS.items()]


class ToolClient:
    """Talks to the Express API's /v1/internal endpoints. transport is injectable for deterministic tests."""

    def __init__(self, tenant_id: str, transport: httpx.AsyncBaseTransport | None = None):
        s = get_settings()
        self.tenant_id, self.base, self.token, self.transport = tenant_id, s.api_internal_url.rstrip("/"), s.internal_token, transport

    async def _post(self, path: str, body: dict, timeout: float) -> dict:
        try:
            async with httpx.AsyncClient(timeout=timeout, transport=self.transport) as c:
                r = await c.post(f"{self.base}/v1/internal{path}", json=body, headers={"x-internal-token": self.token})
        except httpx.TimeoutException:
            raise ToolError("TIMEOUT", retryable=True)
        except httpx.HTTPError:
            raise ToolError("UPSTREAM_ERROR", retryable=True)
        if r.status_code >= 500:
            raise ToolError("UPSTREAM_ERROR", retryable=True)
        if r.status_code >= 400:
            raise ToolError(r.json().get("error", {}).get("code", "FORBIDDEN"))
        return r.json()

    async def call(self, name: str, args: dict, *, approved_by: str | None = None) -> dict:
        t = TOOLS.get(name)
        if not t:
            raise ToolError("UNKNOWN_TOOL")
        try:
            a = t["args"].model_validate(args)
        except ValidationError:
            raise ToolError("INVALID_ARGUMENTS")
        if t.get("requires_approval") and not approved_by:
            raise ToolError("APPROVAL_REQUIRED")
        if name == "get_course_dataset":
            out = await self._post("/course-dataset", {"courseId": a.course_id, "tenantId": self.tenant_id}, t["timeout_sec"])
            try:
                return {"learners": [LearnerRow.model_validate(r).model_dump() for r in out.get("data", [])]}
            except ValidationError:
                raise ToolError("INVALID_OUTPUT")
        out = await self._post("/notifications", {"courseId": a.course_id, "tenantId": self.tenant_id, "userId": a.user_id, "title": a.title,
                                                  "body": a.body, "idempotencyKey": a.idempotency_key, "approvedBy": approved_by}, t["timeout_sec"])
        return {"sent": bool(out.get("data", {}).get("sent")), "idempotency_key": a.idempotency_key}
