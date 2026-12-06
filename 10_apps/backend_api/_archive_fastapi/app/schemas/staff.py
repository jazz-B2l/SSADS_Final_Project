from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict


class StaffCustomerOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    customer_id: int
    display_name: str
    email: str
    phone: str | None
    status: str
    masking: str


class StaffAccountOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account_id: int
    account_number_masked: str
    account_type: str
    currency: str
    balance: Decimal | None
    status: str


class StaffTransactionOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    transaction_id: int
    account_number_masked: str
    tx_type: str
    amount: Decimal | None
    status: str
    created_at: datetime


class LoginEventOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    event_id: int
    event_time: datetime
    actor_type: str
    actor_id: int | None
    channel: str
    success: bool
    reason: str | None
    client_ip: str | None


class AuditLogOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    log_id: int
    event_time: datetime
    actor_type: str
    actor_id: int | None
    db_user: str
    action: str
    table_name: str
    record_id: str | None


class AccessEventOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    event_id: int
    event_time: datetime
    actor_type: str
    actor_id: int | None
    action: str
    object_type: str
    object_id: str | None
    request_id: str | None


class AuditSummaryOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    failed_logins_24h: int
    successful_logins_24h: int
    audit_events_24h: int
    access_events_24h: int


class ChainBreakOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account_id: int
    transaction_id: int
    problem: str


class ChainStatusOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    intact: bool
    breaks: list[ChainBreakOut]


class RootCheckRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source: str
    first_id: int
    last_id: int
    expected_root_hex: str


class RootCheckOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    matches: bool
