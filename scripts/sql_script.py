"""Split a PostgreSQL script into statements without executing it."""

from __future__ import annotations

import re
from pathlib import Path


def split_sql(script: str) -> list[str]:
    statements: list[str] = []
    buf: list[str] = []
    i = 0
    n = len(script)
    dollar: str | None = None
    in_single = False
    in_line = False
    in_block = False

    while i < n:
        ch = script[i]
        nxt = script[i + 1] if i + 1 < n else ""

        if in_line:
            buf.append(ch)
            if ch == "\n":
                in_line = False
            i += 1
            continue
        if in_block:
            buf.append(ch)
            if ch == "*" and nxt == "/":
                buf.append(nxt)
                i += 2
                in_block = False
                continue
            i += 1
            continue
        if dollar is not None:
            if script.startswith(dollar, i):
                buf.append(dollar)
                i += len(dollar)
                dollar = None
                continue
            buf.append(ch)
            i += 1
            continue
        if in_single:
            buf.append(ch)
            if ch == "'":
                if nxt == "'":
                    buf.append(nxt)
                    i += 2
                    continue
                in_single = False
            i += 1
            continue
        if ch == "-" and nxt == "-":
            buf.append("--")
            i += 2
            in_line = True
            continue
        if ch == "/" and nxt == "*":
            buf.append("/*")
            i += 2
            in_block = True
            continue
        if ch == "'":
            in_single = True
            buf.append(ch)
            i += 1
            continue
        if ch == "$":
            j = i + 1
            while j < n and (script[j].isalnum() or script[j] == "_"):
                j += 1
            if j < n and script[j] == "$":
                dollar = script[i : j + 1]
                buf.append(dollar)
                i = j + 1
                continue
        if ch == ";":
            statement = "".join(buf).strip()
            if _executable(statement):
                statements.append(statement)
            buf = []
            i += 1
            continue
        buf.append(ch)
        i += 1

    tail = "".join(buf).strip()
    if _executable(tail):
        statements.append(tail)
    return statements


def _executable(statement: str) -> bool:
    if not statement:
        return False
    without_line = re.sub(r"--.*?$", "", statement, flags=re.MULTILINE)
    without_block = re.sub(r"/\*.*?\*/", "", without_line, flags=re.DOTALL)
    return bool(without_block.strip())


def load_statements(path: Path) -> list[str]:
    return split_sql(path.read_text(encoding="utf-8"))


def load_dotenv(env_path: Path | None = None) -> None:
    """Populate missing os.environ values from a .env file without overriding shell exports."""
    import os

    candidate = env_path or (Path(__file__).resolve().parents[1] / ".env")
    if not candidate.is_file():
        return
    for raw_line in candidate.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if not key:
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        os.environ.setdefault(key, value)
