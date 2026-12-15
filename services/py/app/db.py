import psycopg
from psycopg.rows import dict_row

from .config import get_settings


async def connect() -> psycopg.AsyncConnection:
    s = get_settings()
    url = s.database_url.replace("postgres://", "postgresql://", 1)
    return await psycopg.AsyncConnection.connect(url, connect_timeout=s.db_connect_timeout, row_factory=dict_row, autocommit=True)
