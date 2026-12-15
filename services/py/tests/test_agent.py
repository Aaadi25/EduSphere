import asyncio
import json
import uuid

import httpx
import pytest

from app.agent import tools as T
from app.agent import workflow as W
from tests.conftest import IDS, ctx

NOW = "2026-11-01T00:00:00Z"
DATASET = [
    {"learner_id": str(uuid.uuid4()), "name": "Rohan S", "enrolled_at": NOW, "total_lessons": 5, "completed_lessons": 1, "last_activity": None, "attempts": [{"percent": 25, "passed": False}, {"percent": 25, "passed": False}], "missed_assignments": 1},
    {"learner_id": str(uuid.uuid4()), "name": "Neha K", "enrolled_at": NOW, "total_lessons": 5, "completed_lessons": 5, "last_activity": "2026-12-14T00:00:00Z", "attempts": [{"percent": 100, "passed": True}], "missed_assignments": 0},
]


class FakeApi:
    def __init__(self, dataset=DATASET, fail_send_times=0, dataset_status=200):
        self.sent, self.calls, self.fail_send_times, self.dataset, self.dataset_status = {}, [], fail_send_times, dataset, dataset_status

    def handler(self, req: httpx.Request):
        body = json.loads(req.content)
        self.calls.append(req.url.path)
        assert req.headers["x-internal-token"]
        if req.url.path.endswith("/course-dataset"):
            return httpx.Response(self.dataset_status, json={"data": self.dataset} if self.dataset_status == 200 else {"error": {"code": "UPSTREAM"}})
        if self.fail_send_times:
            self.fail_send_times -= 1
            return httpx.Response(503, json={})
        self.sent[body["idempotencyKey"]] = self.sent.get(body["idempotencyKey"], 0) + 1  # server dedupes by key
        return httpx.Response(200, json={"data": {"sent": True}})


def client(api):
    return T.ToolClient(IDS["orion"], transport=httpx.MockTransport(api.handler))


async def nopersist(run):
    return None


def new_run():
    return W.Run(id=str(uuid.uuid4()), status="running", current_node="load_dataset", steps=0, state=W.AgentState(course_id=IDS["py"], tenant_id=IDS["orion"], requested_by=IDS["instructor"]))


def test_full_flow_pauses_for_approval_then_sends_once(db):
    api = FakeApi()
    run = asyncio.run(W.step(new_run(), client(api), nopersist))
    assert run.status == "awaiting_approval" and len(run.state.drafts) == 1
    assert api.sent == {}  # nothing sent before approval
    asyncio.run(W.save(run))
    done = asyncio.run(W.decide(run, ctx("instructor_py"), True, "ok", client(api), nopersist))
    assert done.status == "succeeded" and len(api.sent) == 1
    again = asyncio.run(W.decide(done, ctx("instructor_py"), True, "ok", client(api), nopersist))  # repeated approval
    assert again.status == "succeeded" and sum(api.sent.values()) == 1


def test_learner_cannot_approve(db):
    api = FakeApi()
    run = asyncio.run(W.step(new_run(), client(api), nopersist))
    with pytest.raises(PermissionError):
        asyncio.run(W.decide(run, ctx("learner_py"), True, None, client(api), nopersist))


def test_rejection_sends_nothing(db):
    api = FakeApi()
    run = asyncio.run(W.step(new_run(), client(api), nopersist))
    asyncio.run(W.save(run))
    out = asyncio.run(W.decide(run, ctx("instructor_py"), False, "not now", client(api), nopersist))
    assert out.status == "rejected" and api.sent == {}


def test_no_at_risk_learners_succeeds_without_drafts(db):
    run = asyncio.run(W.step(new_run(), client(FakeApi(dataset=[DATASET[1]])), nopersist))
    assert run.status == "succeeded" and run.state.drafts == []


def test_tool_failure_fails_safely(db):
    run = asyncio.run(W.step(new_run(), client(FakeApi(dataset_status=403)), nopersist))
    assert run.status == "failed" and run.state.errors == ["load_dataset:UPSTREAM"]


def test_transient_send_failure_retries_with_same_idempotency_key(db):
    api = FakeApi(fail_send_times=1)
    run = asyncio.run(W.step(new_run(), client(api), nopersist))
    asyncio.run(W.save(run))
    out = asyncio.run(W.decide(run, ctx("instructor_py"), True, None, client(api), nopersist))
    assert out.status == "succeeded" and list(api.sent.values()) == [1]


def test_max_steps_escalates(db, monkeypatch):
    from app.config import get_settings
    monkeypatch.setattr(get_settings(), "agent_max_steps", 2)
    run = asyncio.run(W.step(new_run(), client(FakeApi()), nopersist))
    assert run.status == "escalated" and "MAX_STEPS_EXCEEDED" in run.state.errors


def test_tool_argument_validation_and_approval_required():
    c = client(FakeApi())
    for name, args, code in [("send_notification", {"course_id": IDS["py"], "user_id": IDS["learner"], "title": "hi", "body": "x", "idempotency_key": "k"}, "INVALID_ARGUMENTS"),
                             ("get_course_dataset", {"course_id": "1; DROP TABLE users"}, "INVALID_ARGUMENTS"),
                             ("get_course_dataset", {"course_id": IDS["py"], "url": "http://evil"}, "INVALID_ARGUMENTS"),
                             ("run_sql", {}, "UNKNOWN_TOOL"),
                             ("send_notification", {"course_id": IDS["py"], "user_id": IDS["learner"], "title": "hello", "body": "hello there", "idempotency_key": "key-12345"}, "APPROVAL_REQUIRED")]:
        with pytest.raises(T.ToolError) as e:
            asyncio.run(c.call(name, args))
        assert e.value.code == code


def test_tool_schemas_are_mcp_shaped():
    s = T.schemas()
    assert {x["name"] for x in s} == {"get_course_dataset", "send_notification"}
    assert all("inputSchema" in x and x["inputSchema"]["type"] == "object" for x in s)
    assert next(x for x in s if x["name"] == "send_notification")["annotations"]["requires_approval"] is True


def test_mock_outreach_message_uses_first_name_only():
    from app.ai.provider import MockProvider
    c = asyncio.run(MockProvider().complete("s", "Learner first name: Vikram\nReasons: LOW_PROGRESS\nNext step: retake the quiz\n", task="outreach", context=[], max_tokens=100))
    assert c.text.startswith("Hi Vikram, ") and "LOW_PROGRESS" not in c.text
