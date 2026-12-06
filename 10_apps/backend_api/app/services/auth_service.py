"""Customer and employee login and registration. Errors stay generic to prevent enumeration."""

import logging
from dataclasses import dataclass
from datetime import datetime, timezone

import pyotp
from sqlalchemy.exc import DBAPIError

from app.core.config import get_settings
from app.core.exceptions import AuthFailed, Forbidden, InvalidRequest
from app.core.jwt import TokenRejected, decode_token, revoke_jti
from app.core.security import (
    consume_dummy_check,
    generate_totp_secret,
    hash_password,
    verify_password,
    verify_totp,
)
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
    full_name: str | None = None
    email: str | None = None
    department: str | None = None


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
            return Identity("customer", row["customer_id"], None, row["status"], email=str(email))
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
            return Identity(
                "employee",
                row["employee_id"],
                row["job_role"],
                "active",
                full_name=row["full_name"],
                email=str(email),
                department=row["department"],
            )
    except DBAPIError as exc:
        raise_mapped(exc)


async def verify_employee_password_challenge(
    *,
    email: str,
    password: str,
    client_ip: str | None,
    request_id: str | None,
) -> Identity:
    """Step 1 of the desktop MFA login flow: verify Argon2id password without issuing session JWT."""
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
                consume_dummy_check(password, None)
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
            if (locked is not None and locked > datetime.now(timezone.utc)) or not row["is_active"]:
                consume_dummy_check(password, None)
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
            if not verify_password(row["password_hash"], password):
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
            if row["job_role"] == "dba" or not row["mfa_secret"]:
                await auth_repo.record_login(
                    conn,
                    actor_type="employee",
                    actor_id=row["employee_id"],
                    channel="desktop",
                    success=False,
                    reason="api_login_forbidden" if row["job_role"] == "dba" else "mfa_not_enrolled",
                    client_ip=client_ip,
                )
                raise AuthFailed()
            return Identity(
                "employee",
                row["employee_id"],
                row["job_role"],
                "active",
                full_name=row["full_name"],
                email=str(email),
                department=row["department"],
            )
    except DBAPIError as exc:
        raise_mapped(exc)


async def complete_employee_mfa_challenge(
    *,
    challenge_token: str,
    totp_code: str,
    client_ip: str | None,
    request_id: str | None,
) -> Identity:
    """Step 2 of the desktop MFA login flow: verify TOTP code against encrypted DB secret."""
    try:
        claims = decode_token(challenge_token, expected_use="mfa_challenge")
    except TokenRejected as exc:
        raise AuthFailed() from exc
    if claims.get("actor_type") != "employee":
        raise AuthFailed()
    employee_id = int(claims["sub"])
    settings = get_settings()
    try:
        async with transaction_scope(
            role="api_auth",
            actor_type="employee",
            actor_id=employee_id,
            customer_id=None,
            client_ip=client_ip,
            request_id=request_id,
            pii_key=settings.pii_key,
        ) as conn:
            row = await auth_repo.lookup_employee_by_id(conn, employee_id)
            if row is None or not row["is_active"] or row["job_role"] == "dba" or not row["mfa_secret"]:
                raise AuthFailed()
            locked = _aware(row["locked_until"])
            if locked is not None and locked > datetime.now(timezone.utc):
                raise AuthFailed()
            if not verify_totp(row["mfa_secret"], totp_code):
                await auth_repo.register_employee_failure(conn, employee_id)
                await auth_repo.record_login(
                    conn,
                    actor_type="employee",
                    actor_id=employee_id,
                    channel="desktop",
                    success=False,
                    reason="bad_mfa",
                    client_ip=client_ip,
                )
                raise AuthFailed()
            revoke_jti(claims.get("jti"), claims.get("exp"))
            await auth_repo.register_employee_success(conn, employee_id)
            await auth_repo.record_login(
                conn,
                actor_type="employee",
                actor_id=employee_id,
                channel="desktop",
                success=True,
                reason="ok",
                client_ip=client_ip,
            )
            return Identity(
                "employee",
                row["employee_id"],
                row["job_role"],
                "active",
                full_name=row["full_name"],
                email=row["email"],
                department=row["department"],
            )
    except DBAPIError as exc:
        raise_mapped(exc)


async def reauth_employee(
    *,
    employee_id: int,
    password: str,
    client_ip: str | None,
    request_id: str | None,
) -> None:
    """Verify current employee password before unlocking idle desktop session."""
    settings = get_settings()
    try:
        async with transaction_scope(
            role="api_auth",
            actor_type="employee",
            actor_id=employee_id,
            customer_id=None,
            client_ip=client_ip,
            request_id=request_id,
            pii_key=settings.pii_key,
        ) as conn:
            row = await auth_repo.lookup_employee_by_id(conn, employee_id)
            if row is None or not row["is_active"] or row["job_role"] == "dba":
                consume_dummy_check(password, None)
                raise AuthFailed()
            if not verify_password(row["password_hash"], password):
                await auth_repo.register_employee_failure(conn, employee_id)
                raise AuthFailed()
    except DBAPIError as exc:
        raise_mapped(exc)


async def register_user(
    *,
    email: str,
    password: str,
    full_name: str,
    role: str,
    job_role: str,
    department: str,
    client_ip: str | None,
    request_id: str | None,
) -> dict:
    """Register a synthetic customer or staff account using Argon2id hashing and api_auth."""
    cleaned_name = " ".join(full_name.split())
    cleaned_email = email.strip()
    if not cleaned_name:
        raise InvalidRequest("Full name is required.")
    if role == "staff" and job_role not in {"customer_service", "teller", "manager", "auditor"}:
        raise Forbidden("Role cannot be self-registered.")

    pw_hash = hash_password(password)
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
            if role == "customer":
                parts = cleaned_name.split(" ", 1)
                first_name = parts[0]
                last_name = parts[1] if len(parts) > 1 else parts[0]
                created = await auth_repo.register_customer(
                    conn,
                    first_name=first_name,
                    last_name=last_name,
                    email=cleaned_email,
                    password_hash=pw_hash,
                )
                return {
                    "message": "Customer account registered successfully",
                    "actor_type": "customer",
                    "actor_id": int(created["customer_id"]),
                    "email": cleaned_email,
                    "role": "customer",
                    "account_number": created["account_number"],
                    "totp_secret": None,
                    "totp_uri": None,
                }

            totp_secret = generate_totp_secret()
            emp_id = await auth_repo.register_employee(
                conn,
                full_name=cleaned_name,
                email=cleaned_email,
                job_role=job_role,
                department=department.strip() or "Retail",
                password_hash=pw_hash,
                totp_secret=totp_secret,
            )
            totp_uri = pyotp.TOTP(totp_secret).provisioning_uri(
                name=cleaned_email,
                issuer_name="SSADS Bank",
            )
            return {
                "message": "Employee account registered successfully",
                "actor_type": "employee",
                "actor_id": emp_id,
                "email": cleaned_email,
                "role": job_role,
                "account_number": None,
                "totp_secret": totp_secret,
                "totp_uri": totp_uri,
            }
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
