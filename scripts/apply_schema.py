"""Apply the secure or baseline schema. Does not run when the API starts."""

from __future__ import annotations

import argparse
import asyncio
import os
import re
from pathlib import Path
from urllib.parse import urlparse, urlunparse

import asyncpg

from sql_script import load_dotenv, load_statements

ROOT = Path(__file__).resolve().parents[1]
SECURE_FILES = [
    ROOT / "01_design" / "00_guard.sql",
    ROOT / "01_design" / "01_schema.sql",
    ROOT / "02_sql_queries" / "02_secure_functions.sql",
    ROOT / "03_rbac" / "03_rbac.sql",
    ROOT / "03_rbac" / "04_rls.sql",
    ROOT / "05_data_protection" / "05_data_protection.sql",
    ROOT / "07_auditing" / "06_auditing.sql",
]
BASELINE_FILES = [
    ROOT / "06_sqli_lab" / "00_baseline_schema.sql",
    ROOT / "06_sqli_lab" / "01_baseline_seed.sql",
]
DB_NAME = re.compile(r"^[a-z_][a-z0-9_]*$")
SECURE_DBS = {"ssads_secure", "ssads_test"}
BASELINE_DBS = {"ssads_baseline"}


def replace_database(url: str, database: str) -> str:
    if not DB_NAME.fullmatch(database):
        raise SystemExit(f"refusing database name {database!r}")
    parts = urlparse(url)
    return urlunparse(parts._replace(path="/" + database))


async def ensure_database(admin_url: str, name: str) -> None:
    if not DB_NAME.fullmatch(name):
        raise SystemExit(f"refusing database name {name!r}")
    conn = await asyncpg.connect(admin_url)
    try:
        exists = await conn.fetchval("SELECT 1 FROM pg_database WHERE datname = $1", name)
        if not exists:
            await conn.execute(f"CREATE DATABASE {name}")
            print(f"created database {name}")
        else:
            print(f"database {name} already exists")
    finally:
        await conn.close()


async def _apply_files(dsn: str, files: list[Path], replace_secure: bool) -> None:
    conn = await asyncpg.connect(dsn)
    try:
        current = await conn.fetchval("SELECT current_database()")
        if replace_secure:
            if current not in SECURE_DBS:
                raise SystemExit(f"refusing to replace schemas in {current}")
            if os.environ.get("SSADS_ALLOW_SCHEMA_REPLACE") != "yes":
                raise SystemExit("set SSADS_ALLOW_SCHEMA_REPLACE=yes to drop existing schemas")
            print(f"dropping bank and audit schemas in {current}")
            await conn.execute("DROP SCHEMA IF EXISTS audit CASCADE")
            await conn.execute("DROP SCHEMA IF EXISTS bank CASCADE")
        for path in files:
            print(f"applying {path.relative_to(ROOT)}")
            async with conn.transaction():
                for statement in load_statements(path):
                    await conn.execute(statement)
    finally:
        await conn.close()


async def set_role_password(admin_url: str, role: str, password: str) -> None:
    if role not in {"api_login", "baseline_app"}:
        raise SystemExit(f"refusing to set a password for {role}")
    conn = await asyncpg.connect(admin_url)
    try:
        statement = await conn.fetchval(
            "SELECT format('ALTER ROLE %I WITH LOGIN PASSWORD %L', $1::text, $2::text)",
            role,
            password,
        )
        await conn.execute(statement)
        print(f"set password for role {role}")
    finally:
        await conn.close()


async def lock_database_access(admin_url: str) -> None:
    conn = await asyncpg.connect(admin_url)
    try:
        for db_name, role_name in (
            ("ssads_secure", "api_login"),
            ("ssads_test", "api_login"),
            ("ssads_baseline", "baseline_app"),
        ):
            exists = await conn.fetchval("SELECT 1 FROM pg_database WHERE datname = $1", db_name)
            role_exists = await conn.fetchval("SELECT 1 FROM pg_roles WHERE rolname = $1", role_name)
            if exists and role_exists:
                await conn.execute(f"REVOKE CONNECT ON DATABASE {db_name} FROM PUBLIC")
                await conn.execute(f"GRANT CONNECT ON DATABASE {db_name} TO {role_name}")
        print("restricted CONNECT privileges")
    finally:
        await conn.close()


async def apply(target: str, admin_url: str, database: str, replace: bool) -> None:
    if target == "secure":
        if database not in SECURE_DBS:
            raise SystemExit("secure target must use ssads_secure or ssads_test")
        await ensure_database(admin_url, database)
        await _apply_files(replace_database(admin_url, database), SECURE_FILES, replace)
        return
    if target == "baseline":
        if database not in BASELINE_DBS:
            raise SystemExit("baseline target must use ssads_baseline")
        await ensure_database(admin_url, database)
        await _apply_files(replace_database(admin_url, database), BASELINE_FILES, False)
        return
    raise SystemExit("target must be secure or baseline")


def main() -> None:
    load_dotenv(ROOT / ".env")
    parser = argparse.ArgumentParser(description="Apply SSADS SQL scripts")
    parser.add_argument("--target", choices=("secure", "baseline"), default="secure")
    parser.add_argument("--database", default=None)
    parser.add_argument("--admin-url", default=os.environ.get("SSADS_ADMIN_DATABASE_URL"))
    parser.add_argument("--replace", action="store_true")
    parser.add_argument("--api-password", default=os.environ.get("API_DB_PASSWORD"))
    parser.add_argument("--baseline-password", default=os.environ.get("BASELINE_DB_PASSWORD"))
    parser.add_argument("--lock-connect", action="store_true")
    args = parser.parse_args()
    database = args.database or ("ssads_secure" if args.target == "secure" else "ssads_baseline")
    if not args.admin_url:
        raise SystemExit(
            "SSADS_ADMIN_DATABASE_URL is required (copy .env.example to .env or pass --admin-url)."
        )

    async def run() -> None:
        await apply(args.target, args.admin_url, database, args.replace)
        if args.target == "secure":
            if not args.api_password:
                raise SystemExit("API_DB_PASSWORD is required (set it in .env or pass --api-password).")
            await set_role_password(args.admin_url, "api_login", args.api_password)
        else:
            if not args.baseline_password:
                raise SystemExit(
                    "BASELINE_DB_PASSWORD is required (set it in .env or pass --baseline-password)."
                )
            await set_role_password(args.admin_url, "baseline_app", args.baseline_password)
        if args.lock_connect:
            await lock_database_access(args.admin_url)

    asyncio.run(run())


if __name__ == "__main__":
    main()
