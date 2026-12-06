"""Client-facing errors. Database text and secrets are not returned."""

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import DBAPIError

from app.core.exceptions import AuthFailed, Conflict, Forbidden, InvalidRequest, NotFound

logger = logging.getLogger("ssads.errors")


def _request_id(request: Request) -> str:
    return getattr(request.state, "request_id", "-")


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError):
        errors = [{"loc": list(err["loc"]), "msg": err["msg"]} for err in exc.errors()]
        return JSONResponse(
            status_code=422,
            content={"detail": "Invalid request.", "errors": errors, "request_id": _request_id(request)},
        )

    @app.exception_handler(AuthFailed)
    async def auth_failed(request: Request, _exc: AuthFailed):
        return JSONResponse(
            status_code=401,
            content={
                "detail": "Invalid email, password, or verification code.",
                "request_id": _request_id(request),
            },
        )

    @app.exception_handler(Forbidden)
    async def forbidden(request: Request, exc: Forbidden):
        return JSONResponse(
            status_code=403,
            content={"detail": exc.detail, "request_id": _request_id(request)},
        )

    @app.exception_handler(NotFound)
    async def missing(request: Request, exc: NotFound):
        return JSONResponse(
            status_code=404,
            content={"detail": exc.detail, "request_id": _request_id(request)},
        )

    @app.exception_handler(Conflict)
    async def conflict(request: Request, exc: Conflict):
        return JSONResponse(
            status_code=409,
            content={"detail": exc.detail, "request_id": _request_id(request)},
        )

    @app.exception_handler(InvalidRequest)
    async def invalid(request: Request, exc: InvalidRequest):
        return JSONResponse(
            status_code=422,
            content={"detail": exc.detail, "request_id": _request_id(request)},
        )

    @app.exception_handler(DBAPIError)
    async def database_error(request: Request, exc: DBAPIError):
        code = getattr(getattr(exc, "orig", None), "sqlstate", None)
        logger.info("unhandled database error", extra={"sqlstate": code or "unknown", "request_id": _request_id(request)})
        return JSONResponse(
            status_code=500,
            content={"detail": "Internal server error.", "request_id": _request_id(request)},
        )

    @app.exception_handler(Exception)
    async def unhandled(request: Request, exc: Exception):
        logger.info(
            "unhandled error",
            extra={"request_id": _request_id(request), "sqlstate": type(exc).__name__},
        )
        return JSONResponse(
            status_code=500,
            content={"detail": "Internal server error.", "request_id": _request_id(request)},
        )
