"""Versioned prompt registry. Prompts live in git (reviewed via PR); env PROMPT_QA_VERSION selects/rolls back."""
from functools import lru_cache
from pathlib import Path

import yaml

DIR = Path(__file__).parent / "prompts"


@lru_cache
def load(version: str) -> dict:
    p = DIR / f"{version}.yaml"
    if not p.exists():
        raise KeyError(f"unknown prompt version {version}")
    d = yaml.safe_load(p.read_text())
    if not d.get("approved"):
        raise ValueError(f"prompt {version} is not approved")
    return d


def available() -> list[str]:
    return sorted(p.stem for p in DIR.glob("*.yaml"))
