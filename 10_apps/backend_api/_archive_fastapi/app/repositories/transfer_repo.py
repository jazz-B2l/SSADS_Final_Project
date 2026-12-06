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
