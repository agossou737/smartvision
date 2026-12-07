import pytest

from app.core.pagination import decode_cursor, encode_cursor
from app.core.problems import BadRequest


def test_cursor_round_trip():
    assert decode_cursor(encode_cursor(["2026-12-07T10:00:00+00:00", 42])) == ["2026-12-07T10:00:00+00:00", 42]


@pytest.mark.parametrize("cursor", ["garbage", "", "e30", "!!!"])
def test_unreadable_cursors_are_bad_requests(cursor):
    with pytest.raises(BadRequest):
        decode_cursor(cursor)
