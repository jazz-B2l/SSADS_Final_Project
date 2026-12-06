"""Transaction-local role and actor settings.

SET LOCAL and set_config(..., true) end when the transaction ends, so a pooled
connection cannot carry one customer's identity into the next request.
Role names are an allowlist. They are never built from request input.
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from app.core.config import get_settings
from app.core.exceptions import UnsafeRoleError
from app.db.session import get_engine

ROLE_SQL = {
    "api_customer": "SET LOCAL ROLE api_customer",
    "api_staff": "SET LOCAL ROLE api_staff",
    "api_auth": "SET LOCAL ROLE api_auth",
    "auditor_role": "SET LOCAL ROLE auditor_role",
}


def role_statement(role: str) -> str:
    try:
        return ROLE_SQL[role]
    except KeyError as exc:
        raise UnsafeRoleError(role) from exc


async def apply_gucs(
    conn: AsyncConnection,
    *,
    actor_type: str,
    actor_id: int | None,
    customer_id: int | None,
    client_ip: str | None,
    request_id: str | None,
    pii_key: str | None = None,
) -> None:
    if actor_type not in {"customer", "employee", "system"}:
        raise UnsafeRoleError(actor_type)
    settings = get_settings()
    await conn.execute(text("SELECT set_config('search_path', 'pg_catalog', true)"))
    await conn.execute(
        text("SELECT set_config('statement_timeout', :value, true)"),
        {"value": str(settings.statement_timeout_ms)},
    )
    await conn.execute(
        text("SELECT set_config('lock_timeout', :value, true)"),
        {"value": str(settings.lock_timeout_ms)},
    )
    await conn.execute(text("SELECT set_config('app.actor_type', :value, true)"), {"value": actor_type})
    await conn.execute(
        text("SELECT set_config('app.actor_id', :value, true)"),
        {"value": "" if actor_id is None else str(actor_id)},
    )
    await conn.execute(
        text("SELECT set_config('app.customer_id', :value, true)"),
        {"value": "" if customer_id is None else str(customer_id)},
    )
    await conn.execute(
        text("SELECT set_config('app.client_ip', :value, true)"),
        {"value": client_ip or ""},
    )
    await conn.execute(
        text("SELECT set_config('app.request_id', :value, true)"),
        {"value": (request_id or "")[:80]},
    )
    if pii_key is not None:
        await conn.execute(text("SELECT set_config('app.pii_key', :value, true)"), {"value": pii_key})


async def apply_role(conn: AsyncConnection, role: str) -> None:
    await conn.execute(text(role_statement(role)))


@asynccontextmanager
async def transaction_scope(
    *,
    role: str | None,
    actor_type: str,
    actor_id: int | None,
    customer_id: int | None,
    client_ip: str | None,
    request_id: str | None,
    pii_key: str | None = None,
) -> AsyncIterator[AsyncConnection]:
    engine = get_engine()
    async with engine.connect() as conn:
        async with conn.begin():
            await apply_gucs(
                conn,
                actor_type=actor_type,
                actor_id=actor_id,
                customer_id=customer_id,
                client_ip=client_ip,
                request_id=request_id,
                pii_key=pii_key,
            )
            if role is not None:
                await apply_role(conn, role)
            yield conn
