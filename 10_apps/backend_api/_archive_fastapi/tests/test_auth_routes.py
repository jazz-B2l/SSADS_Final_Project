"""Tests for /api/v1/auth endpoints and login rate limiting."""

from unittest.mock import AsyncMock

import httpx
import pytest

from app.core.exceptions import AuthFailed
from app.core.jwt import decode_token, issue_access_token, issue_refresh_token
from app.services import auth_service


async def test_customer_login_success_and_token_claims(
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mock_login = AsyncMock(
        return_value=auth_service.Identity("customer", 42, None, "active")
    )
    monkeypatch.setattr(auth_service, "login_customer", mock_login)

    res = await client.post(
        "/api/v1/auth/customer/login",
        json={"email": "amira@example.com", "password": "secret-password"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["token_type"] == "bearer"
    assert body["actor_type"] == "customer"
    assert body["actor_id"] == 42
    assert body["job_role"] is None
    assert body["expires_in"] == 900

    access_claims = decode_token(body["access_token"], expected_use="access")
    refresh_claims = decode_token(body["refresh_token"], expected_use="refresh")
    assert access_claims["sub"] == "42"
    assert refresh_claims["sub"] == "42"


async def test_customer_login_failure_returns_generic_401(
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(auth_service, "login_customer", AsyncMock(side_effect=AuthFailed()))

    res = await client.post(
        "/api/v1/auth/customer/login",
        json={"email": "amira@example.com", "password": "wrong"},
    )
    assert res.status_code == 401
    assert res.json()["detail"] == "Invalid email, password, or verification code."
    assert "request_id" in res.json()


async def test_employee_login_requires_totp(
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bad_res = await client.post(
        "/api/v1/auth/employee/login",
        json={"email": "teller@bank.example", "password": "secret-password"},
    )
    assert bad_res.status_code == 422

    monkeypatch.setattr(
        auth_service,
        "login_employee",
        AsyncMock(return_value=auth_service.Identity("employee", 7, "teller", "active")),
    )
    ok_res = await client.post(
        "/api/v1/auth/employee/login",
        json={
            "email": "teller@bank.example",
            "password": "secret-password",
            "totp_code": "123456",
        },
    )
    assert ok_res.status_code == 200
    assert ok_res.json()["job_role"] == "teller"


async def test_refresh_and_me_endpoints(
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    refresh_token = issue_refresh_token(actor_type="customer", actor_id=9)
    access_token = issue_access_token(actor_type="customer", actor_id=9, job_role=None)

    monkeypatch.setattr(
        auth_service,
        "identity_from_refresh_token",
        AsyncMock(return_value=auth_service.Identity("customer", 9, None, "active")),
    )
    ref_res = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_token})
    assert ref_res.status_code == 200
    assert ref_res.json()["actor_id"] == 9
    assert ref_res.json()["refresh_token"]

    monkeypatch.setattr(
        auth_service,
        "identity_from_access_token",
        AsyncMock(return_value=auth_service.Identity("customer", 9, None, "active")),
    )
    me_res = await client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {access_token}"},
    )
    assert me_res.status_code == 200
    assert me_res.json() == {
        "actor_type": "customer",
        "actor_id": 9,
        "job_role": None,
        "status": "active",
    }


async def test_auth_rate_limit_blocks_excess_requests(
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(auth_service, "login_customer", AsyncMock(side_effect=AuthFailed()))
    payload = {"email": "amira@example.com", "password": "wrong"}

    for _ in range(5):
        r = await client.post("/api/v1/auth/customer/login", json=payload)
        assert r.status_code == 401

    blocked = await client.post("/api/v1/auth/customer/login", json=payload)
    assert blocked.status_code == 429
    assert "Retry-After" in blocked.headers
    assert "X-Request-ID" in blocked.headers


async def test_refresh_token_rotation_and_logout_revocation(
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from contextlib import asynccontextmanager
    from unittest.mock import MagicMock

    from app.repositories import customer_repo

    @asynccontextmanager
    async def _fake_tx_scope(**_kwargs):
        yield MagicMock()

    monkeypatch.setattr(auth_service, "transaction_scope", _fake_tx_scope)
    monkeypatch.setattr(customer_repo, "get_status", AsyncMock(return_value="active"))

    refresh_token = issue_refresh_token(actor_type="customer", actor_id=9)
    access_token = issue_access_token(actor_type="customer", actor_id=9, job_role=None)

    first_refresh = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_token})
    assert first_refresh.status_code == 200

    # Replaying the rotated refresh token via HTTP must be rejected with 401.
    replay_refresh = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_token})
    assert replay_refresh.status_code == 401

    logout_res = await client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": f"Bearer {access_token}"},
    )
    assert logout_res.status_code == 200
    assert logout_res.json() == {"status": "logged_out"}

    me_after_logout = await client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {access_token}"},
    )
    assert me_after_logout.status_code == 401
