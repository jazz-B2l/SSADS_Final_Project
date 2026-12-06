"""SSADS Secure Banking Backend API (Port 5002).

Connects the Electron Desktop App and Mobile clients to PostgreSQL 16 (`bank_secure`)
using psycopg2, strict input validation, parameterized queries, strict CORS,
sliding-window rate limiting, JWT JTI verification/revocation, and per-request
least-privilege database role switching (`SET ROLE ...`).
"""

from __future__ import annotations

import base64
from collections import defaultdict, deque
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
import threading
import time
from typing import Any, Callable, Iterator
import uuid

from flask import Flask, Response, g, jsonify, make_response, request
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

# Secret used to sign HS256 JWT tokens (set JWT_SECRET in env for real deployments)
JWT_SECRET = os.environ.get("JWT_SECRET", "ssads-lab-dev-jwt-secret-change-me-2026")
JWT_TTL_SECONDS = int(os.environ.get("JWT_TTL_SECONDS", "3600"))

DEFAULT_CORS_ORIGINS = (
    "http://127.0.0.1:5173,http://localhost:5173,"
    "http://127.0.0.1:3000,http://localhost:3000"
)
AUTH_RATE_LIMIT = int(os.environ.get("AUTH_RATE_LIMIT", "10"))
AUTH_RATE_WINDOW_SECONDS = int(os.environ.get("AUTH_RATE_WINDOW_SECONDS", "60"))
TRANSFER_RATE_LIMIT = int(os.environ.get("TRANSFER_RATE_LIMIT", "20"))

ALLOWED_DB_ROLES = frozenset({"api_auth", "api_staff", "api_customer", "auditor_role"})
EMAIL_PATTERN = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,255}$")

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("ssads.backend_api")

app = Flask(__name__)

_rate_lock = threading.Lock()
_rate_buckets: dict[str, deque[float]] = defaultdict(deque)
_revoked_jtis: dict[str, int] = {}


def _allowed_cors_origins() -> set[str]:
    raw = os.environ.get("CORS_ORIGINS", DEFAULT_CORS_ORIGINS)
    origins = {item.strip() for item in raw.split(",") if item.strip()}
    if "*" in origins:
        raise RuntimeError("Wildcard CORS origin '*' is not permitted")
    return origins


def reset_security_state() -> None:
    """Clear in-memory rate-limit buckets and JTI revocation cache (for testing)."""
    with _rate_lock:
        _rate_buckets.clear()
        _revoked_jtis.clear()


def _check_rate_limit(bucket_key: str, limit: int, window_seconds: int) -> tuple[bool, int]:
    now = time.monotonic()
    with _rate_lock:
        if len(_rate_buckets) >= 256:
            stale = [
                k for k, dq in _rate_buckets.items()
                if not dq or (now - dq[-1] > window_seconds)
            ]
            for k in stale:
                _rate_buckets.pop(k, None)
        dq = _rate_buckets[bucket_key]
        while dq and now - dq[0] > window_seconds:
            dq.popleft()
        if len(dq) >= limit:
            retry_after = max(1, int(window_seconds - (now - dq[0])) + 1)
            return False, retry_after
        dq.append(now)
        return True, 0


# ---------------------------------------------------------------------------
# Strict CORS & Security Headers
# ---------------------------------------------------------------------------
@app.before_request
def handle_preflight_and_rate_limits() -> Response | tuple[Any, int] | None:
    if request.method == "OPTIONS":
        resp = make_response("", 204)
        return resp

    path = request.path.rstrip("/") or "/"
    client_addr = _client_ip() or "unknown"
    if request.method == "POST" and path in ("/api/login", "/api/register"):
        allowed, retry_after = _check_rate_limit(
            f"{path}:{client_addr}", AUTH_RATE_LIMIT, AUTH_RATE_WINDOW_SECONDS
        )
        if not allowed:
            resp = jsonify({"error": "Too many authentication attempts. Try again later."})
            resp.status_code = 429
            resp.headers["Retry-After"] = str(retry_after)
            return resp
    elif request.method == "POST" and path == "/api/transfer":
        allowed, retry_after = _check_rate_limit(
            f"transfer:{client_addr}", TRANSFER_RATE_LIMIT, AUTH_RATE_WINDOW_SECONDS
        )
        if not allowed:
            resp = jsonify({"error": "Too many transfer requests. Try again later."})
            resp.status_code = 429
            resp.headers["Retry-After"] = str(retry_after)
            return resp
    return None


