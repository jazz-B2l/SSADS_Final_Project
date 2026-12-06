"""API contract, auth lifecycle, registration, RBAC, CORS, and security-header tests."""

from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import jwt
import pytest

from app.api.deps import CustomerCall, customer_call, employee_identity
from app.core.config import Settings, get_settings
from app.core.exceptions import AuthFailed, Conflict, Forbidden, NotFound
from app.core.jwt import decode_token, issue_access_token, issue_challenge_token, issue_refresh_token
from app.main import create_app
from app.schemas.common import AccountOut, ProfileOut, TransactionOut
from app.services.auth_service import Identity


@pytest.fixture
def test_app():
    return create_app()


@pytest.mark.asyncio
async def test_health_and_openapi_and_security_headers(test_app):
    transport = httpx.ASGITransport(app=test_app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.get("/health", headers={"X-Request-ID": "valid_req_1234"})
        assert res.status_code == 200
        assert res.json() == {"status": "ok"}
        assert res.headers["x-request-id"] == "valid_req_1234"
        assert res.headers["x-content-type-options"] == "nosniff"
        assert res.headers["x-frame-options"] == "DENY"
        assert res.headers["referrer-policy"] == "no-referrer"
        assert res.headers["cache-control"] == "no-store"

        api_res = await client.get("/api/v1/health", headers={"X-Request-ID": "bad id!"})
        assert api_res.status_code == 200
        assert api_res.json()["status"] == "ok"
        assert api_res.headers["x-request-id"] != "bad id!"

        openapi = await client.get("/openapi.json")
        assert openapi.status_code == 200
        paths = openapi.json()["paths"]
        for expected in (
            "/api/v1/auth/customer/login",
            "/api/v1/auth/employee/login",
            "/api/v1/auth/employee/login-challenge",
            "/api/v1/auth/employee/verify-mfa",
            "/api/v1/auth/register",
            "/api/v1/auth/refresh",
            "/api/v1/auth/logout",
            "/api/v1/auth/reauth",
            "/api/v1/auth/me",
            "/api/v1/customer/profile",
            "/api/v1/customer/accounts",
            "/api/v1/customer/accounts/{account_id}",
            "/api/v1/customer/transactions",
            "/api/v1/customer/transfers",
            "/api/v1/staff/customers",
            "/api/v1/staff/customers/directory",
            "/api/v1/staff/customers/{customer_id}/detail",
            "/api/v1/staff/customers/{customer_id}/pii/reveal",
            "/api/v1/staff/transfers",
            "/api/v1/audit/summary",
            "/api/v1/audit/verify-chain",
        ):
            assert expected in paths


def test_wildcard_cors_is_rejected():
    cfg = Settings(
        database_url="postgresql+asyncpg://u:p@127.0.0.1:5432/db",
        jwt_secret="x" * 32,
        pii_key="y" * 16,
        cors_origins="*",
    )
    with pytest.raises(ValueError, match="Wildcard"):
        _ = cfg.cors_origin_list


@pytest.mark.asyncio
async def test_customer_login_success_failure_and_rate_limit(test_app):
    transport = httpx.ASGITransport(app=test_app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        with patch(
            "app.services.auth_service.login_customer",
            new=AsyncMock(return_value=Identity("customer", 42, None, "active")),
        ):
            res = await client.post(
                "/api/v1/auth/customer/login",
                json={"email": "amina@example.com", "password": "secret"},
            )
        assert res.status_code == 200
        body = res.json()
        assert body["actor_type"] == "customer"
        assert body["actor_id"] == 42
        assert body["token_type"] == "bearer"
        assert body["expires_in"] == get_settings().access_token_minutes * 60
        assert body["access_token"]
        assert body["refresh_token"]

        with patch(
            "app.services.auth_service.login_customer",
            new=AsyncMock(side_effect=AuthFailed()),
        ):
            for _ in range(get_settings().auth_rate_limit - 1):
                fail = await client.post(
                    "/api/v1/auth/customer/login",
                    json={"email": "amina@example.com", "password": "wrong"},
                )
                assert fail.status_code == 401
                assert fail.json()["detail"] == "Invalid email, password, or verification code."

            limited = await client.post(
                "/api/v1/auth/customer/login",
                json={"email": "amina@example.com", "password": "wrong"},
            )
            assert limited.status_code == 429
            assert limited.json()["detail"] == "Too many requests."


@pytest.mark.asyncio
async def test_employee_2fa_challenge_register_reauth_and_logout_revocation(test_app):
    transport = httpx.ASGITransport(app=test_app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        with patch(
            "app.services.auth_service.verify_employee_password_challenge",
            new=AsyncMock(return_value=Identity("employee", 7, "teller", "active", full_name="Karim Bensalem")),
        ):
            ch_res = await client.post(
                "/api/v1/auth/employee/login-challenge",
                json={"email": "karim.bensalem@example.com", "password": "LabEmployee#2026"},
            )
        assert ch_res.status_code == 200
        challenge_token = ch_res.json()["challenge_token"]
        assert ch_res.json()["requires_mfa"] is True

        with patch(
            "app.services.auth_service.complete_employee_mfa_challenge",
            new=AsyncMock(
                return_value=Identity(
                    "employee",
                    7,
                    "teller",
                    "active",
                    full_name="Karim Bensalem",
                    email="karim.bensalem@example.com",
                    department="Branch",
                )
            ),
        ):
            mfa_res = await client.post(
                "/api/v1/auth/employee/verify-mfa",
                json={"challenge_token": challenge_token, "totp_code": "123456"},
            )
        assert mfa_res.status_code == 200
        emp_body = mfa_res.json()
        assert emp_body["actor_type"] == "employee"
        assert emp_body["job_role"] == "teller"
        assert emp_body["full_name"] == "Karim Bensalem"

        # Logout revokes JTI immediately.
        logout_res = await client.post(
            "/api/v1/auth/logout",
            headers={"Authorization": f"Bearer {emp_body['access_token']}"},
        )
        assert logout_res.status_code == 200
        reused = await client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {emp_body['access_token']}"},
        )
        assert reused.status_code == 401

        # Self-registration supports customer & blocks DBA.
        with patch(
            "app.services.auth_service.register_user",
            new=AsyncMock(
                return_value={
                    "message": "Customer account registered successfully",
                    "actor_type": "customer",
                    "actor_id": 9,
                    "email": "new.cust@example.com",
                    "role": "customer",
                    "account_number": "40000000000000000009",
                    "totp_secret": None,
                    "totp_uri": None,
                }
            ),
        ):
            reg = await client.post(
                "/api/v1/auth/register",
                json={
                    "full_name": "Nadia Mansour",
                    "email": "new.cust@example.com",
                    "password": "Password123!",
                    "role": "customer",
                },
            )
        assert reg.status_code == 201
        assert reg.json()["account_number"] == "40000000000000000009"

        bad_reg = await client.post(
            "/api/v1/auth/register",
            json={
                "full_name": "Evil DBA",
                "email": "dba@example.com",
                "password": "Password123!",
                "role": "staff",
                "job_role": "dba",
            },
        )
        assert bad_reg.status_code == 422

        test_app.dependency_overrides[employee_identity] = lambda: (7, "teller")
        with patch("app.services.auth_service.reauth_employee", new=AsyncMock(return_value=None)):
            reauth = await client.post("/api/v1/auth/reauth", json={"password": "LabEmployee#2026"})
            assert reauth.status_code == 200
            assert reauth.json() == {"ok": True}


@pytest.mark.asyncio
async def test_refresh_token_valid_rotation_and_invalid(test_app):
    transport = httpx.ASGITransport(app=test_app)
    refresh = issue_refresh_token(actor_type="customer", actor_id=42)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        with patch(
            "app.services.auth_service.identity_from_refresh_token",
            new=AsyncMock(return_value=Identity("customer", 42, None, "active")),
        ):
            res = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh})
        assert res.status_code == 200
        assert res.json()["actor_type"] == "customer"
        assert res.json()["actor_id"] == 42

        # Replaying rotated refresh token is rejected due to JTI revocation.
        with patch(
            "app.services.auth_service.identity_from_refresh_token",
            side_effect=AuthFailed(),
        ):
            replay = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh})
        assert replay.status_code == 401

        bad = await client.post("/api/v1/auth/refresh", json={"refresh_token": "x" * 25})
        assert bad.status_code == 401


