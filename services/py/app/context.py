import base64
import json

from fastapi import Header, HTTPException
from pydantic import BaseModel

from .config import get_settings


class UserContext(BaseModel):
    user_id: str
    tenant_id: str
    role: str
    course_ids: list[str] = []
    staff_course_ids: list[str] = []


def require_internal(x_internal_token: str | None = Header(default=None)) -> None:
    import hmac
    if not x_internal_token or not hmac.compare_digest(x_internal_token, get_settings().internal_token):
        raise HTTPException(status_code=403, detail={"code": "INTERNAL_ONLY", "message": "Internal endpoint"})


def user_context(x_user_context: str | None = Header(default=None)) -> UserContext:
    """Authorization context minted by the Express API (trusted only together with the internal token)."""
    if not x_user_context:
        raise HTTPException(status_code=401, detail={"code": "NO_CONTEXT", "message": "Missing user context"})
    try:
        return UserContext.model_validate(json.loads(base64.b64decode(x_user_context)))
    except Exception:
        raise HTTPException(status_code=400, detail={"code": "BAD_CONTEXT", "message": "Invalid user context"})