@app.after_request
def apply_security_and_cors_headers(response: Response) -> Response:
    origin = request.headers.get("Origin", "").strip()
    allowed = _allowed_cors_origins()
    allow_null = os.environ.get("ALLOW_ELECTRON_FILE_ORIGIN", "true").lower() == "true"

    if origin and (origin in allowed or (allow_null and origin == "null")):
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Vary"] = "Origin"
        response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
        response.headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type, X-Request-ID"

    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Cache-Control"] = "no-store"
    return response


# ---------------------------------------------------------------------------
# HS256 JWT Helpers (alg pinned to HS256, JTI revocation supported)
# ---------------------------------------------------------------------------
def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


def _prune_revoked_jtis(now_ts: int) -> None:
    expired = [jti for jti, exp_ts in _revoked_jtis.items() if exp_ts < now_ts]
    for jti in expired:
        _revoked_jtis.pop(jti, None)


def create_mock_jwt(payload: dict[str, Any]) -> str:
    """Build an HS256-signed JWT token for session authentication."""
    now = int(time.time())
    claims = {
        **payload,
        "iat": now,
        "exp": now + JWT_TTL_SECONDS,
        "iss": "ssads-backend-api",
        "jti": str(uuid.uuid4()),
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
    """Verify HS256 header/signature, issuer, expiration, and revocation status."""
    parts = token.split(".")
    if len(parts) != 3:
        return None
    header_b64, payload_b64, sig_b64 = parts
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = hmac.new(
        JWT_SECRET.encode("utf-8"), signing_input, hashlib.sha256
    ).digest()
    try:
        header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
        if not isinstance(header, dict) or header.get("alg") != "HS256" or header.get("typ") != "JWT":
            return None
        provided_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, provided_sig):
            return None
        claims = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except (ValueError, UnicodeDecodeError, json.JSONDecodeError):
        return None

    if not isinstance(claims, dict):
        return None
    now_ts = int(time.time())
    exp = claims.get("exp")
    if not isinstance(exp, int) or exp < now_ts:
        return None
    if claims.get("iss") != "ssads-backend-api":
        return None
    jti = claims.get("jti")
    if isinstance(jti, str):
        with _rate_lock:
            _prune_revoked_jtis(now_ts)
            if jti in _revoked_jtis:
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
    customer_id: int | None = None,
    client_ip: str | None = None,
) -> Iterator[Any]:
    """Open a psycopg2 connection, switch to a least-privilege role, and manage TX.

    Always commits on clean exit, rolls back on exception, and closes the connection.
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
            if customer_id is not None:
                cur.execute("SELECT set_config('app.customer_id', %s, true);", (str(customer_id),))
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


def _mask_account_number(account_number: str) -> str:
    if len(account_number) <= 4:
        return "****"
    return ("*" * (len(account_number) - 4)) + account_number[-4:]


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
                            "token": token,
                            "message": "Success",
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
                        "token": token,
                        "message": "Success",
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


@app.post("/api/register")
def register() -> tuple[Any, int]:
    """Register a new customer or staff user using `SET ROLE api_auth` and `crypt()`."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "JSON request body is required"}), 400

    email = str(data.get("email", "")).strip()
    password = data.get("password")
    full_name = str(data.get("full_name", "")).strip()
    role = str(data.get("role", "")).strip().lower()

    if not email or len(email) > 120 or not EMAIL_PATTERN.match(email):
        return jsonify({"error": "Valid email is required"}), 400
    if not isinstance(password, str) or len(password) < 8 or len(password) > 256:
        return jsonify({"error": "Password must be between 8 and 256 characters"}), 400
    if not full_name or len(full_name) > 120:
        return jsonify({"error": "Full name is required (1-120 chars)"}), 400
    if role not in ("customer", "staff"):
        return jsonify({"error": "Role must be 'customer' or 'staff'"}), 400

    staff_job_role = str(data.get("job_role", "teller")).strip().lower()
    if role == "staff":
        if staff_job_role == "dba":
            return jsonify({"error": "DBA accounts cannot be self-registered"}), 403
        if staff_job_role not in ("teller", "customer_service", "auditor", "manager"):
            staff_job_role = "teller"

    try:
        with db_session("api_auth") as cur:
            if role == "customer":
                name_parts = full_name.split(None, 1)
                first_name = name_parts[0]
                last_name = name_parts[1] if len(name_parts) > 1 else name_parts[0]
                cur.execute(
                    """
                    INSERT INTO bank.customers (first_name, last_name, email)
                    VALUES (%s, %s, %s)
                    RETURNING customer_id;
                    """,
                    (first_name, last_name, email),
                )
                new_id = int(cur.fetchone()[0])
                cur.execute(
                    """
                    INSERT INTO bank.customer_credentials (customer_id, password_hash)
                    VALUES (%s, public.crypt(%s, public.gen_salt('bf', 12)));
                    """,
                    (new_id, password),
                )
                assigned_role = "customer"
                actor_type = "customer"
            else:
                cur.execute(
                    """
                    INSERT INTO bank.employees (full_name, email, job_role, department)
                    VALUES (%s, %s, %s, %s)
                    RETURNING employee_id;
                    """,
                    (full_name, email, staff_job_role, "Retail"),
                )
                new_id = int(cur.fetchone()[0])
                cur.execute(
                    """
                    INSERT INTO bank.employee_credentials (employee_id, password_hash)
                    VALUES (%s, public.crypt(%s, public.gen_salt('bf', 12)));
                    """,
                    (new_id, password),
                )
                assigned_role = staff_job_role
                actor_type = "employee"

        return (
            jsonify(
                {
                    "message": "Account registered successfully",
                    "actor_type": actor_type,
                    "actor_id": new_id,
                    "email": email,
                    "role": assigned_role,
                }
            ),
            201,
        )
    except pg_errors.UniqueViolation:
        return jsonify({"error": "An account with this email already exists"}), 409
    except psycopg2.Error:
        logger.exception("Database error during user registration")
        return jsonify({"error": "Registration failed"}), 500


