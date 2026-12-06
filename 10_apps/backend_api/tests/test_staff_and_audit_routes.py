"""Tests for /api/v1/staff and /api/v1/audit endpoints."""

from datetime import datetime, timezone
from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest

from app.api.deps import EmployeeCall, auditor_call, manager_pii_call, staff_call
from app.core.jwt import issue_access_token
from app.main import app
from app.schemas.staff import (
    AccessEventOut,
    AuditLogOut,
    AuditSummaryOut,
    ChainStatusOut,
    LedgerAnchorOut,
    LoginEventOut,
    PiiRevealOut,
    RootCheckOut,
    StaffAccountContextOut,
    StaffAccountDirectoryOut,
    StaffAccountOut,
    StaffAccountTransactionsOut,
    StaffCustomerDetailOut,
    StaffCustomerListItemOut,
    StaffCustomerListPageOut,
    StaffCustomerOut,
    StaffCustomerPiiSummaryOut,
    StaffDashboardSummaryOut,
    StaffTransactionDetailOut,
    StaffTransactionOut,
)
from app.services import audit_service, staff_service


def _override_staff(role: str = "teller") -> None:
    app.dependency_overrides[staff_call] = lambda: EmployeeCall(
        employee_id=3,
        job_role=role,
        conn=MagicMock(),
    )


