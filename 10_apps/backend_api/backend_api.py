"""SSADS Secure Banking Backend API (Port 5002).

Connects Flutter mobile and desktop applications to PostgreSQL 16 (`bank_secure`)
using psycopg2, strict input validation, parameterized queries, and per-request
least-privilege database role switching (`SET ROLE ...`).
"""

from __future__ import annotations

import base64
from contextlib import contextmanager
from decimal import Decimal, InvalidOperation
from functools import wraps
import hashlib
import hmac
import ipaddress
import json
import logging
import os
import re
import time
import uuid
from typing import Any, Callable, Iterator

from flask import Flask, g, jsonify, request
import psycopg2
from psycopg2 import errors as pg_errors

# ---------------------------------------------------------------------------
# Configuration (override with environment variables in lab/production)
# ---------------------------------------------------------------------------
DB_CONFIG: dict[str, str] = {
    "dbname": os.environ.get("PGDATABASE", "bank_secure"),
    "user": os.environ.get("PGUSER", "postgres"),
    "password": os.environ.get("PGPASSWORD", "YOUR_POSTGRES_PASSWORD"),
    "host": os.environ.get("PGHOST", "localhost"),
    "port": os.environ.get("PGPORT", "5432"),
    "sslmode": os.environ.get("PGSSLMODE", "prefer"),
}

# Secret used to sign mock HS256 JWT tokens (set JWT_SECRET in env for real deployments)
JWT_SECRET = os.environ.get("JWT_SECRET", "ssads-lab-dev-jwt-secret-change-me-2026")
JWT_TTL_SECONDS = int(os.environ.get("JWT_TTL_SECONDS", "3600"))

ALLOWED_DB_ROLES = frozenset({"api_auth", "api_staff", "api_customer", "auditor_role"})
EMAIL_PATTERN = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,255}$")

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("ssads.backend_api")

app = Flask(__name__)


# ---------------------------------------------------------------------------
# Mock HS256 JWT Helpers (standard library only, no extra packages required)
# ---------------------------------------------------------------------------
def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


def create_mock_jwt(payload: dict[str, Any]) -> str:
    """Build an HS256-signed JWT token for lab session authentication."""
    now = int(time.time())
    claims = {
        **payload,
        "iat": now,
        "exp": now + JWT_TTL_SECONDS,
        "iss": "ssads-backend-api",
    }
    header_b64 = _b64url_encode(
        json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8")
    )
    payload_b64 = _b64url_encode(
        json.dumps(claims, separators=(",", ":")).encode("utf-8")
    )
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    signature = hmac.new(
        JWT_SECRET.encode("utf-8"), signing_input, hashlib.sha256
    ).digest()
    return f"{header_b64}.{payload_b64}.{_b64url_encode(signature)}"


def verify_mock_jwt(token: str) -> dict[str, Any] | None:
    """Verify HS256 signature and expiration; return claims dict or None."""
    parts = token.split(".")
    if len(parts) != 3:
        return None
    header_b64, payload_b64, sig_b64 = parts
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = hmac.new(
        JWT_SECRET.encode("utf-8"), signing_input, hashlib.sha256
    ).digest()
    try:
        provided_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, provided_sig):
            return None
        claims = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except (ValueError, UnicodeDecodeError, json.JSONDecodeError):
        return None

    if not isinstance(claims, dict):
        return None
    exp = claims.get("exp")
    if not isinstance(exp, int) or exp < int(time.time()):
        return None
    return claims


