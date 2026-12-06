import * as THREE from "three";
import type { CampusGeometry, LonLat } from "./schema";
import { createCampusProjection } from "./coordinates";
import { mappedBuildingPassages, passagesAt } from "./buildingPassages";
import type { Passage } from "./buildingPassages";

type Point = { x: number; z: number };
type Trunk = Point & { radius: number; top: number };

type Footprint = {
  points: Point[];
  passages: Passage[];
  height: number;
  base: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  underside: number;
};

function insidePolygon(x: number, z: number, points: Point[]) {
  let inside = false;

  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];

    if (
      a.z > z !== b.z > z &&
      x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x
    ) {
      inside = !inside;
    }
  }

  return inside;
}

function nearestEdge(x: number, z: number, points: Point[]) {
  let nearestX = x;
  let nearestZ = z;
  let distanceSquared = Infinity;
  let edgeX = 1;
  let edgeZ = 0;

  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSquared = dx * dx + dz * dz;
    if (lengthSquared < 0.0001) continue;

    const t = THREE.MathUtils.clamp(
      ((x - a.x) * dx + (z - a.z) * dz) / lengthSquared,
      0,
      1,
    );

    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    const current = (x - px) ** 2 + (z - pz) ** 2;

    if (current < distanceSquared) {
      distanceSquared = current;
      nearestX = px;
      nearestZ = pz;
      edgeX = dx;
      edgeZ = dz;
    }
  }

  return {
    x: nearestX,
    z: nearestZ,
    distance: Math.sqrt(distanceSquared),
    edgeX,
    edgeZ,
  };
}

