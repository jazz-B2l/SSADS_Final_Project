from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncConnection

from app.core.exceptions import InvalidRequest
from app.repositories import audit_repo
from app.repositories.audit_repo import AUDIT_TABLES
from app.schemas.staff import (
    AccessEventOut,
    AuditLogOut,
    AuditSummaryOut,
    ChainBreakOut,
    ChainStatusOut,
    LedgerAnchorOut,
    LoginEventOut,
    RootCheckOut,
)
from app.services.db_errors import raise_mapped


def _ip(value) -> str | None:
    return None if value is None else str(value)


def _hex(value) -> str:
    if value is None:
        return ""
    if isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value).hex()
    return str(value)


async def login_events(conn: AsyncConnection, *, success: bool | None, limit: int, offset: int):
    rows = await audit_repo.list_login_events(conn, success=success, limit=limit, offset=offset)
    return [
        LoginEventOut(
            event_id=row["event_id"],
            event_time=row["event_time"],
            actor_type=row["actor_type"],
            actor_id=row["actor_id"],
            channel=row["channel"],
            success=row["success"],
            reason=row["reason"],
            client_ip=_ip(row["client_ip"]),
        )
        for row in rows
    ]


async def logs(conn: AsyncConnection, *, table_name: str | None, action: str | None, limit: int, offset: int):
    if table_name is not None and table_name not in AUDIT_TABLES:
        raise InvalidRequest("The request is not valid.")
    if action is not None and action not in {"INSERT", "UPDATE", "DELETE"}:
        raise InvalidRequest("The request is not valid.")
    rows = await audit_repo.list_audit_logs(
        conn, table_name=table_name, action=action, limit=limit, offset=offset
    )
    return [
        AuditLogOut(
            log_id=row["log_id"],
            event_time=row["event_time"],
            actor_type=row["actor_type"],
            actor_id=row["actor_id"],
            db_user=row["db_user"],
            client_ip=_ip(row.get("client_ip")),
            action=row["action"],
            table_name=row["table_name"],
            record_id=row["record_id"],
            old_data=row.get("old_data"),
            new_data=row.get("new_data"),
        )
        for row in rows
    ]


async def access_events(conn: AsyncConnection, *, limit: int, offset: int):
    rows = await audit_repo.list_access_events(conn, limit=limit, offset=offset)
    return [
        AccessEventOut(
            event_id=row["event_id"],
            event_time=row["event_time"],
            actor_type=row["actor_type"],
            actor_id=row["actor_id"],
            action=row["action"],
            object_type=row["object_type"],
            object_id=row["object_id"],
            request_id=row["request_id"],
        )
        for row in rows
    ]


async def ledger_anchors(conn: AsyncConnection, *, limit: int = 50, offset: int = 0) -> list[LedgerAnchorOut]:
    rows = await audit_repo.list_ledger_anchors(conn, limit=limit, offset=offset)
    return [
        LedgerAnchorOut(
            anchor_id=row["anchor_id"],
            source=row["source"],
            first_id=row["first_id"],
            last_id=row["last_id"],
            row_count=row["row_count"],
            merkle_root=_hex(row["merkle_root"]),
            chain_tx_id=row["chain_tx_id"],
            block_number=row["block_number"],
            status=row["status"],
            created_at=row["created_at"],
            anchored_at=row["anchored_at"],
        )
        for row in rows
    ]


async def summary(conn: AsyncConnection) -> AuditSummaryOut:
    return AuditSummaryOut(**await audit_repo.summary(conn))


async def verify_chain(conn: AsyncConnection) -> ChainStatusOut:
    try:
        rows = await audit_repo.verify_chain(conn)
    except DBAPIError as exc:
        raise_mapped(exc)
    breaks = [
        ChainBreakOut(
            account_id=row["account_id"],
            transaction_id=row["transaction_id"],
            problem=row["problem"],
        )
        for row in rows
    ]
    return ChainStatusOut(intact=not breaks, breaks=breaks)


async def verify_root(conn: AsyncConnection, *, source: str, first_id: int, last_id: int, expected_hex: str) -> RootCheckOut:
    if source not in {"transactions", "audit_logs"}:
        raise InvalidRequest("The request is not valid.")
    if first_id < 1 or last_id < first_id:
        raise InvalidRequest("The request is not valid.")
    if len(expected_hex) < 2 or len(expected_hex) % 2 or any(c not in "0123456789abcdefABCDEF" for c in expected_hex):
        raise InvalidRequest("The request is not valid.")
    try:
        matches = await audit_repo.verify_root(
            conn,
            source=source,
            first_id=first_id,
            last_id=last_id,
            expected_hex=expected_hex,
        )
    except DBAPIError as exc:
        raise_mapped(exc)
    return RootCheckOut(matches=bool(matches))