# ---------------------------------------------------------------------------
# Database Role-Scoped Session Management
# ---------------------------------------------------------------------------
@contextmanager
def db_session(
    role: str,
    *,
    actor_type: str | None = None,
    actor_id: int | None = None,
    client_ip: str | None = None,
) -> Iterator[Any]:
    """Open a psycopg2 connection, switch to a least-privilege role, and manage TX.

    Never executes application SQL as the superuser `postgres`. Always commits on
    clean exit, rolls back on exception, and closes the connection.
    """
    if role not in ALLOWED_DB_ROLES:
        raise ValueError("Disallowed database role requested")

    conn = psycopg2.connect(**DB_CONFIG)
    try:
        with conn.cursor() as cur:
            # Explicit least-privilege role switch (validated against whitelist above)
            cur.execute(f"SET ROLE {role};")
            if actor_type in ("customer", "employee", "system"):
                cur.execute("SELECT set_config('app.actor_type', %s, true);", (actor_type,))
            if actor_id is not None:
                cur.execute("SELECT set_config('app.actor_id', %s, true);", (str(actor_id),))
            if client_ip:
                cur.execute("SELECT set_config('app.client_ip', %s, true);", (client_ip,))
            yield cur
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Auth Decorator & Masking Helpers
# ---------------------------------------------------------------------------
def require_roles(*allowed_roles: str) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """Require a valid Bearer JWT whose `role` claim is in `allowed_roles`."""

    def decorator(fn: Callable[..., Any]) -> Callable[..., Any]:
        @wraps(fn)
        def wrapper(*args: Any, **kwargs: Any) -> Any:
            auth_header = request.headers.get("Authorization", "")
            if not auth_header.startswith("Bearer "):
                return jsonify({"error": "Authentication required"}), 401
            token = auth_header[7:].strip()
            claims = verify_mock_jwt(token)
            if claims is None:
                return jsonify({"error": "Invalid or expired token"}), 401
            if claims.get("role") not in allowed_roles:
                return jsonify({"error": "Forbidden for your role"}), 403
            g.claims = claims
            return fn(*args, **kwargs)

        return wrapper

    return decorator


def _client_ip() -> str | None:
    raw_ip = (request.remote_addr or "").strip()
    if not raw_ip:
        return None
    try:
        return str(ipaddress.ip_address(raw_ip))
    except ValueError:
        return None


def _mask_name(value: str) -> str:
    if not value:
        return "***"
    return f"{value[0]}***"


def _mask_email(email: str) -> str:
    local, _, domain = email.partition("@")
    if not domain:
        return "***"
    prefix = local[0] if local else "*"
    return f"{prefix}***@{domain}"


def _mask_phone(phone: str | None) -> str | None:
    if not phone:
        return None
    visible = phone[-4:] if len(phone) >= 4 else phone
    return f"***{visible}"


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------
@app.get("/api/health")
def health() -> tuple[Any, int]:
    return jsonify({"status": "ok", "service": "ssads-backend-api", "port": 5002}), 200


