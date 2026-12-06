from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncConnection

from app.core.exceptions import NotFound
from app.repositories import staff_repo
from app.schemas.staff import StaffAccountOut, StaffCustomerOut, StaffTransactionOut
from app.services.db_errors import raise_mapped


def _customer(row) -> StaffCustomerOut:
    return StaffCustomerOut(
        customer_id=row["customer_id"],
        display_name=row["display_name"],
        email=row["email"],
        phone=row["phone"],
        status=row["status"],
        masking=row["masking"],
    )


async def search(conn: AsyncConnection, query: str, limit: int, offset: int) -> list[StaffCustomerOut]:
    try:
        rows = await staff_repo.search_customers(conn, query, limit, offset)
    except DBAPIError as exc:
        raise_mapped(exc)
    return [_customer(row) for row in rows]


async def customer(conn: AsyncConnection, customer_id: int) -> StaffCustomerOut:
    try:
        row = await staff_repo.get_customer(conn, customer_id)
    except DBAPIError as exc:
        raise_mapped(exc)
    if row is None:
        raise NotFound("Customer not found.")
    return _customer(row)


async def accounts(conn: AsyncConnection, customer_id: int) -> list[StaffAccountOut]:
    try:
        rows = await staff_repo.list_accounts(conn, customer_id)
    except DBAPIError as exc:
        raise_mapped(exc)
    return [
        StaffAccountOut(
            account_id=row["account_id"],
            account_number_masked=row["account_number_masked"],
            account_type=row["account_type"],
            currency=str(row["currency"]).strip(),
            balance=row["balance"],
            status=row["status"],
        )
        for row in rows
    ]


async def transactions(conn: AsyncConnection, account_id: int, limit: int, offset: int) -> list[StaffTransactionOut]:
    try:
        rows = await staff_repo.list_transactions(conn, account_id, limit, offset)
    except DBAPIError as exc:
        raise_mapped(exc)
    return [
        StaffTransactionOut(
            transaction_id=row["transaction_id"],
            account_number_masked=row["account_number_masked"],
            tx_type=row["tx_type"],
            amount=row["amount"],
            status=row["status"],
            created_at=row["created_at"],
        )
        for row in rows
    ]
