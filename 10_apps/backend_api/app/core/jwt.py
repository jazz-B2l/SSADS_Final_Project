"""Signed JWT access, refresh, and MFA challenge tokens. The algorithm is pinned to HS256."""

from datetime import datetime, timedelta, timezone
from uuid import uuid4

import jwt
from jwt import InvalidTokenError

from app.core.config import get_settings

TOKEN_ERRORS = (InvalidTokenError,)
_revoked_jtis: dict[str, int] = {}


class TokenRejected(Exception):
    """The token is missing, expired, forged, revoked, or the wrong kind."""


def _prune_revoked(now_ts: int) -> None:
    expired = [jti for jti, exp_ts in _revoked_jtis.items() if exp_ts < now_ts]
    for jti in expired:
        _revoked_jtis.pop(jti, None)


def revoke_jti(jti: str | None, exp: int | float | None) -> None:
    """Record a revoked token JTI until its natural expiration timestamp."""
    if not jti:
        return
    now_ts = int(datetime.now(timezone.utc).timestamp())
    _prune_revoked(now_ts)
    exp_ts = int(exp) if isinstance(exp, (int, float)) else now_ts + 3600
    _revoked_jtis[jti] = max(exp_ts, now_ts)


def is_jti_revoked(jti: str | None) -> bool:
    if not jti:
        return False
    now_ts = int(datetime.now(timezone.utc).timestamp())
    _prune_revoked(now_ts)
    return jti in _revoked_jtis


def reset_revoked_tokens() -> None:
    _revoked_jtis.clear()


def _encode(claims: dict, lifetime: timedelta) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        **claims,
        "iss": settings.jwt_issuer,
        "aud": settings.jwt_audience,
        "iat": now,
        "nbf": now,
        "exp": now + lifetime,
        "jti": str(uuid4()),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm="HS256")


def issue_access_token(*, actor_type: str, actor_id: int, job_role: str | None) -> str:
    settings = get_settings()
    claims = {
        "sub": str(actor_id),
        "actor_type": actor_type,
        "token_use": "access",
    }
    if job_role:
        claims["job_role"] = job_role
    return _encode(claims, timedelta(minutes=settings.access_token_minutes))


def issue_refresh_token(*, actor_type: str, actor_id: int) -> str:
    settings = get_settings()
    return _encode(
        {"sub": str(actor_id), "actor_type": actor_type, "token_use": "refresh"},
        timedelta(hours=settings.refresh_token_hours),
    )


def issue_challenge_token(*, employee_id: int, job_role: str) -> tuple[str, datetime]:
    lifetime = timedelta(minutes=5)
    expires_at = datetime.now(timezone.utc) + lifetime
    token = _encode(
        {
            "sub": str(employee_id),
            "actor_type": "employee",
            "job_role": job_role,
            "token_use": "mfa_challenge",
        },
        lifetime,
    )
    return token, expires_at


def decode_token(token: str, *, expected_use: str) -> dict:
    settings = get_settings()
    try:
        payload = jwt.decode(
            token,
            settings.jwt_secret,
            algorithms=["HS256"],
            audience=settings.jwt_audience,
            issuer=settings.jwt_issuer,
            options={
                "require": [
                    "exp",
                    "iat",
                    "nbf",
                    "sub",
                    "actor_type",
                    "token_use",
                    "iss",
                    "aud",
                    "jti",
                ]
            },
        )
    except TOKEN_ERRORS as exc:
        raise TokenRejected() from exc
    if is_jti_revoked(payload.get("jti")):
        raise TokenRejected()
    if payload.get("token_use") != expected_use:
        raise TokenRejected()
    if payload.get("actor_type") not in {"customer", "employee"}:
        raise TokenRejected()
    try:
        actor_id = int(payload["sub"])
    except (TypeError, ValueError) as exc:
        raise TokenRejected() from exc
    if actor_id < 1:
        raise TokenRejected()
    payload["sub"] = str(actor_id)
    return payload
