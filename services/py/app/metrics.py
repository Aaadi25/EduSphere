from collections import defaultdict

_counters: dict[str, float] = defaultdict(float)


def inc(name: str, by: float = 1.0, **labels: str) -> None:
    key = name + ("{" + ",".join(f'{k}="{v}"' for k, v in sorted(labels.items())) + "}" if labels else "")
    _counters[key] += by


def snapshot() -> dict[str, float]:
    return dict(_counters)


def render() -> str:
    return "".join(f"{k} {v}\n" for k, v in sorted(_counters.items()))
