"""Async engine for the restricted api_login role. SQL echo stays off so secrets are not logged."""

import ssl

from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from app.core.config import get_settings

_engine: AsyncEngine | None = None


def _connect_args() -> dict:
    settings = get_settings()
    args: dict = {"server_settings": {"application_name": "ssads-api"}}
    if not settings.db_ssl:
        return args
    if not settings.db_ssl_ca:
        raise RuntimeError("DB_SSL is enabled but DB_SSL_CA is missing")
    context = ssl.create_default_context(cafile=settings.db_ssl_ca)
    if settings.db_ssl_cert and settings.db_ssl_key:
        context.load_cert_chain(settings.db_ssl_cert, settings.db_ssl_key)
    # Certificate verification stays at the default. It is not disabled.
    args["ssl"] = context
    return args


def get_engine() -> AsyncEngine:
    global _engine
    if _engine is None:
        settings = get_settings()
        _engine = create_async_engine(
            settings.database_url,
            pool_pre_ping=True,
            pool_size=5,
            max_overflow=5,
            echo=False,
            connect_args=_connect_args(),
        )
    return _engine
