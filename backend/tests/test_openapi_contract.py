import json
from pathlib import Path

from app.main import create_app

CONTRACT = Path(__file__).parents[2] / "docs" / "architecture" / "openapi.json"


def test_committed_contract_matches_the_app(settings):
    # Run `.venv/bin/python scripts/export_openapi.py` after any API change.
    assert json.loads(CONTRACT.read_text()) == create_app(settings).openapi()
