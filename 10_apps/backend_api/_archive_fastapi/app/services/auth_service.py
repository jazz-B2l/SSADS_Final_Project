"""Customer and employee login. The HTTP layer never learns which check failed."""

import logging
from dataclasses import dataclass
from datetime import datetime, timezone

from sqlalchemy.exc import DBAPIError

from app.core.config import get_settings
from app.core.exceptions import AuthFailed, Forbidden
from app.core.jwt import TokenRejected, decode_token
from app.core.security import consume_dummy_check, verify_password, verify_totp
from app.db.transaction_context import transaction_scope
from app.repositories import auth_repo, customer_repo
from app.services.db_errors import raise_mapped

logger = logging.getLogger("ssads.auth")


@dataclass
class Identity:
    actor_type: str
    actor_id: int
    job_role: str | None
    status: str


def _aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


async def login_customer(
    *,
    email: str,
    password: str,
    totp_code: str | None,
    client_ip: str | None,
    request_id: str | None,
) -> Identity:
    settings = get_settings()
    try:
        async with transaction_scope(
            role="api_auth",
            actor_type="system",
            actor_id=None,
            customer_id=None,
            client_ip=client_ip,
            request_id=request_id,
            pii_key=settings.pii_key,
        ) as conn:
            row = await auth_repo.lookup_customer(conn, str(email))
            if row is None:
                consume_dummy_check(password, totp_code)
                await auth_repo.record_login(
                    conn,
                    actor_type="customer",
                    actor_id=None,
                    channel="mobile",
                    success=False,
                    reason="unknown_user",
                    client_ip=client_ip,
                )
                raise AuthFailed()
            locked = _aware(row["locked_until"])
            if locked is not None and locked > datetime.now(timezone.utc):
                consume_dummy_check(password, totp_code)
                await auth_repo.record_login(
                    conn,
                    actor_type="customer",
                    actor_id=row["customer_id"],
                    channel="mobile",
                    success=False,
                    reason="locked",
                    client_ip=client_ip,
                )
                raise AuthFailed()
            if row["status"] != "active":
                consume_dummy_check(password, totp_code)
                await auth_repo.record_login(
                    conn,
                    actor_type="customer",
                    actor_id=row["customer_id"],
                    channel="mobile",
                    success=False,
                    reason="inactive",
                    client_ip=client_ip,
                )
                raise AuthFailed()
            password_ok = verify_password(row["password_hash"], password)
            if row["mfa_secret"]:
                mfa_ok = verify_totp(row["mfa_secret"], totp_code)
            else:
                verify_totp("AAAAAAAAAAAAAAAA", totp_code or "000000")
                mfa_ok = True
            if not password_ok or not mfa_ok:
                await auth_repo.register_customer_failure(conn, row["customer_id"])
                await auth_repo.record_login(
                    conn,
                    actor_type="customer",
                    actor_id=row["customer_id"],
                    channel="mobile",
                    success=False,
                    reason="bad_password" if not password_ok else "bad_mfa",
                    client_ip=client_ip,
                )
                raise AuthFailed()
            await auth_repo.register_customer_success(conn, row["customer_id"])
            await auth_repo.record_login(
                conn,
                actor_type="customer",
                actor_id=row["customer_id"],
                channel="mobile",
                success=True,
                reason="ok",
                client_ip=client_ip,
            )
            return Identity("customer", row["customer_id"], None, row["status"])
    except DBAPIError as exc:
        raise_mapped(exc)


