from typing import Annotated, ClassVar

from annotated_types import Ge, Le
from pydantic import BaseModel, model_validator

BIGINT_MAX = 2**63 - 1
# Every database id: bounded so an oversized value is a 422, not a PostgreSQL overflow.
Id = Annotated[int, Ge(1), Le(BIGINT_MAX)]


class PartialUpdate(BaseModel):
    """PATCH body: omitted fields stay unchanged; null is accepted only for the columns listed in `nullable`."""

    nullable: ClassVar[frozenset[str]] = frozenset()

    @model_validator(mode="before")
    @classmethod
    def _no_null_on_required(cls, data):
        if isinstance(data, dict):
            nulls = sorted(name for name, value in data.items() if value is None and name not in cls.nullable)
            if nulls:
                raise ValueError(f"fields cannot be null: {', '.join(nulls)}")
        return data
