import base64
import json

from fastapi.testclient import TestClient

from app.main import app
from tests.conftest import IDS, ctx

H = {"x-internal-token": "test-internal-token-123456"}
c = TestClient(app)


def withctx(kind):
    return {**H, "x-user-context": base64.b64encode(ctx(kind).model_dump_json().encode()).decode()}


def test_health_and_metrics():
    assert c.get("/health").json()["status"] == "ok"
    assert c.get("/health").headers["x-request-id"]


def test_internal_token_required():
    r = c.post("/grade/mcq", json={})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "INTERNAL_ONLY"


def test_grade_endpoint_validation():
    assert c.post("/grade/mcq", headers=H, json={"questions": [], "answers": {}}).json()["detail"]["code"] == "VALIDATION_ERROR"
    q = [{"id": "q1", "type": "single", "prompt": "p", "options": [{"id": "a", "text": "A"}, {"id": "b", "text": "B"}], "correct": ["a"]}]
    assert c.post("/grade/mcq", headers=H, json={"questions": q, "answers": {"q1": "a"}}).json()["percent"] == 100


def test_rubric_endpoint_error():
    r = c.post("/grade/rubric", headers=H, json={"rubric": [{"id": "a", "criterion": "A", "max": 5}], "scores": {"a": 9}})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "INVALID_RUBRIC_SCORES"


def test_ask_stream_and_context_required(indexed):
    assert c.post("/ai/ask", headers=H, json={"question": "Are tuples immutable?"}).status_code == 401
    r = c.post("/ai/ask/stream", headers=withctx("learner_py"), json={"question": "Are tuples immutable?"})
    assert r.status_code == 200 and "event: meta" in r.text and "event: done" in r.text
    meta = json.loads(r.text.split("event: meta\ndata: ")[1].split("\n")[0])
    assert meta["grounded"] and meta["sources"]


def test_agent_start_requires_instructor(indexed):
    r = c.post("/agent/runs", headers=withctx("learner_py"), json={"workflow": "at_risk_outreach", "course_id": IDS["py"]})
    assert r.status_code == 403


def test_mcp_adapter(indexed):
    r = c.post("/mcp", headers=withctx("instructor_py"), json={"id": 1, "method": "tools/list"}).json()
    assert len(r["result"]["tools"]) == 2
    w = c.post("/mcp", headers=withctx("instructor_py"), json={"id": 2, "method": "tools/call", "params": {"name": "send_notification", "arguments": {}}}).json()
    assert w["error"]["message"] == "WRITE_TOOLS_REQUIRE_AGENT_APPROVAL_FLOW"
    f = c.post("/mcp", headers=withctx("learner_py"), json={"id": 3, "method": "tools/call", "params": {"name": "get_course_dataset", "arguments": {"course_id": IDS["py"]}}}).json()
    assert f["error"]["message"] == "FORBIDDEN"


def test_ai_disabled(monkeypatch):
    from app.config import get_settings
    monkeypatch.setattr(get_settings(), "ai_enabled", False)
    r = c.post("/ai/ask", headers=withctx("learner_py"), json={"question": "Are tuples immutable?"})
    assert r.status_code == 503 and r.json()["detail"]["code"] == "AI_DISABLED"
