from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection


async def lookup_customer(conn: AsyncConnection, email: str):
    result = await conn.execute(
        text(
            """
            SELECT customer_id, password_hash, mfa_secret, failed_attempts, locked_until, status
              FROM bank.auth_lookup_customer(:email)
            """
        ),
        {"email": email},
    )
    return result.mappings().first()


async def lookup_employee(conn: AsyncConnection, email: str):
    result = await conn.execute(
        text(
            """
            SELECT employee_id, full_name, department, password_hash, mfa_secret,
                   failed_attempts, locked_until, job_role, is_active
              FROM bank.auth_lookup_employee(:email)
            """
        ),
        {"email": email},
    )
    return result.mappings().first()


async def lookup_employee_by_id(conn: AsyncConnection, employee_id: int):
    result = await conn.execute(
        text(
            """
            SELECT employee_id, full_name, email, department, password_hash, mfa_secret,
                   failed_attempts, locked_until, job_role, is_active
              FROM bank.auth_lookup_employee_by_id(:employee_id)
            """
        ),
        {"employee_id": employee_id},
    )
    return result.mappings().first()


async def register_customer_failure(conn: AsyncConnection, customer_id: int) -> None:
    await conn.execute(
        text("SELECT bank.auth_register_customer_failure(:id)"),
        {"id": customer_id},
    )


async def register_customer_success(conn: AsyncConnection, customer_id: int) -> None:
    await conn.execute(
        text("SELECT bank.auth_register_customer_success(:id)"),
        {"id": customer_id},
    )


async def register_employee_failure(conn: AsyncConnection, employee_id: int) -> None:
    await conn.execute(
        text("SELECT bank.auth_register_employee_failure(:id)"),
        {"id": employee_id},
    )


async def register_employee_success(conn: AsyncConnection, employee_id: int) -> None:
    await conn.execute(
        text("SELECT bank.auth_register_employee_success(:id)"),
        {"id": employee_id},
    )


async def register_customer(
    conn: AsyncConnection,
    *,
    first_name: str,
    last_name: str,
    email: str,
    password_hash: str,
):
    result = await conn.execute(
        text(
            """
            SELECT customer_id, account_id, account_number
              FROM bank.auth_register_customer(:first_name, :last_name, :email, :password_hash)
            """
        ),
        {
            "first_name": first_name,
            "last_name": last_name,
            "email": email,
            "password_hash": password_hash,
        },
    )
    return result.mappings().one()


async def register_employee(
    conn: AsyncConnection,
    *,
    full_name: str,
    email: str,
    job_role: str,
    department: str,
    password_hash: str,
    totp_secret: str,
) -> int:
    result = await conn.execute(
        text(
            """
            SELECT bank.auth_register_employee(
                :full_name, :email, :job_role, :department, :password_hash, :totp_secret
            )
            """
        ),
        {
            "full_name": full_name,
            "email": email,
            "job_role": job_role,
            "department": department,
            "password_hash": password_hash,
            "totp_secret": totp_secret,
        },
    )
    return int(result.scalar_one())


async def record_login(
    conn: AsyncConnection,
    *,
    actor_type: str,
    actor_id: int | None,
    channel: str,
    success: bool,
    reason: str,
    client_ip: str | None,
) -> None:
    await conn.execute(
        text(
            """
            SELECT bank.auth_record_login(:actor_type, :actor_id, :channel, :success, :reason, :client_ip)
            """
        ),
        {
            "actor_type": actor_type,
            "actor_id": actor_id,
            "channel": channel,
            "success": success,
            "reason": reason,
            "client_ip": client_ip or "",
        },
    )


async def employee_status(conn: AsyncConnection):
    result = await conn.execute(
        text("SELECT employee_id, job_role, is_active FROM bank.current_employee_status()")
    )
    return result.mappings().first()
