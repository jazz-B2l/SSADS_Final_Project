"""Customer self-service endpoints backed by PostgreSQL Row-Level Security."""

from datetime import datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Path, Query

from app.api.deps import CustomerCall, customer_call
from app.core.exceptions import InvalidRequest
from app.schemas.common import AccountOut, OrmModel, ProfileOut, TransactionOut, TransferRequest
from app.services import banking_service

router = APIRouter(prefix="/api/v1/customer", tags=["customer"])


class TransferOut(OrmModel):
    transfer_out_id: int
    transfer_in_id: int
    source_account_number: str
    destination_account_number: str
    amount: Decimal
    currency: str
    source_balance: Decimal
    replayed: bool


@router.get("/profile", response_model=ProfileOut)
async def get_profile(call: CustomerCall = Depends(customer_call)) -> ProfileOut:
    """Return the authenticated customer's own profile."""
    return await banking_service.profile(call.conn, call.customer_id)


@router.get("/accounts", response_model=list[AccountOut])
async def list_accounts(call: CustomerCall = Depends(customer_call)) -> list[AccountOut]:
    """List accounts visible to the authenticated customer under RLS."""
    return await banking_service.accounts(call.conn)


@router.get("/accounts/{account_id}", response_model=AccountOut)
async def get_account(
    account_id: int = Path(..., ge=1),
    call: CustomerCall = Depends(customer_call),
) -> AccountOut:
    """Fetch a single customer account if owned by the authenticated customer."""
    return await banking_service.account(call.conn, account_id)


@router.get("/transactions", response_model=list[TransactionOut])
async def list_transactions(
    account_id: int | None = Query(default=None, ge=1),
    tx_type: Literal["deposit", "withdrawal", "transfer_in", "transfer_out"] | None = Query(default=None),
    created_from: datetime | None = Query(default=None),
    created_to: datetime | None = Query(default=None),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10000),
    call: CustomerCall = Depends(customer_call),
) -> list[TransactionOut]:
    """List paginated transactions visible to the authenticated customer under RLS."""
    if created_from is not None and created_to is not None and created_from > created_to:
        raise InvalidRequest("The request is not valid.")
    return await banking_service.transactions(
        call.conn,
        account_id=account_id,
        tx_type=tx_type,
        created_from=created_from,
        created_to=created_to,
        limit=limit,
        offset=offset,
    )


@router.post("/transfers", response_model=TransferOut)
async def create_transfer(
    body: TransferRequest,
    call: CustomerCall = Depends(customer_call),
) -> TransferOut:
    """Execute an atomic, idempotent transfer from one of the customer's accounts."""
    if body.source_account_number == body.destination_account_number:
        raise InvalidRequest("Source and destination accounts must differ.")
    try:
        body.amount_ok()
        idempotency_uuid = UUID(body.idempotency_key)
    except ValueError as exc:
        raise InvalidRequest("The request is not valid.") from exc

    result = await banking_service.transfer(
        call.conn,
        source=body.source_account_number,
        destination=body.destination_account_number,
        amount=body.amount,
        idempotency_key=idempotency_uuid,
    )
    return TransferOut(**result)
