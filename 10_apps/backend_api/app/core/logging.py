"""JSON logs. Authorization headers, bearer tokens, and password hashes are redacted."""

import json
import logging
import re
from datetime import datetime, timezone

_BEARER = re.compile(r"Bearer\s+\S+", re.IGNORECASE)
_HASH = re.compile(r"\$argon2id\$\S+")
_SAFE = {"request_id", "actor_type", "reason", "path", "method", "status", "duration_ms", "sqlstate"}


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        message = _HASH.sub("[redacted-hash]", _BEARER.sub("Bearer [redacted]", record.getMessage()))
        payload: dict[str, object] = {
            "time": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": message,
        }
        for key in _SAFE:
            if key in record.__dict__:
                payload[key] = record.__dict__[key]
        if record.exc_info and record.exc_info[0] is not None:
            payload["exc_type"] = record.exc_info[0].__name__
        return json.dumps(payload, default=str)


def configure_logging(level: str) -> None:
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(level.upper())
    logging.getLogger("uvicorn.access").disabled = True
