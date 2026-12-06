"""Authentication dependencies. Customer id comes from the verified token, not the body."""

import ipaddress
from collections.abc import AsyncIterator
from dataclasses import dataclass

from fastapi import Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncConnection

from app.core.exceptions import AuthFailed, Forbidden
from app.core.jwt import TokenRejected, decode_token
from app.db.transaction_context import transaction_scope
from app.repositories import auth_repo, customer_repo

_STAFF = {"customer_service", "teller", "manager"}


def client_ip(request: Request) -> str | None:
    if request.client is None:
        return None
    try:
        ipaddress.ip_address(request.client.host)
    except ValueError:
        return None
    return request.client.host


def request_id(request: Request) -> str:
    return getattr(request.state, "request_id", "-")


async def bearer_token(request: Request) -> str:
    header = request.headers.get("authorization", "")
    scheme, _, value = header.partition(" ")
    if scheme.lower() != "bearer" or not value.strip():
        raise HTTPException(status_code=401, detail="Authentication required.")
    return value.strip()


@dataclass
class CustomerCall:
    customer_id: int
    conn: AsyncConnection


@dataclass
class EmployeeCall:
    employee_id: int
    job_role: str
    conn: AsyncConnection


async def customer_call(
    request: Request,
    token: str = Depends(bearer_token),
) -> AsyncIterator[CustomerCall]:
    try:
        claims = decode_token(token, expected_use="access")
    except TokenRejected as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired token.") from exc
    if claims["actor_type"] != "customer":
        raise HTTPException(status_code=403, detail="You do not have access to this action.")
    customer_id = int(claims["sub"])
    async with transaction_scope(
        role="api_customer",
        actor_type="customer",
        actor_id=customer_id,
        customer_id=customer_id,
        client_ip=client_ip(request),
        request_id=request_id(request),
    ) as conn:
        status = await customer_repo.get_status(conn, customer_id)
        if status is None:
            raise HTTPException(status_code=401, detail="Invalid or expired token.")
        if status != "active":
            raise HTTPException(status_code=403, detail="You do not have access to this action.")
        yield CustomerCall(customer_id, conn)


async def _employee_row(request: Request, actor_id: int):
    async with transaction_scope(
        role=None,
        actor_type="employee",
        actor_id=actor_id,
        customer_id=None,
        client_ip=client_ip(request),
        request_id=request_id(request),
    ) as conn:
        return await auth_repo.employee_status(conn)


async def staff_call(
    request: Request,
    token: str = Depends(bearer_token),
) -> AsyncIterator[EmployeeCall]:
    try:
        claims = decode_token(token, expected_use="access")
    except TokenRejected as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired token.") from exc
    if claims["actor_type"] != "employee":
        raise HTTPException(status_code=403, detail="You do not have access to this action.")
    employee_id = int(claims["sub"])
    row = await _employee_row(request, employee_id)
    if row is None or not row["is_active"] or row["job_role"] not in _STAFF:
        raise HTTPException(status_code=403, detail="You do not have access to this action.")
    async with transaction_scope(
        role="api_staff",
        actor_type="employee",
        actor_id=employee_id,
        customer_id=None,
        client_ip=client_ip(request),
        request_id=request_id(request),
    ) as conn:
        yield EmployeeCall(employee_id, row["job_role"], conn)


async def auditor_call(
    request: Request,
    token: str = Depends(bearer_token),
) -> AsyncIterator[EmployeeCall]:
    try:
        claims = decode_token(token, expected_use="access")
    except TokenRejected as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired token.") from exc
    if claims["actor_type"] != "employee":
        raise HTTPException(status_code=403, detail="You do not have access to this action.")
    employee_id = int(claims["sub"])
    row = await _employee_row(request, employee_id)
    if row is None or not row["is_active"] or row["job_role"] != "auditor":
        raise HTTPException(status_code=403, detail="You do not have access to this action.")
    async with transaction_scope(
        role="auditor_role",
        actor_type="employee",
        actor_id=employee_id,
        customer_id=None,
        client_ip=client_ip(request),
        request_id=request_id(request),
    ) as conn:
        yield EmployeeCall(employee_id, row["job_role"], conn)


def raise_auth_failed(_: AuthFailed | Forbidden) -> HTTPException:
    return HTTPException(status_code=401, detail="Invalid email, password, or verification code.")
