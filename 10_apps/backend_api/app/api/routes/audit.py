"""Auditor-only monitoring and cryptographic ledger verification endpoints."""

from typing import Literal

from fastapi import APIRouter, Depends, Query

from app.api.deps import EmployeeCall, auditor_call
from app.schemas.staff import (
    AccessEventOut,
    AuditLogOut,
    AuditSummaryOut,
    ChainStatusOut,
    LoginEventOut,
    RootCheckOut,
    RootCheckRequest,
)
from app.services import audit_service

router = APIRouter(prefix="/api/v1/audit", tags=["audit"])


@router.get("/summary", response_model=AuditSummaryOut)
async def get_summary(call: EmployeeCall = Depends(auditor_call)) -> AuditSummaryOut:
    """Return 24-hour login, audit, and access event counts."""
    return await audit_service.summary(call.conn)


@router.get("/login-events", response_model=list[LoginEventOut])
async def list_login_events(
    success: bool | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0, le=10000),
    call: EmployeeCall = Depends(auditor_call),
) -> list[LoginEventOut]:
    """List authentication attempts recorded in bank.login_events."""
    return await audit_service.login_events(
        call.conn,
        success=success,
        limit=limit,
        offset=offset,
    )


@router.get("/logs", response_model=list[AuditLogOut])
async def list_audit_logs(
    table_name: str | None = Query(default=None),
    action: Literal["INSERT", "UPDATE", "DELETE"] | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0, le=10000),
    call: EmployeeCall = Depends(auditor_call),
) -> list[AuditLogOut]:
    """List immutable trigger-captured change records from audit.audit_logs."""
    return await audit_service.logs(
        call.conn,
        table_name=table_name,
        action=action,
        limit=limit,
        offset=offset,
    )


@router.get("/access-events", response_model=list[AccessEventOut])
async def list_access_events(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0, le=10000),
    call: EmployeeCall = Depends(auditor_call),
) -> list[AccessEventOut]:
    """List sensitive read/verification access events from audit.access_events."""
    return await audit_service.access_events(call.conn, limit=limit, offset=offset)


@router.post("/verify-chain", response_model=ChainStatusOut)
async def verify_chain(call: EmployeeCall = Depends(auditor_call)) -> ChainStatusOut:
    """Verify Level 1 per-account SHA-256 transaction hash chains and log the check."""
    return await audit_service.verify_chain(call.conn)


@router.post("/verify-root", response_model=RootCheckOut)
async def verify_root(
    body: RootCheckRequest,
    call: EmployeeCall = Depends(auditor_call),
) -> RootCheckOut:
    """Verify a Level 2 Merkle root commitment against an expected hex digest."""
    return await audit_service.verify_root(
        call.conn,
        source=body.source,
        first_id=body.first_id,
        last_id=body.last_id,
        expected_hex=body.expected_root_hex,
    )
