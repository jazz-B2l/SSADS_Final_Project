from decimal import Decimal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection


async def transfer_funds(
    conn: AsyncConnection,
    *,
    source: str,
    destination: str,
    amount: Decimal,
    idempotency_key: UUID,
):
    result = await conn.execute(
        text(
            """
            SELECT transfer_out_id, transfer_in_id, currency, source_balance, replayed
              FROM bank.transfer_funds(:source, :destination, :amount, :idempotency_key)
            """
        ),
        {
            "source": source,
            "destination": destination,
            "amount": amount,
            "idempotency_key": idempotency_key,
        },
    )
    return result.mappings().one()


async def staff_transfer_funds(
    conn: AsyncConnection,
    *,
    from_account_id: int,
    to_account_id: int,
    amount: Decimal,
    idempotency_key: UUID,
):
    result = await conn.execute(
        text(
            """
            SELECT transfer_out_id, transfer_in_id, currency, source_balance, replayed
              FROM bank.staff_transfer_funds(
                  :from_account_id, :to_account_id, :amount, :idempotency_key
              )
            """
        ),
        {
            "from_account_id": from_account_id,
            "to_account_id": to_account_id,
            "amount": amount,
            "idempotency_key": idempotency_key,
        },
    )
    return result.mappings().one()
