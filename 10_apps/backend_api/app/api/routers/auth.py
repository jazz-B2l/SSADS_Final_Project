"""Authentication, self-registration, and token lifecycle endpoints."""

from fastapi import APIRouter, Depends, HTTPException, Request

from app.api.deps import bearer_token, client_ip, employee_identity, request_id
from app.core.config import get_settings
from app.core.jwt import (
    TokenRejected,
    decode_token,
    issue_access_token,
    issue_challenge_token,
    issue_refresh_token,
    revoke_jti,
)
from app.schemas.auth import (
    CustomerLogin,
    EmployeeLogin,
    EmployeeLoginChallengeOut,
    EmployeeLoginChallengeRequest,
    EmployeeMfaVerifyRequest,
    ReauthRequest,
    RefreshRequest,
    RegisterOut,
    RegisterRequest,
)
from app.schemas.common import IdentityResponse, TokenResponse
from app.services import auth_service

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


def _issue_token_pair(identity: auth_service.Identity, *, include_profile: bool = False) -> TokenResponse:
    settings = get_settings()
    payload = {
        "access_token": issue_access_token(
            actor_type=identity.actor_type,
            actor_id=identity.actor_id,
            job_role=identity.job_role,
        ),
        "refresh_token": issue_refresh_token(
            actor_type=identity.actor_type,
            actor_id=identity.actor_id,
        ),
        "token_type": "bearer",
        "expires_in": settings.access_token_minutes * 60,
        "actor_type": identity.actor_type,
        "actor_id": identity.actor_id,
        "job_role": identity.job_role,
    }
    if include_profile:
        payload["full_name"] = identity.full_name
        payload["email"] = identity.email
        payload["department"] = identity.department
    return TokenResponse(**payload)


@router.post("/customer/login", response_model=TokenResponse)
async def customer_login(payload: CustomerLogin, request: Request) -> TokenResponse:
    identity = await auth_service.login_customer(
        email=str(payload.email),
        password=payload.password,
        totp_code=payload.totp_code,
        client_ip=client_ip(request),
        request_id=request_id(request),
    )
    return _issue_token_pair(identity)


@router.post("/employee/login", response_model=TokenResponse)
async def employee_login(payload: EmployeeLogin, request: Request) -> TokenResponse:
    identity = await auth_service.login_employee(
        email=str(payload.email),
        password=payload.password,
        totp_code=payload.totp_code,
        client_ip=client_ip(request),
        request_id=request_id(request),
    )
    return _issue_token_pair(identity, include_profile=True)


@router.post("/employee/login-challenge", response_model=EmployeeLoginChallengeOut)
async def employee_login_challenge(
    payload: EmployeeLoginChallengeRequest,
    request: Request,
) -> EmployeeLoginChallengeOut:
    """Step 1 of desktop 2FA: validate password and issue a short-lived single-use MFA challenge."""
    identity = await auth_service.verify_employee_password_challenge(
        email=str(payload.email),
        password=payload.password,
        client_ip=client_ip(request),
        request_id=request_id(request),
    )
    challenge_token, expires_at = issue_challenge_token(
        employee_id=identity.actor_id,
        job_role=identity.job_role or "",
    )
    return EmployeeLoginChallengeOut(
        challenge_token=challenge_token,
        requires_mfa=True,
        expires_at=expires_at,
    )


@router.post("/employee/verify-mfa", response_model=TokenResponse)
async def employee_verify_mfa(
    payload: EmployeeMfaVerifyRequest,
    request: Request,
) -> TokenResponse:
    """Step 2 of desktop 2FA: verify 6-digit TOTP against bank.employee_credentials."""
    identity = await auth_service.complete_employee_mfa_challenge(
        challenge_token=payload.challenge_token,
        totp_code=payload.totp_code,
        client_ip=client_ip(request),
        request_id=request_id(request),
    )
    return _issue_token_pair(identity, include_profile=True)


@router.post("/register", response_model=RegisterOut, status_code=201)
async def register(payload: RegisterRequest, request: Request) -> RegisterOut:
    result = await auth_service.register_user(
        email=str(payload.email),
        password=payload.password,
        full_name=payload.full_name,
        role=payload.role,
        job_role=payload.job_role,
        department=payload.department,
        client_ip=client_ip(request),
        request_id=request_id(request),
    )
    return RegisterOut(**result)


@router.post("/reauth")
async def reauth(
    payload: ReauthRequest,
    request: Request,
    employee: tuple[int, str] = Depends(employee_identity),
) -> dict[str, bool]:
    employee_id, _job_role = employee
    await auth_service.reauth_employee(
        employee_id=employee_id,
        password=payload.password,
        client_ip=client_ip(request),
        request_id=request_id(request),
    )
    return {"ok": True}


@router.post("/refresh", response_model=TokenResponse)
async def refresh_token(payload: RefreshRequest, request: Request) -> TokenResponse:
    identity = await auth_service.identity_from_refresh_token(
        payload.refresh_token,
        client_ip=client_ip(request),
        request_id=request_id(request),
    )
    try:
        claims = decode_token(payload.refresh_token, expected_use="refresh")
        revoke_jti(claims.get("jti"), claims.get("exp"))
    except TokenRejected:
        pass
    return _issue_token_pair(identity)


@router.post("/logout")
async def logout(
    body: RefreshRequest | None = None,
    token: str = Depends(bearer_token),
) -> dict[str, str]:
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
