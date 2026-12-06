"""Tests for scripts/seed_demo.py date serialization and idempotent seeding."""

import sys
from contextlib import asynccontextmanager
from datetime import date, datetime
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "scripts"))

import seed_demo  # noqa: E402
from synthetic_identities import CUSTOMERS  # noqa: E402


class _FakeConn:
    def __init__(self, *, preseeded_first_customer: bool = False):
        self.executed: list[tuple[str, tuple]] = []
        self.in_tx = False
        self.closed = False
        self.preseeded_first_customer = preseeded_first_customer
        self._next_emp_id = 1
        self._next_cust_id = 1
        self._next_acct_id = 1

    @asynccontextmanager
    async def transaction(self):
        self.in_tx = True
        try:
            yield
        finally:
            self.in_tx = False

    async def execute(self, query: str, *args):
        self.executed.append((query, args))

    async def fetchval(self, query: str, *args):
        self.executed.append((query, args))
        if "INSERT INTO bank.employees" in query:
            if self.preseeded_first_customer:
                return None
            val = self._next_emp_id
            self._next_emp_id += 1
            return val
        if "SELECT employee_id FROM bank.employees" in query:
            return 1
        if "INSERT INTO bank.customers" in query:
            if self.preseeded_first_customer and args[2] == CUSTOMERS[0]["email"]:
                return None
            val = self._next_cust_id
            self._next_cust_id += 1
            return val
        if "SELECT customer_id FROM bank.customers" in query:
            return 1
        if "INSERT INTO bank.accounts" in query:
            val = self._next_acct_id
            self._next_acct_id += 1
            return val
        return None

    async def fetchrow(self, query: str, *args):
        self.executed.append((query, args))
        return {"replayed": False}

    async def close(self):
        self.closed = True


def test_parse_dob_converts_iso_strings_to_date():
    parsed = seed_demo.parse_dob("1992-04-12")
    assert isinstance(parsed, date)
    assert not isinstance(parsed, datetime)
    assert parsed == date(1992, 4, 12)
    assert seed_demo.parse_dob(parsed) == parsed


@pytest.mark.asyncio
async def test_seed_passes_date_objects_and_handles_partial_seed():
    fake_conn = _FakeConn(preseeded_first_customer=True)
    with patch("seed_demo.asyncpg.connect", new=AsyncMock(return_value=fake_conn)):
        await seed_demo.seed("postgresql://unused/ssads_secure", "test-pii-key-16-chars")

    assert fake_conn.closed is True
    pii_inserts = [
        args for sql, args in fake_conn.executed if "INSERT INTO bank.customer_pii" in sql
    ]
    assert len(pii_inserts) == len(CUSTOMERS)
    for idx, args in enumerate(pii_inserts):
        dob_arg = args[2]
        assert isinstance(dob_arg, date)
        assert not isinstance(dob_arg, datetime)
        assert dob_arg == date.fromisoformat(CUSTOMERS[idx]["dob"])
