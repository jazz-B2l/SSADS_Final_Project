"""Employee staff endpoints using masked SECURITY DEFINER PostgreSQL functions."""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Path, Query

from app.api.deps import (
    EmployeeCall,
    employee_access_log_call,
    manager_pii_call,
    staff_call,
)
from app.core.exceptions import InvalidRequest
from app.schemas.staff import (
    AccessRecordRequest,
    AccountStatusUpdateRequest,
    PiiRevealOut,
    PiiRevealRequest,
    StaffAccountDirectoryOut,
    StaffAccountOut,
    StaffAccountTransactionsOut,
    StaffCustomerDetailOut,
    StaffCustomerListPageOut,
    StaffCustomerOut,
    StaffDashboardSummaryOut,
    StaffTransactionOut,
    StaffTransferOut,
    StaffTransferRequest,
)
from app.services import staff_service

router = APIRouter(prefix="/api/v1/staff", tags=["staff"])


@router.get("/dashboard-summary", response_model=StaffDashboardSummaryOut)
async def get_dashboard_summary(call: EmployeeCall = Depends(staff_call)) -> StaffDashboardSummaryOut:
    return await staff_service.dashboard_summary(call.conn)


@router.get("/customers", response_model=list[StaffCustomerOut])
async def search_customers(
    query: str = Query(..., min_length=2, max_length=80),
    limit: int = Query(default=20, ge=1, le=50),
    offset: int = Query(default=0, ge=0, le=10000),
    call: EmployeeCall = Depends(staff_call),
) -> list[StaffCustomerOut]:
    cleaned = query.strip()
    if len(cleaned) < 2:
        raise InvalidRequest("The request is not valid.")
    return await staff_service.search(call.conn, cleaned, limit, offset)


@router.get("/customers/directory", response_model=StaffCustomerListPageOut)
async def list_customers_directory(
    status: Literal["active", "suspended", "closed"] | None = Query(default=None),
    page: int = Query(default=1, ge=1, le=500),
    page_size: int = Query(default=10, ge=1, le=100),
    call: EmployeeCall = Depends(staff_call),
) -> StaffCustomerListPageOut:
    return await staff_service.list_customers(call.conn, status=status, page=page, page_size=page_size)


@router.get("/customers/{customer_id}", response_model=StaffCustomerOut)
async def get_customer(
    customer_id: int = Path(..., ge=1),
    call: EmployeeCall = Depends(staff_call),
) -> StaffCustomerOut:
    return await staff_service.customer(call.conn, customer_id)


@router.get("/customers/{customer_id}/detail", response_model=StaffCustomerDetailOut)
async def get_customer_detail(
    customer_id: int = Path(..., ge=1),
    call: EmployeeCall = Depends(staff_call),
) -> StaffCustomerDetailOut:
    return await staff_service.customer_detail(call.conn, customer_id)


@router.post("/customers/{customer_id}/pii/reveal", response_model=PiiRevealOut)
async def reveal_customer_pii(
    payload: PiiRevealRequest,
    customer_id: int = Path(..., ge=1),
    call: EmployeeCall = Depends(manager_pii_call),
) -> PiiRevealOut:
    return await staff_service.reveal_pii(
        call.conn,
        customer_id=customer_id,
        field=payload.field,
        reason=payload.reason.strip(),
    )


@router.get("/customers/{customer_id}/accounts", response_model=list[StaffAccountOut])
async def list_customer_accounts(
    customer_id: int = Path(..., ge=1),
    call: EmployeeCall = Depends(staff_call),
) -> list[StaffAccountOut]:
    return await staff_service.accounts(call.conn, customer_id)


@router.get("/accounts", response_model=list[StaffAccountDirectoryOut])
async def list_account_directory(
    limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0, le=10000),
    call: EmployeeCall = Depends(staff_call),
) -> list[StaffAccountDirectoryOut]:
    return await staff_service.account_directory(call.conn, limit, offset)


@router.get("/accounts/{account_id}/transactions", response_model=list[StaffTransactionOut])
async def list_account_transactions(
    account_id: int = Path(..., ge=1),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10000),
    call: EmployeeCall = Depends(staff_call),
) -> list[StaffTransactionOut]:
    return await staff_service.transactions(call.conn, account_id, limit, offset)


@router.get("/accounts/{account_id}/ledger", response_model=StaffAccountTransactionsOut)
async def get_account_ledger(
    account_id: int = Path(..., ge=1),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10000),
    call: EmployeeCall = Depends(staff_call),
) -> StaffAccountTransactionsOut:
    return await staff_service.account_transactions_detail(
        call.conn,
        account_id=account_id,
        limit=limit,
        offset=offset,
    )


@router.post("/accounts/{account_id}/status", response_model=StaffAccountOut)
async def update_account_status(
    payload: AccountStatusUpdateRequest,
    account_id: int = Path(..., ge=1),
    call: EmployeeCall = Depends(staff_call),
) -> StaffAccountOut:
    return await staff_service.set_account_status(
        call.conn,
        account_id=account_id,
        status=payload.status,
        reason=payload.reason.strip(),
    )


@router.post("/transfers", response_model=StaffTransferOut)
async def create_staff_transfer(
    payload: StaffTransferRequest,
    call: EmployeeCall = Depends(staff_call),
) -> StaffTransferOut:
    if payload.from_account == payload.to_account:
        raise InvalidRequest("Source and destination accounts must differ.")
    try:
        payload.amount_ok()
        idempotency_uuid = UUID(payload.idempotency_key)
    except ValueError as exc:
        raise InvalidRequest("The request is not valid.") from exc

    result = await staff_service.transfer(
        call.conn,
        from_account_id=payload.from_account,
        to_account_id=payload.to_account,
        amount=payload.amount,
        idempotency_key=idempotency_uuid,
    )
    return StaffTransferOut(**result)


@router.post("/access-events", status_code=204)
async def log_access_event(
    payload: AccessRecordRequest,
    call: EmployeeCall = Depends(employee_access_log_call),
) -> None:
    await staff_service.record_access(
        call.conn,
        action=payload.action,
        object_type=payload.object_type,
        object_id=payload.object_id,
    )
