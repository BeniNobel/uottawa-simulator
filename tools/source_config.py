"""Shared inputs and geographic extent for the uOttawa world-data builders.

Keep WORLD_ORIGIN aligned with src/data/campus.ts until the origin is moved to a
single generated manifest. Coordinates are WGS84 [longitude, latitude].
"""

from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parent.parent
RAW_DATA_DIR = PROJECT_ROOT / "data" / "raw"
PUBLIC_DATA_DIR = PROJECT_ROOT / "public" / "data"
OSM_MAIN_EXTRACT = RAW_DATA_DIR / "uottawa-lees.osm"
OSM_NORTH_EXTRACT = RAW_DATA_DIR / "uottawa-north.osm"
CAMPUS_MAP_OUTPUT = PUBLIC_DATA_DIR / "campus-map.json"
WORLD_ORIGIN = (-75.68631246685982, 45.42435359720884)  # Tabaret Hall

# The rectangular output area contains main campus, the Lees connection, and
# the northern residences. Only features in the campus/route coverage are kept.
MAP_BOUNDS = (-75.6885, 45.4138, -75.6628, 45.4315)
MAIN_CAMPUS = (-75.6885, 45.4180, -75.6775, 45.4265)
LEES_ROUTE = (
    (-75.68236, 45.42057),
    (-75.6785, 45.4189),
    (-75.6740, 45.4178),
    (-75.67062, 45.41642),
    (-75.6660, 45.4158),
)
ROUTE_WIDTH_METERS = 245
RESIDENCE_ROUTES = (
    ((-75.68431, 45.42513), (-75.68601, 45.42838), (-75.68312, 45.43033)),
    ((-75.68028, 45.42679), (-75.68312, 45.43033)),
)
RESIDENCE_ROUTE_WIDTH_METERS = 170


def osm_id(kind: str, identifier: str) -> str:
    """Return a stable type-qualified OSM ID, e.g. w123 or n456."""
    return f"{kind[0]}{identifier}"
