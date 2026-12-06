"""Authentication dependencies. Identity comes strictly from the verified JWT, not the request body."""

import ipaddress
from collections.abc import AsyncIterator
from dataclasses import dataclass

from fastapi import Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncConnection

from app.core.config import get_settings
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


async def _require_employee(request: Request, token: str, allowed_roles: set[str]):
    try:
        claims = decode_token(token, expected_use="access")
    except TokenRejected as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired token.") from exc
    if claims["actor_type"] != "employee":
        raise HTTPException(status_code=403, detail="You do not have access to this action.")
    employee_id = int(claims["sub"])
    row = await _employee_row(request, employee_id)
    if row is None or not row["is_active"] or row["job_role"] not in allowed_roles:
        raise HTTPException(status_code=403, detail="You do not have access to this action.")
    return employee_id, row["job_role"]


async def employee_identity(
    request: Request,
    token: str = Depends(bearer_token),
) -> tuple[int, str]:
    return await _require_employee(request, token, _STAFF | {"auditor"})


async def staff_call(
    request: Request,
    token: str = Depends(bearer_token),
) -> AsyncIterator[EmployeeCall]:
    employee_id, job_role = await _require_employee(request, token, _STAFF)
    async with transaction_scope(
        role="api_staff",
        actor_type="employee",
        actor_id=employee_id,
        customer_id=None,
        client_ip=client_ip(request),
        request_id=request_id(request),
    ) as conn:
        yield EmployeeCall(employee_id, job_role, conn)


async def manager_pii_call(
    request: Request,
    token: str = Depends(bearer_token),
) -> AsyncIterator[EmployeeCall]:
    employee_id, job_role = await _require_employee(request, token, {"manager"})
    settings = get_settings()
    async with transaction_scope(
        role="api_staff",
        actor_type="employee",
        actor_id=employee_id,
        customer_id=None,
        client_ip=client_ip(request),
        request_id=request_id(request),
        pii_key=settings.pii_key,
    ) as conn:
        yield EmployeeCall(employee_id, job_role, conn)


async def auditor_call(
    request: Request,
    token: str = Depends(bearer_token),
) -> AsyncIterator[EmployeeCall]:
    employee_id, job_role = await _require_employee(request, token, {"auditor"})
    async with transaction_scope(
        role="auditor_role",
        actor_type="employee",
        actor_id=employee_id,
        customer_id=None,
        client_ip=client_ip(request),
        request_id=request_id(request),
    ) as conn:
        yield EmployeeCall(employee_id, job_role, conn)


async def employee_access_log_call(
    request: Request,
    token: str = Depends(bearer_token),
) -> AsyncIterator[EmployeeCall]:
    employee_id, job_role = await _require_employee(request, token, _STAFF | {"auditor"})
    role = "auditor_role" if job_role == "auditor" else "api_staff"
    async with transaction_scope(
        role=role,
        actor_type="employee",
        actor_id=employee_id,
        customer_id=None,
        client_ip=client_ip(request),
        request_id=request_id(request),
    ) as conn:
        yield EmployeeCall(employee_id, job_role, conn)


def raise_auth_failed(_: AuthFailed | Forbidden) -> HTTPException:
    return HTTPException(status_code=401, detail="Invalid email, password, or verification code.")
