"""Bake Ontario's Ottawa-Gatineau bare-earth DTM to a 2 m browser grid.

The source is 0.5 m GeoTIFF in the open Ottawa-Gatineau 2019-20 Package H.
Only the needed 1 km tiles are read over HTTP range requests; source TIFFs
are cached outside public/ and are never deployed.
"""

import argparse
import json
import math
import re
from pathlib import Path

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.enums import Resampling
from rasterio.transform import Affine
from rasterio.warp import reproject
from remotezip import RemoteZip

from elevation_common import METRES_PER_LAT, METRES_PER_LON, to_world
from source_config import MAP_BOUNDS, PUBLIC_DATA_DIR, WORLD_ORIGIN


SOURCE_URL = "https://ws.gisetl.lrc.gov.on.ca/fmedatadownload/Packages/OttawaGatineau-DTM-H.zip"
SOURCE_CRS = "EPSG:2959"
CELL_METRES = 2
MARGIN_METRES = 80
TILE_NAME = re.compile(r"^1km18(\d{4})(\d{4}).*\.tif$", re.IGNORECASE)


def grid_extent():
    west, south, east, north = MAP_BOUNDS
    x0, z0 = to_world(west, north)
    x1, z1 = to_world(east, south)
    x0 = math.floor((x0 - MARGIN_METRES) / CELL_METRES) * CELL_METRES
    z0 = math.floor((z0 - MARGIN_METRES) / CELL_METRES) * CELL_METRES
    x1 = math.ceil((x1 + MARGIN_METRES) / CELL_METRES) * CELL_METRES
    z1 = math.ceil((z1 + MARGIN_METRES) / CELL_METRES) * CELL_METRES
    return x0, z0, x1, z1


def relevant_tiles(names, extent):
    x0, z0, x1, z1 = extent
    lon0 = WORLD_ORIGIN[0] + x0 / METRES_PER_LON
    lon1 = WORLD_ORIGIN[0] + x1 / METRES_PER_LON
    lat0 = WORLD_ORIGIN[1] - z1 / METRES_PER_LAT
    lat1 = WORLD_ORIGIN[1] - z0 / METRES_PER_LAT
    project = Transformer.from_crs("EPSG:4326", SOURCE_CRS, always_xy=True)
    corners = [project.transform(lon, lat) for lon in (lon0, lon1) for lat in (lat0, lat1)]
    min_e, max_e = min(p[0] for p in corners), max(p[0] for p in corners)
    min_n, max_n = min(p[1] for p in corners), max(p[1] for p in corners)
    selected = []
    for name in names:
        match = TILE_NAME.match(name)
        if not match:
            continue
        easting = int(match[1]) * 100
        northing = int(match[2]) * 1000
        if easting < max_e and easting + 1000 > min_e and northing < max_n and northing + 1000 > min_n:
            selected.append(name)
    if not selected:
        raise RuntimeError("No Ottawa-Gatineau DTM tiles cover the campus grid")
    return sorted(selected)


def bake(cache_dir: Path, output_dir: Path):
    extent = grid_extent()
    x0, z0, x1, z1 = extent
    width = round((x1 - x0) / CELL_METRES) + 1
    height = round((z1 - z0) / CELL_METRES) + 1
    # Pixel centres coincide with the browser grid nodes, with +row pointing south.
    transform = Affine(CELL_METRES / METRES_PER_LON, 0,
                       WORLD_ORIGIN[0] + (x0 - CELL_METRES / 2) / METRES_PER_LON,
                       0, -CELL_METRES / METRES_PER_LAT,
                       WORLD_ORIGIN[1] - (z0 - CELL_METRES / 2) / METRES_PER_LAT)
    heights = np.full((height, width), np.nan, dtype=np.float32)
    cache_dir.mkdir(parents=True, exist_ok=True)
    with RemoteZip(SOURCE_URL) as archive:
        tiles = relevant_tiles(archive.namelist(), extent)
        for index, name in enumerate(tiles, 1):
            path = cache_dir / name
            if not path.exists():
                path.write_bytes(archive.read(name))
            with rasterio.open(path) as source:
                if str(source.crs) != SOURCE_CRS:
                    raise RuntimeError(f"Unexpected CRS in {name}: {source.crs}")
                reproject(
                    source=rasterio.band(source, 1), destination=heights,
                    src_transform=source.transform, src_crs=source.crs,
                    src_nodata=source.nodata, dst_transform=transform,
                    dst_crs="EPSG:4326", dst_nodata=np.nan,
                    init_dest_nodata=False, resampling=Resampling.bilinear,
                )
            print(f"{index}/{len(tiles)} {name}", flush=True)
    missing = ~np.isfinite(heights)
    if missing.any():
        raise RuntimeError(f"Terrain grid has {missing.sum()} uncovered samples")
    baseline = float(heights[round((0 - z0) / CELL_METRES), round((0 - x0) / CELL_METRES)])
    # Signed centimetres preserve small grade changes and fit the campus relief.
    centimetres = np.rint((heights - baseline) * 100)
    if centimetres.min() < -32768 or centimetres.max() > 32767:
        raise RuntimeError("Terrain relief exceeds signed 16-bit centimetres")
    output_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / "terrain.bin").write_bytes(centimetres.astype("<i2").tobytes())
    metadata = {
        "version": 1, "x0": x0, "z0": z0, "step": CELL_METRES,
        "width": width, "height": height, "originElevationMetres": round(baseline, 3),
        "source": "Ontario Ottawa-Gatineau 2019-20 DTM Package H",
        "sourceUrl": SOURCE_URL, "horizontalCrs": SOURCE_CRS,
        "verticalDatum": "CGVD2013", "unit": "signed centimetres relative to origin",
        "tiles": tiles,
    }
    (output_dir / "terrain.json").write_text(json.dumps(metadata, indent=2) + "\n")
    print(f"Wrote {width} x {height} terrain grid, origin {baseline:.3f} m CGVD2013")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=Path("/tmp/uottawa-terrain-cache"))
    parser.add_argument("--output", type=Path, default=PUBLIC_DATA_DIR)
    args = parser.parse_args()
    bake(args.cache, args.output)
