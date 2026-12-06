from datetime import datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field


class OrmModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Page(OrmModel):
    items: list
    limit: int
    offset: int


class TokenResponse(OrmModel):
    access_token: str
    refresh_token: str | None = None
    token_type: str = "bearer"
    expires_in: int
    actor_type: str
    actor_id: int
    job_role: str | None = None
    full_name: str | None = None
    email: str | None = None
    department: str | None = None


class IdentityResponse(OrmModel):
    actor_type: str
    actor_id: int
    job_role: str | None = None
    status: str


class AccountOut(OrmModel):
    account_id: int
    account_number: str
    account_type: str
    currency: str
    balance: Decimal
    status: str
    opened_at: datetime

    @classmethod
    def from_row(cls, row) -> "AccountOut":
        return cls(
            account_id=row["account_id"],
            account_number=row["account_number"],
            account_type=row["account_type"],
            currency=str(row["currency"]).strip(),
            balance=row["balance"],
            status=row["status"],
            opened_at=row["opened_at"],
        )


class TransactionOut(OrmModel):
    transaction_id: int
    account_id: int
    counterpart_account_id: int | None
    tx_type: str
    amount: Decimal
    balance_after: Decimal
    status: str
    created_at: datetime

    @classmethod
    def from_row(cls, row) -> "TransactionOut":
        return cls(
            transaction_id=row["transaction_id"],
            account_id=row["account_id"],
            counterpart_account_id=row["counterpart_account_id"],
            tx_type=row["tx_type"],
            amount=row["amount"],
            balance_after=row["balance_after"],
            status=row["status"],
            created_at=row["created_at"],
        )


class ProfileOut(OrmModel):
    customer_id: int
    first_name: str
    last_name: str
    email: str
    phone: str | None
    status: str
    created_at: datetime


class TransferRequest(OrmModel):
    source_account_number: str = Field(pattern=r"^[0-9]{20}$")
    destination_account_number: str = Field(pattern=r"^[0-9]{20}$")
    amount: Decimal = Field(gt=0, le=Decimal("1000000000.00"))
    idempotency_key: str = Field(pattern=r"^[0-9a-fA-F-]{36}$")

    def amount_ok(self) -> None:
        if self.amount.as_tuple().exponent < -2:
            raise ValueError("amount must have at most 2 decimal places")


class TransferOut(OrmModel):
    transfer_out_id: int
    transfer_in_id: int
    source_account_number: str
    destination_account_number: str
    amount: Decimal
    currency: str
    source_balance: Decimal
    replayed: bool
