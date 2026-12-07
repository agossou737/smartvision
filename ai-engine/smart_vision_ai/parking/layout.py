import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np

ZONE_TYPES = ("PARKING", "TRAFFIC", "ENTRY", "EXIT", "RESTRICTED", "LOADING")

Polygon = tuple[tuple[float, float], ...]


class LayoutError(ValueError):
    pass


def _pixels(polygon: Polygon, width: int, height: int) -> np.ndarray:
    return np.round(np.array(polygon, dtype=float) * [width, height]).astype(np.int32)


@dataclass(frozen=True)
class Zone:
    id: int
    name: str
    type: str
    polygon: Polygon

    def pixel_polygon(self, width: int, height: int) -> np.ndarray:
        return _pixels(self.polygon, width, height)


@dataclass(frozen=True)
class ParkingSpace:
    id: int
    label: str
    zone_id: int | None
    polygon: Polygon
    unavailable: bool = False

    def pixel_polygon(self, width: int, height: int) -> np.ndarray:
        return _pixels(self.polygon, width, height)


@dataclass(frozen=True)
class ParkingLayout:
    """Zones and parking spaces of one camera, in coordinates normalised to [0, 1] so they survive resolution changes."""

    zones: tuple[Zone, ...] = ()
    spaces: tuple[ParkingSpace, ...] = ()
    restricted_grace_seconds: float = 10.0


def load_layout(path: Path) -> ParkingLayout:
    """Reads and validates a camera layout JSON file (same shape as the future camera_zones / parking_spaces tables)."""
    try:
        data = json.loads(Path(path).read_text())
    except (OSError, json.JSONDecodeError) as error:
        raise LayoutError(f"cannot read layout {path}: {error}") from error
    return parse_layout(data, origin=str(path))


def parse_layout(data: dict, *, origin: str = "layout") -> ParkingLayout:
    """Validates a layout already decoded from JSON, such as the backend's /cameras/{id}/layout answer."""
    try:
        return _parse(data)
    except LayoutError:
        raise
    except (AttributeError, KeyError, TypeError, ValueError) as error:
        raise LayoutError(f"invalid layout {origin}: {type(error).__name__} {error}") from error


def _parse(data: dict) -> ParkingLayout:
    zones = tuple(_zone(item) for item in data.get("zones", []))
    spaces = tuple(_space(item) for item in data.get("spaces", []))
    _check_unique("zone", [zone.id for zone in zones])
    _check_unique("space", [space.id for space in spaces])
    zone_ids = {zone.id for zone in zones}
    for space in spaces:
        if space.zone_id is not None and space.zone_id not in zone_ids:
            raise LayoutError(f"space {space.id} refers to unknown zone {space.zone_id}")

    grace = float(data.get("restricted_grace_seconds", 10.0))
    if grace < 0:
        raise LayoutError("restricted_grace_seconds must not be negative")
    return ParkingLayout(zones=zones, spaces=spaces, restricted_grace_seconds=grace)


def _zone(item: dict) -> Zone:
    if item.get("type") not in ZONE_TYPES:
        raise LayoutError(f"zone {item.get('id')}: type must be one of {', '.join(ZONE_TYPES)}, got {item.get('type')!r}")
    return Zone(
        id=int(item["id"]),
        name=str(item.get("name", "")),
        type=item["type"],
        polygon=_polygon(item, "zone"),
    )


def _space(item: dict) -> ParkingSpace:
    zone_id = item.get("zone_id")
    return ParkingSpace(
        id=int(item["id"]),
        label=str(item.get("label", item["id"])),
        zone_id=None if zone_id is None else int(zone_id),
        polygon=_polygon(item, "space"),
        unavailable=bool(item.get("unavailable", False)),
    )


def _polygon(item: dict, kind: str) -> Polygon:
    points = item.get("polygon") or []
    if len(points) < 3:
        raise LayoutError(f"{kind} {item.get('id')}: polygon needs at least 3 points")
    if not all(len(point) == 2 and all(0.0 <= float(v) <= 1.0 for v in point) for point in points):
        raise LayoutError(f"{kind} {item.get('id')}: coordinates must be between 0 and 1")
    return tuple((float(x), float(y)) for x, y in points)


def _check_unique(kind: str, ids: list[int]) -> None:
    seen = set()
    for identifier in ids:
        if identifier in seen:
            raise LayoutError(f"duplicate {kind} id {identifier}")
        seen.add(identifier)
