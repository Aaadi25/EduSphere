"""Provider-agnostic LLM boundary. MockProvider is deterministic (tests/demos); OpenAICompatProvider works with any
OpenAI-compatible endpoint (not exercised in CI: live calls are optional and gated)."""
from __future__ import annotations

import asyncio
import re
import time
from dataclasses import dataclass, field

import httpx

from ..config import get_settings
from .embeddings import tokens


@dataclass
class Completion:
    text: str
    tokens_in: int
    tokens_out: int
    provider: str
    model: str
    fallback: bool = False
    latency_ms: int = 0
    meta: dict = field(default_factory=dict)


class ProviderError(Exception):
    def __init__(self, code: str, retryable: bool = True):
        super().__init__(code)
        self.code, self.retryable = code, retryable


class MockProvider:
    name = "mock"
    model = "mock-grounded-1"

    async def complete(self, system: str, prompt: str, *, task: str, context: list[str], max_tokens: int) -> Completion:
        if task == "outreach":
            m = re.search(r"Learner first name: ([^\n]*)\n.*?Next step: ([^\n]*)", prompt, re.S)
            name, step = (m.group(1).strip(), m.group(2).strip()) if m else ("there", "continue the next lesson")
            text = f"Hi {name}, you're making progress and we'd love to see you keep going. Your next step: {step}. You've got this!"
        else:
            q = set(tokens(prompt.split("\n", 1)[0]))
            best: tuple[int, int, str] | None = None
            for i, chunk in enumerate(context):
                for sent in re.split(r"(?<=[.!?])\s+", chunk):
                    score = len(q & set(tokens(sent)))
                    if score and (best is None or score > best[0]):
                        best = (score, i, sent.strip())
            text = f"{best[2]} [{best[1] + 1}]" if best else "I don't have course material on that."
        words = text.split()[:max_tokens]
        return Completion(" ".join(words), len((system + prompt).split()), len(words), self.name, self.model)


class FailingProvider:
    """Used for outage simulation (AI_PROVIDER=failing)."""
    name = "failing"
    model = "none"

    async def complete(self, *a, **k) -> Completion:
        raise ProviderError("PROVIDER_UNAVAILABLE")


class OpenAICompatProvider:
    name = "openai"

    def __init__(self) -> None:
        s = get_settings()
        self.model, self.base, self.key, self.timeout = s.ai_model, s.ai_base_url.rstrip("/"), s.ai_api_key, s.ai_timeout_sec

    async def complete(self, system: str, prompt: str, *, task: str, context: list[str], max_tokens: int) -> Completion:
        if not self.key:
            raise ProviderError("PROVIDER_NOT_CONFIGURED", retryable=False)
        async with httpx.AsyncClient(timeout=self.timeout) as c:
            r = await c.post(f"{self.base}/chat/completions", headers={"Authorization": f"Bearer {self.key}"},
                             json={"model": self.model, "max_tokens": max_tokens, "temperature": 0,
                                   "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}]})
        if r.status_code == 429 or r.status_code >= 500:
            raise ProviderError(f"HTTP_{r.status_code}")
        if r.status_code >= 400:
            raise ProviderError(f"HTTP_{r.status_code}", retryable=False)
        j = r.json()
        u = j.get("usage", {})
        return Completion(j["choices"][0]["message"]["content"], u.get("prompt_tokens", 0), u.get("completion_tokens", 0), self.name, self.model)


def make(name: str):
    return {"mock": MockProvider, "failing": FailingProvider, "openai": OpenAICompatProvider}[name]()


_sem: asyncio.Semaphore | None = None


async def complete_with_policy(system: str, prompt: str, *, task: str, context: list[str], retries: int = 2) -> Completion:
    """Bounded concurrency, timeout, bounded exponential backoff, then fallback provider (graceful degradation)."""
    global _sem
    s = get_settings()
    _sem = _sem or asyncio.Semaphore(s.ai_max_concurrency)
    start = time.perf_counter()
    primary, last = make(s.ai_provider), None
    async with _sem:
        for i in range(retries + 1):
            try:
                c = await asyncio.wait_for(primary.complete(system, prompt, task=task, context=context, max_tokens=s.ai_max_tokens), s.ai_timeout_sec)
                c.latency_ms = int((time.perf_counter() - start) * 1000)
                return c
            except (ProviderError, asyncio.TimeoutError, httpx.HTTPError) as e:
                last = e
                if isinstance(e, ProviderError) and not e.retryable:
                    break
                if i < retries:
                    await asyncio.sleep(min(0.05 * 2 ** i, 1.0))
        if s.ai_fallback_provider and s.ai_fallback_provider != s.ai_provider:
            c = await make(s.ai_fallback_provider).complete(system, prompt, task=task, context=context, max_tokens=s.ai_max_tokens)
            c.fallback, c.latency_ms = True, int((time.perf_counter() - start) * 1000)
            c.meta["primary_error"] = getattr(last, "code", type(last).__name__)
            return c
    raise ProviderError(getattr(last, "code", "PROVIDER_UNAVAILABLE"))
