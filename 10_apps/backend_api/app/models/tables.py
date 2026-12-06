"""Columns the API is allowed to read. Credential secrets are not mapped here."""

from sqlalchemy import BigInteger, Boolean, Column, DateTime, Integer, LargeBinary, MetaData, Numeric, Table, Text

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
    Column("client_ip", Text),
    Column("action", Text),
    Column("table_name", Text),
    Column("record_id", Text),
    Column("old_data", Text),
    Column("new_data", Text),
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

ledger_anchors = Table(
    "ledger_anchors",
    metadata,
    Column("anchor_id", BigInteger),
    Column("source", Text),
    Column("first_id", BigInteger),
    Column("last_id", BigInteger),
    Column("row_count", Integer),
    Column("merkle_root", LargeBinary),
    Column("chain_tx_id", Text),
    Column("block_number", BigInteger),
    Column("status", Text),
    Column("created_at", DateTime(timezone=True)),
    Column("anchored_at", DateTime(timezone=True)),
    schema="audit",
)
