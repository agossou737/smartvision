import json

import pytest

from smart_vision_ai.parking.layout import LayoutError, load_layout

SQUARE = [[0.1, 0.1], [0.4, 0.1], [0.4, 0.4], [0.1, 0.4]]


def write(tmp_path, data):
    path = tmp_path / "layout.json"
    path.write_text(json.dumps(data))
    return path


def valid_layout():
    return {
        "zones": [{"id": 1, "name": "Parking A", "type": "PARKING", "polygon": SQUARE}],
        "spaces": [{"id": 10, "label": "A01", "zone_id": 1, "polygon": SQUARE}],
    }


def test_loads_zones_and_spaces(tmp_path):
    layout = load_layout(write(tmp_path, valid_layout()))

    assert layout.zones[0].type == "PARKING"
    assert layout.spaces[0].label == "A01"
    assert layout.spaces[0].unavailable is False
    assert layout.restricted_grace_seconds == 10


def test_polygons_scale_to_pixels(tmp_path):
    layout = load_layout(write(tmp_path, valid_layout()))

    assert layout.zones[0].pixel_polygon(1000, 500).tolist() == [[100, 50], [400, 50], [400, 200], [100, 200]]


@pytest.mark.parametrize(
    ("change", "message"),
    [
        (lambda d: d["zones"][0].update(type="GARAGE"), "type"),
        (lambda d: d["zones"][0].update(polygon=[[0.1, 0.1], [0.2, 0.2]]), "at least 3 points"),
        (lambda d: d["zones"][0].update(polygon=[[0.1, 0.1], [1.4, 0.1], [0.4, 0.4]]), "between 0 and 1"),
        (lambda d: d["spaces"][0].update(zone_id=99), "zone 99"),
        (lambda d: d["zones"].append(dict(d["zones"][0])), "duplicate zone id 1"),
        (lambda d: d["spaces"].append(dict(d["spaces"][0])), "duplicate space id 10"),
    ],
)
def test_rejects_invalid_layouts(tmp_path, change, message):
    data = valid_layout()
    change(data)

    with pytest.raises(LayoutError, match=message):
        load_layout(write(tmp_path, data))


def test_rejects_malformed_json(tmp_path):
    path = tmp_path / "layout.json"
    path.write_text("{not json")

    with pytest.raises(LayoutError, match="layout.json"):
        load_layout(path)


@pytest.mark.parametrize("content", ['[]', '{"zones": [{"type": "PARKING", "polygon": [[0, 0], [1, 0], [1, 1]]}]}', '{"zones": [{"id": 1, "type": "PARKING", "polygon": [5, 6, 7]}]}'])
def test_rejects_wrongly_shaped_layouts(tmp_path, content):
    path = tmp_path / "layout.json"
    path.write_text(content)

    with pytest.raises(LayoutError, match="layout.json"):
        load_layout(path)
