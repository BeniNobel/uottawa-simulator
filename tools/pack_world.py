"""Pack baked map, height, terrain, and building styles into one gzip asset.

The source outputs remain available to the build and audit tools. The browser
receives only world.pack.gz after the production build prunes those inputs.
"""

import argparse
import gzip
import json
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public" / "data"
OUTPUT = DATA / "world.pack.gz"
HEADER = struct.Struct("<8sIII")
SOURCE_FILES = (
    "campus-map.json", "buildings.json", "terrain.json", "terrain.bin"
)


def read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def pack() -> None:
    map_data = read_json(DATA / "campus-map.json")
    buildings = read_json(DATA / "buildings.json")
    terrain_meta = read_json(DATA / "terrain.json")
    archetypes = read_json(ROOT / "data/styles/archetypes.json")
    styles = read_json(ROOT / "data/styles/buildings.json")
    terrain = (DATA / "terrain.bin").read_bytes()
    if any(item.get("version") != 1 for item in
           (map_data, buildings, terrain_meta, archetypes, styles)):
        raise ValueError("Unsupported world source version")
    if len(terrain) != terrain_meta["width"] * terrain_meta["height"] * 2:
        raise ValueError("Terrain grid size does not match its metadata")
    manifest = {
        "version": 1,
        "map": map_data,
        "measurements": buildings,
        "terrain": terrain_meta,
        "styles": {
            "archetypes": archetypes["archetypes"],
            "buildings": styles["buildings"],
        },
    }
    encoded = json.dumps(manifest, separators=(",", ":"),
                         ensure_ascii=False).encode("utf-8")
    payload = HEADER.pack(b"UOWORLD1", 1, len(encoded), len(terrain)) + encoded + terrain
    OUTPUT.write_bytes(gzip.compress(payload, compresslevel=9, mtime=0))
    print(f"Packed {len(map_data['buildings'])} buildings and "
          f"{len(map_data.get('entrances', []))} entrances: "
          f"{len(payload):,} -> {OUTPUT.stat().st_size:,} bytes")


def prune_dist() -> None:
    dist_data = ROOT / "dist/data"
    if not (dist_data / OUTPUT.name).is_file():
        raise FileNotFoundError("Production world pack is missing")
    for name in SOURCE_FILES:
        (dist_data / name).unlink(missing_ok=True)
    print("Removed unpacked world inputs from dist/data")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prune-dist", action="store_true")
    args = parser.parse_args()
    prune_dist() if args.prune_dist else pack()
