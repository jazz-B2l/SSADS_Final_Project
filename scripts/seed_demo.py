"""Insert the synthetic secure demo. Safe to run again: existing emails are left as they are."""

from __future__ import annotations

import asyncio
import os
import sys
import uuid
from datetime import date
from decimal import Decimal
from pathlib import Path

import asyncpg

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "10_apps" / "backend_api"))
sys.path.insert(0, str(ROOT / "scripts"))

from app.core.security import hash_password  # noqa: E402
from synthetic_identities import (  # noqa: E402
    CUSTOMER_PASSWORD,
    CUSTOMERS,
    DEMO_TRANSFER_AMOUNT,
    DEMO_TRANSFER_KEY,
    EMPLOYEE_PASSWORD,
    EMPLOYEES,
)


def parse_dob(value: str | date) -> date:
    """Convert an ISO-8601 date string to a datetime.date for asyncpg."""
    return value if isinstance(value, date) else date.fromisoformat(value)


async def seed(dsn: str, pii_key: str) -> None:
    conn = await asyncpg.connect(dsn)
    try:
        async with conn.transaction():
            await conn.execute("SELECT set_config('app.pii_key', $1, true)", pii_key)
            await conn.execute("SELECT set_config('app.actor_type', 'system', true)")

            password_hash = hash_password(CUSTOMER_PASSWORD)
            employee_hash = hash_password(EMPLOYEE_PASSWORD)

            for person in EMPLOYEES:
                employee_id = await conn.fetchval(
                    """
                    INSERT INTO bank.employees (full_name, email, job_role, department)
                    VALUES ($1, $2, $3, $4)
                    ON CONFLICT (email) DO NOTHING
                    RETURNING employee_id
                    """,
                    person["full_name"],
                    person["email"],
                    person["job_role"],
                    person["department"],
                )
                if employee_id is None:
                    employee_id = await conn.fetchval(
                        "SELECT employee_id FROM bank.employees WHERE email = $1",
                        person["email"],
                    )
                await conn.execute(
                    """
                    INSERT INTO bank.employee_credentials (employee_id, password_hash, mfa_secret_enc)
                    VALUES ($1, $2, public.pgp_sym_encrypt($3, current_setting('app.pii_key')))
                    ON CONFLICT (employee_id) DO NOTHING
                    """,
                    employee_id,
                    employee_hash,
                    person["totp"],
                )

            customer_ids: dict[str, int] = {}
            for person in CUSTOMERS:
                customer_id = await conn.fetchval(
                    """
                    INSERT INTO bank.customers (first_name, last_name, email, phone)
                    VALUES ($1, $2, $3, $4)
                    ON CONFLICT (email) DO NOTHING
                    RETURNING customer_id
                    """,
                    person["first_name"],
                    person["last_name"],
                    person["email"],
                    person["phone"],
                )
                if customer_id is None:
                    customer_id = await conn.fetchval(
                        "SELECT customer_id FROM bank.customers WHERE email = $1",
                        person["email"],
                    )
                customer_ids[person["email"]] = customer_id
                await conn.execute(
                    """
                    INSERT INTO bank.customer_pii (
                        customer_id, national_id_enc, national_id_hash, date_of_birth, address_enc
                    ) VALUES (
                        $1,
                        public.pgp_sym_encrypt($2, current_setting('app.pii_key')),
                        public.hmac($2, current_setting('app.pii_key'), 'sha256'),
                        $3::date,
                        public.pgp_sym_encrypt($4, current_setting('app.pii_key'))
                    )
                    ON CONFLICT (customer_id) DO NOTHING
                    """,
                    customer_id,
                    person["national_id"],
                    parse_dob(person["dob"]),
                    person["address"],
                )
                secret_sql = (
                    "public.pgp_sym_encrypt($3, current_setting('app.pii_key'))"
                    if person["totp"]
                    else "NULL"
                )
                await conn.execute(
                    f"""
                    INSERT INTO bank.customer_credentials (customer_id, password_hash, mfa_secret_enc)
                    VALUES ($1, $2, {secret_sql})
                    ON CONFLICT (customer_id) DO NOTHING
                    """,
                    customer_id,
                    password_hash,
                    *([person["totp"]] if person["totp"] else []),
                )
                for number, account_type, balance in person["accounts"]:
                    account_id = await conn.fetchval(
                        """
                        INSERT INTO bank.accounts (customer_id, account_number, account_type, balance)
                        VALUES ($1, $2, $3, 0)
                        ON CONFLICT (account_number) DO NOTHING
                        RETURNING account_id
                        """,
                        customer_id,
                        number,
                        account_type,
                    )
                    if account_id is not None:
                        amount = Decimal(balance)
                        await conn.execute(
                            """
                            INSERT INTO bank.transactions (
                                account_id, idempotency_key, tx_type, amount, balance_after,
                                status, chain_seq, row_hash
                            ) VALUES ($1, $2, 'deposit', $3, $3, 'completed', 0, '\\x00'::bytea)
                            """,
                            account_id,
                            uuid.uuid4(),
                            amount,
                        )
                        await conn.execute(
                            "UPDATE bank.accounts SET balance = $2 WHERE account_id = $1",
                            account_id,
                            amount,
                        )
            amira_id = str(customer_ids["amira.benali@example.com"])
            await conn.execute("SELECT set_config('app.actor_type', 'customer', true)")
            await conn.execute("SELECT set_config('app.actor_id', $1, true)", amira_id)
            await conn.execute("SELECT set_config('app.customer_id', $1, true)", amira_id)
            await conn.fetchrow(
                "SELECT * FROM bank.transfer_funds($1, $2, $3, $4)",
                "00000000000000000001",
                "00000000000000000003",
                Decimal(DEMO_TRANSFER_AMOUNT),
                DEMO_TRANSFER_KEY,
            )
        print("inserted synthetic customers, employees, deposits, and the demo transfer")
    finally:
        await conn.close()


def main() -> None:
    from apply_schema import replace_database
    from sql_script import load_dotenv

    load_dotenv(ROOT / ".env")
    admin = os.environ.get("SSADS_ADMIN_DATABASE_URL")
    pii_key = os.environ.get("PII_KEY")
    database = os.environ.get("SSADS_SEED_DATABASE", "ssads_secure")
    if not admin or not pii_key:
        raise SystemExit(
            "SSADS_ADMIN_DATABASE_URL and PII_KEY are required (copy .env.example to .env and set them)."
        )

    dsn = replace_database(admin, database)
    asyncio.run(seed(dsn, pii_key))


if __name__ == "__main__":
    main()
