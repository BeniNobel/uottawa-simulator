import json
import math
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

from source_config import (
    MAIN_CAMPUS,
    MAP_BOUNDS,
    LEES_ROUTE,
    RESIDENCE_ROUTES,
    ROUTE_WIDTH_METERS,
    RESIDENCE_ROUTE_WIDTH_METERS,
    osm_id,
)


WALKWAYS = {"footway", "path", "pedestrian", "steps", "cycleway"}
ROADS = {
    "residential",
    "service",
    "living_street",
    "tertiary",
    "secondary",
    "primary",
}

# https://www.uottawa.ca/campus-life/housing/all-residences
# The official housing list identifies these 11 OSM footprints. Some OSM names
# are abbreviations or describe the wider complex instead of the residence.
RESIDENCE_NAMES = {
    "34244683": "90 University Residence",
    "68710071": "45 Mann Residence",
    "684646555": "Annex Residence",
    "152493249": "Friel Residence",
    "620505980": "Henderson Residence",
    "255242862": "Hyman Soloway Residence",
    "68665260": "Leblanc Residence",
    "264398854": "Marchand Residence",
    "55411744": "Rideau Residence",
    "264398853": "Stanton Residence",
    "264398863": "Thompson Residence",
}
PROP_TAGS = {
    ("highway", "street_lamp"): "lamp",
    ("amenity", "bench"): "bench",
    ("amenity", "waste_basket"): "bin",
    ("amenity", "bicycle_parking"): "bike_rack",
}


def in_coverage(point):
    lon, lat = point
    west, south, east, north = MAIN_CAMPUS
    if west <= lon <= east and south <= lat <= north:
        return True
    for route, width in [(LEES_ROUTE, ROUTE_WIDTH_METERS)] + [
        (route, RESIDENCE_ROUTE_WIDTH_METERS) for route in RESIDENCE_ROUTES
    ]:
        for (a_lon, a_lat), (b_lon, b_lat) in zip(route, route[1:]):
            scale_x = 111320 * math.cos(math.radians(lat))
            ax, ay = a_lon * scale_x, a_lat * 111320
            bx, by = b_lon * scale_x, b_lat * 111320
            px, py = lon * scale_x, lat * 111320
            dx, dy = bx - ax, by - ay
            t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
            if math.hypot(px - ax - t * dx, py - ay - t * dy) <= width:
                return True
    return False


def clip_lines(points, bounds):
    west, south, east, north = bounds
    lines = []
    current = []
    for a, b in zip(points, points[1:]):
        dx, dy = b[0] - a[0], b[1] - a[1]
        low, high = 0.0, 1.0
        for p, q in ((-dx, a[0] - west), (dx, east - a[0]),
                     (-dy, a[1] - south), (dy, north - a[1])):
            if p == 0:
                if q < 0:
                    low, high = 1.0, 0.0
                    break
                continue
            t = q / p
            if p < 0:
                low = max(low, t)
            else:
                high = min(high, t)
        if low > high:
            if len(current) > 1:
                lines.append(current)
            current = []
            continue
        first = [round(a[0] + dx * low, 7), round(a[1] + dy * low, 7)]
        last = [round(a[0] + dx * high, 7), round(a[1] + dy * high, 7)]
        if current and current[-1] != first:
            lines.append(current)
            current = []
        if not current:
            current = [first]
        if current[-1] != last:
            current.append(last)
    if len(current) > 1:
        lines.append(current)
    return lines


def height_meters(tags):
    value = tags.get("height", "")
    match = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*(m|ft)?\s*", value)

    if match:
        height = float(match.group(1))
        return height * 0.3048 if match.group(2) == "ft" else height

    levels = tags.get("building:levels", "")
    if re.fullmatch(r"\d+(?:\.\d+)?", levels):
        return float(levels) * 3.2

    return 12.0


def inside_polygon(point, polygon):
    x, y = point
    hit = False
    for a, b in zip(polygon, polygon[1:] + polygon[:1]):
        if (a[1] > y) != (b[1] > y) and x < +                (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]:
            hit = not hit
    return hit