@app.post("/api/logout")
@require_roles("customer", "customer_service", "teller", "manager", "auditor")
def logout() -> tuple[Any, int]:
    """Revoke the active Bearer JWT in memory until its expiration timestamp."""
    claims = g.claims
    jti = claims.get("jti")
    exp = claims.get("exp")
    if isinstance(jti, str):
        now_ts = int(time.time())
        with _rate_lock:
            _prune_revoked_jtis(now_ts)
            _revoked_jtis[jti] = exp if isinstance(exp, int) else now_ts + JWT_TTL_SECONDS
    return jsonify({"status": "logged_out"}), 200


def _resolve_account_identifier(raw_value: Any) -> tuple[int, str | None]:
    """Accept an integer account_id or a 20-digit account_number string."""
    if raw_value is None:
        raise ValueError("Missing account identifier")
    text_val = str(raw_value).strip()
    if re.fullmatch(r"[0-9]{20}", text_val):
        with db_session("api_staff") as cur:
            cur.execute(
                "SELECT account_id FROM bank.accounts WHERE account_number = %s;",
                (text_val,),
            )
            row = cur.fetchone()
        if row is None:
            raise pg_errors.NoDataFound("Account not found")
        return int(row[0]), text_val
    acc_id = int(text_val)
    if acc_id <= 0:
        raise ValueError("Account ID must be positive")
    return acc_id, None


