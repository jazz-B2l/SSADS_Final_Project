from decimal import Decimal
from uuid import UUID

from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncConnection

from app.core.exceptions import InvalidRequest, NotFound
from app.repositories import staff_repo, transfer_repo
from app.schemas.staff import (
    PiiRevealOut,
    StaffAccountContextOut,
    StaffAccountDirectoryOut,
    StaffAccountOut,
    StaffAccountTransactionsOut,
    StaffCustomerDetailOut,
    StaffCustomerListItemOut,
    StaffCustomerListPageOut,
    StaffCustomerOut,
    StaffCustomerPiiSummaryOut,
    StaffDashboardSummaryOut,
    StaffTransactionDetailOut,
    StaffTransactionOut,
)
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


async def list_customers(
    conn: AsyncConnection,
    *,
    status: str | None,
    page: int,
    page_size: int,
) -> StaffCustomerListPageOut:
    offset = (page - 1) * page_size
    try:
        rows = await staff_repo.list_customers(conn, status, page_size, offset)
    except DBAPIError as exc:
        raise_mapped(exc)
    total = int(rows[0]["total_count"]) if rows else 0
    items = [
        StaffCustomerListItemOut(
            customer_id=row["customer_id"],
            display_name=row["display_name"],
            email=row["email"],
            phone=row["phone"],
            status=row["status"],
            masking=row["masking"],
            created_at=row["created_at"],
            account_count=int(row["account_count"] or 0),
            primary_account_masked=row["primary_account_masked"],
        )
        for row in rows
    ]
    return StaffCustomerListPageOut(items=items, total=total, page=page, page_size=page_size)


async def customer(conn: AsyncConnection, customer_id: int) -> StaffCustomerOut:
    try:
        row = await staff_repo.get_customer(conn, customer_id)
    except DBAPIError as exc:
        raise_mapped(exc)
    if row is None:
        raise NotFound("Customer not found.")
    return _customer(row)


async def customer_detail(conn: AsyncConnection, customer_id: int) -> StaffCustomerDetailOut:
    try:
        row = await staff_repo.get_customer(conn, customer_id)
        if row is None:
            raise NotFound("Customer not found.")
        acct_rows = await staff_repo.list_accounts(conn, customer_id)
    except DBAPIError as exc:
        raise_mapped(exc)

    has_pii = bool(row["has_pii"])
    return StaffCustomerDetailOut(
        customer=StaffCustomerListItemOut(
            customer_id=row["customer_id"],
            display_name=row["display_name"],
            email=row["email"],
            phone=row["phone"],
            status=row["status"],
            masking=row["masking"],
            created_at=row["created_at"],
            account_count=len(acct_rows),
            primary_account_masked=acct_rows[0]["account_number_masked"] if acct_rows else None,
        ),
        pii=StaffCustomerPiiSummaryOut(
            customer_id=row["customer_id"],
            national_id_masked="****************" if has_pii else "Not on file",
            date_of_birth_hidden="Restricted — policy sealed" if has_pii else "Not on file",
            address_hidden="Masked — Manager audit reveal required" if has_pii else "Not on file",
        ),
        accounts=[
            StaffAccountOut(
                account_id=a["account_id"],
                account_number_masked=a["account_number_masked"],
                account_type=a["account_type"],
                currency=str(a["currency"]).strip(),
                balance=a["balance"],
                status=a["status"],
                opened_at=a["opened_at"],
            )
            for a in acct_rows
        ],
    )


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
            opened_at=row.get("opened_at"),
        )
        for row in rows
    ]