def main(source_paths, output_path):
    root = ET.Element("osm")
    seen = {"node": set(), "way": set()}
    for source_path in source_paths:
        source = ET.parse(source_path).getroot()
        for kind in ("node", "way"):
            for item in source.findall(kind):
                if item.attrib["id"] not in seen[kind]:
                    seen[kind].add(item.attrib["id"])
                    root.append(item)

    nodes = {}
    trees = []
    props = []
    entrances = []
    crossings = []
    parking_aisles = set()

    for node in root.findall("node"):
        node_id = node.attrib["id"]
        coordinates = [
            round(float(node.attrib["lon"]), 7),
            round(float(node.attrib["lat"]), 7),
        ]
        nodes[node_id] = coordinates

        tags = {
            tag.attrib["k"]: tag.attrib["v"]
            for tag in node.findall("tag")
        }
        if tags.get("natural") == "tree" and in_coverage(coordinates):
            trees.append({
                "id": node_id,
                "osmId": osm_id("node", node_id),
                "coordinates": coordinates,
            })
        if in_coverage(coordinates):
            if tags.get("entrance") in {"main", "yes", "secondary", "staircase"}:
                entrances.append({"id": node_id, "osmId": osm_id("node", node_id), "kind": tags["entrance"],
                                  "coordinates": coordinates})
            if tags.get("highway") == "crossing":
                crossings.append({"id": node_id, "osmId": osm_id("node", node_id), "coordinates": coordinates})
            for (key, value), kind in PROP_TAGS.items():
                if tags.get(key) == value:
                    props.append({"id": node_id, "osmId": osm_id("node", node_id), "kind": kind,
                                  "coordinates": coordinates})
                    break

    # An OSM entrance node on a building way belongs to that footprint.
    # Preserve this relationship so the facade renderer cannot choose an
    # adjacent wall when two buildings are close together. Shared nodes stay
    # unbound because their ownership is ambiguous.
    entrance_by_node = {item["id"]: item for item in entrances}
    entrance_parents = {}
    for way in root.findall("way"):
        tags = {tag.attrib["k"]: tag.attrib["v"] for tag in way.findall("tag")}
        if tags.get("building") in (None, "no", "roof"):
            continue
        refs = [ref.attrib["ref"] for ref in way.findall("nd")]
        if len(refs) < 4 or refs[0] != refs[-1]:
            continue
        for ref in set(refs[:-1]) & entrance_by_node.keys():
            entrance_parents.setdefault(ref, set()).add(osm_id("way", way.attrib["id"]))
    for node_id, parents in entrance_parents.items():
        if len(parents) == 1:
            entrance_by_node[node_id]["building"] = next(iter(parents))

    # Source-reviewed doors absent from OSM are kept outside the raw extract.
    # An override is a documented entrance, not a general path-end guess.
    override_file = Path(__file__).resolve().parents[1] / "data/overrides/entrances.json"
    if override_file.exists():
        for override in json.loads(override_file.read_text()):
            if in_coverage(override["coordinates"]):
                entrances.append({
                    "id": override["id"],
                    "kind": override["kind"],
                    "coordinates": override["coordinates"],
                    "building": override["building"],
                    **({"approachPath": override["approachPath"]}
                       if override.get("approachPath") else {}),
                    **({"stairSteps": override["stairSteps"],
                        "stairRiseMeters": override["stairRiseMeters"]}
                       if override.get("stairSteps") else {}),
                })

    data = {
        "version": 1,
        "bounds": {
            "west": MAP_BOUNDS[0],
            "south": MAP_BOUNDS[1],
            "east": MAP_BOUNDS[2],
            "north": MAP_BOUNDS[3],
        },
        "buildings": [],
        "paths": [],
        "lawns": [],
        "trees": trees,
        "props": props,
        "entrances": entrances,
        "crossings": crossings,
        "railways": [],
        "platforms": [],
        "stations": [],
    }
    box = (data["bounds"]["west"], data["bounds"]["south"],
           data["bounds"]["east"], data["bounds"]["north"])

    for node in root.findall("node"):
        tags = {tag.attrib["k"]: tag.attrib["v"] for tag in node.findall("tag")}
        if tags.get("railway") == "station" and tags.get("name") in {"uOttawa", "Lees"}:
            data["stations"].append({
                "id": node.attrib["id"],
                "osmId": osm_id("node", node.attrib["id"]),
                "name": tags["name"],
                "coordinates": nodes[node.attrib["id"]],
            })

    for way in root.findall("way"):
        tags = {
            tag.attrib["k"]: tag.attrib["v"]
            for tag in way.findall("tag")
        }
        refs = [ref.attrib["ref"] for ref in way.findall("nd")]

        if any(ref not in nodes for ref in refs):
            continue

        points = [nodes[ref] for ref in refs]
        if not any(in_coverage(point) for point in points):
            continue
        closed = len(refs) >= 4 and refs[0] == refs[-1]
        way_id = way.attrib["id"]

        if tags.get("railway") == "light_rail" and len(points) >= 2:
            for index, line in enumerate(clip_lines(points, box)):
                record = {"id": f"{way_id}-{index}",
                          "osmId": osm_id("way", way_id), "points": line}
                if tags.get("bridge") not in (None, "no"):
                    record["bridge"] = True
                if tags.get("tunnel") not in (None, "no"):
                    record["tunnel"] = True
                    record["tunnelType"] = tags["tunnel"]
                if tags.get("layer"):
                    try:
                        record["layer"] = int(tags["layer"])
                    except ValueError:
                        pass
                data["railways"].append(record)

        if closed and tags.get("railway") == "platform":
            record = {"id": way_id, "osmId": osm_id("way", way_id),
                      "outline": points[:-1]}
            if tags.get("layer"):
                try:
                    record["layer"] = int(tags["layer"])
                except ValueError:
                    pass
            data["platforms"].append(record)

        if closed and tags.get("building") not in (None, "no", "roof"):
            record = {
                "id": way_id,
                "osmId": osm_id("way", way_id),
                "name": RESIDENCE_NAMES.get(way_id, tags.get("name")),
                "buildingType": tags["building"],
                "outline": points[:-1],
                "heightMeters": round(height_meters(tags), 1),
            }
            if tags.get("layer", "").lstrip("-").isdigit():
                record["layer"] = int(tags["layer"])
            data["buildings"].append(record)

        elif closed and (
            tags.get("landuse") == "grass"
            or tags.get("natural") == "grassland"
            or tags.get("leisure") == "park"
        ):
            data["lawns"].append({
                "id": way_id,
                "osmId": osm_id("way", way_id),
                "outline": points[:-1],
            })

        elif not closed and tags.get("highway") in WALKWAYS | ROADS:
            highway = tags["highway"]
            if highway == "service" and tags.get("service") == "parking_aisle":
                parking_aisles.add(osm_id("way", way_id))
            walkway = highway in WALKWAYS
            width = 2.5 if walkway else 7.0

            if highway == "pedestrian":
                width = 5.0
            elif highway in {"primary", "secondary"}:
                width = 9.0
            mapped_width = tags.get("width", "").strip().removesuffix("m").strip()
            if re.fullmatch(r"\d+(?:\.\d+)?", mapped_width):
                width = max(0.8, min(20.0, float(mapped_width)))
            step_count = tags.get("step_count", "")
            count = int(step_count) if step_count.isdigit() and 1 <= int(step_count) <= 200 else None

            for index, line in enumerate(clip_lines(points, box)):
                record = {
                    "id": f"{way_id}-{index}",
                    "osmId": osm_id("way", way_id),
                    "kind": "walkway" if walkway else "road",
                    "points": line,
                    "widthMeters": width,
                    **({"steps": True} if highway == "steps" else {}),
                    **({"stepCount": count} if highway == "steps" and count else {}),
                }
                if tags.get("bridge") not in (None, "no"):
                    record["bridge"] = True
                if tags.get("tunnel") not in (None, "no"):
                    record["tunnel"] = True
                    record["tunnelType"] = tags["tunnel"]
                if tags.get("covered") not in (None, "no"):
                    record["covered"] = True
                if tags.get("layer"):
                    try:
                        record["layer"] = int(tags["layer"])
                    except ValueError:
                        pass
                if tags.get("level", "").lstrip("-").isdigit():
                    record["level"] = int(tags["level"])
                data["paths"].append(record)

    garages = [building["outline"] for building in data["buildings"]
               if building["buildingType"] == "garage"]
    def enclosed_parking_aisle(path):
        if path["osmId"] not in parking_aisles:
            return False
        samples = []
        for a, b in zip(path["points"], path["points"][1:]):
            length = math.hypot((b[0] - a[0]) * 78000,
                                (b[1] - a[1]) * 111000)
            count = max(1, math.ceil(length / 2))
            for i in range(count):
                t = (i + 0.5) / count
                samples.append((a[0] + (b[0] - a[0]) * t,
                                a[1] + (b[1] - a[1]) * t))
        return bool(samples) and sum(any(inside_polygon(point, garage)
            for garage in garages) for point in samples) / len(samples) > 0.7
    data["paths"] = [path for path in data["paths"]
                     if not enclosed_parking_aisle(path)]

    # Some OSM footways continue from a shared facade node into an indoor
    # building route. Keep only the exterior portion in the outdoor export.
    trim_file = Path(__file__).resolve().parents[1] / "data/overrides/path-trims.json"
    if trim_file.exists():
        for trim in json.loads(trim_file.read_text()):
            for path in data["paths"]:
                if path["osmId"] == trim["osmId"]:
                    count = trim["keepFirstPoints"]
                    if count < 2 or count > len(path["points"]):
                        raise ValueError(f"Invalid path trim for {path['osmId']}")
                    path["points"] = path["points"][:count]

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(data, separators=(",", ":")))

    print(f"Buildings: {len(data['buildings'])}")
    print(f"Paths and roads: {len(data['paths'])}")
    print(f"Lawns and parks: {len(data['lawns'])}")
    print(f"Trees: {len(data['trees'])}")
    print(f"Street furniture: {len(data['props'])}")
    print(f"Entrances: {len(data['entrances'])}")
    print(f"Crossings: {len(data['crossings'])}")
    print(f"Railways: {len(data['railways'])}")
    print(f"Platforms: {len(data['platforms'])}")
    print(f"Stations: {len(data['stations'])}")
    print(f"Listed residences: {sum(b['id'] in RESIDENCE_NAMES for b in data['buildings'])}/{len(RESIDENCE_NAMES)}")
    print(f"Wrote {output_path}")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        raise SystemExit(
            "Usage: python3 tools/build_campus.py INPUT.osm [INPUT2.osm ...] "
            "public/data/campus-map.json"
        )

    main([Path(path) for path in sys.argv[1:-1]], Path(sys.argv[-1]))
