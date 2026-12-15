"""Deterministic hashing embedder (MOCK, no external calls). Version string is stored with each chunk so a model swap triggers re-indexing."""
import hashlib
import math
import re

DIM = 64
VERSION = "hash-64-v1"
_TOKEN = re.compile(r"[a-z0-9]+")
STOP = {"the", "a", "an", "is", "are", "to", "of", "and", "in", "what", "how", "do", "does", "i", "with", "for", "on", "it", "be", "use"}


def tokens(text: str) -> list[str]:
    return [t for t in _TOKEN.findall(text.lower()) if t not in STOP]


def embed(text: str) -> list[float]:
    v = [0.0] * DIM
    for t in tokens(text):
        h = hashlib.sha1(t.encode()).digest()
        v[h[0] % DIM] += 1.0 if h[1] % 2 == 0 else -1.0
    n = math.sqrt(sum(x * x for x in v)) or 1.0
    return [x / n for x in v]


def to_pgvector(v: list[float]) -> str:
    return "[" + ",".join(f"{x:.6f}" for x in v) + "]"
