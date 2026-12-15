"""EduSphere Python service: deterministic grading utilities, transparent analytics, AI retrieval/Q&A, agent workflow."""
from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from collections import defaultdict, deque

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, PlainTextResponse, StreamingResponse
from pydantic import BaseModel, Field

from . import grading, metrics
from .agent import tools as agent_tools
from .agent import workflow
from .ai import prompts, retrieval, service
from .ai.provider import ProviderError
from .analytics import CourseAnalyticsIn, course_analytics
from .config import get_settings
from .context import UserContext, require_internal, user_context
from .db import connect

logging.basicConfig(level=logging.INFO, format='{"ts":"%(asctime)s","level":"%(levelname)s","msg":%(message)s}')
log = logging.getLogger("edusphere-py")
app = FastAPI(title="EduSphere Python Service", version="1.0.0", description="Grading, analytics, retrieval and agent service. Internal: called by the Express API with x-internal-token.")
_bg_tasks: set = set()


@app.on_event("startup")
async def _startup_index():
    if get_settings().index_on_startup:
        from .indexer import index_on_startup
        t = asyncio.create_task(index_on_startup())
        _bg_tasks.add(t)
        t.add_done_callback(_bg_tasks.discard)


def jlog(**kw) -> None:
    log.info(json.dumps(kw))


@app.middleware("http")
async def request_id_mw(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    start = time.perf_counter()
    response = await call_next(request)
    ms = int((time.perf_counter() - start) * 1000)
    response.headers["x-request-id"] = rid
    metrics.inc("py_http_requests_total", path=request.url.path.split("/")[1] or "root", status=str(response.status_code))
    if request.url.path != "/health":
        jlog(request_id=rid, method=request.method, path=request.url.path, status=response.status_code, ms=ms)
    return response


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError):
    return JSONResponse(status_code=422, content={"detail": {"code": "VALIDATION_ERROR", "message": "Invalid input", "errors": [{"loc": e["loc"], "msg": e["msg"]} for e in exc.errors()][:20]}})


@app.exception_handler(Exception)
async def unhandled(request: Request, exc: Exception):
    jlog(level="error", error=type(exc).__name__, path=request.url.path)
    return JSONResponse(status_code=500, content={"detail": {"code": "INTERNAL", "message": "Something went wrong"}})


@app.get("/health")
async def health():
    return {"status": "ok", "service": "edusphere-py"}


@app.get("/ready")
async def ready():
    try:
        async with await connect() as c:
            await c.execute("SELECT 1")
        return {"status": "ready", "db": "ok", "ai_enabled": get_settings().ai_enabled, "provider": get_settings().ai_provider}
    except Exception:
        return JSONResponse(status_code=503, content={"status": "not_ready", "db": "down"})


@app.get("/metrics", response_class=PlainTextResponse)
async def metrics_ep():
    return metrics.render()


internal = [Depends(require_internal)]

# ---------------- A05 grading & content utilities ----------------
class GradeIn(BaseModel):
    questions: list[grading.Question] = Field(min_length=1, max_length=200)
    answers: dict[str, str | list[str]]


@app.post("/grade/mcq", dependencies=internal)
async def grade_mcq(b: GradeIn):
    return grading.grade_mcq(b.questions, b.answers)


class BatchGradeIn(BaseModel):
    questions: list[grading.Question] = Field(min_length=1, max_length=200)
    submissions: list[dict[str, str | list[str]]] = Field(max_length=10_000)


@app.post("/grade/mcq/batch", dependencies=internal)
async def grade_batch(b: BatchGradeIn):
    return {"results": [grading.grade_mcq(b.questions, a) for a in b.submissions]}


class RubricIn(BaseModel):
    rubric: list[grading.Criterion] = Field(min_length=1)
    scores: dict[str, float]


@app.post("/grade/rubric", dependencies=internal)
async def grade_rubric(b: RubricIn):
    try:
        return grading.aggregate_rubric(b.rubric, b.scores)
    except ValueError as e:
        raise HTTPException(422, {"code": "INVALID_RUBRIC_SCORES", "message": str(e)})