@pytest.mark.asyncio
async def test_unauthenticated_and_non_customer_rejected(test_app):
    transport = httpx.ASGITransport(app=test_app)
    emp_token = issue_access_token(actor_type="employee", actor_id=5, job_role="teller")
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        unauth = await client.get("/api/v1/customer/profile")
        assert unauth.status_code == 401

        forbidden = await client.get(
            "/api/v1/customer/profile",
            headers={"Authorization": f"Bearer {emp_token}"},
        )
        assert forbidden.status_code == 403


@pytest.mark.asyncio
async def test_customer_endpoints_and_idempotent_transfer(test_app):
    fake_conn = MagicMock()
    test_app.dependency_overrides[customer_call] = lambda: CustomerCall(customer_id=42, conn=fake_conn)
    now = datetime.now(timezone.utc)
    transport = httpx.ASGITransport(app=test_app)

    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        with patch(
            "app.services.banking_service.profile",
            new=AsyncMock(
                return_value=ProfileOut(
                    customer_id=42,
                    first_name="Amina",
                    last_name="Benali",
                    email="amina@example.com",
                    phone=None,
                    status="active",
                    created_at=now,
                )
            ),
        ):
            p = await client.get("/api/v1/customer/profile")
            assert p.status_code == 200
            assert p.json()["customer_id"] == 42

        acc = AccountOut(
            account_id=10,
            account_number="11112222333344445555",
            account_type="checking",
            currency="DZD",
            balance=Decimal("5000.00"),
            status="active",
            opened_at=now,
        )
        with patch("app.services.banking_service.accounts", new=AsyncMock(return_value=[acc])):
            accs = await client.get("/api/v1/customer/accounts")
            assert accs.status_code == 200
            assert accs.json()[0]["account_id"] == 10

        with patch("app.services.banking_service.account", new=AsyncMock(side_effect=NotFound("Account not found."))):
            missing = await client.get("/api/v1/customer/accounts/999")
            assert missing.status_code == 404

        tx = TransactionOut(
            transaction_id=101,
            account_id=10,
            counterpart_account_id=11,
            tx_type="transfer_out",
            amount=Decimal("100.00"),
            balance_after=Decimal("4900.00"),
            status="completed",
            created_at=now,
        )
        with patch("app.services.banking_service.transactions", new=AsyncMock(return_value=[tx])):
            txs = await client.get("/api/v1/customer/transactions?limit=20&offset=0&tx_type=transfer_out")
            assert txs.status_code == 200
            assert txs.json()[0]["transaction_id"] == 101

        transfer_payload = {
            "source_account_number": "11112222333344445555",
            "destination_account_number": "99998888777766665555",
            "amount": "100.00",
            "idempotency_key": "550e8400-e29b-41d4-a716-446655440000",
        }
        with patch(
            "app.services.banking_service.transfer",
            new=AsyncMock(
                return_value={
                    "transfer_out_id": 201,
                    "transfer_in_id": 202,
                    "source_account_number": "11112222333344445555",
                    "destination_account_number": "99998888777766665555",
                    "amount": Decimal("100.00"),
                    "currency": "DZD",
                    "source_balance": Decimal("4900.00"),
                    "replayed": True,
                }
            ),
        ):
            tr = await client.post("/api/v1/customer/transfers", json=transfer_payload)
            assert tr.status_code == 200
            assert tr.json()["replayed"] is True

        with patch("app.services.banking_service.transfer", new=AsyncMock(side_effect=Conflict("Insufficient balance."))):
            fail_tr = await client.post("/api/v1/customer/transfers", json=transfer_payload)
            assert fail_tr.status_code == 409