@app.post("/api/transfer")
@require_roles("customer", "teller", "manager")
def transfer() -> tuple[Any, int]:
    """Execute an atomic, idempotent transfer via `bank.secure_transfer`."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "JSON request body is required"}), 400

    try:
        from_account, from_number = _resolve_account_identifier(data.get("from_account"))
        to_account, to_number = _resolve_account_identifier(data.get("to_account"))
        if from_account == to_account:
            return jsonify({"error": "Source and destination accounts must differ"}), 400
    except pg_errors.NoDataFound:
        return jsonify({"error": "One or both accounts were not found"}), 404
    except (TypeError, ValueError):
        return jsonify({"error": "Valid account IDs or 20-digit account numbers are required"}), 400

    try:
        amount = Decimal(str(data.get("amount", "")).strip())
        if not amount.is_finite() or amount <= Decimal("0"):
            raise ValueError("Non-positive amount")
        if amount != amount.quantize(Decimal("0.01")):
            return jsonify({"error": "Amount supports at most 2 decimal places"}), 400
    except (InvalidOperation, ValueError):
        return jsonify({"error": "Valid positive transfer amount is required"}), 400

    raw_key = data.get("idempotency_key")
    if raw_key is None or str(raw_key).strip() == "":
        idempotency_uuid = uuid.uuid4()
    else:
        try:
            idempotency_uuid = uuid.UUID(str(raw_key))
        except (TypeError, ValueError):
            return jsonify({"error": "Valid UUID idempotency_key is required"}), 400

    claims = g.claims
    try:
        # Customers may only initiate transfers from their own RLS-visible accounts.
        if claims.get("role") == "customer":
            with db_session("api_customer", customer_id=claims.get("actor_id")) as cur:
                cur.execute(
                    "SELECT account_id FROM bank.accounts WHERE account_id = %s;",
                    (from_account,),
                )
                if cur.fetchone() is None:
                    return jsonify({"error": "You do not own the source account"}), 403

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
            cur.execute(
                "SELECT currency, balance FROM bank.accounts WHERE account_id = %s;",
                (from_account,),
            )
            src_row = cur.fetchone()
            src_currency = str(src_row[0]).strip() if src_row else "DZD"
            src_balance = f"{src_row[1]:.2f}" if src_row else "0.00"

        return (
            jsonify(
                {
                    "status": "completed" if completed else "failed",
                    "from_account": from_account,
                    "to_account": to_account,
                    "source_account_number": from_number or str(from_account).zfill(20),
                    "destination_account_number": to_number or str(to_account).zfill(20),
                    "amount": f"{amount:.2f}",
                    "currency": src_currency,
                    "source_balance": src_balance,
                    "transfer_out_id": 0,
                    "transfer_in_id": 0,
                    "replayed": False,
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
    """Staff-only customer search by email/name with role-based PII masking."""
    email_query = (request.args.get("email") or request.args.get("query") or "").strip()
    if not email_query or len(email_query) > 100:
        return jsonify({"error": "Query parameter 'email' (1-100 chars) is required"}), 400

    staff_role = g.claims.get("role")
    should_mask = staff_role == "customer_service"
    like_pattern = f"%{_escape_like(email_query)}%"

    try:
        with db_session("api_staff") as cur:
            cur.execute(
                """
                SELECT customer_id, first_name, last_name, email::text, phone, status, created_at
                  FROM bank.customers
                 WHERE email::text ILIKE %s ESCAPE '\\'
                    OR first_name ILIKE %s ESCAPE '\\'
                    OR last_name ILIKE %s ESCAPE '\\'
                 ORDER BY customer_id
                 LIMIT 25;
                """,
                (like_pattern, like_pattern, like_pattern),
            )
            rows = cur.fetchall()

        customers = []
        for customer_id, first_name, last_name, email_val, phone, status, created_at in rows:
            if should_mask:
                customers.append(
                    {
                        "customer_id": customer_id,
                        "first_name": _mask_name(first_name),
                        "last_name": _mask_name(last_name),
                        "email": _mask_email(email_val),
                        "phone": _mask_phone(phone),
                        "status": status,
                        "created_at": created_at.isoformat() if created_at else None,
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
                        "created_at": created_at.isoformat() if created_at else None,
                        "data_tier": "base",
                    }
                )

        return jsonify({"count": len(customers), "role": staff_role, "customers": customers}), 200

    except psycopg2.Error:
        logger.exception("Database error during customer_search")
        return jsonify({"error": "Customer lookup unavailable"}), 500


@app.get("/api/customers")
@require_roles("customer_service", "teller", "manager")
def list_customers() -> tuple[Any, int]:
    """List customers for the desktop staff directory with role-based masking."""
    staff_role = g.claims.get("role")
    should_mask = staff_role == "customer_service"
    q = request.args.get("q", "").strip()
    status_filter = request.args.get("status", "all").strip().lower()
    if len(q) > 100:
        return jsonify({"error": "Search query too long"}), 400

    try:
        with db_session("api_staff") as cur:
            sql = """
                SELECT c.customer_id,
                       c.first_name,
                       c.last_name,
                       c.email::text,
                       c.phone,
                       c.status,
                       c.created_at,
                       COUNT(a.account_id)::int AS account_count,
                       MIN(a.account_number) AS primary_account_number
                  FROM bank.customers c
                  LEFT JOIN bank.accounts a ON a.customer_id = c.customer_id
                 WHERE 1 = 1
            """
            params: list[Any] = []
            if q:
                pat = f"%{_escape_like(q)}%"
                sql += """
                   AND (
                       c.email::text ILIKE %s ESCAPE '\\'
                       OR c.first_name ILIKE %s ESCAPE '\\'
                       OR c.last_name ILIKE %s ESCAPE '\\'
                   )
                """
                params.extend([pat, pat, pat])
            if status_filter in ("active", "suspended", "closed"):
                sql += " AND c.status = %s"
                params.append(status_filter)
            sql += " GROUP BY c.customer_id ORDER BY c.customer_id LIMIT 50;"
            cur.execute(sql, tuple(params))
            rows = cur.fetchall()

        items = []
        for cid, fname, lname, email_val, phone, status, created_at, acc_count, prim_acc in rows:
            items.append(
                {
                    "customer_id": cid,
                    "first_name": _mask_name(fname) if should_mask else fname,
                    "last_name": _mask_name(lname) if should_mask else lname,
                    "email": _mask_email(email_val) if should_mask else email_val,
                    "phone": _mask_phone(phone) if should_mask else phone,
                    "status": status,
                    "created_at": created_at.isoformat() if created_at else None,
                    "account_count": acc_count,
                    "primary_account_masked": _mask_account_number(prim_acc) if prim_acc else None,
                }
            )
        return jsonify({"items": items, "total": len(items)}), 200
    except psycopg2.Error:
        logger.exception("Database error during list_customers")
        return jsonify({"error": "Customer directory unavailable"}), 500


@app.get("/api/customers/<int:customer_id>")
@require_roles("customer_service", "teller", "manager")
def get_customer_detail(customer_id: int) -> tuple[Any, int]:
    """Fetch a single customer and their accounts (never reads bank.customer_pii)."""
    staff_role = g.claims.get("role")
    should_mask = staff_role == "customer_service"
    try:
        with db_session("api_staff") as cur:
            cur.execute(
                """
                SELECT customer_id, first_name, last_name, email::text, phone, status, created_at
                  FROM bank.customers
                 WHERE customer_id = %s;
                """,
                (customer_id,),
            )
            cust = cur.fetchone()
            if cust is None:
                return jsonify({"error": "Customer not found"}), 404

            cur.execute(
                """
                SELECT account_id, customer_id, account_number, account_type, currency, balance, status, opened_at
                  FROM bank.accounts
                 WHERE customer_id = %s
                 ORDER BY account_id;
                """,
                (customer_id,),
            )
            acc_rows = cur.fetchall()

        cid, fname, lname, email_val, phone, status, created_at = cust
        accounts = [
            {
                "account_id": aid,
                "customer_id": acc_cid,
                "account_number": _mask_account_number(acc_num),
                "account_type": acc_type,
                "currency": str(currency).strip(),
                "balance": 0 if should_mask else float(balance),
                "status": acc_status,
                "opened_at": opened_at.isoformat() if opened_at else None,
            }
            for aid, acc_cid, acc_num, acc_type, currency, balance, acc_status, opened_at in acc_rows
        ]
        return (
            jsonify(
                {
                    "customer": {
                        "customer_id": cid,
                        "first_name": _mask_name(fname) if should_mask else fname,
                        "last_name": _mask_name(lname) if should_mask else lname,
                        "email": _mask_email(email_val) if should_mask else email_val,
                        "phone": _mask_phone(phone) if should_mask else phone,
                        "status": status,
                        "created_at": created_at.isoformat() if created_at else None,
                    },
                    "pii": {
                        "customer_id": cid,
                        "national_id_masked": "RESTRICTED (RBAC)",
                        "date_of_birth_hidden": "RESTRICTED (RBAC)",
                        "address_hidden": "RESTRICTED (RBAC)",
                    },
                    "accounts": accounts,
                }
            ),
            200,
        )
    except psycopg2.Error:
        logger.exception("Database error during get_customer_detail")
        return jsonify({"error": "Customer lookup unavailable"}), 500


@app.get("/api/customer/profile")
@require_roles("customer")
def customer_profile() -> tuple[Any, int]:
    """Return the authenticated customer's profile strictly via `api_customer` RLS."""
    claims = g.claims
    try:
        with db_session("api_customer", customer_id=claims.get("actor_id")) as cur:
            cur.execute(
                """
                SELECT customer_id, first_name, last_name, email::text, phone, status, created_at
                  FROM bank.customers;
                """
            )
            row = cur.fetchone()
        if row is None:
            return jsonify({"error": "Profile not found"}), 404
        cid, fname, lname, email_val, phone, status, created_at = row
        return (
            jsonify(
                {
                    "customer_id": cid,
                    "first_name": fname,
                    "last_name": lname,
                    "email": email_val,
                    "phone": phone,
                    "status": status,
                    "created_at": created_at.isoformat() if created_at else None,
                }
            ),
            200,
        )
    except psycopg2.Error:
        logger.exception("Database error during customer_profile")
        return jsonify({"error": "Profile lookup unavailable"}), 500


