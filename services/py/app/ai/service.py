"""Grounded Q&A orchestration: guard -> retrieve (authorized) -> prompt (versioned) -> provider (policy) -> validate -> audit."""
from __future__ import annotations

import time
import uuid

from pydantic import BaseModel, Field

from ..config import get_settings
from ..context import UserContext
from ..db import connect
from ..metrics import inc
from . import guard, prompts
from .provider import ProviderError, complete_with_policy
from .retrieval import retrieve

COST_PER_1K_TOKENS = {"mock": 0.0, "openai": 0.0006, "failing": 0.0}


class Source(BaseModel):
    n: int
    title: str
    source_type: str
    source_id: str
    score: float


class Answer(BaseModel):
    request_id: str
    answer: str
    grounded: bool
    refused: bool = False
    refusal_code: str | None = None
    sources: list[Source] = []
    confidence: float = Field(ge=0, le=1)
    prompt_version: str
    provider: str
    model: str
    fallback: bool = False
    excluded_untrusted_chunks: int = 0
    disclaimer: str = "AI-generated suggestion based on course material. Verify with your instructor; it is not an official record."


async def _record(ctx: UserContext, correlation_id: str, a: Answer | None, status: str, latency: int, tin: int = 0, tout: int = 0, err: str | None = None, provider: str = "mock", model: str = "", pv: str = "") -> str:
    """Stores metadata only (no prompt or answer text)."""
    rid = str(uuid.uuid4())
    cost = (tin + tout) / 1000 * COST_PER_1K_TOKENS.get(provider, 0)
    inc("ai_requests_total", status=status, provider=provider)
    inc("ai_tokens_total", tin + tout)
    inc("ai_cost_usd_total", cost)
    inc("ai_latency_ms_sum", latency)
    if a and a.fallback:
        inc("ai_fallback_total")
    try:
        async with await connect() as conn:
            await conn.execute(
                """INSERT INTO ai_requests (id, correlation_id, tenant_id, user_id, feature, prompt_version, provider, model, status, latency_ms, tokens_in, tokens_out, cost_usd, fallback, error_code)
                   VALUES (%s,%s,%s,%s,'qa',%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                (rid, correlation_id, ctx.tenant_id, ctx.user_id, pv, provider, model, status, latency, tin, tout, cost, bool(a and a.fallback), err))
    except Exception:
        inc("ai_audit_write_failed_total")
    return rid


async def ask(ctx: UserContext, question: str, course_id: str | None, correlation_id: str) -> Answer:
    s = get_settings()
    pv = s.prompt_qa_version
    p = prompts.load(pv)
    start = time.perf_counter()
    q = guard.redact(question.strip())[:1000]
    refusal = guard.check_question(q)
    if refusal:
        inc("ai_refusals_total", code=refusal)
        a = Answer(request_id="", answer="I can't help with that request. I can answer questions about your course material.", grounded=False, refused=True,
                   refusal_code=refusal, confidence=1.0, prompt_version=pv, provider="guard", model="rules")
        a.request_id = await _record(ctx, correlation_id, a, "refused", int((time.perf_counter() - start) * 1000), provider="guard", model="rules", pv=pv)
        return a
    if course_id and course_id not in ctx.course_ids and course_id not in ctx.staff_course_ids:
        course_id = "00000000-0000-0000-0000-000000000000"  # unauthorized course filter matches nothing
    hits = await retrieve(ctx, q, course_id, k=p.get("max_context_chunks", 4), min_score=s.retrieval_min_score)
    trusted = [h for h in hits if not guard.is_untrusted_chunk(h["content"])]
    excluded = len(hits) - len(trusted)
    if excluded:
        inc("ai_untrusted_chunks_total", excluded)
    context = [guard.redact(h["content"]) for h in trusted]
    prompt = p["template"].format(question=q, context="\n".join(f"[{i + 1}] {c}" for i, c in enumerate(context)) or "(none)")
    try:
        c = await complete_with_policy(p["system"], prompt, task="qa", context=context)
    except ProviderError as e:
        await _record(ctx, correlation_id, None, "error", int((time.perf_counter() - start) * 1000), err=e.code, provider=s.ai_provider, pv=pv)
        raise
    text = guard.sanitize_output(c.text.strip())
    cited = sorted({int(n) for n in __import__("re").findall(r"\[(\d+)\]", text) if 0 < int(n) <= len(trusted)})
    grounded = bool(cited)
    conf = round(min(1.0, max((trusted[n - 1]["score"] for n in cited), default=0.0)), 2) if grounded else 0.0
    a = Answer(request_id="", answer=text, grounded=grounded, confidence=conf, prompt_version=pv, provider=c.provider, model=c.model, fallback=c.fallback,
               excluded_untrusted_chunks=excluded,
               sources=[Source(n=i + 1, title=h["title"], source_type=h["source_type"], source_id=h["source_id"], score=h["score"]) for i, h in enumerate(trusted)])
    a.request_id = await _record(ctx, correlation_id, a, "ok", c.latency_ms, c.tokens_in, c.tokens_out, provider=c.provider, model=c.model, pv=pv)
    return a
