"""Shared test configuration and ASGI test fixtures for SSADS FastAPI backend."""

import os
import sys
from collections.abc import AsyncIterator
from pathlib import Path

import httpx
import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ.setdefault("APP_ENV", "development")
os.environ.setdefault(
    "DATABASE_URL",
    "postgresql+asyncpg://api_login:change-me@127.0.0.1:5432/ssads_test",
)
os.environ.setdefault("JWT_SECRET", "test-jwt-secret-at-least-32-characters-long")
os.environ.setdefault("PII_KEY", "test-pii-key-16-chars")
os.environ.setdefault("AUTH_RATE_LIMIT", "10")
os.environ.setdefault("AUTH_RATE_WINDOW_SECONDS", "60")

from app.core.config import get_settings  # noqa: E402
from app.core.jwt import reset_revoked_tokens  # noqa: E402
from app.main import app  # noqa: E402
from app.middleware.rate_limiting import reset_rate_limit  # noqa: E402


@pytest.fixture(autouse=True)
def _clean_state():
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
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as async_client:
        yield async_client
