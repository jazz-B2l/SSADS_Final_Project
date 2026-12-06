from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.tables import access_events, audit_logs, ledger_anchors, login_events

AUDIT_TABLES = {
    "employees",
    "customers",
    "customer_pii",
    "customer_credentials",
    "employee_credentials",
    "accounts",
    "transactions",
    "ledger_anchors",
}


async def list_login_events(conn: AsyncConnection, *, success: bool | None, limit: int, offset: int):
    stmt = select(
        login_events.c.event_id,
        login_events.c.event_time,
        login_events.c.actor_type,
        login_events.c.actor_id,
        login_events.c.channel,
        login_events.c.success,
        login_events.c.reason,
        login_events.c.client_ip,
    ).order_by(login_events.c.event_time.desc())
    if success is not None:
        stmt = stmt.where(login_events.c.success == success)
    result = await conn.execute(stmt.limit(limit).offset(offset))
    return result.mappings().all()


async def list_audit_logs(conn: AsyncConnection, *, table_name: str | None, action: str | None, limit: int, offset: int):
    stmt = select(
        audit_logs.c.log_id,
        audit_logs.c.event_time,
        audit_logs.c.actor_type,
        audit_logs.c.actor_id,
        audit_logs.c.db_user,
        audit_logs.c.client_ip,
        audit_logs.c.action,
        audit_logs.c.table_name,
        audit_logs.c.record_id,
        audit_logs.c.old_data,
        audit_logs.c.new_data,
    ).order_by(audit_logs.c.event_time.desc())
    if table_name is not None:
        stmt = stmt.where(audit_logs.c.table_name == table_name)
    if action is not None:
        stmt = stmt.where(audit_logs.c.action == action)
    result = await conn.execute(stmt.limit(limit).offset(offset))
    return result.mappings().all()


async def list_access_events(conn: AsyncConnection, *, limit: int, offset: int):
    stmt = (
        select(
            access_events.c.event_id,
            access_events.c.event_time,
            access_events.c.actor_type,
            access_events.c.actor_id,
            access_events.c.action,
            access_events.c.object_type,
            access_events.c.object_id,
            access_events.c.request_id,
        )
        .order_by(access_events.c.event_time.desc())
        .limit(limit)
        .offset(offset)
    )
    result = await conn.execute(stmt)
    return result.mappings().all()


async def list_ledger_anchors(conn: AsyncConnection, *, limit: int = 50, offset: int = 0):
    stmt = (
        select(
            ledger_anchors.c.anchor_id,
            ledger_anchors.c.source,
            ledger_anchors.c.first_id,
            ledger_anchors.c.last_id,
            ledger_anchors.c.row_count,
            ledger_anchors.c.merkle_root,
            ledger_anchors.c.chain_tx_id,
            ledger_anchors.c.block_number,
            ledger_anchors.c.status,
            ledger_anchors.c.created_at,
            ledger_anchors.c.anchored_at,
        )
        .order_by(ledger_anchors.c.anchor_id.desc())
        .limit(limit)
        .offset(offset)
    )
    result = await conn.execute(stmt)
    return result.mappings().all()


async def summary(conn: AsyncConnection) -> dict:
    result = await conn.execute(
        text(
            """
            SELECT
                (SELECT count(*) FROM bank.login_events
                  WHERE event_time > now() - interval '24 hours' AND NOT success) AS failed_logins_24h,
                (SELECT count(*) FROM bank.login_events
                  WHERE event_time > now() - interval '24 hours' AND success) AS successful_logins_24h,
                (SELECT count(*) FROM audit.audit_logs
                  WHERE event_time > now() - interval '24 hours') AS audit_events_24h,
                (SELECT count(*) FROM audit.access_events
                  WHERE event_time > now() - interval '24 hours') AS access_events_24h
            """
        )
    )
    return dict(result.mappings().one())


async def verify_chain(conn: AsyncConnection):
    result = await conn.execute(
        text("SELECT account_id, transaction_id, problem FROM audit.verify_tx_chain()")
    )
    rows = result.mappings().all()
    await conn.execute(text("SELECT audit.note_verification('chain')"))
    return rows


async def verify_root(conn: AsyncConnection, *, source: str, first_id: int, last_id: int, expected_hex: str):
    result = await conn.execute(
        text(
            """
            SELECT audit.verify_root(:source, :first_id, :last_id, decode(:expected, 'hex')) AS matches
            """
        ),
        {
            "source": source,
            "first_id": first_id,
            "last_id": last_id,
            "expected": expected_hex,
        },
    )
    matches = result.scalar_one()
    await conn.execute(
        text("SELECT audit.note_verification(:object_id)"),
        {"object_id": f"{source}:{first_id}-{last_id}"},
    )
    return matches
