from datetime import datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncConnection

from app.core.exceptions import InvalidRequest, NotFound
from app.repositories import customer_repo, transfer_repo
from app.schemas.common import AccountOut, ProfileOut, TransactionOut
from app.services.db_errors import raise_mapped


async def profile(conn: AsyncConnection, customer_id: int) -> ProfileOut:
    row = await customer_repo.get_profile(conn, customer_id)
    if row is None:
        raise NotFound("Profile not found.")
    return ProfileOut(
        customer_id=row["customer_id"],
        first_name=row["first_name"],
        last_name=row["last_name"],
        email=str(row["email"]),
        phone=row["phone"],
        status=row["status"],
        created_at=row["created_at"],
    )


async def accounts(conn: AsyncConnection) -> list[AccountOut]:
    return [AccountOut.from_row(row) for row in await customer_repo.list_accounts(conn)]


async def account(conn: AsyncConnection, account_id: int) -> AccountOut:
    row = await customer_repo.get_account(conn, account_id)
    if row is None:
        raise NotFound("Account not found.")
    return AccountOut.from_row(row)


async def transactions(
    conn: AsyncConnection,
    *,
    account_id: int | None,
    tx_type: str | None,
    created_from: datetime | None,
    created_to: datetime | None,
    limit: int,
    offset: int,
) -> list[TransactionOut]:
    if account_id is not None:
        await account(conn, account_id)
    try:
        rows = await customer_repo.list_transactions(
            conn,
            account_id=account_id,
            tx_type=tx_type,
            created_from=created_from,
            created_to=created_to,
            limit=limit,
            offset=offset,
        )
    except ValueError as exc:
        raise InvalidRequest("The request is not valid.") from exc
    return [TransactionOut.from_row(row) for row in rows]


async def transfer(
    conn: AsyncConnection,
    *,
    source: str,
    destination: str,
    amount: Decimal,
    idempotency_key: UUID,
) -> dict:
    if amount.as_tuple().exponent < -2:
        raise InvalidRequest("The request is not valid.")
    try:
        row = await transfer_repo.transfer_funds(
            conn,
            source=source,
            destination=destination,
            amount=amount,
            idempotency_key=idempotency_key,
        )
    except DBAPIError as exc:
        raise_mapped(exc)
    return {
        "transfer_out_id": row["transfer_out_id"],
        "transfer_in_id": row["transfer_in_id"],
        "source_account_number": source,
        "destination_account_number": destination,
        "amount": amount,
        "currency": str(row["currency"]).strip(),
        "source_balance": row["source_balance"],
        "replayed": row["replayed"],
    }
