"""Customer banking endpoints protected by JWT + PostgreSQL RLS."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Path, Query

from app.api.deps import CustomerCall, customer_call
from app.core.exceptions import InvalidRequest
from app.schemas.common import (
    AccountOut,
    ProfileOut,
    TransactionOut,
    TransferOut,
    TransferRequest,
)
from app.services import banking_service

router = APIRouter(prefix="/api/v1/customer", tags=["customer"])


@router.get("/profile", response_model=ProfileOut)
async def get_profile(call: CustomerCall = Depends(customer_call)) -> ProfileOut:
    return await banking_service.profile(call.conn, call.customer_id)


@router.get("/accounts", response_model=list[AccountOut])
async def list_accounts(call: CustomerCall = Depends(customer_call)) -> list[AccountOut]:
    return await banking_service.accounts(call.conn)


@router.get("/accounts/{account_id}", response_model=AccountOut)
async def get_account(
    account_id: int = Path(..., ge=1),
    call: CustomerCall = Depends(customer_call),
) -> AccountOut:
    return await banking_service.account(call.conn, account_id)


@router.get("/transactions", response_model=list[TransactionOut])
async def list_transactions(
    account_id: int | None = Query(default=None, ge=1),
    tx_type: Literal["deposit", "withdrawal", "transfer_in", "transfer_out"] | None = None,
    created_from: datetime | None = None,
    created_to: datetime | None = None,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10000),
    call: CustomerCall = Depends(customer_call),
) -> list[TransactionOut]:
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
    payload: TransferRequest,
    call: CustomerCall = Depends(customer_call),
) -> TransferOut:
    if payload.source_account_number == payload.destination_account_number:
        raise InvalidRequest("Source and destination accounts must differ.")
    try:
        payload.amount_ok()
        idempotency_uuid = UUID(payload.idempotency_key)
    except ValueError as exc:
        raise InvalidRequest("The request is not valid.") from exc

    result = await banking_service.transfer(
        call.conn,
        source=payload.source_account_number,
        destination=payload.destination_account_number,
        amount=payload.amount,
        idempotency_key=idempotency_uuid,
    )
    return TransferOut(**result)
