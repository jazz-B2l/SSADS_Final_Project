from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection


async def search_customers(conn: AsyncConnection, query: str, limit: int, offset: int):
    result = await conn.execute(
        text(
            """
            SELECT customer_id, display_name, email, phone, status, masking
              FROM bank.staff_search_customers(:query, :limit, :offset)
            """
        ),
        {"query": query, "limit": limit, "offset": offset},
    )
    return result.mappings().all()


async def list_customers(conn: AsyncConnection, status: str | None, limit: int, offset: int):
    result = await conn.execute(
        text(
            """
            SELECT customer_id, display_name, email, phone, status, masking,
                   created_at, account_count, primary_account_masked, total_count
              FROM bank.staff_list_customers(:status, :limit, :offset)
            """
        ),
        {"status": status, "limit": limit, "offset": offset},
    )
    return result.mappings().all()


async def get_customer(conn: AsyncConnection, customer_id: int):
    result = await conn.execute(
        text(
            """
            SELECT customer_id, display_name, email, phone, status, masking, created_at, has_pii
              FROM bank.staff_get_customer(:customer_id)
            """
        ),
        {"customer_id": customer_id},
    )
    return result.mappings().first()


async def list_accounts(conn: AsyncConnection, customer_id: int):
    result = await conn.execute(
        text(
            """
            SELECT account_id, account_number_masked, account_type, currency, balance, status, opened_at
              FROM bank.staff_list_accounts(:customer_id)
            """
        ),
        {"customer_id": customer_id},
    )
    return result.mappings().all()


async def account_directory(conn: AsyncConnection, limit: int, offset: int):
    result = await conn.execute(
        text(
            """
            SELECT account_id, account_number_masked, account_type, currency, status, balance, customer_name
              FROM bank.staff_account_directory(:limit, :offset)
            """
        ),
        {"limit": limit, "offset": offset},
    )
    return result.mappings().all()


async def get_account_info(conn: AsyncConnection, account_id: int):
    result = await conn.execute(
        text(
            """
            SELECT account_id, customer_id, account_number_masked, account_type, currency,
                   balance, status, opened_at, customer_display_name, customer_status
              FROM bank.staff_get_account_info(:account_id)
            """
        ),
        {"account_id": account_id},
    )
    return result.mappings().first()


async def list_transactions(conn: AsyncConnection, account_id: int, limit: int, offset: int):
    result = await conn.execute(
        text(
            """
            SELECT transaction_id, account_id, account_number_masked, counterpart_account_id,
                   counterpart_masked, processed_by, processed_by_name, idempotency_key,
                   tx_type, amount, balance_after, status, created_at,
                   chain_seq, prev_hash, row_hash, chain_status
              FROM bank.staff_list_transactions(:account_id, :limit, :offset)
            """
        ),
        {"account_id": account_id, "limit": limit, "offset": offset},
    )
    return result.mappings().all()


async def reveal_pii(conn: AsyncConnection, customer_id: int, field: str, reason: str):
    result = await conn.execute(
        text(
            """
            SELECT revealed_value, audit_event_id
              FROM bank.staff_reveal_pii(:customer_id, :field, :reason)
            """
        ),
        {"customer_id": customer_id, "field": field, "reason": reason},
    )
    return result.mappings().one()


async def set_account_status(conn: AsyncConnection, account_id: int, status: str, reason: str):
    result = await conn.execute(
        text(
            """
            SELECT account_id, customer_id, account_number_masked, account_type,
                   currency, balance, status, opened_at
              FROM bank.staff_set_account_status(:account_id, :status, :reason)
            """
        ),
        {"account_id": account_id, "status": status, "reason": reason},
    )
    return result.mappings().one()


async def dashboard_summary(conn: AsyncConnection):
    result = await conn.execute(
        text(
            """
            SELECT total_customers, active_accounts, transactions_today
              FROM bank.staff_dashboard_summary()
            """
        )
    )
    return result.mappings().one()


async def record_access(conn: AsyncConnection, *, action: str, object_type: str, object_id: str) -> None:
    await conn.execute(
        text("SELECT bank.staff_record_access(:action, :object_type, :object_id)"),
        {"action": action, "object_type": object_type, "object_id": object_id},
    )
