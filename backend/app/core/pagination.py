import base64
import binascii
import json
from datetime import datetime
from uuid import UUID

from pydantic import BaseModel
from sqlalchemy import Select, tuple_
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.problems import BadRequest
from app.schemas.common import BIGINT_MAX

DEFAULT_LIMIT = 50
MAX_LIMIT = 200


class Page[T](BaseModel):
    items: list[T]
    next_cursor: str | None


def encode_cursor(values: list) -> str:
    return base64.urlsafe_b64encode(json.dumps(values, default=str).encode()).decode().rstrip("=")


def decode_cursor(cursor: str) -> list:
    try:
        values = json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
    except (binascii.Error, ValueError) as error:
        raise BadRequest("invalid cursor") from error
    if not isinstance(values, list) or not values:
        raise BadRequest("invalid cursor")
    return values


def _parse(value, python_type):
    if python_type is datetime:
        return datetime.fromisoformat(value)
    if python_type is UUID:
        return UUID(value)
    if python_type is int:
        if not isinstance(value, int) or isinstance(value, bool) or not 0 <= value <= BIGINT_MAX:
            raise ValueError("cursor id out of range")
        return value
    return python_type(value)


async def paginate(session: AsyncSession, statement: Select, columns: list, *, descending: bool, cursor: str | None, limit: int):
    """Keyset pagination on `columns` (all sorted the same way, the last one unique)."""
    if cursor:
        raw = decode_cursor(cursor)
        if len(raw) != len(columns):
            raise BadRequest("invalid cursor")
        try:
            values = [_parse(value, column.type.python_type) for value, column in zip(raw, columns)]
        except (AttributeError, OverflowError, TypeError, ValueError) as error:
            raise BadRequest("invalid cursor") from error
        key = tuple_(*columns)
        statement = statement.where(key < tuple_(*values) if descending else key > tuple_(*values))
    order = [column.desc() if descending else column.asc() for column in columns]
    rows = list((await session.execute(statement.order_by(*order).limit(limit + 1))).scalars())
    items, more = rows[:limit], len(rows) > limit
    next_cursor = encode_cursor([getattr(items[-1], column.key) for column in columns]) if more else None
    return items, next_cursor
