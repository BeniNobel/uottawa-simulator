"""Match Ontario's 2019-20 LiDAR surface model to OSM building footprints.

This produces measured ground and robust roof statistics, plus a conservative
roof-shape estimate. DSM returns may include trees or rooftop equipment, so
every record carries a confidence flag and can be corrected in the overrides.
"""

import argparse
import json
import math
from contextlib import ExitStack
from pathlib import Path

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.features import geometry_mask
from rasterio.merge import merge
from rasterio.windows import Window, from_bounds, transform as window_transform
from remotezip import RemoteZip

from build_roofs import roof_shape
from build_terrain import SOURCE_CRS, grid_extent, relevant_tiles
from elevation_common import to_world
from source_config import CAMPUS_MAP_OUTPUT, PROJECT_ROOT, PUBLIC_DATA_DIR


SOURCE_URL = "https://ws.gisetl.lrc.gov.on.ca/fmedatadownload/Packages/Ottawa-Gatineau-DSM-08.zip"
OVERRIDES = PROJECT_ROOT / "data" / "overrides" / "buildings.json"


def terrain_sampler(directory):
    meta = json.loads((directory / "terrain.json").read_text())
    values = np.fromfile(directory / "terrain.bin", dtype="<i2").reshape(meta["height"], meta["width"])
    def sample(x, z):
        gx = np.clip((x - meta["x0"]) / meta["step"], 0, meta["width"] - 1)
        gz = np.clip((z - meta["z0"]) / meta["step"], 0, meta["height"] - 1)
        i, j = min(int(gx), meta["width"] - 2), min(int(gz), meta["height"] - 2)
        u, v = gx - i, gz - j
        return (meta["originElevationMetres"] + (
            values[j, i] * (1-u) * (1-v) + values[j, i+1] * u * (1-v) +
            values[j+1, i] * (1-u) * v + values[j+1, i+1] * u * v) / 100)
    return sample, meta["originElevationMetres"]


def edge_ground(outline, sample):
    points = [to_world(*p) for p in outline]
    heights = []
    for a, b in zip(points, points[1:] + points[:1]):
        length = math.dist(a, b)
        for index in range(max(1, math.ceil(length / 4))):
            t = index / max(1, math.ceil(length / 4))
            heights.append(sample(a[0] + (b[0] - a[0]) * t,
                                  a[1] + (b[1] - a[1]) * t))
    return float(np.median(heights))


def measure(building, array, transform, project, ground_sample, baseline):
    outline = building["outline"]
    ground_absolute = edge_ground(outline, ground_sample)
    ground = round(ground_absolute - baseline, 2)
    polygon = [project.transform(lon, lat) for lon, lat in outline]
    xs, ys = zip(*polygon)
    raw = from_bounds(min(xs), min(ys), max(xs), max(ys), transform)
    col0 = max(0, math.floor(raw.col_off))
    row0 = max(0, math.floor(raw.row_off))
    col1 = min(array.shape[1], math.ceil(raw.col_off + raw.width))
    row1 = min(array.shape[0], math.ceil(raw.row_off + raw.height))
    if col1 <= col0 or row1 <= row0:
        return None
    window = Window(col0, row0, col1 - col0, row1 - row0)
    crop = array[row0:row1, col0:col1]
    mask = geometry_mask([{"type": "Polygon", "coordinates": [polygon + [polygon[0]]]}],
                         out_shape=crop.shape, transform=window_transform(window, transform), invert=True)
    valid = mask & np.isfinite(crop) & (crop > ground_absolute + 2.2) & (crop < ground_absolute + 180)
    count = int(valid.sum())
    coverage = count / max(int(mask.sum()), 1)
    if count < 12 or coverage < 0.18:
        return {"ground": ground, "eave": None, "median": None, "max": None,
                "roof": "unknown", "ridgeDeg": None, "roofConfidence": "low", "confidence": "low",
                "samples": count, "coverage": round(coverage, 3)}
    rows, cols = np.nonzero(valid)
    heights = crop[valid] - ground_absolute
    p15, p50, p95 = np.percentile(heights, [15, 50, 95])
    shape, ridge, shape_confidence = roof_shape(heights, rows, cols,
                                                abs(transform.a), abs(transform.e))
    confidence = "high" if coverage >= 0.72 and count >= 100 and shape_confidence == "high" else \
                 "medium" if coverage >= 0.45 and count >= 35 else "low"
    return {"ground": ground, "eave": round(float(p15), 2),
            "median": round(float(p50), 2), "max": round(float(p95), 2),
            "roof": shape, "ridgeDeg": ridge, "roofConfidence": shape_confidence,
            "confidence": confidence,
            "samples": count, "coverage": round(coverage, 3)}


