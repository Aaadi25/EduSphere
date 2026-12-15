from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    env: str = "development"
    database_url: str = "postgresql://postgres@localhost:5432/edusphere"
    internal_token: str = "dev-internal-token-change-me"
    api_internal_url: str = "http://localhost:4000"
    ai_enabled: bool = True
    ai_provider: str = "mock"  # mock | openai (any OpenAI-compatible endpoint)
    ai_fallback_provider: str = "mock"
    ai_model: str = "mock-grounded-1"
    ai_base_url: str = "https://api.openai.com/v1"
    ai_api_key: str = ""  # server-side only, never logged
    ai_timeout_sec: float = 15.0
    ai_max_tokens: int = 400
    ai_max_concurrency: int = 4
    ai_rate_limit_per_min: int = 20
    ai_cost_budget_usd_per_day: float = 1.0
    ai_latency_budget_ms: int = 3000
    prompt_qa_version: str = "qa.v2"
    embedding_version: str = "hash-64-v1"
    retrieval_min_score: float = 0.15
    agent_max_steps: int = 12
    db_connect_timeout: int = 15
    index_on_startup: bool = False  # true on Render: index lessons in background after seed


@lru_cache
def get_settings() -> Settings:
    return Settings()
