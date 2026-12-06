from datetime import datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncConnection

from app.models.tables import accounts, customers, transactions

_TX_TYPES = {"deposit", "withdrawal", "transfer_in", "transfer_out"}


async def get_profile(conn: AsyncConnection, customer_id: int):
    stmt = select(
        customers.c.customer_id,
        customers.c.first_name,
        customers.c.last_name,
        customers.c.email,
        customers.c.phone,
        customers.c.status,
        customers.c.created_at,
    ).where(customers.c.customer_id == customer_id)
    result = await conn.execute(stmt)
    return result.mappings().first()


async def get_status(conn: AsyncConnection, customer_id: int) -> str | None:
    stmt = select(customers.c.status).where(customers.c.customer_id == customer_id)
    result = await conn.execute(stmt)
    row = result.first()
    return None if row is None else row[0]


async def list_accounts(conn: AsyncConnection):
    # No customer_id predicate. Row-Level Security adds it.
    stmt = select(
        accounts.c.account_id,
        accounts.c.account_number,
        accounts.c.account_type,
        accounts.c.currency,
        accounts.c.balance,
        accounts.c.status,
        accounts.c.opened_at,
    ).order_by(accounts.c.account_id)
    result = await conn.execute(stmt)
    return result.mappings().all()


async def get_account(conn: AsyncConnection, account_id: int):
    stmt = select(
        accounts.c.account_id,
        accounts.c.account_number,
        accounts.c.account_type,
        accounts.c.currency,
        accounts.c.balance,
        accounts.c.status,
        accounts.c.opened_at,
    ).where(accounts.c.account_id == account_id)
    result = await conn.execute(stmt)
    return result.mappings().first()


async def list_transactions(
    conn: AsyncConnection,
    *,
    account_id: int | None,
    tx_type: str | None,
    created_from: datetime | None,
    created_to: datetime | None,
    limit: int,
    offset: int,
):
    if tx_type is not None and tx_type not in _TX_TYPES:
        raise ValueError("unsupported transaction type")
    stmt = select(
        transactions.c.transaction_id,
        transactions.c.account_id,
        transactions.c.counterpart_account_id,
        transactions.c.tx_type,
        transactions.c.amount,
        transactions.c.balance_after,
        transactions.c.status,
        transactions.c.created_at,
    )
    if account_id is not None:
        stmt = stmt.where(transactions.c.account_id == account_id)
    if tx_type is not None:
        stmt = stmt.where(transactions.c.tx_type == tx_type)
    if created_from is not None:
        stmt = stmt.where(transactions.c.created_at >= created_from)
    if created_to is not None:
        stmt = stmt.where(transactions.c.created_at < created_to)
    stmt = stmt.order_by(transactions.c.created_at.desc(), transactions.c.transaction_id.desc())
    stmt = stmt.limit(limit).offset(offset)
    result = await conn.execute(stmt)
    return result.mappings().all()
