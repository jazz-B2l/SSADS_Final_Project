"""Map known SQLSTATE values to client-safe errors. Unknown errors stay generic."""

import logging

from sqlalchemy.exc import DBAPIError

from app.core.exceptions import Conflict, Forbidden, InvalidRequest, NotFound

logger = logging.getLogger("ssads.db")

_MAP = {
    "42501": Forbidden("You do not have access to this action."),
    "P0002": NotFound("Requested record was not found."),
    "22023": InvalidRequest("The request is not valid."),
    "P0001": Conflict("Insufficient balance."),
    "P0004": Conflict("This idempotency key was already used for a different transfer."),
    "23505": Conflict("A record with these unique details already exists."),
    "23514": InvalidRequest("The request is not valid."),
}


def sqlstate_of(exc: BaseException) -> str | None:
    orig = getattr(exc, "orig", None)
    if orig is not None and getattr(orig, "sqlstate", None):
        return orig.sqlstate
    return getattr(exc, "sqlstate", None)


def raise_mapped(exc: DBAPIError) -> None:
    code = sqlstate_of(exc)
    logger.info("database rejected a statement", extra={"sqlstate": code or "unknown"})
    mapped = _MAP.get(code or "")
    if mapped is None:
        raise
    raise mapped from None