@app.post("/api/login")
def login() -> tuple[Any, int]:
    """Authenticate a customer or employee using `api_auth` and pgcrypto `crypt()`."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "JSON request body is required"}), 400

    email = str(data.get("email", "")).strip()
    password = data.get("password")
    channel = str(data.get("channel", "desktop")).strip().lower()

    if not email or len(email) > 120 or not EMAIL_PATTERN.match(email):
        return jsonify({"error": "Valid email is required"}), 400
    if not isinstance(password, str) or not password or len(password) > 256:
        return jsonify({"error": "Password is required"}), 400
    if channel not in ("mobile", "desktop"):
        channel = "desktop"

    client_ip = _client_ip()

    try:
        with db_session("api_auth") as cur:
            # 1. Check employee credentials first
            cur.execute(
                """
                SELECT e.employee_id,
                       e.full_name,
                       e.email::text,
                       e.job_role,
                       e.is_active,
                       ec.failed_attempts,
                       ec.locked_until,
                       (ec.locked_until IS NOT NULL AND ec.locked_until > now()) AS is_locked,
                       (ec.password_hash = public.crypt(%s, ec.password_hash)) AS password_ok
                  FROM bank.employees e
                  JOIN bank.employee_credentials ec ON ec.employee_id = e.employee_id
                 WHERE e.email = %s;
                """,
                (password, email),
            )
            emp = cur.fetchone()

            if emp is not None:
                (
                    emp_id,
                    full_name,
                    canonical_email,
                    job_role,
                    is_active,
                    _failed_attempts,
                    _locked_until,
                    is_locked,
                    password_ok,
                ) = emp

                if not is_active:
                    cur.execute(
                        """
                        INSERT INTO bank.login_events
                            (actor_type, actor_id, channel, success, reason, client_ip)
                        VALUES ('employee', %s, %s, false, 'inactive_account', %s::inet);
                        """,
                        (emp_id, channel, client_ip),
                    )
                    return jsonify({"error": "Invalid credentials"}), 401

                if is_locked:
                    cur.execute(
                        """
                        INSERT INTO bank.login_events
                            (actor_type, actor_id, channel, success, reason, client_ip)
                        VALUES ('employee', %s, %s, false, 'account_locked', %s::inet);
                        """,
                        (emp_id, channel, client_ip),
                    )
                    return jsonify({"error": "Account temporarily locked"}), 423

                if not password_ok:
                    cur.execute(
                        """
                        UPDATE bank.employee_credentials
                           SET failed_attempts = failed_attempts + 1,
                               locked_until = CASE
                                   WHEN failed_attempts + 1 >= 5
                                       THEN now() + interval '15 minutes'
                                   ELSE locked_until
                               END
                         WHERE employee_id = %s;
                        """,
                        (emp_id,),
                    )
                    cur.execute(
                        """
                        INSERT INTO bank.login_events
                            (actor_type, actor_id, channel, success, reason, client_ip)
                        VALUES ('employee', %s, %s, false, 'wrong_password', %s::inet);
                        """,
                        (emp_id, channel, client_ip),
                    )
                    return jsonify({"error": "Invalid credentials"}), 401

                cur.execute(
                    """
                    UPDATE bank.employee_credentials
                       SET failed_attempts = 0,
                           locked_until = NULL
                     WHERE employee_id = %s;
                    """,
                    (emp_id,),
                )
                cur.execute(
                    """
                    INSERT INTO bank.login_events
                        (actor_type, actor_id, channel, success, reason, client_ip)
                    VALUES ('employee', %s, %s, true, NULL, %s::inet);
                    """,
                    (emp_id, channel, client_ip),
                )
                token = create_mock_jwt(
                    {
                        "sub": str(emp_id),
                        "actor_type": "employee",
                        "actor_id": emp_id,
                        "role": job_role,
                        "email": canonical_email,
                        "full_name": full_name,
                    }
                )
                return (
                    jsonify(
                        {
                            "access_token": token,
                            "token_type": "Bearer",
                            "expires_in": JWT_TTL_SECONDS,
                            "actor_type": "employee",
                            "actor_id": emp_id,
                            "role": job_role,
                            "full_name": full_name,
                        }
                    ),
                    200,
                )

            # 2. Check customer credentials
            cur.execute(
                """
                SELECT c.customer_id,
                       c.first_name || ' ' || c.last_name AS full_name,
                       c.email::text,
                       c.status,
                       cc.failed_attempts,
                       cc.locked_until,
                       (cc.locked_until IS NOT NULL AND cc.locked_until > now()) AS is_locked,
                       (cc.password_hash = public.crypt(%s, cc.password_hash)) AS password_ok
                  FROM bank.customers c
                  JOIN bank.customer_credentials cc ON cc.customer_id = c.customer_id
                 WHERE c.email = %s;
                """,
                (password, email),
            )
            cust = cur.fetchone()

            if cust is None:
                cur.execute(
                    """
                    INSERT INTO bank.login_events
                        (actor_type, actor_id, channel, success, reason, client_ip)
                    VALUES ('customer', NULL, %s, false, 'unknown_identity', %s::inet);
                    """,
                    (channel, client_ip),
                )
                return jsonify({"error": "Invalid credentials"}), 401

            (
                cust_id,
                full_name,
                canonical_email,
                status,
                _failed_attempts,
                _locked_until,
                is_locked,
                password_ok,
            ) = cust

            if status != "active":
                cur.execute(
                    """
                    INSERT INTO bank.login_events
                        (actor_type, actor_id, channel, success, reason, client_ip)
                    VALUES ('customer', %s, %s, false, 'inactive_account', %s::inet);
                    """,
                    (cust_id, channel, client_ip),
                )
                return jsonify({"error": "Invalid credentials"}), 401

            if is_locked:
                cur.execute(
                    """
                    INSERT INTO bank.login_events
                        (actor_type, actor_id, channel, success, reason, client_ip)
                    VALUES ('customer', %s, %s, false, 'account_locked', %s::inet);
                    """,
                    (cust_id, channel, client_ip),
                )
                return jsonify({"error": "Account temporarily locked"}), 423

            if not password_ok:
                cur.execute(
                    """
                    UPDATE bank.customer_credentials
                       SET failed_attempts = failed_attempts + 1,
                           locked_until = CASE
                               WHEN failed_attempts + 1 >= 5
                                   THEN now() + interval '15 minutes'
                               ELSE locked_until
                           END
                     WHERE customer_id = %s;
                    """,
                    (cust_id,),
                )
                cur.execute(
                    """
                    INSERT INTO bank.login_events
                        (actor_type, actor_id, channel, success, reason, client_ip)
                    VALUES ('customer', %s, %s, false, 'wrong_password', %s::inet);
                    """,
                    (cust_id, channel, client_ip),
                )
                return jsonify({"error": "Invalid credentials"}), 401

            cur.execute(
                """
                UPDATE bank.customer_credentials
                   SET failed_attempts = 0,
                       locked_until = NULL
                 WHERE customer_id = %s;
                """,
                (cust_id,),
            )
            cur.execute(
                """
                INSERT INTO bank.login_events
                    (actor_type, actor_id, channel, success, reason, client_ip)
                VALUES ('customer', %s, %s, true, NULL, %s::inet);
                """,
                (cust_id, channel, client_ip),
            )
            token = create_mock_jwt(
                {
                    "sub": str(cust_id),
                    "actor_type": "customer",
                    "actor_id": cust_id,
                    "role": "customer",
                    "email": canonical_email,
                    "full_name": full_name,
                }
            )
            return (
                jsonify(
                    {
                        "access_token": token,
                        "token_type": "Bearer",
                        "expires_in": JWT_TTL_SECONDS,
                        "actor_type": "customer",
                        "actor_id": cust_id,
                        "role": "customer",
                        "full_name": full_name,
                    }
                ),
                200,
            )

    except psycopg2.Error:
        logger.exception("Database error during login")
        return jsonify({"error": "Authentication service unavailable"}), 500


@app.post("/api/transfer")
@require_roles("teller", "manager")
def transfer() -> tuple[Any, int]:
    """Execute an atomic, idempotent transfer via `bank.secure_transfer` as `api_staff`."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "JSON request body is required"}), 400

    try:
        from_account = int(data.get("from_account"))
        to_account = int(data.get("to_account"))
        if from_account <= 0 or to_account <= 0:
            raise ValueError("Account IDs must be positive")
        if from_account == to_account:
            return jsonify({"error": "Source and destination accounts must differ"}), 400
    except (TypeError, ValueError):
        return jsonify({"error": "Valid positive account IDs are required"}), 400

    try:
        amount = Decimal(str(data.get("amount", "")).strip())
        if not amount.is_finite() or amount <= Decimal("0"):
            raise ValueError("Non-positive amount")
        if amount != amount.quantize(Decimal("0.01")):
            return jsonify({"error": "Amount supports at most 2 decimal places"}), 400
    except (InvalidOperation, ValueError):
        return jsonify({"error": "Valid positive transfer amount is required"}), 400

    raw_key = data.get("idempotency_key")
    try:
        idempotency_uuid = uuid.UUID(str(raw_key))
    except (TypeError, ValueError):
        return jsonify({"error": "Valid UUID idempotency_key is required"}), 400

    claims = g.claims
    try:
        with db_session(
            "api_staff",
            actor_type=claims.get("actor_type"),
            actor_id=claims.get("actor_id"),
            client_ip=_client_ip(),
        ) as cur:
            cur.execute(
                "SELECT bank.secure_transfer(%s::bigint, %s::bigint, %s::numeric, %s::uuid);",
                (from_account, to_account, str(amount), str(idempotency_uuid)),
            )
            row = cur.fetchone()
            completed = bool(row and row[0])

        return (
            jsonify(
                {
                    "status": "completed" if completed else "failed",
                    "from_account": from_account,
                    "to_account": to_account,
                    "amount": f"{amount:.2f}",
                    "idempotency_key": str(idempotency_uuid),
                }
            ),
            200,
        )

    except pg_errors.NoDataFound:
        return jsonify({"error": "One or both accounts were not found"}), 404
    except pg_errors.UniqueViolation:
        return jsonify({"error": "Idempotency key conflict"}), 409
    except pg_errors.InvalidParameterValue:
        return jsonify({"error": "Invalid transfer parameters"}), 400
    except pg_errors.RaiseException as exc:
        # Map controlled business errors (ERRCODE P0001) without exposing SQL internals
        msg = str(exc).splitlines()[0].lower()
        if "insufficient balance" in msg:
            return jsonify({"error": "Insufficient funds"}), 400
        if "not active" in msg:
            return jsonify({"error": "Account is not active"}), 400
        return jsonify({"error": "Transfer rejected by business rules"}), 400
    except psycopg2.Error:
        logger.exception("Database error during transfer")
        return jsonify({"error": "Internal transfer processing error"}), 500


