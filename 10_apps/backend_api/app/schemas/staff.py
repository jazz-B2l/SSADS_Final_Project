from datetime import datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class StaffCustomerOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    customer_id: int
    display_name: str
    email: str
    phone: str | None
    status: str
    masking: str


class StaffCustomerListItemOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    customer_id: int
    display_name: str
    email: str
    phone: str | None
    status: str
    masking: str
    created_at: datetime | None = None
    account_count: int = 0
    primary_account_masked: str | None = None


class StaffCustomerListPageOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[StaffCustomerListItemOut]
    total: int
    page: int
    page_size: int


class StaffCustomerPiiSummaryOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    customer_id: int
    national_id_masked: str
    date_of_birth_hidden: str
    address_hidden: str


class StaffAccountOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account_id: int
    account_number_masked: str
    account_type: str
    currency: str
    balance: Decimal | None
    status: str
    opened_at: datetime | None = None


class StaffCustomerDetailOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    customer: StaffCustomerListItemOut
    pii: StaffCustomerPiiSummaryOut
    accounts: list[StaffAccountOut]


class PiiRevealRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    field: Literal["national_id", "address"]
    reason: str = Field(min_length=5, max_length=250)


class PiiRevealOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    customer_id: int
    field: Literal["national_id", "address"]
    value: str
    expires_in_seconds: int = 15
    audit_log_id: int


class StaffAccountDirectoryOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account_id: int
    account_number_masked: str
    account_type: str
    currency: str
    status: str
    balance: Decimal | None
    customer_name: str


class StaffTransactionOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    transaction_id: int
    account_number_masked: str
    tx_type: str
    amount: Decimal | None
    status: str
    created_at: datetime


class StaffTransactionDetailOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    transaction_id: int
    account_id: int
    account_number_masked: str
    counterpart_account_id: int | None
    counterpart_masked: str | None
    processed_by: int | None
    processed_by_name: str | None
    idempotency_key: str
    tx_type: str
    amount: Decimal | None
    balance_after: Decimal | None
    status: str
    created_at: datetime
    chain_seq: int
    prev_hash: str | None
    row_hash: str
    chain_status: Literal["verified", "unverified", "broken"]


class StaffAccountContextOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account_id: int
    customer_id: int
    account_number_masked: str
    account_type: str
    currency: str
    balance: Decimal | None
    status: str
    opened_at: datetime | None
    customer_display_name: str
    customer_status: str


class StaffAccountTransactionsOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    account: StaffAccountContextOut
    transactions: list[StaffTransactionDetailOut]


class StaffTransferRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    from_account: int = Field(ge=1)
    to_account: int = Field(ge=1)
    amount: Decimal = Field(gt=0, le=Decimal("50000000.00"))
    idempotency_key: str = Field(pattern=r"^[0-9a-fA-F-]{36}$")

    def amount_ok(self) -> None:
        if self.amount.as_tuple().exponent < -2:
            raise ValueError("amount must have at most 2 decimal places")


class StaffTransferOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: str = "completed"
    transfer_out_id: int
    transfer_in_id: int
    from_account: int
    to_account: int
    amount: Decimal
    currency: str
    source_balance: Decimal
    idempotency_key: str
    replayed: bool


class AccountStatusUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["active", "frozen"]
    reason: str = Field(min_length=5, max_length=250)


class StaffDashboardSummaryOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    total_customers: int
    active_accounts: int
    transactions_today: int


class AccessRecordRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["csv_export", "unauthorized_access"]
    object_type: str = Field(min_length=1, max_length=60)
    object_id: str = Field(default="", max_length=120)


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
    client_ip: str | None = None
    action: str
    table_name: str
    record_id: str | None
    old_data: dict[str, Any] | None = None
    new_data: dict[str, Any] | None = None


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


class LedgerAnchorOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    anchor_id: int
    source: str
    first_id: int
    last_id: int
    row_count: int
    merkle_root: str
    chain_tx_id: str | None
    block_number: int | None
    status: str
    created_at: datetime
    anchored_at: datetime | None


class RootCheckRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source: str
    first_id: int
    last_id: int
    expected_root_hex: str


class RootCheckOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    matches: bool
