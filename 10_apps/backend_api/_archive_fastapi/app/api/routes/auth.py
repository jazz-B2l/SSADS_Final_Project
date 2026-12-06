"""Authentication and token lifecycle endpoints."""

from fastapi import APIRouter, Depends, HTTPException, Request

from app.api.deps import bearer_token, client_ip, request_id
from app.core.config import get_settings
from app.core.jwt import (
    TokenRejected,
    decode_token,
    issue_access_token,
    issue_refresh_token,
    revoke_jti,
)
from app.schemas.auth import CustomerLogin, EmployeeLogin, RefreshRequest
from app.schemas.common import IdentityResponse, TokenResponse
from app.services import auth_service

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


def _issue_token_pair(identity: auth_service.Identity) -> TokenResponse:
    """Issue a signed access/refresh JWT pair for an authenticated identity."""
    settings = get_settings()
    access = issue_access_token(
        actor_type=identity.actor_type,
        actor_id=identity.actor_id,
        job_role=identity.job_role,
    )
    refresh = issue_refresh_token(
        actor_type=identity.actor_type,
        actor_id=identity.actor_id,
    )
    return TokenResponse(
        access_token=access,
        refresh_token=refresh,
        token_type="bearer",
        expires_in=settings.access_token_minutes * 60,
        actor_type=identity.actor_type,
        actor_id=identity.actor_id,
        job_role=identity.job_role,
    )


@router.post("/customer/login", response_model=TokenResponse)
async def customer_login(body: CustomerLogin, request: Request) -> TokenResponse:
    """Authenticate a bank customer and return JWT access/refresh tokens."""
    identity = await auth_service.login_customer(
        email=str(body.email),
        password=body.password,
        totp_code=body.totp_code,
        client_ip=client_ip(request),
        request_id=request_id(request),
    )
    return _issue_token_pair(identity)


@router.post("/employee/login", response_model=TokenResponse)
async def employee_login(body: EmployeeLogin, request: Request) -> TokenResponse:
    """Authenticate a bank employee (TOTP required) and return JWT tokens."""
    identity = await auth_service.login_employee(
        email=str(body.email),
        password=body.password,
        totp_code=body.totp_code,
        client_ip=client_ip(request),
        request_id=request_id(request),
    )
    return _issue_token_pair(identity)


@router.post("/refresh", response_model=TokenResponse)
async def refresh_tokens(body: RefreshRequest, request: Request) -> TokenResponse:
    """Validate a refresh JWT, enforce single-use rotation, and issue new tokens."""
    identity = await auth_service.identity_from_refresh_token(
        body.refresh_token,
        client_ip=client_ip(request),
        request_id=request_id(request),
    )
    try:
        claims = decode_token(body.refresh_token, expected_use="refresh")
        revoke_jti(claims.get("jti"), claims.get("exp"))
    except TokenRejected:
        pass
    return _issue_token_pair(identity)


@router.post("/logout")
async def logout(
    body: RefreshRequest | None = None,
    token: str = Depends(bearer_token),
) -> dict[str, str]:
    """Revoke the caller's access token (and optional refresh token)."""
    try:
        access_claims = decode_token(token, expected_use="access")
    except TokenRejected as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired token.") from exc
    revoke_jti(access_claims.get("jti"), access_claims.get("exp"))
    if body is not None:
        try:
            refresh_claims = decode_token(body.refresh_token, expected_use="refresh")
            revoke_jti(refresh_claims.get("jti"), refresh_claims.get("exp"))
        except TokenRejected:
            pass
    return {"status": "logged_out"}


@router.get("/me", response_model=IdentityResponse)
async def current_identity(
    request: Request,
    token: str = Depends(bearer_token),
) -> IdentityResponse:
    """Resolve and return the current caller's verified identity and status."""
    identity = await auth_service.identity_from_access_token(
        token,
        client_ip=client_ip(request),
        request_id=request_id(request),
    )
    return IdentityResponse(
        actor_type=identity.actor_type,
        actor_id=identity.actor_id,
        job_role=identity.job_role,
        status=identity.status,
    )