def bake(map_path, terrain_dir, cache_dir, output_path, overrides_path):
    campus = json.loads(map_path.read_text())
    overrides = json.loads(overrides_path.read_text())
    if overrides.get("version") != 1:
        raise ValueError("Unsupported building override version")
    ground_sample, baseline = terrain_sampler(terrain_dir)
    cache_dir.mkdir(parents=True, exist_ok=True)
    with RemoteZip(SOURCE_URL) as archive:
        tiles = relevant_tiles(archive.namelist(), grid_extent())
        for index, name in enumerate(tiles, 1):
            path = cache_dir / name
            if not path.exists():
                path.write_bytes(archive.read(name))
            print(f"{index}/{len(tiles)} {name}", flush=True)
    project = Transformer.from_crs("EPSG:4326", SOURCE_CRS, always_xy=True)
    with ExitStack() as stack:
        sources = [stack.enter_context(rasterio.open(cache_dir / name)) for name in tiles]
        if any(str(source.crs) != SOURCE_CRS for source in sources):
            raise RuntimeError("Unexpected DSM coordinate system")
        # The DSM's nodata sentinel is at float32's negative limit. Passing it
        # through merge unchanged makes rasterio leave the mosaic at zero.
        mosaic, transform = merge(sources, nodata=np.nan, masked=True)
        array = mosaic[0].filled(np.nan).astype(np.float32)
    results = {}
    for building in campus["buildings"]:
        key = building.get("osmId", f'w{building["id"]}')
        result = measure(building, array, transform, project, ground_sample, baseline)
        if result is None:
            continue
        correction = overrides["buildings"].get(key)
        if correction:
            source_note = correction.get("source")
            if not isinstance(source_note, str) or not source_note.strip():
                raise ValueError(f"Building override {key} needs a source note")
            result.update({field: value for field, value in correction.items() if field != "source"})
            result["override"] = True
            result["overrideSource"] = source_note
        results[key] = result
    unknown = set(overrides["buildings"]) - set(results)
    if unknown:
        raise ValueError(f"Overrides have no matching OSM building: {sorted(unknown)}")
    output = {"version": 1, "source": "Ontario Ottawa-Gatineau 2019-20 DSM Package 08",
              "sourceUrl": SOURCE_URL, "verticalDatum": "CGVD2013",
              "terrainOriginElevationMetres": baseline, "tiles": tiles,
              "buildings": results}
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(output, separators=(",", ":")))
    print(f"Measured {len(results)}/{len(campus['buildings'])} footprints; "
          f"{sum(r['confidence'] == 'low' for r in results.values())} low confidence")
    print(f"Wrote {output_path}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--map", type=Path, default=CAMPUS_MAP_OUTPUT)
    parser.add_argument("--terrain", type=Path, default=PUBLIC_DATA_DIR)
    parser.add_argument("--cache", type=Path, default=Path("/tmp/uottawa-surface-cache"))
    parser.add_argument("--output", type=Path, default=PUBLIC_DATA_DIR / "buildings.json")
    parser.add_argument("--overrides", type=Path, default=OVERRIDES)
    args = parser.parse_args()
    bake(args.map, args.terrain, args.cache, args.output, args.overrides)
