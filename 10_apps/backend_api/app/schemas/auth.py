from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class CustomerLogin(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)
    totp_code: str | None = Field(default=None, pattern=r"^[0-9]{6}$")


class EmployeeLogin(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)
    totp_code: str = Field(pattern=r"^[0-9]{6}$")


class EmployeeLoginChallengeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class EmployeeLoginChallengeOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    challenge_token: str
    requires_mfa: bool = True
    expires_at: datetime


class EmployeeMfaVerifyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    challenge_token: str = Field(min_length=20, max_length=4000)
    totp_code: str = Field(pattern=r"^[0-9]{6}$")


class ReauthRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    password: str = Field(min_length=1, max_length=128)


class RegisterRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: EmailStr
    password: str = Field(min_length=8, max_length=256)
    full_name: str = Field(min_length=1, max_length=120)
    role: Literal["customer", "staff"] = "customer"
    job_role: Literal["customer_service", "teller", "manager", "auditor"] = "teller"
    department: str = Field(default="Retail", min_length=1, max_length=80)


class RegisterOut(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: str
    actor_type: str
    actor_id: int
    email: str
    role: str
    account_number: str | None = None
    totp_secret: str | None = None
    totp_uri: str | None = None


class RefreshRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    refresh_token: str = Field(min_length=20, max_length=4000)
