import * as THREE from "three";
import type { CampusGeometry, LonLat } from "./schema";
import { createCampusProjection } from "./coordinates";
import { BROOKS_FAUTEUX_DECK_RISE, isOpenSubgradePath } from "./routeLevels";

type Point = { x: number; z: number };

export type Passage = {
  a: Point;
  b: Point;
  halfWidth: number;
  clearance: number;
  floorOffset: number;
  buildingId: string;
  osmId: string;
};

function inside(x: number, z: number, polygon: Point[]) {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.z > z) !== (b.z > z) &&
      x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x) hit = !hit;
  }
  return hit;
}

function distanceToBoundary(x: number, z: number, polygon: Point[]) {
  let nearest = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    const dx = b.x - a.x, dz = b.z - a.z;
    const lengthSquared = dx * dx + dz * dz;
    const t = lengthSquared > 0
      ? THREE.MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / lengthSquared, 0, 1)
      : 0;
    nearest = Math.min(nearest, Math.hypot(x - a.x - t * dx, z - a.z - t * dz));
  }
  return nearest;
}

// Explicit OSM passages apply to the footprints they cross. An ordinary
// ground-level route is also open below a footprint mapped at layer 1 or
// higher; that includes the two mapped roads beneath campus skybridges.
export function mappedBuildingPassages(geometry: CampusGeometry, origin: LonLat) {
  const projection = createCampusProjection(origin);
  const buildings = geometry.buildings.filter((building) =>
    building.outline.length >= 3 && building.buildingType !== "train_station")
    .map((building) => {
      const polygon = building.outline.map(projection.toWorld);
      return {
        id: building.osmId ?? building.id,
        elevated: (building.layer ?? 0) > 0,
        polygon,
        minX: Math.min(...polygon.map((point) => point.x)),
        maxX: Math.max(...polygon.map((point) => point.x)),
        minZ: Math.min(...polygon.map((point) => point.z)),
        maxZ: Math.max(...polygon.map((point) => point.z)),
      };
    });
  const passages: Passage[] = [];
  for (const path of geometry.paths) {
    const tagged = path.tunnelType === "building_passage" || path.covered;
    const openSubgrade = isOpenSubgradePath(path.osmId);
    const elevatedConnector = path.kind === "walkway" && path.bridge &&
      (path.level ?? 0) > 0;
    if (!tagged && !elevatedConnector && (path.bridge || path.tunnel ||
      ((path.layer ?? 0) !== 0 && !openSubgrade)))
      continue;
    for (let i = 1; i < path.points.length; i++) {
      const a = projection.toWorld(path.points[i - 1]);
      const b = projection.toWorld(path.points[i]);
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 0.1) continue;
      for (const building of buildings) {
        if (!tagged && !openSubgrade && !elevatedConnector && !building.elevated)
          continue;
        if (Math.max(a.x, b.x) < building.minX ||
          Math.min(a.x, b.x) > building.maxX ||
          Math.max(a.z, b.z) < building.minZ ||
          Math.min(a.z, b.z) > building.maxZ) continue;
        const count = Math.max(1, Math.ceil(length / 0.5));
        let crosses = false;
        for (let step = 0; step < count && !crosses; step++) {
          const t = (step + 0.5) / count;
          crosses = inside(a.x + (b.x - a.x) * t,
            a.z + (b.z - a.z) * t, building.polygon);
        }
        if (!crosses) continue;
        // A covered walk can run beside a facade while falling just inside
        // the mapped outline. It is not an opening through that facade.
        if (tagged && path.covered && path.tunnelType !== "building_passage") {
          const midX = (a.x + b.x) / 2, midZ = (a.z + b.z) / 2;
          if (distanceToBoundary(midX, midZ, building.polygon) <
            Math.max(1, path.widthMeters / 2)) continue;
        }
        passages.push({
          a, b,
          halfWidth: path.widthMeters / 2 + 0.55,
          clearance: !tagged && path.kind === "road" ? 4.5 : 3.2,
          floorOffset: elevatedConnector
            ? path.osmId === "w402845970" ? BROOKS_FAUTEUX_DECK_RISE
              : path.level! * 3.4
            : 0,
          buildingId: building.id,
          osmId: path.osmId ?? path.id,
        });
      }
    }
  }
  return passages;
}

export function passageDistance(x: number, z: number, passage: Passage) {
  const dx = passage.b.x - passage.a.x;
  const dz = passage.b.z - passage.a.z;
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared < 0.01) return Infinity;
  const t = THREE.MathUtils.clamp(
    ((x - passage.a.x) * dx + (z - passage.a.z) * dz) / lengthSquared,
    0, 1,
  );
  return Math.hypot(x - passage.a.x - t * dx, z - passage.a.z - t * dz);
}

export function passagesAt(x: number, z: number, passages: Passage[]) {
  return passages.filter((passage) =>
    passageDistance(x, z, passage) < passage.halfWidth);
}