class CsvIn(BaseModel):
    csv: str = Field(min_length=1, max_length=500_000)


@app.post("/import/questions-csv", dependencies=internal)
async def import_csv(b: CsvIn):
    try:
        return grading.import_questions_csv(b.csv)
    except ValueError as e:
        raise HTTPException(422, {"code": "BAD_CSV", "message": str(e)})


class MetaIn(BaseModel):
    files: list[grading.FileMeta] = Field(max_length=10)
    due_at: str | None = None
    submitted_at: str


@app.post("/assignments/metadata", dependencies=internal)
async def assignment_meta(b: MetaIn):
    return grading.process_assignment_metadata(b.files, b.due_at, b.submitted_at)


class CertIn(BaseModel):
    learner_name: str
    course_title: str
    serial: str = Field(pattern=r"^ES-\d{4}-[A-F0-9]{10}$")
    issued_at: str
    scores: list[dict] = []


@app.post("/certificates/prepare", dependencies=internal)
async def cert_prepare(b: CertIn):
    try:
        return grading.prepare_certificate(b.learner_name, b.course_title, b.serial, b.issued_at, b.scores)
    except ValueError as e:
        raise HTTPException(422, {"code": "BAD_CERTIFICATE_DATA", "message": str(e)})


# ---------------- A06 analytics ----------------
@app.post("/analytics/course", dependencies=internal)
async def analytics(b: CourseAnalyticsIn):
    return course_analytics(b)


# ---------------- AI: ingestion, retrieval, Q&A ----------------
_rate: dict[str, deque] = defaultdict(deque)


def rate_limit(ctx: UserContext) -> None:
    s, now = get_settings(), time.time()
    q = _rate[ctx.user_id]
    while q and q[0] < now - 60:
        q.popleft()
    if len(q) >= s.ai_rate_limit_per_min:
        metrics.inc("ai_rate_limited_total")
        raise HTTPException(429, {"code": "AI_RATE_LIMITED", "message": "Too many AI requests; try again in a minute"})
    q.append(now)


def ai_on() -> None:
    if not get_settings().ai_enabled:
        raise HTTPException(503, {"code": "AI_DISABLED", "message": "AI features are disabled"})


class IngestIn(BaseModel):
    documents: list[retrieval.DocIn] = Field(min_length=1, max_length=500)


@app.post("/ai/ingest", dependencies=internal)
async def ingest(b: IngestIn):
    return await retrieval.ingest(b.documents)


class DeleteDocIn(BaseModel):
    tenant_id: str
    source_type: str
    source_id: str


@app.post("/ai/documents/delete", dependencies=internal)
async def delete_doc(b: DeleteDocIn):
    return {"deleted": await retrieval.soft_delete(b.tenant_id, b.source_type, b.source_id)}


class AskIn(BaseModel):
    question: str = Field(min_length=3, max_length=1000)
    course_id: str | None = None
    history: list[dict] = Field(default=[], max_length=10)


@app.post("/ai/ask", dependencies=internal)
async def ask(b: AskIn, ctx: UserContext = Depends(user_context), x_request_id: str | None = Header(default=None)):
    ai_on()
    rate_limit(ctx)
    try:
        return await service.ask(ctx, b.question, b.course_id, x_request_id or str(uuid.uuid4()))
    except ProviderError as e:
        raise HTTPException(503, {"code": "AI_UNAVAILABLE", "message": "Assistant temporarily unavailable", "provider_error": e.code})


@app.post("/ai/ask/stream", dependencies=internal)
async def ask_stream(b: AskIn, ctx: UserContext = Depends(user_context), x_request_id: str | None = Header(default=None)):
    """Server-sent events: meta (sources) -> token* -> done. Progressive rendering on the client."""
    ai_on()
    rate_limit(ctx)
    try:
        a = await service.ask(ctx, b.question, b.course_id, x_request_id or str(uuid.uuid4()))
    except ProviderError as e:
        raise HTTPException(503, {"code": "AI_UNAVAILABLE", "message": "Assistant temporarily unavailable", "provider_error": e.code})

    async def gen():
        meta = a.model_dump(exclude={"answer"})
        yield f"event: meta\ndata: {json.dumps(meta)}\n\n"
        for w in a.answer.split(" "):
            yield f"event: token\ndata: {json.dumps(w + ' ')}\n\n"
            await asyncio.sleep(0.02)
        yield "event: done\ndata: {}\n\n"
    return StreamingResponse(gen(), media_type="text/event-stream")


