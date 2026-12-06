"""Password hashing (Argon2id) and TOTP checks. Neither value is logged."""

import secrets

import pyotp
from argon2 import PasswordHasher, Type
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

# OWASP Password Storage Cheat Sheet: Argon2id, 19 MiB, 2 iterations, parallelism 1.
_hasher = PasswordHasher(
    time_cost=2,
    memory_cost=19456,
    parallelism=1,
    hash_len=32,
    salt_len=16,
    type=Type.ID,
)
_dummy_hash: str | None = None
DUMMY_TOTP_SECRET = "AAAAAAAAAAAAAAAA"


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError, VerificationError):
        return False


def dummy_password_hash() -> str:
    global _dummy_hash
    if _dummy_hash is None:
        _dummy_hash = hash_password(secrets.token_urlsafe(32))
    return _dummy_hash


def generate_totp_secret() -> str:
    return pyotp.random_base32()


def verify_totp(secret: str | None, code: str | None) -> bool:
    if not secret or not code:
        return False
    try:
        return bool(pyotp.TOTP(secret).verify(code, valid_window=1))
    except (TypeError, ValueError):
        return False


def consume_dummy_check(password: str, totp_code: str | None) -> None:
    """Spend similar work when the account is missing or locked."""
    verify_password(dummy_password_hash(), password)
    verify_totp(DUMMY_TOTP_SECRET, totp_code or "000000")
