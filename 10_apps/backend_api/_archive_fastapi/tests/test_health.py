"""Tests for health endpoints, request ID propagation, and security headers."""

import httpx
import pytest

from app.core.config import Settings


async def test_health_endpoints_and_security_headers(client: httpx.AsyncClient) -> None:
    res = await client.get("/health", headers={"X-Request-ID": "valid_req_1234"})
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}
    assert res.headers["X-Request-ID"] == "valid_req_1234"
    assert res.headers["X-Content-Type-Options"] == "nosniff"
    assert res.headers["X-Frame-Options"] == "DENY"
    assert res.headers["Referrer-Policy"] == "no-referrer"
    assert res.headers["Cache-Control"] == "no-store"

    api_res = await client.get("/api/v1/health", headers={"X-Request-ID": "bad id!"})
    assert api_res.status_code == 200
    assert api_res.json()["status"] == "ok"
    assert api_res.headers["X-Request-ID"] != "bad id!"
    assert len(api_res.headers["X-Request-ID"]) >= 8


def test_wildcard_cors_is_rejected() -> None:
    cfg = Settings(
        database_url="postgresql+asyncpg://u:p@127.0.0.1:5433/db",
        jwt_secret="x" * 32,
        pii_key="y" * 16,
        cors_origins="*",
    )
    with pytest.raises(ValueError, match="Wildcard"):
        _ = cfg.cors_origin_list