async def account_directory(conn: AsyncConnection, limit: int, offset: int) -> list[StaffAccountDirectoryOut]:
    try:
        rows = await staff_repo.account_directory(conn, limit, offset)
    except DBAPIError as exc:
        raise_mapped(exc)
    return [
        StaffAccountDirectoryOut(
            account_id=row["account_id"],
            account_number_masked=row["account_number_masked"],
            account_type=row["account_type"],
            currency=str(row["currency"]).strip(),
            status=row["status"],
            balance=row["balance"],
            customer_name=row["customer_name"],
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


async def account_transactions_detail(
    conn: AsyncConnection,
    *,
    account_id: int,
    limit: int,
    offset: int,
) -> StaffAccountTransactionsOut:
    try:
        acc_row = await staff_repo.get_account_info(conn, account_id)
        if acc_row is None:
            raise NotFound("Account not found.")
        tx_rows = await staff_repo.list_transactions(conn, account_id, limit, offset)
    except DBAPIError as exc:
        raise_mapped(exc)

    return StaffAccountTransactionsOut(
        account=StaffAccountContextOut(
            account_id=acc_row["account_id"],
            customer_id=acc_row["customer_id"],
            account_number_masked=acc_row["account_number_masked"],
            account_type=acc_row["account_type"],
            currency=str(acc_row["currency"]).strip(),
            balance=acc_row["balance"],
            status=acc_row["status"],
            opened_at=acc_row["opened_at"],
            customer_display_name=acc_row["customer_display_name"],
            customer_status=acc_row["customer_status"],
        ),
        transactions=[
            StaffTransactionDetailOut(
                transaction_id=row["transaction_id"],
                account_id=row["account_id"],
                account_number_masked=row["account_number_masked"],
                counterpart_account_id=row["counterpart_account_id"],
                counterpart_masked=row["counterpart_masked"],
                processed_by=row["processed_by"],
                processed_by_name=row["processed_by_name"],
                idempotency_key=row["idempotency_key"],
                tx_type=row["tx_type"],
                amount=row["amount"],
                balance_after=row["balance_after"],
                status=row["status"],
                created_at=row["created_at"],
                chain_seq=row["chain_seq"],
                prev_hash=row["prev_hash"],
                row_hash=row["row_hash"],
                chain_status=row["chain_status"],
            )
            for row in tx_rows
        ],
    )


async def transfer(
    conn: AsyncConnection,
    *,
    from_account_id: int,
    to_account_id: int,
    amount: Decimal,
    idempotency_key: UUID,
) -> dict:
    if amount.as_tuple().exponent < -2:
        raise InvalidRequest("Amount must have at most 2 decimal places.")
    try:
        row = await transfer_repo.staff_transfer_funds(
            conn,
            from_account_id=from_account_id,
            to_account_id=to_account_id,
            amount=amount,
            idempotency_key=idempotency_key,
        )
    except DBAPIError as exc:
        raise_mapped(exc)
    return {
        "status": "completed",
        "transfer_out_id": row["transfer_out_id"],
        "transfer_in_id": row["transfer_in_id"],
        "from_account": from_account_id,
        "to_account": to_account_id,
        "amount": amount,
        "currency": str(row["currency"]).strip(),
        "source_balance": row["source_balance"],
        "idempotency_key": str(idempotency_key),
        "replayed": bool(row["replayed"]),
    }


async def reveal_pii(
    conn: AsyncConnection,
    *,
    customer_id: int,
    field: str,
    reason: str,
) -> PiiRevealOut:
    try:
        row = await staff_repo.reveal_pii(conn, customer_id, field, reason)
    except DBAPIError as exc:
        raise_mapped(exc)
    return PiiRevealOut(
        customer_id=customer_id,
        field=field,
        value=row["revealed_value"],
        expires_in_seconds=15,
        audit_log_id=int(row["audit_event_id"]),
    )


async def set_account_status(
    conn: AsyncConnection,
    *,
    account_id: int,
    status: str,
    reason: str,
) -> StaffAccountOut:
    try:
        row = await staff_repo.set_account_status(conn, account_id, status, reason)
    except DBAPIError as exc:
        raise_mapped(exc)
    return StaffAccountOut(
        account_id=row["account_id"],
        account_number_masked=row["account_number_masked"],
        account_type=row["account_type"],
        currency=str(row["currency"]).strip(),
        balance=row["balance"],
        status=row["status"],
        opened_at=row["opened_at"],
    )


async def dashboard_summary(conn: AsyncConnection) -> StaffDashboardSummaryOut:
    try:
        row = await staff_repo.dashboard_summary(conn)
    except DBAPIError as exc:
        raise_mapped(exc)
    return StaffDashboardSummaryOut(
        total_customers=int(row["total_customers"]),
        active_accounts=int(row["active_accounts"]),
        transactions_today=int(row["transactions_today"]),
    )


async def record_access(conn: AsyncConnection, *, action: str, object_type: str, object_id: str) -> None:
    try:
        await staff_repo.record_access(conn, action=action, object_type=object_type, object_id=object_id)
    except DBAPIError as exc:
        raise_mapped(exc)