@app.get("/api/customer_search")
@require_roles("customer_service", "teller", "manager")
def customer_search() -> tuple[Any, int]:
    """Staff-only customer search by email with role-based PII masking."""
    email_query = request.args.get("email", "").strip()
    if not email_query or len(email_query) > 100:
        return jsonify({"error": "Query parameter 'email' (1-100 chars) is required"}), 400

    staff_role = g.claims.get("role")
    should_mask = staff_role == "customer_service"
    like_pattern = f"%{_escape_like(email_query)}%"

    try:
        with db_session("api_staff") as cur:
            cur.execute(
                """
                SELECT customer_id, first_name, last_name, email::text, phone, status
                  FROM bank.customers
                 WHERE email::text ILIKE %s ESCAPE '\\'
                 ORDER BY customer_id
                 LIMIT 25;
                """,
                (like_pattern,),
            )
            rows = cur.fetchall()

        customers = []
        for customer_id, first_name, last_name, email_val, phone, status in rows:
            if should_mask:
                customers.append(
                    {
                        "customer_id": customer_id,
                        "first_name": _mask_name(first_name),
                        "last_name": _mask_name(last_name),
                        "email": _mask_email(email_val),
                        "phone": _mask_phone(phone),
                        "status": status,
                        "data_tier": "masked",
                    }
                )
            else:
                customers.append(
                    {
                        "customer_id": customer_id,
                        "first_name": first_name,
                        "last_name": last_name,
                        "email": email_val,
                        "phone": phone,
                        "status": status,
                        "data_tier": "base",
                    }
                )

        return jsonify({"count": len(customers), "role": staff_role, "customers": customers}), 200

    except psycopg2.Error:
        logger.exception("Database error during customer_search")
        return jsonify({"error": "Customer lookup unavailable"}), 500


