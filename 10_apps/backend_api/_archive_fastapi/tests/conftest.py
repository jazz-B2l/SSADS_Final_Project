"""Test configuration and ASGI test client fixtures."""

import os
from collections.abc import AsyncIterator

import httpx
import pytest

os.environ["APP_ENV"] = "test"
os.environ["DATABASE_URL"] = "postgresql+asyncpg://api_login:test-pass@127.0.0.1:5433/ssads_test"
os.environ["JWT_SECRET"] = "test-only-jwt-secret-with-at-least-32-chars"
os.environ["PII_KEY"] = "test-only-pii-key-16"
os.environ["AUTH_RATE_LIMIT"] = "5"
os.environ["AUTH_RATE_WINDOW_SECONDS"] = "60"

from app.core.config import get_settings  # noqa: E402
from app.core.jwt import reset_revoked_tokens  # noqa: E402
from app.middleware.rate_limiting import reset_rate_limit  # noqa: E402

get_settings.cache_clear()

from app.main import app  # noqa: E402


@pytest.fixture(autouse=True)
def _clean_state() -> AsyncIterator[None] | None:
    reset_rate_limit()
    reset_revoked_tokens()
    app.dependency_overrides.clear()
    yield
    app.dependency_overrides.clear()
    reset_revoked_tokens()
    reset_rate_limit()


@pytest.fixture
async def client() -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="https://testserver") as async_client:
        yield async_client
