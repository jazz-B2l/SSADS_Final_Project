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


async def get_customer(conn: AsyncConnection, customer_id: int):
    result = await conn.execute(
        text(
            """
            SELECT customer_id, display_name, email, phone, status, masking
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
            SELECT account_id, account_number_masked, account_type, currency, balance, status
              FROM bank.staff_list_accounts(:customer_id)
            """
        ),
        {"customer_id": customer_id},
    )
    return result.mappings().all()


async def list_transactions(conn: AsyncConnection, account_id: int, limit: int, offset: int):
    result = await conn.execute(
        text(
            """
            SELECT transaction_id, account_number_masked, tx_type, amount, status, created_at
              FROM bank.staff_list_transactions(:account_id, :limit, :offset)
            """
        ),
        {"account_id": account_id, "limit": limit, "offset": offset},
    )
    return result.mappings().all()