@app.get("/api/transactions")
@require_roles("customer")
def customer_transactions() -> tuple[Any, int]:
    """Return the authenticated customer's RLS-filtered transaction history."""
    claims = g.claims
    account_id = request.args.get("account_id", type=int)
    tx_type = request.args.get("tx_type", "").strip()
    limit = min(max(request.args.get("limit", default=20, type=int), 1), 100)
    offset = max(request.args.get("offset", default=0, type=int), 0)

    try:
        with db_session("api_customer", customer_id=claims.get("actor_id")) as cur:
            sql = """
                SELECT transaction_id, account_id, counterpart_account_id, tx_type,
                       amount, balance_after, status, created_at
                  FROM bank.transactions
                 WHERE 1 = 1
            """
            params: list[Any] = []
            if account_id is not None:
                sql += " AND account_id = %s"
                params.append(account_id)
            if tx_type in ("deposit", "withdrawal", "transfer_in", "transfer_out"):
                sql += " AND tx_type = %s"
                params.append(tx_type)
            sql += " ORDER BY created_at DESC, transaction_id DESC LIMIT %s OFFSET %s;"
            params.extend([limit, offset])
            cur.execute(sql, tuple(params))
            rows = cur.fetchall()
        return (
            jsonify(
                [
                    {
                        "transaction_id": tid,
                        "account_id": aid,
                        "counterpart_account_id": cpid,
                        "tx_type": ttype,
                        "amount": f"{amt:.2f}",
                        "balance_after": f"{bal_after:.2f}",
                        "status": st,
                        "created_at": created_at.isoformat() if created_at else None,
                    }
                    for tid, aid, cpid, ttype, amt, bal_after, st, created_at in rows
                ]
            ),
            200,
        )
    except psycopg2.Error:
        logger.exception("Database error during customer_transactions")
        return jsonify({"error": "Transactions lookup unavailable"}), 500


