import os

import pytest
from cryptography.exceptions import InvalidTag

from app.core.crypto import decrypt_secret, encrypt_secret

KEY = os.urandom(32)


def test_round_trip():
    assert decrypt_secret(encrypt_secret("rtsp://user:secret@cam/stream", KEY), KEY) == "rtsp://user:secret@cam/stream"


def test_each_encryption_uses_a_fresh_nonce():
    assert encrypt_secret("same", KEY) != encrypt_secret("same", KEY)


def test_tampered_ciphertext_is_rejected():
    blob = bytearray(encrypt_secret("value", KEY))
    blob[-1] ^= 1

    with pytest.raises(InvalidTag):
        decrypt_secret(bytes(blob), KEY)
