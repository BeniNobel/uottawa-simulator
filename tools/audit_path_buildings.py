"""Classify OSM routes that cross mapped building footprints."""
import json
import math
import sys
from collections import Counter
from pathlib import Path

from audit_vertical_crossings import inside, world


def main(map_path: Path, report_path: Path):
    data = json.loads(map_path.read_text())
    buildings = []
    for building in data["buildings"]:
        if building.get("buildingType") == "train_station":
            continue
        polygon = [world(point) for point in building["outline"]]
        if len(polygon) < 3:
            continue
        buildings.append((building, polygon, (
            min(p[0] for p in polygon), min(p[1] for p in polygon),
            max(p[0] for p in polygon), max(p[1] for p in polygon),
        )))
    overlaps = []
    for path in data["paths"]:
        line = [world(point) for point in path["points"]]
        if len(line) < 2:
            continue
        path_box = (
            min(p[0] for p in line), min(p[1] for p in line),
            max(p[0] for p in line), max(p[1] for p in line),
        )
        for building, polygon, box in buildings:
            if (path_box[2] < box[0] or path_box[0] > box[2] or
                    path_box[3] < box[1] or path_box[1] > box[3]):
                continue
            length = 0.0
            for a, b in zip(line, line[1:]):
                distance = math.dist(a, b)
                count = max(1, math.ceil(distance))
                length += sum(inside((
                    a[0] + (b[0] - a[0]) * (i + 0.5) / count,
                    a[1] + (b[1] - a[1]) * (i + 0.5) / count,
                ), polygon) * distance / count for i in range(count))
            if length < 1:
                continue
            if path.get("tunnelType") == "building_passage":
                category = "building_passage"
            elif path.get("covered"):
                category = "covered"
            elif path.get("bridge") or (path.get("layer") or 0) > 0:
                category = "elevated"
            elif (path.get("layer") or 0) < 0:
                category = "below_grade"
            elif (building.get("layer") or 0) > 0:
                category = "below_elevated_building"
            elif inside(line[0], polygon) != inside(line[-1], polygon):
                category = "building_access"
            else:
                category = "surface_review"
            overlaps.append({
                "path": path["osmId"],
                "building": building["osmId"],
                "buildingName": building.get("name"),
                "lengthMetres": round(length, 1),
                "category": category,
            })
    report = {
        "counts": dict(Counter(item["category"] for item in overlaps)),
        "overlaps": sorted(overlaps, key=lambda item: (
            item["category"], item["path"], item["building"])),
    }
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report["counts"], indent=2))
    for item in overlaps:
        if item["category"] == "surface_review":
            print("Review:", item)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: audit_path_buildings.py MAP.json REPORT.json")
    main(Path(sys.argv[1]), Path(sys.argv[2]))
