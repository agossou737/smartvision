from datetime import datetime

from sqlalchemy import DateTime
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    """Mirrors migrations/versions; the migrations, not these classes, own the schema."""

    type_annotation_map = {datetime: DateTime(timezone=True), dict: JSONB(none_as_null=True), list: JSONB(none_as_null=True)}
