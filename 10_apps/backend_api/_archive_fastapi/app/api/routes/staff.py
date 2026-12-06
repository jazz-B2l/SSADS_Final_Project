"""Employee staff endpoints using masked SECURITY DEFINER PostgreSQL functions."""

from fastapi import APIRouter, Depends, Path, Query

from app.api.deps import EmployeeCall, staff_call
from app.core.exceptions import InvalidRequest
from app.schemas.staff import StaffAccountOut, StaffCustomerOut, StaffTransactionOut
from app.services import staff_service

router = APIRouter(prefix="/api/v1/staff", tags=["staff"])


@router.get("/customers", response_model=list[StaffCustomerOut])
async def search_customers(
    query: str = Query(..., min_length=2, max_length=80),
    limit: int = Query(default=20, ge=1, le=50),
    offset: int = Query(default=0, ge=0, le=10000),
    call: EmployeeCall = Depends(staff_call),
) -> list[StaffCustomerOut]:
    """Search customers with DB-enforced role-based masking and access logging."""
    cleaned = query.strip()
    if len(cleaned) < 2:
        raise InvalidRequest("The request is not valid.")
    return await staff_service.search(call.conn, cleaned, limit, offset)


@router.get("/customers/{customer_id}", response_model=StaffCustomerOut)
async def get_customer(
    customer_id: int = Path(..., ge=1),
    call: EmployeeCall = Depends(staff_call),
) -> StaffCustomerOut:
    """Retrieve a single customer summary with DB-enforced masking."""
    return await staff_service.customer(call.conn, customer_id)


@router.get("/customers/{customer_id}/accounts", response_model=list[StaffAccountOut])
async def list_customer_accounts(
    customer_id: int = Path(..., ge=1),
    call: EmployeeCall = Depends(staff_call),
) -> list[StaffAccountOut]:
    """List a customer's accounts with masked account numbers and role-gated balances."""
    return await staff_service.accounts(call.conn, customer_id)


@router.get("/accounts/{account_id}/transactions", response_model=list[StaffTransactionOut])
async def list_account_transactions(
    account_id: int = Path(..., ge=1),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10000),
    call: EmployeeCall = Depends(staff_call),
) -> list[StaffTransactionOut]:
    """List transactions for an account with DB-enforced masking and access logging."""
    return await staff_service.transactions(call.conn, account_id, limit, offset)
