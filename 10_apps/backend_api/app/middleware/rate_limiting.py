"""In-memory rate limit for authentication and transfer endpoints."""

import time
from collections import defaultdict, deque

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

from app.core.config import get_settings

_AUTH_PATHS = {
    "/api/v1/auth/customer/login",
    "/api/v1/auth/employee/login",
    "/api/v1/auth/employee/login-challenge",
    "/api/v1/auth/employee/verify-mfa",
    "/api/v1/auth/register",
    "/api/v1/auth/reauth",
    "/api/v1/auth/refresh",
}
_TRANSFER_PATHS = {
    "/api/v1/customer/transfers",
    "/api/v1/staff/transfers",
}
_events: dict[str, deque[float]] = defaultdict(deque)


def _prune_stale_buckets(now: float, window_seconds: int) -> None:
    """Remove empty or fully expired buckets to bound memory usage."""
    if len(_events) < 256:
        return
    stale = [
        key
        for key, dq in _events.items()
        if not dq or (now - dq[-1] > window_seconds)
    ]
    for key in stale:
        _events.pop(key, None)


class RateLimitMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        path = request.url.path.rstrip("/") or "/"
        limit: int | None = None
        settings = get_settings()

        if request.method == "POST" and path in _AUTH_PATHS:
            limit = settings.auth_rate_limit
        elif request.method == "POST" and path in _TRANSFER_PATHS:
            limit = max(settings.auth_rate_limit * 2, 20)

        if limit is not None:
            host = request.client.host if request.client else "unknown"
            key = f"{host}:{path}"
            now = time.monotonic()
            _prune_stale_buckets(now, settings.auth_rate_window_seconds)
            window = _events[key]
            while window and now - window[0] > settings.auth_rate_window_seconds:
                window.popleft()
            if len(window) >= limit:
                return JSONResponse(
                    status_code=429,
                    content={
                        "detail": "Too many requests.",
                        "request_id": getattr(request.state, "request_id", "-"),
                    },
                    headers={"Retry-After": str(settings.auth_rate_window_seconds)},
                )
            window.append(now)
        return await call_next(request)


def reset_rate_limit() -> None:
    _events.clear()
