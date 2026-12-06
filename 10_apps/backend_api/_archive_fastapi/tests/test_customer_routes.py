"""Tests for /api/v1/customer endpoints and authorization boundaries."""

from datetime import datetime, timezone
from decimal import Decimal
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest

from app.api.deps import CustomerCall, customer_call
from app.core.exceptions import Conflict, NotFound
from app.core.jwt import issue_access_token
from app.main import app
from app.schemas.common import AccountOut, ProfileOut, TransactionOut
from app.services import banking_service


def _override_customer(customer_id: int = 1) -> None:
    fake_conn = MagicMock()
    app.dependency_overrides[customer_call] = lambda: CustomerCall(
        customer_id=customer_id,
        conn=fake_conn,
    )


async def test_customer_routes_require_customer_bearer_token(client: httpx.AsyncClient) -> None:
    unauth = await client.get("/api/v1/customer/profile")
    assert unauth.status_code == 401

    employee_token = issue_access_token(actor_type="employee", actor_id=2, job_role="teller")
    forbidden = await client.get(
        "/api/v1/customer/profile",
        headers={"Authorization": f"Bearer {employee_token}"},
    )
    assert forbidden.status_code == 403


async def test_customer_profile_accounts_and_transactions(
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _override_customer(1)
    now = datetime(2026, 12, 6, 0, 0, tzinfo=timezone.utc)

    monkeypatch.setattr(
        banking_service,
        "profile",
        AsyncMock(
            return_value=ProfileOut(
                customer_id=1,
                first_name="Amira",
                last_name="Benali",
                email="amira.benali@example.com",
                phone="+2135550101",
                status="active",
                created_at=now,
            )
        ),
    )
    prof_res = await client.get("/api/v1/customer/profile")
    assert prof_res.status_code == 200
    assert prof_res.json()["email"] == "amira.benali@example.com"

    monkeypatch.setattr(
        banking_service,
        "accounts",
        AsyncMock(
            return_value=[
                AccountOut(
                    account_id=10,
                    account_number="00000000000000000001",
                    account_type="checking",
                    currency="DZD",
                    balance=Decimal("1500.50"),
                    status="active",
                    opened_at=now,
                )
            ]
        ),
    )
    acc_res = await client.get("/api/v1/customer/accounts")
    assert acc_res.status_code == 200
    assert acc_res.json()[0]["balance"] == "1500.50"

    monkeypatch.setattr(banking_service, "account", AsyncMock(side_effect=NotFound("Account not found.")))
    missing_res = await client.get("/api/v1/customer/accounts/999")
    assert missing_res.status_code == 404

    monkeypatch.setattr(
        banking_service,
        "transactions",
        AsyncMock(
            return_value=[
                TransactionOut(
                    transaction_id=77,
                    account_id=10,
                    counterpart_account_id=11,
                    tx_type="transfer_out",
                    amount=Decimal("250.00"),
                    balance_after=Decimal("1250.50"),
                    status="completed",
                    created_at=now,
                )
            ]
        ),
    )
    tx_res = await client.get("/api/v1/customer/transactions?account_id=10&limit=10&offset=0")
    assert tx_res.status_code == 200
    assert tx_res.json()[0]["transaction_id"] == 77

    bad_range = await client.get(
        "/api/v1/customer/transactions"
        "?created_from=2026-12-06T10:00:00Z&created_to=2026-12-05T10:00:00Z"
    )
    assert bad_range.status_code == 422


async def test_customer_transfer_validation_and_success(
    client: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _override_customer(1)

    same_acc = await client.post(
        "/api/v1/customer/transfers",
        json={
            "source_account_number": "00000000000000000001",
            "destination_account_number": "00000000000000000001",
            "amount": "10.00",
            "idempotency_key": "11111111-1111-4111-8111-111111111111",
        },
    )
    assert same_acc.status_code == 422

    bad_scale = await client.post(
        "/api/v1/customer/transfers",
        json={
            "source_account_number": "00000000000000000001",
            "destination_account_number": "00000000000000000002",
            "amount": "10.123",
            "idempotency_key": "11111111-1111-4111-8111-111111111111",
        },
    )
    assert bad_scale.status_code == 422

    bad_uuid = await client.post(
        "/api/v1/customer/transfers",
        json={
            "source_account_number": "00000000000000000001",
            "destination_account_number": "00000000000000000002",
            "amount": "10.00",
            "idempotency_key": "------------------------------------",
        },
    )
    assert bad_uuid.status_code == 422

    monkeypatch.setattr(
        banking_service,
        "transfer",
        AsyncMock(
            return_value={
                "transfer_out_id": 101,
                "transfer_in_id": 102,
                "source_account_number": "00000000000000000001",
                "destination_account_number": "00000000000000000002",
                "amount": Decimal("25.00"),
                "currency": "DZD",
                "source_balance": Decimal("975.00"),
                "replayed": False,
            }
        ),
    )
    ok_res = await client.post(
        "/api/v1/customer/transfers",
        json={
            "source_account_number": "00000000000000000001",
            "destination_account_number": "00000000000000000002",
            "amount": "25.00",
            "idempotency_key": "11111111-1111-4111-8111-111111111111",
        },
    )
    assert ok_res.status_code == 200
    assert ok_res.json()["source_balance"] == "975.00"
    assert ok_res.json()["replayed"] is False

    monkeypatch.setattr(
        banking_service,
        "transfer",
        AsyncMock(side_effect=Conflict("Insufficient balance.")),
    )
    conflict_res = await client.post(
        "/api/v1/customer/transfers",
        json={
            "source_account_number": "00000000000000000001",
            "destination_account_number": "00000000000000000002",
            "amount": "999999.00",
            "idempotency_key": "22222222-2222-4222-8222-222222222222",
        },
    )
    assert conflict_res.status_code == 409