@app.get("/api/ledger_status")
@require_roles("auditor", "manager", "teller")
def ledger_status() -> tuple[Any, int]:
    """Verify Level 1 transaction hash chain using `auditor_role`."""
    try:
        with db_session("auditor_role") as cur:
            cur.execute("SELECT account_id, transaction_id, problem FROM audit.verify_tx_chain();")
            rows = cur.fetchall()

        issues = [
            {
                "account_id": account_id,
                "transaction_id": transaction_id,
                "problem": problem,
            }
            for account_id, transaction_id, problem in rows
        ]
        status = "SECURE" if len(issues) == 0 else "TAMPERED"
        return (
            jsonify(
                {
                    "status": status,
                    "broken_rows": len(issues),
                    "issues": issues,
                }
            ),
            200,
        )

    except psycopg2.Error:
        logger.exception("Database error during ledger_status verification")
        return jsonify({"error": "Ledger verification unavailable"}), 500


# ---------------------------------------------------------------------------
# Strict Error Handlers (Prevent HTML/Werkzeug/Schema Leaks)
# ---------------------------------------------------------------------------
@app.errorhandler(404)
def handle_404(_err: Exception) -> tuple[Any, int]:
    return jsonify({"error": "Endpoint not found"}), 404


@app.errorhandler(405)
def handle_405(_err: Exception) -> tuple[Any, int]:
    return jsonify({"error": "Method not allowed"}), 405


@app.errorhandler(500)
def handle_500(_err: Exception) -> tuple[Any, int]:
    return jsonify({"error": "Internal server error"}), 500


if __name__ == "__main__":
    debug_mode = os.environ.get("FLASK_DEBUG", "false").lower() == "true"
    app.run(host="127.0.0.1", port=5002, debug=debug_mode)