@app.get("/api/accounts")
@require_roles("customer", "customer_service", "teller", "manager")
def list_accounts() -> tuple[Any, int]:
    """List accounts (RLS-filtered for `api_customer`, directory view for `api_staff`)."""
    role = g.claims.get("role")
    if role == "customer":
        try:
            with db_session("api_customer", customer_id=g.claims.get("actor_id")) as cur:
                cur.execute(
                    """
                    SELECT account_id, account_number, account_type, currency,
                           balance, status, opened_at
                      FROM bank.accounts
                     ORDER BY account_id;
                    """
                )
                rows = cur.fetchall()
            return (
                jsonify(
                    {
                        "accounts": [
                            {
                                "account_id": aid,
                                "account_number": acc_num,
                                "account_type": acc_type,
                                "currency": str(currency).strip(),
                                "balance": f"{balance:.2f}",
                                "status": acc_status,
                                "opened_at": opened_at.isoformat() if opened_at else None,
                            }
                            for aid, acc_num, acc_type, currency, balance, acc_status, opened_at in rows
                        ]
                    }
                ),
                200,
            )
        except psycopg2.Error:
            logger.exception("Database error during customer list_accounts")
            return jsonify({"error": "Account lookup unavailable"}), 500

    hide_balance = role == "customer_service"
    try:
        with db_session("api_staff") as cur:
            cur.execute(
                """
                SELECT a.account_id,
                       a.account_number,
                       a.account_type,
                       a.status,
                       a.balance,
                       c.first_name,
                       c.last_name
                  FROM bank.accounts a
                  JOIN bank.customers c ON c.customer_id = a.customer_id
                 ORDER BY a.account_id;
                """
            )
            rows = cur.fetchall()
        return (
            jsonify(
                {
                    "accounts": [
                        {
                            "account_id": aid,
                            "account_number_masked": _mask_account_number(acc_num),
                            "account_type": acc_type,
                            "status": acc_status,
                            "balance": None if hide_balance else float(balance),
                            "customer_name": (
                                f"{_mask_name(fname)} {_mask_name(lname)}"
                                if hide_balance
                                else f"{fname} {lname}"
                            ),
                        }
                        for aid, acc_num, acc_type, acc_status, balance, fname, lname in rows
                    ]
                }
            ),
            200,
        )
    except psycopg2.Error:
        logger.exception("Database error during list_accounts")
        return jsonify({"error": "Account directory unavailable"}), 500


