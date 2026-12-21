"""Writes the API contract to docs/architecture/openapi.json, the source of the frontend's generated client."""
import json
from pathlib import Path

from app.main import create_app

CONTRACT = Path(__file__).parents[2] / "docs" / "architecture" / "openapi.json"

if __name__ == "__main__":
    CONTRACT.write_text(json.dumps(create_app().openapi(), indent=2, sort_keys=True) + "\n")
    print(f"wrote {CONTRACT}")
