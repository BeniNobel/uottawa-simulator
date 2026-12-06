"""Audit baked campus levels against the recorded OSM extracts and route crossings."""
import hashlib
import json
import math
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

from source_config import WORLD_ORIGIN

ORIGIN = WORLD_ORIGIN
EAST = 111320 * math.cos(math.radians(ORIGIN[1]))
NORTH = 111132


def world(point):
    return ((point[0] - ORIGIN[0]) * EAST, (ORIGIN[1] - point[1]) * NORTH)


def tags_from(sources):
    result = {}
    for source in sources:
        for _, way in ET.iterparse(source, events=("end",)):
            if way.tag == "way":
                result["w" + way.attrib["id"]] = {
                    tag.attrib["k"]: tag.attrib["v"]
                    for tag in way.findall("tag")
                }
                way.clear()
    return result


def intersection(a, b, c, d):
    ux, uz = b[0] - a[0], b[1] - a[1]
    vx, vz = d[0] - c[0], d[1] - c[1]
    wx, wz = c[0] - a[0], c[1] - a[1]
    denominator = ux * vz - uz * vx
    if abs(denominator) < 1e-8:
        return None
    t = (wx * vz - wz * vx) / denominator
    s = (wx * uz - wz * ux) / denominator
    if 0.01 < t < 0.99 and 0.01 < s < 0.99:
        return (round(a[0] + t * ux, 1), round(a[1] + t * uz, 1))
    return None


def inside(point, polygon):
    x, z = point
    hit = False
    for a, b in zip(polygon, polygon[1:] + polygon[:1]):
        if (a[1] > z) != (b[1] > z) and x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]:
            hit = not hit
    return hit


def segments(item):
    line = [world(point) for point in item["points"]]
    return list(zip(line, line[1:]))


def bounds(line):
    return (min(point[0] for point in line), min(point[1] for point in line),
            max(point[0] for point in line), max(point[1] for point in line))


def bounds_overlap(a, b):
    return a[0] <= b[2] and b[0] <= a[2] and a[1] <= b[3] and b[1] <= a[3]