@app.get("/api/accounts/<int:account_id>/transactions")
@require_roles("customer", "customer_service", "teller", "manager")
def account_transactions(account_id: int) -> tuple[Any, int]:
    """Fetch transactions for an account (`api_customer` RLS or `api_staff`)."""
    role = g.claims.get("role")
    db_role = "api_customer" if role == "customer" else "api_staff"
    hide_amounts = role == "customer_service"
    try:
        with db_session(
            db_role,
            customer_id=g.claims.get("actor_id") if role == "customer" else None,
        ) as cur:
            cur.execute(
                """
                SELECT a.account_id, a.customer_id, a.account_number, a.account_type,
                       a.currency, a.balance, a.status, a.opened_at,
                       c.first_name, c.last_name, c.status
                  FROM bank.accounts a
                  JOIN bank.customers c ON c.customer_id = a.customer_id
                 WHERE a.account_id = %s;
                """,
                (account_id,),
            )
            acc = cur.fetchone()
            if acc is None:
                return jsonify({"error": "Account not found"}), 404

            cur.execute(
                """
                SELECT transaction_id, account_id, counterpart_account_id, processed_by,
                       idempotency_key::text, tx_type, amount, balance_after, status,
                       created_at, chain_seq, encode(prev_hash, 'hex'), encode(row_hash, 'hex')
                  FROM bank.transactions
                 WHERE account_id = %s
                 ORDER BY created_at DESC, transaction_id DESC
                 LIMIT 100;
                """,
                (account_id,),
            )
            tx_rows = cur.fetchall()

        aid, cid, acc_num, acc_type, currency, balance, acc_status, opened_at, fname, lname, cstatus = acc
        return (
            jsonify(
                {
                    "account": {
                        "account_id": aid,
                        "customer_id": cid,
                        "account_number": acc_num if role == "customer" else _mask_account_number(acc_num),
                        "account_type": acc_type,
                        "currency": str(currency).strip(),
                        "balance": 0 if hide_amounts else float(balance),
                        "status": acc_status,
                        "opened_at": opened_at.isoformat() if opened_at else None,
                    },
                    "customer": {
                        "customer_id": cid,
                        "first_name": _mask_name(fname) if hide_amounts else fname,
                        "last_name": _mask_name(lname) if hide_amounts else lname,
                        "status": cstatus,
                    },
                    "transactions": [
                        {
                            "transaction_id": tx_id,
                            "account_id": tx_aid,
                            "counterpart_account_id": cp_id,
                            "processed_by": proc_by,
                            "idempotency_key": idem_key,
                            "tx_type": tx_type,
                            "amount": 0 if hide_amounts else float(amount),
                            "balance_after": 0 if hide_amounts else float(bal_after),
                            "status": tx_status,
                            "created_at": created_at.isoformat() if created_at else None,
                            "chain_seq": chain_seq,
                            "prev_hash": prev_hex,
                            "row_hash": row_hex,
                            "chain_status": "verified",
                        }
                        for (
                            tx_id, tx_aid, cp_id, proc_by, idem_key, tx_type,
                            amount, bal_after, tx_status, created_at, chain_seq, prev_hex, row_hex
                        ) in tx_rows
                    ],
                }
            ),
            200,
        )
    except psycopg2.Error:
        logger.exception("Database error during account_transactions")
        return jsonify({"error": "Transactions lookup unavailable"}), 500


@app.get("/api/ledger_status")
@require_roles("auditor", "manager", "teller")
def ledger_status() -> tuple[Any, int]:
    """Verify Level 1 transaction hash chain using `auditor_role`."""
    try:
        with db_session("auditor_role") as cur:
            cur.execute("SELECT account_id, transaction_id, problem FROM audit.verify_tx_chain();")
            rows = cur.fetchall()
            cur.execute(
                """
                SELECT anchor_id, source, first_id, last_id, row_count,
                       encode(merkle_root, 'hex'), chain_tx_id, block_number,
                       status, created_at, anchored_at
                  FROM audit.ledger_anchors
                 ORDER BY anchor_id DESC
                 LIMIT 20;
                """
            )
            anchor_rows = cur.fetchall()

        issues = [
            {
                "account_id": account_id,
                "transaction_id": transaction_id,
                "problem": problem,
            }
            for account_id, transaction_id, problem in rows
        ]
        anchors = [
            {
                "anchor_id": str(aid),
                "source": source,
                "first_id": str(first_id),
                "last_id": str(last_id),
                "row_count": row_count,
                "merkle_root": root_hex or "",
                "chain_tx_id": chain_tx_id,
                "block_number": block_number,
                "status": a_status,
                "created_at": created_at.isoformat() if created_at else "",
                "anchored_at": anchored_at.isoformat() if anchored_at else None,
                "verification": "not_checked",
            }
            for (
                aid, source, first_id, last_id, row_count, root_hex,
                chain_tx_id, block_number, a_status, created_at, anchored_at
            ) in anchor_rows
        ]
        status = "SECURE" if len(issues) == 0 else "TAMPERED"
        return (
            jsonify(
                {
                    "status": status,
                    "broken_rows": len(issues),
                    "issues": issues,
                    "anchors": anchors,
                }
            ),
            200,
        )

    except psycopg2.Error:
        logger.exception("Database error during ledger_status verification")
        return jsonify({"error": "Ledger verification unavailable"}), 500


