"""Inventory mapped doors and pedestrian approaches across the playable map.

This report proposes review locations; a path touching a wall is not proof of
an entrance. Only source-confirmed locations should become game geometry.
"""

import json
import math
import sys
from pathlib import Path

from source_config import WORLD_ORIGIN


def project(point, origin):
    scale_x = 111_320 * math.cos(math.radians(origin[1]))
    return ((point[0] - origin[0]) * scale_x,
            (origin[1] - point[1]) * 111_320)


def nearest_edge(point, outline):
    best = (float("inf"), None, None)
    for a, b in zip(outline, outline[1:] + outline[:1]):
        dx, dz = b[0] - a[0], b[1] - a[1]
        length_sq = dx * dx + dz * dz
        if length_sq < 0.01:
            continue
        t = max(0, min(1, ((point[0] - a[0]) * dx +
                            (point[1] - a[1]) * dz) / length_sq))
        foot = (a[0] + t * dx, a[1] + t * dz)
        distance = math.dist(point, foot)
        if distance < best[0]:
            best = (distance, foot, (dx, dz))
    return best


def main(map_file, output_file):
    data = json.loads(map_file.read_text())
    origin = WORLD_ORIGIN
    buildings = []
    for building in data["buildings"]:
        if len(building["outline"]) < 3 or building.get("buildingType") == "train_station":
            continue
        outline = [project(point, origin) for point in building["outline"]]
        xs, zs = zip(*outline)
        buildings.append({
            "id": building.get("osmId", building["id"]),
            "name": building.get("name"),
            "outline": outline,
            "winding": 1 if sum(a[0] * b[1] - b[0] * a[1]
                                for a, b in zip(outline, outline[1:] + outline[:1])) >= 0 else -1,
            "bounds": (min(xs), min(zs), max(xs), max(zs)),
            "mappedEntrances": [],
            "pathEnds": [],
        })

    def nearby(point, margin):
        x, z = point
        for building in buildings:
            left, top, right, bottom = building["bounds"]
            if left - margin <= x <= right + margin and top - margin <= z <= bottom + margin:
                distance, foot, edge = nearest_edge(point, building["outline"])
                if distance <= margin:
                    yield building, distance, foot, edge

    for entrance in data.get("entrances", []):
        point = project(entrance["coordinates"], origin)
        hits = sorted(nearby(point, 3.5), key=lambda hit: hit[1])
        if entrance.get("building"):
            hits = [hit for hit in hits if hit[0]["id"] == entrance["building"]]
        if hits:
            building, distance, _, _ = hits[0]
            building["mappedEntrances"].append({
                "id": entrance.get("osmId", entrance["id"]),
                "distanceMetres": round(distance, 2),
                "coordinates": entrance["coordinates"],
            })

    for path in data["paths"]:
        if path["kind"] != "walkway" or path.get("bridge") or path.get("tunnel") or path.get("covered"):
            continue
        for index in (0, -1):
            point = project(path["points"][index], origin)
            hits = sorted(nearby(point, 3.2), key=lambda hit: hit[1])
            if not hits:
                continue
            building, distance, foot, edge = hits[0]
            if any(math.dist(point, project(entrance["coordinates"], origin)) < 3
                   for entrance in data.get("entrances", [])):
                continue
            # A route ending perpendicular to a facade is stronger evidence
            # than one merely running past it. Keep weaker hits in the report.
            adjacent = project(path["points"][1 if index == 0 else -2], origin)
            route = (point[0] - adjacent[0], point[1] - adjacent[1])
            # The wall-to-end vector vanishes when OSM snaps the path to the
            # footprint. Use the wall's inward normal for those common cases.
            sign = building["winding"]
            inward = (-sign * edge[1], sign * edge[0])
            lengths = math.hypot(*route) * math.hypot(*inward)
            alignment = (route[0] * inward[0] + route[1] * inward[1]) / lengths if lengths > 0.01 else 0
            building["pathEnds"].append({
                "path": path.get("osmId", path["id"]),
                "coordinates": path["points"][index],
                "distanceMetres": round(distance, 2),
                "towardWall": round(alignment, 2),
                "steps": bool(path.get("steps")),
            })

    output = []
    for building in buildings:
        # Several OSM ways can end at the same junction. List one candidate
        # per location while retaining the associated path IDs.
        candidates = []
        for end in sorted(building["pathEnds"], key=lambda item: item["distanceMetres"]):
            if any(math.dist(project(end["coordinates"], origin),
                             project(item["coordinates"], origin)) < 2.5
                   for item in candidates):
                continue
            candidates.append(end)
        output.append({
            "building": building["id"],
            "name": building["name"],
            "mappedEntrances": building["mappedEntrances"],
            "reviewCandidates": candidates,
        })

    result = {
        "purpose": "Review candidates are not confirmed doors",
        "counts": {
            "buildings": len(output),
            "buildingsWithMappedEntrances": sum(bool(item["mappedEntrances"]) for item in output),
            "buildingsWithPathEndCandidates": sum(bool(item["reviewCandidates"]) for item in output),
            "namedBuildingsWithNoMappedEntrance": sum(bool(item["name"]) and not item["mappedEntrances"] for item in output),
        },
        "buildings": output,
    }
    output_file.parent.mkdir(parents=True, exist_ok=True)
    output_file.write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result["counts"], indent=2))
    print(f"Wrote {output_file}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: python3 tools/audit_entrances.py public/data/campus-map.json data/references/entrance-audit.json")
    main(Path(sys.argv[1]), Path(sys.argv[2]))