@app.get("/ai/prompts", dependencies=internal)
async def prompt_versions():
    return {"active": get_settings().prompt_qa_version, "available": prompts.available()}


# ---------------- Agent workflow ----------------
class RunIn(BaseModel):
    workflow: str = Field(pattern="^at_risk_outreach$")
    course_id: str


def _tools(ctx: UserContext) -> agent_tools.ToolClient:
    return agent_tools.ToolClient(ctx.tenant_id)


@app.post("/agent/runs", dependencies=internal)
async def start_run(b: RunIn, ctx: UserContext = Depends(user_context)):
    ai_on()
    if b.course_id not in ctx.staff_course_ids or ctx.role not in ("instructor", "admin"):
        raise HTTPException(403, {"code": "NOT_COURSE_INSTRUCTOR", "message": "Only the course instructor can run this workflow"})
    run = workflow.Run(id=str(uuid.uuid4()), status="running", current_node="load_dataset", steps=0,
                       state=workflow.AgentState(course_id=b.course_id, tenant_id=ctx.tenant_id, requested_by=ctx.user_id))
    await workflow.save(run)
    return (await workflow.step(run, _tools(ctx))).model_dump()


@app.get("/agent/runs/{run_id}", dependencies=internal)
async def get_run(run_id: uuid.UUID, ctx: UserContext = Depends(user_context)):
    run = await workflow.load(str(run_id), ctx)
    if not run or run.state.course_id not in ctx.staff_course_ids:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Run not found"})
    return {"data": run.model_dump()}


class DecisionIn(BaseModel):
    approve: bool
    note: str | None = None


@app.post("/agent/runs/{run_id}/decision", dependencies=internal)
async def decide(run_id: uuid.UUID, b: DecisionIn, ctx: UserContext = Depends(user_context)):
    run = await workflow.load(str(run_id), ctx)
    if not run:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Run not found"})
    try:
        return (await workflow.decide(run, ctx, b.approve, b.note, _tools(ctx))).model_dump()
    except PermissionError as e:
        raise HTTPException(403, {"code": str(e), "message": "Only the course instructor can approve"})


# ---------------- MCP-compatible adapter (JSON-RPC 2.0: tools/list, tools/call for READ tools) ----------------
class RpcIn(BaseModel):
    jsonrpc: str = "2.0"
    id: int | str
    method: str
    params: dict = {}


@app.post("/mcp", dependencies=internal)
async def mcp(b: RpcIn, ctx: UserContext = Depends(user_context)):
    if b.method == "tools/list":
        return {"jsonrpc": "2.0", "id": b.id, "result": {"tools": agent_tools.schemas()}}
    if b.method == "tools/call":
        name = b.params.get("name", "")
        t = agent_tools.TOOLS.get(name)
        if not t:
            return {"jsonrpc": "2.0", "id": b.id, "error": {"code": -32602, "message": "UNKNOWN_TOOL"}}
        if t["kind"] != "read":
            return {"jsonrpc": "2.0", "id": b.id, "error": {"code": -32001, "message": "WRITE_TOOLS_REQUIRE_AGENT_APPROVAL_FLOW"}}
        args = b.params.get("arguments", {})
        if args.get("course_id") not in ctx.staff_course_ids:
            return {"jsonrpc": "2.0", "id": b.id, "error": {"code": -32003, "message": "FORBIDDEN"}}
        try:
            out = await _tools(ctx).call(name, args)
        except agent_tools.ToolError as e:
            return {"jsonrpc": "2.0", "id": b.id, "error": {"code": -32000, "message": e.code}}
        return {"jsonrpc": "2.0", "id": b.id, "result": {"content": [{"type": "json", "json": out}]}}
    return {"jsonrpc": "2.0", "id": b.id, "error": {"code": -32601, "message": "METHOD_NOT_FOUND"}}