async def login_employee(
    *,
    email: str,
    password: str,
    totp_code: str,
    client_ip: str | None,
    request_id: str | None,
) -> Identity:
    settings = get_settings()
    try:
        async with transaction_scope(
            role="api_auth",
            actor_type="system",
            actor_id=None,
            customer_id=None,
            client_ip=client_ip,
            request_id=request_id,
            pii_key=settings.pii_key,
        ) as conn:
            row = await auth_repo.lookup_employee(conn, str(email))
            if row is None:
                consume_dummy_check(password, totp_code)
                await auth_repo.record_login(
                    conn,
                    actor_type="employee",
                    actor_id=None,
                    channel="desktop",
                    success=False,
                    reason="unknown_user",
                    client_ip=client_ip,
                )
                raise AuthFailed()
            locked = _aware(row["locked_until"])
            if locked is not None and locked > datetime.now(timezone.utc) or not row["is_active"]:
                consume_dummy_check(password, totp_code)
                await auth_repo.record_login(
                    conn,
                    actor_type="employee",
                    actor_id=row["employee_id"],
                    channel="desktop",
                    success=False,
                    reason="locked" if locked and locked > datetime.now(timezone.utc) else "inactive",
                    client_ip=client_ip,
                )
                raise AuthFailed()
            password_ok = verify_password(row["password_hash"], password)
            if not password_ok:
                verify_totp("AAAAAAAAAAAAAAAA", totp_code)
                await auth_repo.register_employee_failure(conn, row["employee_id"])
                await auth_repo.record_login(
                    conn,
                    actor_type="employee",
                    actor_id=row["employee_id"],
                    channel="desktop",
                    success=False,
                    reason="bad_password",
                    client_ip=client_ip,
                )
                raise AuthFailed()
            if row["job_role"] == "dba":
                await auth_repo.record_login(
                    conn,
                    actor_type="employee",
                    actor_id=row["employee_id"],
                    channel="desktop",
                    success=False,
                    reason="api_login_forbidden",
                    client_ip=client_ip,
                )
                raise AuthFailed()
            if not row["mfa_secret"]:
                await auth_repo.record_login(
                    conn,
                    actor_type="employee",
                    actor_id=row["employee_id"],
                    channel="desktop",
                    success=False,
                    reason="mfa_not_enrolled",
                    client_ip=client_ip,
                )
                raise AuthFailed()
            if not verify_totp(row["mfa_secret"], totp_code):
                await auth_repo.register_employee_failure(conn, row["employee_id"])
                await auth_repo.record_login(
                    conn,
                    actor_type="employee",
                    actor_id=row["employee_id"],
                    channel="desktop",
                    success=False,
                    reason="bad_mfa",
                    client_ip=client_ip,
                )
                raise AuthFailed()
            await auth_repo.register_employee_success(conn, row["employee_id"])
            await auth_repo.record_login(
                conn,
                actor_type="employee",
                actor_id=row["employee_id"],
                channel="desktop",
                success=True,
                reason="ok",
                client_ip=client_ip,
            )
            return Identity("employee", row["employee_id"], row["job_role"], "active")
    except DBAPIError as exc:
        raise_mapped(exc)


async def identity_from_access_token(token: str, *, client_ip: str | None, request_id: str | None) -> Identity:
    try:
        claims = decode_token(token, expected_use="access")
    except TokenRejected as exc:
        raise AuthFailed() from exc
    actor_id = int(claims["sub"])
    if claims["actor_type"] == "customer":
        async with transaction_scope(
            role="api_customer",
            actor_type="customer",
            actor_id=actor_id,
            customer_id=actor_id,
            client_ip=client_ip,
            request_id=request_id,
        ) as conn:
            status = await customer_repo.get_status(conn, actor_id)
        if status is None:
            raise AuthFailed()
        return Identity("customer", actor_id, None, status)
    async with transaction_scope(
        role=None,
        actor_type="employee",
        actor_id=actor_id,
        customer_id=None,
        client_ip=client_ip,
        request_id=request_id,
    ) as conn:
        row = await auth_repo.employee_status(conn)
    if row is None or not row["is_active"] or row["job_role"] == "dba":
        raise Forbidden()
    return Identity("employee", actor_id, row["job_role"], "active")


async def identity_from_refresh_token(token: str, *, client_ip: str | None, request_id: str | None) -> Identity:
    try:
        claims = decode_token(token, expected_use="refresh")
    except TokenRejected as exc:
        raise AuthFailed() from exc
    actor_id = int(claims["sub"])
    if claims["actor_type"] == "customer":
        async with transaction_scope(
            role="api_customer",
            actor_type="customer",
            actor_id=actor_id,
            customer_id=actor_id,
            client_ip=client_ip,
            request_id=request_id,
        ) as conn:
            status = await customer_repo.get_status(conn, actor_id)
        if status != "active":
            raise AuthFailed()
        return Identity("customer", actor_id, None, status)
    async with transaction_scope(
        role=None,
        actor_type="employee",
        actor_id=actor_id,
        customer_id=None,
        client_ip=client_ip,
        request_id=request_id,
    ) as conn:
        row = await auth_repo.employee_status(conn)
    if row is None or not row["is_active"] or row["job_role"] == "dba":
        raise AuthFailed()
    return Identity("employee", actor_id, row["job_role"], "active")