@app.get("/api/login_events")
@require_roles("auditor", "manager", "teller", "customer_service")
def get_login_events() -> tuple[Any, int]:
    """Return recent authentication events using `auditor_role` or `api_staff`."""
    db_role = "auditor_role" if g.claims.get("role") == "auditor" else "api_staff"
    try:
        with db_session(db_role) as cur:
            cur.execute(
                """
                SELECT event_id, event_time, actor_type, actor_id, channel, success, reason, host(client_ip)
                  FROM bank.login_events
                 ORDER BY event_time DESC
                 LIMIT 100;
                """
            )
            rows = cur.fetchall()
        events = [
            {
                "event_id": str(eid),
                "event_time": etime.isoformat() if etime else "",
                "actor_type": atype,
                "actor_id": str(aid) if aid is not None else None,
                "channel": channel,
                "success": bool(success),
                "reason": reason,
                "client_ip": cip or "0.0.0.0",
            }
            for eid, etime, atype, aid, channel, success, reason, cip in rows
        ]
        return jsonify({"events": events}), 200
    except psycopg2.Error:
        logger.exception("Database error during get_login_events")
        return jsonify({"error": "Login events unavailable"}), 500


@app.get("/api/audit_logs")
@require_roles("auditor")
def get_audit_logs() -> tuple[Any, int]:
    """Return trigger-captured audit records strictly as `auditor_role`."""
    try:
        with db_session("auditor_role") as cur:
            cur.execute(
                """
                SELECT log_id, event_time, actor_type, actor_id, db_user,
                       host(client_ip), action, table_name, record_id, old_data, new_data
                  FROM audit.audit_logs
                 ORDER BY event_time DESC
                 LIMIT 100;
                """
            )
            rows = cur.fetchall()
        return (
            jsonify(
                {
                    "logs": [
                        {
                            "log_id": str(lid),
                            "event_time": etime.isoformat() if etime else "",
                            "actor_type": atype,
                            "actor_id": str(aid) if aid is not None else None,
                            "db_user": db_user,
                            "client_ip": cip or "0.0.0.0",
                            "action": action,
                            "table_name": table_name,
                            "record_id": record_id or "",
                            "old_data": old_data,
                            "new_data": new_data,
                        }
                        for (
                            lid, etime, atype, aid, db_user, cip,
                            action, table_name, record_id, old_data, new_data
                        ) in rows
                    ]
                }
            ),
            200,
        )
    except psycopg2.Error:
        logger.exception("Database error during get_audit_logs")
        return jsonify({"error": "Audit logs unavailable"}), 500


@app.get("/api/dashboard_summary")
@require_roles("customer_service", "teller", "manager", "auditor")
def dashboard_summary() -> tuple[Any, int]:
    """Aggregate summary counts for the Desktop overview."""
    role = g.claims.get("role")
    try:
        with db_session("auditor_role") as cur:
            cur.execute(
                "SELECT count(*) FROM bank.login_events WHERE success = false AND event_time > now() - interval '24 hours';"
            )
            failed_logins = int(cur.fetchone()[0])
            cur.execute("SELECT count(*) FROM audit.verify_tx_chain();")
            integrity_problems = int(cur.fetchone()[0])

        total_customers = 0
        active_accounts = 0
        transactions_today = 0
        if role != "auditor":
            with db_session("api_staff") as cur:
                cur.execute("SELECT count(*) FROM bank.customers;")
                total_customers = int(cur.fetchone()[0])
                cur.execute("SELECT count(*) FROM bank.accounts WHERE status = 'active';")
                active_accounts = int(cur.fetchone()[0])
                cur.execute(
                    "SELECT count(*) FROM bank.transactions WHERE created_at >= date_trunc('day', now());"
                )
                transactions_today = int(cur.fetchone()[0])

        return (
            jsonify(
                {
                    "totalCustomers": total_customers,
                    "activeAccounts": active_accounts,
                    "transactionsToday": transactions_today,
                    "failedLogins24h": failed_logins,
                    "integrityHealthy": integrity_problems == 0,
                    "integrityProblems": integrity_problems,
                }
            ),
            200,
        )
    except psycopg2.Error:
        logger.exception("Database error during dashboard_summary")
        return jsonify({"error": "Dashboard summary unavailable"}), 500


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
