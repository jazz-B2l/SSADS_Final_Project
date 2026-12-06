"""End-to-end integration and security tests against a real PostgreSQL lab database.

Never uses SQLite. Skips cleanly if the PostgreSQL lab database is unreachable.
"""

import os
import uuid
from decimal import Decimal
from urllib.parse import urlparse

import asyncpg
import httpx
import pyotp
import pytest
from sqlalchemy import text

from app.core.config import get_settings
from app.core.jwt import issue_access_token
from app.db.transaction_context import transaction_scope
from app.main import create_app
from app.middleware.rate_limiting import reset_rate_limit


def _pg_dsn() -> str:
    url = os.environ.get("SSADS_TEST_DATABASE_URL") or get_settings().database_url
    return url.replace("postgresql+asyncpg://", "postgresql://")


async def _ensure_pg_ready() -> None:
    test_db = urlparse(_pg_dsn()).path.lstrip("/")
    app_db = urlparse(get_settings().database_url).path.lstrip("/")
    if test_db != "ssads_test" or app_db != "ssads_test":
        pytest.skip(
            f"Refusing to run mutating integration tests outside ssads_test "
            f"(got test_db={test_db!r}, app_db={app_db!r})."
        )
    try:
        conn = await asyncpg.connect(_pg_dsn(), timeout=2)
    except Exception as exc:
        pytest.skip(
            f"PostgreSQL lab database not reachable ({type(exc).__name__}: {exc!r})"
        )
    try:
        has_customers = await conn.fetchval(
            "SELECT to_regclass('bank.customers') IS NOT NULL"
        )
        if not has_customers:
            pytest.skip("PostgreSQL lab database schema is not applied.")
    finally:
        await conn.close()


@pytest.fixture(autouse=True)
def _reset_limits():
    reset_rate_limit()
    yield
    reset_rate_limit()


@pytest.mark.integration
@pytest.mark.security
@pytest.mark.asyncio
async def test_postgres_auth_rls_transfers_and_audit():
    await _ensure_pg_ready()
    app = create_app()
    transport = httpx.ASGITransport(app=app)

    email = os.environ.get("SSADS_TEST_CUSTOMER_EMAIL", "amira.benali@example.com")
    password = os.environ.get("SSADS_TEST_CUSTOMER_PASSWORD", "LabCustomer#2026")
    totp_secret = os.environ.get("SSADS_TEST_CUSTOMER_TOTP")

    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        bad_login = await client.post(
            "/api/v1/auth/customer/login",
            json={"email": email, "password": "wrong-password"},
        )
        assert bad_login.status_code == 401

        login_body = {"email": email, "password": password}
        if totp_secret:
            login_body["totp_code"] = pyotp.TOTP(totp_secret).now()
        login_res = await client.post("/api/v1/auth/customer/login", json=login_body)
        if login_res.status_code == 401:
            pytest.skip("Seeded synthetic customer credentials not present in PostgreSQL.")
        assert login_res.status_code == 200
        tokens = login_res.json()
        headers = {"Authorization": f"Bearer {tokens['access_token']}"}

        profile = await client.get("/api/v1/customer/profile", headers=headers)
        assert profile.status_code == 200
        assert profile.json()["customer_id"] == tokens["actor_id"]

        accounts = await client.get("/api/v1/customer/accounts", headers=headers)
        assert accounts.status_code == 200
        acct_list = accounts.json()
        assert len(acct_list) >= 1

        txs = await client.get("/api/v1/customer/transactions?limit=5&offset=0", headers=headers)
        assert txs.status_code == 200
        assert isinstance(txs.json(), list)

        emp_token = issue_access_token(actor_type="employee", actor_id=1, job_role="teller")
        emp_res = await client.get(
            "/api/v1/customer/accounts",
            headers={"Authorization": f"Bearer {emp_token}"},
        )
        assert emp_res.status_code == 403

        src = acct_list[0]["account_number"]
        same_res = await client.post(
            "/api/v1/customer/transfers",
            headers=headers,
            json={
                "source_account_number": src,
                "destination_account_number": src,
                "amount": "1.00",
                "idempotency_key": str(uuid.uuid4()),
            },
        )
        assert same_res.status_code in (400, 409, 422)

        over_res = await client.post(
            "/api/v1/customer/transfers",
            headers=headers,
            json={
                "source_account_number": src,
                "destination_account_number": "99999999999999999999",
                "amount": "999999999.00",
                "idempotency_key": str(uuid.uuid4()),
            },
        )
        assert over_res.status_code in (400, 404, 409, 422)

        same_currency = [
            a
            for a in acct_list[1:]
            if a["currency"] == acct_list[0]["currency"] and a["status"] == "active"
        ]
        if same_currency and Decimal(str(acct_list[0]["balance"])) >= Decimal("1.00"):
            idem_key = str(uuid.uuid4())
            payload = {
                "source_account_number": src,
                "destination_account_number": same_currency[0]["account_number"],
                "amount": "1.00",
                "idempotency_key": idem_key,
            }
            first = await client.post("/api/v1/customer/transfers", headers=headers, json=payload)
            assert first.status_code == 200
            assert first.json()["replayed"] is False

            replay = await client.post("/api/v1/customer/transfers", headers=headers, json=payload)
            assert replay.status_code == 200
            assert replay.json()["replayed"] is True

    async with transaction_scope(
        role="auditor_role",
        actor_type="employee",
        actor_id=4,
        customer_id=None,
        client_ip="127.0.0.1",
        request_id="pg-integration-chain-check",
    ) as conn:
        breaks = (await conn.execute(text("SELECT * FROM audit.verify_tx_chain()"))).all()
        assert breaks == []