export function createWorldCollision(
  geometry: CampusGeometry,
  origin: LonLat,
  groundAt: (x: number, z: number) => number = () => 0,
) {
  const projection = createCampusProjection(origin);
  const treeCells = new Map<string, Trunk[]>();
  const treeCellSize = 16;
  const treeCell = (x: number, z: number) =>
    `${Math.floor(x / treeCellSize)},${Math.floor(z / treeCellSize)}`;
  function setTreeColliders(trunks: Trunk[]) {
    treeCells.clear();
    for (const trunk of trunks) {
      const key = treeCell(trunk.x, trunk.z);
      if (!treeCells.has(key)) treeCells.set(key, []);
      treeCells.get(key)!.push(trunk);
    }
  }
  function nearbyTrunks(x: number, z: number) {
    const nearby: Trunk[] = [];
    const cx = Math.floor(x / treeCellSize),
      cz = Math.floor(z / treeCellSize);
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) {
        nearby.push(...(treeCells.get(`${cx + dx},${cz + dz}`) ?? []));
      }
    return nearby;
  }

  const northwest = projection.toWorld([
    geometry.bounds.west,
    geometry.bounds.north,
  ]);
  const southeast = projection.toWorld([
    geometry.bounds.east,
    geometry.bounds.south,
  ]);
  const passages = mappedBuildingPassages(geometry, origin);
  const passagesByBuilding = new Map<string, Passage[]>();
  for (const passage of passages) {
    const local = passagesByBuilding.get(passage.buildingId) ?? [];
    local.push(passage);
    passagesByBuilding.set(passage.buildingId, local);
  }

  const footprints: Footprint[] = geometry.buildings
    .filter((building) => building.outline.length >= 3)
    .map((building) => {
      const points = building.outline.map(projection.toWorld);
      const xs = points.map((point) => point.x);
      const zs = points.map((point) => point.z);
      const groundBase = (building.groundMeters ?? groundAt(points[0].x, points[0].z));
      let edgeBase = groundBase;
      if ((building.layer ?? 0) <= 0) {
        for (let i = 0; i < points.length; i++) {
          const a = points[i], b = points[(i + 1) % points.length];
          const count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 3));
          for (let j = 0; j <= count; j++) {
            const t = j / count;
            edgeBase = Math.min(edgeBase,
              groundAt(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t));
          }
        }
      }

      return {
        points,
        passages: passagesByBuilding.get(building.osmId ?? building.id) ?? [],
        base: edgeBase +
          Math.max(0, building.layer ?? 0) * 3.4,
        height:
          (building.groundMeters ?? groundAt(points[0].x, points[0].z)) +
          Math.max(3, building.heightMeters),
        underside: (building.groundMeters ?? groundAt(points[0].x, points[0].z)) +
          Math.max(0, building.layer ?? 0) * 3.4,
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minZ: Math.min(...zs),
        maxZ: Math.max(...zs),
      };
    });

  function isBlocked(x: number, z: number) {
    if (
      x < northwest.x ||
      x > southeast.x ||
      z < northwest.z ||
      z > southeast.z
    ) {
      return true;
    }

    if (
      nearbyTrunks(x, z).some(
        (tree) => Math.hypot(x - tree.x, z - tree.z) < tree.radius + 0.45,
      )
    )
      return true;

    return footprints.some(
      (building) =>
        x >= building.minX &&
        x <= building.maxX &&
        z >= building.minZ &&
        z <= building.maxZ &&
        insidePolygon(x, z, building.points) &&
        !passagesAt(x, z, building.passages).some((passage) =>
          passage.floorOffset === 0),
    );
  }

  function heightAt(x: number, z: number, fromY = 0) {
    let height = groundAt(x, z);

    for (const building of footprints) {
      if (
        x < building.minX ||
        x > building.maxX ||
        z < building.minZ ||
        z > building.maxZ ||
        fromY < building.height - 1
      ) {
        continue;
      }

      if (insidePolygon(x, z, building.points)) {
        height = Math.max(height, building.height);
      }
    }

    return height;
  }

  function collide(position: THREE.Vector3, radius = 0.45,
    includeBuildings = true) {
    const contact = new THREE.Vector2();

    const minX = northwest.x + radius;
    const maxX = southeast.x - radius;
    const minZ = northwest.z + radius;
    const maxZ = southeast.z - radius;
    if (position.x < minX) {
      position.x = minX;
      contact.x += 1;
    }
    if (position.x > maxX) {
      position.x = maxX;
      contact.x -= 1;
    }
    if (position.z < minZ) {
      position.z = minZ;
      contact.y += 1;
    }
    if (position.z > maxZ) {
      position.z = maxZ;
      contact.y -= 1;
    }

    for (let pass = 0; pass < 2; pass++) {
      for (const building of includeBuildings ? footprints : []) {
        const ground = groundAt(position.x, position.z);
        const inPassage = passagesAt(position.x, position.z,
          building.passages).some((passage) =>
          position.y >= ground + passage.floorOffset - 0.25 &&
          position.y + 1.8 <= Math.min(building.height - 0.08,
            ground + passage.floorOffset + passage.clearance));
        if (
          inPassage ||
          position.y >= building.height - 0.2 ||
          position.y + 1.8 < building.base ||
          position.x < building.minX - radius ||
          position.x > building.maxX + radius ||
          position.z < building.minZ - radius ||
          position.z > building.maxZ + radius
        ) {
          continue;
        }

        const edge = nearestEdge(position.x, position.z, building.points);
        const inside = insidePolygon(position.x, position.z, building.points);

        if (!inside && edge.distance >= radius) continue;

        let nx = position.x - edge.x;
        let nz = position.z - edge.z;
        const length = Math.hypot(nx, nz);

        if (inside) {
          nx = edge.x - position.x;
          nz = edge.z - position.z;
        }

        if (length > 0.0001) {
          nx /= length;
          nz /= length;
        } else {
          const edgeLength = Math.hypot(edge.edgeX, edge.edgeZ);
          nx = edge.edgeZ / edgeLength;
          nz = -edge.edgeX / edgeLength;

          if (
            insidePolygon(
              position.x + nx * 0.05,
              position.z + nz * 0.05,
              building.points,
            )
          ) {
            nx = -nx;
            nz = -nz;
          }
        }

        const push = inside ? edge.distance + radius : radius - edge.distance;

        position.x += nx * push;
        position.z += nz * push;
        contact.x += nx;
        contact.y += nz;
      }
      for (const tree of nearbyTrunks(position.x, position.z)) {
        if (tree.top < position.y + 0.55) continue;
        const dx = position.x - tree.x,
          dz = position.z - tree.z;
        const distance = Math.hypot(dx, dz),
          minimum = radius + tree.radius;
        if (distance >= minimum) continue;
        const nx = distance > 1e-5 ? dx / distance : 1;
        const nz = distance > 1e-5 ? dz / distance : 0;
        const push = minimum - distance;
        position.x += nx * push;
        position.z += nz * push;
        contact.x += nx * push;
        contact.y += nz * push;
      }
    }

    if (position.x < minX) {
      position.x = minX;
      contact.x += 1;
    }
    if (position.x > maxX) {
      position.x = maxX;
      contact.x -= 1;
    }
    if (position.z < minZ) {
      position.z = minZ;
      contact.y += 1;
    }
    if (position.z > maxZ) {
      position.z = maxZ;
      contact.y -= 1;
    }

    if (contact.lengthSq() > 0) contact.normalize();

    return { x: contact.x, z: contact.y, n: contact.lengthSq() > 0 ? 1 : 0 };
  }

  function ceiling(x: number, z: number, minY: number, maxY: number) {
    let nearest: number | null = null;
    for (const building of footprints) {
      if (x < building.minX || x > building.maxX ||
        z < building.minZ || z > building.maxZ ||
        !insidePolygon(x, z, building.points)) continue;
      const passage = passagesAt(x, z, building.passages).find((candidate) =>
        minY >= groundAt(x, z) + candidate.floorOffset - 0.25);
      const underside = passage
        ? Math.min(building.height - 0.08,
          groundAt(x, z) + passage.floorOffset + passage.clearance)
        : building.underside;
      if (underside <= minY || underside >= maxY ||
        underside >= building.height) continue;
      nearest = nearest === null ? underside : Math.min(nearest, underside);
    }
    return nearest;
  }

  const collideEnvironment = (position: THREE.Vector3, radius = 0.45) =>
    collide(position, radius, false);
  return { isBlocked, heightAt, collide, collideEnvironment, ceiling,
    setTreeColliders };
}