@pytest.mark.asyncio
async def test_jwt_alg_none_expiry_and_cors_preflight(test_app):
    settings = get_settings()
    now = datetime.now(timezone.utc)
    transport = httpx.ASGITransport(app=test_app)

    @asynccontextmanager
    async def _fake_tx_scope(**_kwargs):
        yield MagicMock()

    valid_token = issue_access_token(actor_type="customer", actor_id=1, job_role=None)
    alg_none = jwt.encode(
        {
            "sub": "1",
            "actor_type": "customer",
            "token_use": "access",
            "iss": settings.jwt_issuer,
            "aud": settings.jwt_audience,
            "iat": now,
            "nbf": now,
            "exp": now + timedelta(minutes=10),
            "jti": "alg-none-jti",
        },
        "",
        algorithm="none",
    )

    acc1 = AccountOut(
        account_id=1,
        account_number="00000000000000000001",
        account_type="checking",
        currency="DZD",
        balance=Decimal("48500.00"),
        status="active",
        opened_at=now,
    )

    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        bad_alg = await client.get(
            "/api/v1/customer/accounts/1",
            headers={"Authorization": f"Bearer {alg_none}"},
        )
        assert bad_alg.status_code == 401

        with (
            patch("app.api.deps.transaction_scope", new=_fake_tx_scope),
            patch("app.repositories.customer_repo.get_status", new=AsyncMock(return_value="active")),
            patch("app.services.banking_service.account", new=AsyncMock(return_value=acc1)),
        ):
            ok_res = await client.get(
                "/api/v1/customer/accounts/1",
                headers={"Authorization": f"Bearer {valid_token}"},
            )
            assert ok_res.status_code == 200

        allowed = await client.options(
            "/api/v1/auth/customer/login",
            headers={
                "Origin": "http://localhost:54321",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type,authorization",
            },
        )
        assert allowed.status_code == 200
        assert allowed.headers.get("access-control-allow-origin") == "http://localhost:54321"

        blocked = await client.options(
            "/api/v1/auth/customer/login",
            headers={
                "Origin": "https://evil.example.com",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type",
            },
        )
        assert "access-control-allow-origin" not in blocked.headers