def _override_manager_pii() -> None:
    app.dependency_overrides[manager_pii_call] = lambda: EmployeeCall(
        employee_id=3,
        job_role="manager",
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


async def test_staff_routes_and_desktop_operations(
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _override_staff("customer_service")
    _override_manager_pii()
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
    list_item = StaffCustomerListItemOut(
        customer_id=1,
        display_name="A*** B***",
        email="a***@example.com",
        phone="***0101",
        status="active",
        masking="masked",
        created_at=now,
        account_count=1,
        primary_account_masked="****************0001",
    )
    acct_out = StaffAccountOut(
        account_id=10,
        account_number_masked="****************0001",
        account_type="checking",
        currency="DZD",
        balance=None,
        status="active",
        opened_at=now,
    )

    monkeypatch.setattr(staff_service, "search", AsyncMock(return_value=[cust]))
    monkeypatch.setattr(
        staff_service,
        "list_customers",
        AsyncMock(return_value=StaffCustomerListPageOut(items=[list_item], total=1, page=1, page_size=10)),
    )
    monkeypatch.setattr(staff_service, "customer", AsyncMock(return_value=cust))
    monkeypatch.setattr(
        staff_service,
        "customer_detail",
        AsyncMock(
            return_value=StaffCustomerDetailOut(
                customer=list_item,
                pii=StaffCustomerPiiSummaryOut(
                    customer_id=1,
                    national_id_masked="****************",
                    date_of_birth_hidden="Restricted — policy sealed",
                    address_hidden="Masked — Manager audit reveal required",
                ),
                accounts=[acct_out],
            )
        ),
    )
    monkeypatch.setattr(staff_service, "accounts", AsyncMock(return_value=[acct_out]))
    monkeypatch.setattr(
        staff_service,
        "account_directory",
        AsyncMock(
            return_value=[
                StaffAccountDirectoryOut(
                    account_id=10,
                    account_number_masked="****************0001",
                    account_type="checking",
                    currency="DZD",
                    status="active",
                    balance=None,
                    customer_name="A*** B***",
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
    monkeypatch.setattr(
        staff_service,
        "account_transactions_detail",
        AsyncMock(
            return_value=StaffAccountTransactionsOut(
                account=StaffAccountContextOut(
                    account_id=10,
                    customer_id=1,
                    account_number_masked="****************0001",
                    account_type="checking",
                    currency="DZD",
                    balance=None,
                    status="active",
                    opened_at=now,
                    customer_display_name="A*** B***",
                    customer_status="active",
                ),
                transactions=[
                    StaffTransactionDetailOut(
                        transaction_id=77,
                        account_id=10,
                        account_number_masked="****************0001",
                        counterpart_account_id=None,
                        counterpart_masked=None,
                        processed_by=3,
                        processed_by_name="Karim Bensalem",
                        idempotency_key="11111111-1111-4111-8111-111111111111",
                        tx_type="deposit",
                        amount=None,
                        balance_after=None,
                        status="completed",
                        created_at=now,
                        chain_seq=1,
                        prev_hash=None,
                        row_hash="abcd",
                        chain_status="verified",
                    )
                ],
            )
        ),
    )
    monkeypatch.setattr(
        staff_service,
        "reveal_pii",
        AsyncMock(
            return_value=PiiRevealOut(
                customer_id=1,
                field="national_id",
                value="100000000000000001",
                expires_in_seconds=15,
                audit_log_id=9,
            )
        ),
    )
    monkeypatch.setattr(
        staff_service,
        "dashboard_summary",
        AsyncMock(
            return_value=StaffDashboardSummaryOut(
                total_customers=3,
                active_accounts=4,
                transactions_today=5,
            )
        ),
    )
    monkeypatch.setattr(
        staff_service,
        "transfer",
        AsyncMock(
            return_value={
                "status": "completed",
                "transfer_out_id": 11,
                "transfer_in_id": 12,
                "from_account": 10,
                "to_account": 12,
                "amount": Decimal("250.00"),
                "currency": "DZD",
                "source_balance": Decimal("4750.00"),
                "idempotency_key": "550e8400-e29b-41d4-a716-446655440000",
                "replayed": False,
            }
        ),
    )

    assert (await client.get("/api/v1/staff/dashboard-summary")).status_code == 200
    assert (await client.get("/api/v1/staff/customers?query=amira")).status_code == 200
    assert (await client.get("/api/v1/staff/customers/directory")).status_code == 200
    assert (await client.get("/api/v1/staff/customers/1")).status_code == 200
    assert (await client.get("/api/v1/staff/customers/1/detail")).status_code == 200
    assert (await client.get("/api/v1/staff/customers/1/accounts")).status_code == 200
    assert (await client.get("/api/v1/staff/accounts")).status_code == 200
    assert (await client.get("/api/v1/staff/accounts/10/transactions")).status_code == 200
    assert (await client.get("/api/v1/staff/accounts/10/ledger")).status_code == 200

    reveal = await client.post(
        "/api/v1/staff/customers/1/pii/reveal",
        json={"field": "national_id", "reason": "Branch identity verification"},
    )
    assert reveal.status_code == 200
    assert reveal.json()["value"] == "100000000000000001"

    tr = await client.post(
        "/api/v1/staff/transfers",
        json={
            "from_account": 10,
            "to_account": 12,
            "amount": "250.00",
            "idempotency_key": "550e8400-e29b-41d4-a716-446655440000",
        },
    )
    assert tr.status_code == 200
    assert tr.json()["status"] == "completed"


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
                    event_id=10,
                    event_time=now,
                    actor_type="employee",
                    actor_id=3,
                    action="customer_search",
                    object_type="customer",
                    object_id=None,
                    request_id="req-1234",
                )
            ]
        ),
    )
    monkeypatch.setattr(
        audit_service,
        "ledger_anchors",
        AsyncMock(
            return_value=[
                LedgerAnchorOut(
                    anchor_id=1,
                    source="transactions",
                    first_id=1,
                    last_id=5,
                    row_count=5,
                    merkle_root="abcd" * 16,
                    chain_tx_id="0x123",
                    block_number=10,
                    status="anchored",
                    created_at=now,
                    anchored_at=now,
                )
            ]
        ),
    )
    monkeypatch.setattr(audit_service, "verify_chain", AsyncMock(return_value=ChainStatusOut(intact=True, breaks=[])))
    monkeypatch.setattr(audit_service, "verify_root", AsyncMock(return_value=RootCheckOut(matches=True)))

    assert (await client.get("/api/v1/audit/summary")).status_code == 200
    assert (await client.get("/api/v1/audit/login-events")).status_code == 200
    assert (await client.get("/api/v1/audit/logs?table_name=transactions&action=INSERT")).status_code == 200
    assert (await client.get("/api/v1/audit/access-events")).status_code == 200
    assert (await client.get("/api/v1/audit/anchors")).status_code == 200

    chain = await client.post("/api/v1/audit/verify-chain")
    assert chain.status_code == 200
    assert chain.json()["intact"] is True

    root = await client.post(
        "/api/v1/audit/verify-root",
        json={
            "source": "transactions",
            "first_id": 1,
            "last_id": 5,
            "expected_root_hex": "abcd",
        },
    )
    assert root.status_code == 200
    assert root.json()["matches"] is True