def main(map_path, sources, output_path):
    data = json.loads(map_path.read_text())
    tags = tags_from(sources)
    mismatches = []
    for kind in ("railways", "paths", "buildings"):
        for item in data[kind]:
            source = tags.get(item["osmId"])
            if source is None:
                mismatches.append([kind, item["osmId"], "missing source way"])
                continue
            expected = {
                "buildingType": source.get("building"),
                "layer": int(source["layer"]) if source.get("layer", "").lstrip("-").isdigit() else None,
            } if kind == "buildings" else {
                "bridge": source.get("bridge") not in (None, "no"),
                "tunnel": source.get("tunnel") not in (None, "no"),
                "tunnelType": source.get("tunnel") if source.get("tunnel") not in (None, "no") else None,
                "layer": int(source["layer"]) if source.get("layer", "").lstrip("-").isdigit() else None,
            }
            if kind == "paths":
                expected["covered"] = source.get("covered") not in (None, "no")
                expected["level"] = int(source["level"]) if source.get("level", "").lstrip("-").isdigit() else None
            for key, value in expected.items():
                if item.get(key) != (None if value is False else value):
                    mismatches.append([kind, item["osmId"], key, item.get(key), value])
    crossings = {}
    for railway in data["railways"]:
        rail = segments(railway)
        for path in data["paths"]:
            hits = [hit for a, b in rail for c, d in segments(path)
                    if (hit := intersection(a, b, c, d)) is not None]
            if not hits:
                continue
            key = (railway["osmId"], path["osmId"])
            crossings.setdefault(key, {"rail": railway, "path": path, "points": set()})["points"].update(hits)
    unclassified = []
    for pair, case in crossings.items():
        rail, path = case["rail"], case["path"]
        if not (rail.get("bridge") or rail.get("tunnel") or path.get("bridge") or path.get("tunnel")
                or rail.get("layer") is not None or path.get("layer") is not None):
            unclassified.append({"ways": pair, "points": sorted(case["points"])})
    path_geometry = [(item, segments(item), bounds([world(point) for point in item["points"]]))
                     for item in data["paths"]]
    vertical_path_crossings = []
    for index, (path, path_segments, path_bounds) in enumerate(path_geometry):
        for other_index, (other, other_segments, other_bounds) in enumerate(path_geometry):
            if index >= other_index or not bounds_overlap(path_bounds, other_bounds):
                continue
            if not (path.get("bridge") or path.get("tunnel") or path.get("layer") is not None
                    or other.get("bridge") or other.get("tunnel") or other.get("layer") is not None):
                continue
            hits = sorted({hit for a, b in path_segments for c, d in other_segments
                           if (hit := intersection(a, b, c, d)) is not None})
            if hits:
                vertical_path_crossings.append({"ways": [path["osmId"], other["osmId"]],
                                                "points": hits})
    building_hits = {}
    for railway in data["railways"]:
        if railway.get("tunnel") and railway.get("tunnelType") != "building_passage":
            continue
        rail = segments(railway)
        line = [world(point) for point in railway["points"]]
        for building in data["buildings"]:
            outline = [world(point) for point in building["outline"]]
            if len(outline) < 3 or max(p[0] for p in line) < min(p[0] for p in outline) \
                    or min(p[0] for p in line) > max(p[0] for p in outline) \
                    or max(p[1] for p in line) < min(p[1] for p in outline) \
                    or min(p[1] for p in line) > max(p[1] for p in outline):
                continue
            if any(inside(point, outline) for point in line) or any(
                    intersection(a, b, c, d) for a, b in rail
                    for c, d in zip(outline, outline[1:] + outline[:1])):
                building_hits.setdefault(building["osmId"], {
                    "buildingType": building.get("buildingType"), "railways": set()})["railways"].add(railway["osmId"])
    overlaps = [{"building": key, "buildingType": value["buildingType"],
                 "railways": sorted(value["railways"])} for key, value in sorted(building_hits.items())]
    unexpected_buildings = [item for item in overlaps if item["buildingType"] != "train_station"]
    report = {
        "sourceSha256": {source.name: hashlib.sha256(source.read_bytes()).hexdigest() for source in sources},
        "counts": {
            "railwaySegments": len(data["railways"]),
            "railBridges": sum(bool(item.get("bridge")) for item in data["railways"]),
            "deepRailTunnels": sum(bool(item.get("tunnel")) and item.get("tunnelType") != "building_passage" for item in data["railways"]),
            "railBuildingPassages": sum(item.get("tunnelType") == "building_passage" for item in data["railways"]),
            "pathSegments": len(data["paths"]),
            "pathBridges": sum(bool(item.get("bridge")) for item in data["paths"]),
            "pathTunnels": sum(bool(item.get("tunnel")) for item in data["paths"]),
            "railPathCrossings": len(crossings),
            "verticalPathPathCrossings": len(vertical_path_crossings),
            "railBuildingOverlaps": len(overlaps),
        },
        "sourceTagMismatches": mismatches,
        "unclassifiedRailPathCrossings": unclassified,
        "verticalPathPathCrossings": vertical_path_crossings,
        "railBuildingOverlaps": overlaps,
        "unexpectedRailBuildingOverlaps": unexpected_buildings,
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report["counts"], indent=2))
    print(f"Source mismatches: {len(mismatches)}; unclassified crossings: {len(unclassified)}; unexpected building overlaps: {len(unexpected_buildings)}")
    return 1 if mismatches or unclassified or unexpected_buildings else 0


if __name__ == "__main__":
    if len(sys.argv) < 5:
        raise SystemExit("Usage: audit_vertical_crossings.py MAP.json SOURCE.osm [SOURCE2.osm ...] REPORT.json")
    raise SystemExit(main(Path(sys.argv[1]), [Path(path) for path in sys.argv[2:-1]], Path(sys.argv[-1])))
