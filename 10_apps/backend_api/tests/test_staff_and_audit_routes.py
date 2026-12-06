"""Tests for /api/v1/staff and /api/v1/audit endpoints."""

from datetime import datetime, timezone
from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest

from app.api.deps import EmployeeCall, auditor_call, staff_call
from app.core.jwt import issue_access_token
from app.main import app
from app.schemas.staff import (
    AccessEventOut,
    AuditLogOut,
    AuditSummaryOut,
    ChainStatusOut,
    LoginEventOut,
    RootCheckOut,
    StaffAccountOut,
    StaffCustomerOut,
    StaffTransactionOut,
)
from app.services import audit_service, staff_service


def _override_staff(role: str = "teller") -> None:
    app.dependency_overrides[staff_call] = lambda: EmployeeCall(
        employee_id=3,
        job_role=role,
        conn=MagicMock(),
    )


def _override_auditor() -> None:
    app.dependency_overrides[auditor_call] = lambda: EmployeeCall(
        employee_id=4,
        job_role="auditor",
        conn=MagicMock(),
    )


async def test_customer_cannot_access_staff_or_audit_routes(client: httpx.AsyncClient) -> None:
    customer_token = issue_access_token(actor_type="customer", actor_id=1, job_role=None)
    headers = {"Authorization": f"Bearer {customer_token}"}

    staff_res = await client.get("/api/v1/staff/customers?query=amira", headers=headers)
    assert staff_res.status_code == 403

    audit_res = await client.get("/api/v1/audit/summary", headers=headers)
    assert audit_res.status_code == 403


async def test_staff_routes(client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    _override_staff("customer_service")
    now = datetime(2026, 12, 6, 0, 0, tzinfo=timezone.utc)

    blank_res = await client.get("/api/v1/staff/customers?query=%20%20")
    assert blank_res.status_code == 422

    cust = StaffCustomerOut(
        customer_id=1,
        display_name="A*** B***",
        email="a***@example.com",
        phone="***0101",
        status="active",
        masking="masked",
    )
    monkeypatch.setattr(staff_service, "search", AsyncMock(return_value=[cust]))
    monkeypatch.setattr(staff_service, "customer", AsyncMock(return_value=cust))
    monkeypatch.setattr(
        staff_service,
        "accounts",
        AsyncMock(
            return_value=[
                StaffAccountOut(
                    account_id=10,
                    account_number_masked="****************0001",
                    account_type="checking",
                    currency="DZD",
                    balance=None,
                    status="active",
                )
            ]
        ),
    )
    monkeypatch.setattr(
        staff_service,
        "transactions",
        AsyncMock(
            return_value=[
                StaffTransactionOut(
                    transaction_id=77,
                    account_number_masked="****************0001",
                    tx_type="deposit",
                    amount=Decimal("500.00"),
                    status="completed",
                    created_at=now,
                )
            ]
        ),
    )

    assert (await client.get("/api/v1/staff/customers?query=amira")).status_code == 200
    assert (await client.get("/api/v1/staff/customers/1")).status_code == 200
    assert (await client.get("/api/v1/staff/customers/1/accounts")).status_code == 200
    assert (await client.get("/api/v1/staff/accounts/10/transactions")).status_code == 200


async def test_audit_routes(client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    _override_auditor()
    now = datetime(2026, 12, 6, 0, 0, tzinfo=timezone.utc)

    monkeypatch.setattr(
        audit_service,
        "summary",
        AsyncMock(
            return_value=AuditSummaryOut(
                failed_logins_24h=2,
                successful_logins_24h=8,
                audit_events_24h=5,
                access_events_24h=4,
            )
        ),
    )
    monkeypatch.setattr(
        audit_service,
        "login_events",
        AsyncMock(
            return_value=[
                LoginEventOut(
                    event_id=1,
                    event_time=now,
                    actor_type="customer",
                    actor_id=1,
                    channel="mobile",
                    success=True,
                    reason="ok",
                    client_ip="127.0.0.1",
                )
            ]
        ),
    )
    monkeypatch.setattr(
        audit_service,
        "logs",
        AsyncMock(
            return_value=[
                AuditLogOut(
                    log_id=1,
                    event_time=now,
                    actor_type="employee",
                    actor_id=3,
                    db_user="api_login",
                    action="INSERT",
                    table_name="transactions",
                    record_id="77",
                )
            ]
        ),
    )
    monkeypatch.setattr(
        audit_service,
        "access_events",
        AsyncMock(
            return_value=[
                AccessEventOut(
                    event_id=1,
                    event_time=now,
                    actor_type="employee",
                    actor_id=3,
                    action="customer_search",
                    object_type="customer",
                    object_id=None,
                    request_id="req-123456",
                )
            ]
        ),
    )
    monkeypatch.setattr(
        audit_service,
        "verify_chain",
        AsyncMock(return_value=ChainStatusOut(intact=True, breaks=[])),
    )
    monkeypatch.setattr(
        audit_service,
        "verify_root",
        AsyncMock(return_value=RootCheckOut(matches=True)),
    )

    assert (await client.get("/api/v1/audit/summary")).json()["failed_logins_24h"] == 2
    assert (await client.get("/api/v1/audit/login-events?success=true")).status_code == 200
    assert (await client.get("/api/v1/audit/logs?table_name=transactions&action=INSERT")).status_code == 200
    assert (await client.get("/api/v1/audit/access-events")).status_code == 200
    assert (await client.post("/api/v1/audit/verify-chain")).json() == {"intact": True, "breaks": []}
    root_res = await client.post(
        "/api/v1/audit/verify-root",
        json={
            "source": "transactions",
            "first_id": 1,
            "last_id": 5,
            "expected_root_hex": "aa" * 32,
        },
    )
    assert root_res.status_code == 200
    assert root_res.json() == {"matches": True}
