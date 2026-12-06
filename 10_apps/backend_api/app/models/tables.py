"""Columns the API is allowed to read. Credential secrets are not mapped here."""

from sqlalchemy import BigInteger, Boolean, Column, DateTime, MetaData, Numeric, Table, Text

metadata = MetaData()

customers = Table(
    "customers",
    metadata,
    Column("customer_id", BigInteger),
    Column("first_name", Text),
    Column("last_name", Text),
    Column("email", Text),
    Column("phone", Text),
    Column("status", Text),
    Column("created_at", DateTime(timezone=True)),
    schema="bank",
)

accounts = Table(
    "accounts",
    metadata,
    Column("account_id", BigInteger),
    Column("customer_id", BigInteger),
    Column("account_number", Text),
    Column("account_type", Text),
    Column("currency", Text),
    Column("balance", Numeric(15, 2)),
    Column("status", Text),
    Column("opened_at", DateTime(timezone=True)),
    schema="bank",
)

transactions = Table(
    "transactions",
    metadata,
    Column("transaction_id", BigInteger),
    Column("account_id", BigInteger),
    Column("counterpart_account_id", BigInteger),
    Column("tx_type", Text),
    Column("amount", Numeric(15, 2)),
    Column("balance_after", Numeric(15, 2)),
    Column("status", Text),
    Column("created_at", DateTime(timezone=True)),
    schema="bank",
)

login_events = Table(
    "login_events",
    metadata,
    Column("event_id", BigInteger),
    Column("event_time", DateTime(timezone=True)),
    Column("actor_type", Text),
    Column("actor_id", BigInteger),
    Column("channel", Text),
    Column("success", Boolean),
    Column("reason", Text),
    Column("client_ip", Text),
    schema="bank",
)

audit_logs = Table(
    "audit_logs",
    metadata,
    Column("log_id", BigInteger),
    Column("event_time", DateTime(timezone=True)),
    Column("actor_type", Text),
    Column("actor_id", BigInteger),
    Column("db_user", Text),
    Column("action", Text),
    Column("table_name", Text),
    Column("record_id", Text),
    schema="audit",
)

access_events = Table(
    "access_events",
    metadata,
    Column("event_id", BigInteger),
    Column("event_time", DateTime(timezone=True)),
    Column("actor_type", Text),
    Column("actor_id", BigInteger),
    Column("action", Text),
    Column("object_type", Text),
    Column("object_id", Text),
    Column("request_id", Text),
    schema="audit",
)
