import * as THREE from "three";
import type { CampusGeometry, LonLat } from "./schema";
import { createCampusProjection } from "./coordinates";
import type { WalkSurface } from "./walkSurfaces";

type Point = { x: number; z: number };
type Edge = {
  building?: string;
  a: Point;
  b: Point;
  dx: number;
  dz: number;
  length: number;
  nx: number;
  nz: number;
};
type Part = {
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  depth: number;
  yaw: number;
  pitch: number;
};
type Cell = { x: number; z: number; kind: string; mesh: THREE.InstancedMesh };

// Small mapped features use instanced boxes in 160 m cells. Building walls
// remain solid; exterior approaches stop at their mapped door thresholds.
export function addOutdoorDetails(
  scene: THREE.Scene,
  map: CampusGeometry,
  origin: LonLat,
  groundAt: (x: number, z: number) => number = () => 0,
) {
  const projection = createCampusProjection(origin);
  const groups = new Map<
    string,
    { kind: string; x: number; z: number; parts: Part[] }
  >();
  const lights: number[][] = [];
  const platforms: WalkSurface[] = [];
  const stairRails: { a: Point; b: Point; bottom: number; top: number }[] = [];
  const entranceCanopies: { x: number; z: number; rot: number;
    hw: number; hd: number; bottom: number }[] = [];
  const entranceApproaches: { entrance: string; path: string; from: Point; to: Point }[] = [];
  const box = (
    kind: string,
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    depth: number,
    yaw = 0,
    pitch = 0,
  ) => {
    const tx = Math.floor(x / 160),
      tz = Math.floor(z / 160),
      key = `${kind}:${tx}:${tz}`;
    let group = groups.get(key);
    if (!group) {
      group = { kind, x: (tx + 0.5) * 160, z: (tz + 0.5) * 160, parts: [] };
      groups.set(key, group);
    }
    group.parts.push({
      x,
      y: y + groundAt(x, z),
      z,
      width,
      height,
      depth,
      yaw,
      pitch,
    });
  };
  const nearest = (point: Point, edges: Edge[]) => {
    let best: { edge: Edge; x: number; z: number; distance: number } | null =
      null;
    for (const edge of edges) {
      const t = THREE.MathUtils.clamp(
        ((point.x - edge.a.x) * edge.dx + (point.z - edge.a.z) * edge.dz) /
          (edge.length * edge.length),
        0,
        1,
      );
      const x = edge.a.x + t * edge.dx,
        z = edge.a.z + t * edge.dz;
      const distance = Math.hypot(point.x - x, point.z - z);
      if (!best || distance < best.distance) best = { edge, x, z, distance };
    }
    return best;
  };

  const walls: Edge[] = [];
  const footprints: Point[][] = [];
  for (const building of map.buildings) {
    // Transit draws the elevated station shell and its actual underpass
    // opening. A generic door at terrain height on that shell is misleading.
    if (building.outline.length < 3 || building.buildingType === "train_station") continue;
    const points = building.outline.map(projection.toWorld);
    footprints.push(points);
    let area = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i],
        b = points[(i + 1) % points.length];
      area += a.x * b.z - b.x * a.z;
    }
    for (let i = 0; i < points.length; i++) {
      const a = points[i],
        b = points[(i + 1) % points.length];
      const dx = b.x - a.x,
        dz = b.z - a.z,
        length = Math.hypot(dx, dz);
      if (length < 1.2) continue;
      const sign = area >= 0 ? 1 : -1;
      walls.push({
        building: building.osmId ?? building.id,
        a,
        b,
        dx,
        dz,
        length,
        nx: (sign * dz) / length,
        nz: (-sign * dx) / length,
      });
    }
  }

  const insideBuilding = (point: Point) => footprints.some((polygon) => {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const a = polygon[i], b = polygon[j];
      if ((a.z > point.z) !== (b.z > point.z) &&
        point.x < (b.x - a.x) * (point.z - a.z) / (b.z - a.z) + a.x)
        inside = !inside;
    }
    return inside;
  });
  const walkwayEdges: (Edge & { osmId: string; width: number })[] = [];
  for (const path of map.paths) {
    if (path.kind !== "walkway" || path.bridge || path.tunnel ||
      (path.layer ?? 0) !== 0) continue;
    const line = path.points.map(projection.toWorld);
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      const dx = b.x - a.x, dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < 0.2) continue;
      walkwayEdges.push({ a, b, dx, dz, length, nx: 0, nz: 0,
        osmId: path.osmId ?? path.id, width: path.widthMeters });
    }
  }
  const clearApproach = (a: Point, b: Point) => {
    const dx = b.x - a.x, dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    if (length < 0.1) return true;
    const nx = -dz / length, nz = dx / length;
    const count = Math.ceil(length / 0.6);
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const x = a.x + dx * t, z = a.z + dz * t;
      for (const side of [-0.4, 0, 0.4])
        if (insideBuilding({ x: x + nx * side, z: z + nz * side }))
          return false;
    }
    return true;
  };

  for (const entrance of map.entrances ?? []) {
    const point = projection.toWorld(entrance.coordinates);
    const hit = nearest(point, entrance.building
      ? walls.filter((wall) => wall.building === entrance.building)
      : walls);
    if (!hit || hit.distance > 2.4) continue;
    const { nx, nz } = hit.edge;
    const yaw = Math.atan2(nx, nz);
    const main = entrance.kind === "main";
    const montpetitCorner = entrance.id === "montpetit-square-approach";
    const stairSteps = entrance.stairSteps ?? 0;
    const stairRise = stairSteps > 0 ? entrance.stairRiseMeters ?? stairSteps * 0.16 : 0;
    const width = main ? 2.7 : 1.65;
    const p = (distance: number) => ({
      x: hit.x + nx * distance,
      z: hit.z + nz * distance,
    });
    const face = p(0.09),
      apron = p(stairSteps > 0 ? 4.6 : 1.25);

    // Dark glazed leaves against the solid wall, a lintel, jambs, threshold and shallow approach pad.
    box("door", face.x, 1.32 + stairRise, face.z, width - 0.24, 2.55, 0.11, yaw);
    box("frame", face.x, 2.66 + stairRise, face.z, width + 0.16, 0.19, 0.25, yaw);
    for (const side of [-1, 1]) {
      const x = face.x + (side * nz * width) / 2,
        z = face.z - (side * nx * width) / 2;
      box("frame", x, 1.36 + stairRise, z, 0.16, 2.72, 0.25, yaw);
      const handle = p(0.2);
      box(
        "metal",
        handle.x + side * nz * 0.22,
        1.08 + stairRise,
        handle.z - side * nx * 0.22,
        0.035,
        0.3,
        0.06,
        yaw,
      );
    }
    box("frame", face.x, 0.065 + stairRise, face.z, width + 0.25, 0.11, 0.42, yaw);
    if (stairSteps > 0) {
      const base = groundAt(hit.x, hit.z);
      const landing = p(0.9);
      const landingHeight = Math.max(0.08, base + stairRise - groundAt(landing.x, landing.z));
      box("stone", landing.x, landingHeight / 2,
        landing.z, width + 0.55, landingHeight, 1.8, yaw);
      platforms.push({ x: landing.x, z: landing.z, rot: yaw,
        hw: (width + 0.55) / 2, hd: 0.9, h: base + stairRise });
      for (let step = 0; step < stairSteps; step++) {
        const tread = p(1.8 + (step + 0.5) * (2.7 / stairSteps));
        const top = base + stairRise * (1 - step / stairSteps);
        const height = Math.max(0.08, top - groundAt(tread.x, tread.z));
        box("stone", tread.x, height / 2, tread.z,
          width + 0.55, height, 2.7 / stairSteps + 0.02, yaw);
        platforms.push({ x: tread.x, z: tread.z, rot: yaw,
          hw: (width + 0.55) / 2, hd: 2.7 / stairSteps / 2 + 0.02, h: top });
      }
    } else box("stone", apron.x, 0.025, apron.z,
      width + (main ? 1.4 : 0.75), 0.05, 2.45, yaw);
    if (main) {
      const canopy = p(0.85);
      const canopyWidth = montpetitCorner ? width + 0.16 : width + 1.35;
      box("stone", canopy.x, 2.95 + stairRise, canopy.z, canopyWidth, 0.18, 1.45, yaw);
      entranceCanopies.push({ x: canopy.x, z: canopy.z, rot: yaw,
        hw: canopyWidth / 2, hd: 1.45 / 2,
        bottom: groundAt(canopy.x, canopy.z) + 2.86 + stairRise });
      box("frame", canopy.x, 2.75 + stairRise, canopy.z,
        montpetitCorner ? width + 0.16 : width + 0.95, 0.1, 0.78, yaw);
      for (const side of montpetitCorner ? [] : [-1, 1]) {
        const lamp = p(0.25);
        const x = lamp.x + side * nz * (width / 2 + 0.55);
        const z = lamp.z - side * nx * (width / 2 + 0.55);
        box("lamp", x, 2.2 + stairRise, z, 0.16, 0.25, 0.14, yaw);
      }
      lights.push([apron.x, groundAt(apron.x, apron.z), apron.z, 11, 6, 0.35]);
    }

    // The mapped door and walkway can be separated by several metres. Add
    // the missing exterior approach only when no building blocks its width.
    if (insideBuilding(apron)) continue;
    if (montpetitCorner) {
      const stairs = map.paths.find((path) => path.osmId === entrance.approachPath);
      if (stairs?.points.length) {
        const upper = projection.toWorld(stairs.points[0]);
        const dx = upper.x - apron.x, dz = upper.z - apron.z;
        const length = Math.hypot(dx, dz);
        const count = Math.max(1, Math.ceil(length / 1.2));
        const pathYaw = Math.atan2(dx, dz);
        for (let i = 0; i < count; i++) {
          const t = (i + 0.5) / count;
          const x = apron.x + dx * t, z = apron.z + dz * t;
          const depth = length / count + 0.08;
          box("stone", x, 0.035, z, 2.1, 0.07, depth, pathYaw);
          platforms.push({ x, z, rot: pathYaw, hw: 1.05, hd: depth / 2,
            h: groundAt(x, z) + 0.07 });
        }
        entranceApproaches.push({ entrance: entrance.id,
          path: stairs.osmId ?? stairs.id, from: apron, to: upper });
      }
      continue;
    }
    let nearestPath: { point: Point; distance: number; osmId: string; width: number } | null = null;
    for (const edge of walkwayEdges) {
      if (entrance.approachPath && edge.osmId !== entrance.approachPath) continue;
      const t = THREE.MathUtils.clamp(
        ((apron.x - edge.a.x) * edge.dx + (apron.z - edge.a.z) * edge.dz) /
          (edge.length * edge.length), 0, 1);
      const target = { x: edge.a.x + edge.dx * t, z: edge.a.z + edge.dz * t };
      const distance = Math.hypot(target.x - apron.x, target.z - apron.z);
      if (distance > 10 || (nearestPath && distance >= nearestPath.distance) ||
        !clearApproach(apron, target)) continue;
      nearestPath = { point: target, distance, osmId: edge.osmId, width: edge.width };
    }
    if (!nearestPath || nearestPath.distance <= 1.3) continue;
    const target = nearestPath.point;
    const dx = target.x - apron.x, dz = target.z - apron.z;
    const count = Math.ceil(nearestPath.distance / 1.2);
    const approachWidth = Math.max(1.6, Math.min(main ? 2.7 : 2.1, nearestPath.width));
    const approachYaw = Math.atan2(dx, dz);
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      const x = apron.x + dx * t, z = apron.z + dz * t;
      const depth = nearestPath.distance / count + 0.08;
      box("stone", x, 0.035, z, approachWidth, 0.07, depth, approachYaw);
      platforms.push({ x, z, rot: approachYaw, hw: approachWidth / 2, hd: depth / 2,
        h: groundAt(x, z) + 0.07 });
    }
    entranceApproaches.push({ entrance: entrance.osmId ?? entrance.id,
      path: nearestPath.osmId, from: apron, to: target });
  }

  // The UCU terrace paths are tagged layer=1 in OSM. They cross the upper
  // building roofs and meet the two mapped stair flights, rather than the
  // ground paint beneath the centre.
  const terraceRoofs = map.buildings.filter((building) =>
    ["w682193273", "w789366444"].includes(building.osmId ?? ""));
  const terraceLevel = Math.max(...terraceRoofs.map((building) =>
    (building.groundMeters ?? 0) + building.heightMeters), 0) + 0.12;
  const upperTerracePaths = new Set([
    "w789366443", "w789366446", "w789366447", "w789383678",
  ]);
  if (terraceRoofs.length) for (const path of map.paths) {
    if (!upperTerracePaths.has(path.osmId ?? "")) continue;
    const line = path.points.map(projection.toWorld);
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      const dx = b.x - a.x, dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < 0.2) continue;
      const count = Math.ceil(length / 1.5);
      const yaw = Math.atan2(dx, dz);
      const width = Math.max(1.6, path.widthMeters);
      for (let j = 0; j < count; j++) {
        const t = (j + 0.5) / count;
        const x = a.x + dx * t, z = a.z + dz * t;
        const depth = length / count + 0.08;
        box("stone", x, terraceLevel + 0.035 - groundAt(x, z), z,
          width, 0.07, depth, yaw);
        platforms.push({ x, z, rot: yaw, hw: width / 2,
          hd: depth / 2, h: terraceLevel + 0.07 });
      }
    }
  }

  // OSM's highway=steps paths identify the flights. Tread bands and paired rails follow
  // the measured terrain until individual risers can be modelled from verified references.
  for (const path of map.paths) {
    if (!path.steps) continue;
    const points = path.points.map(projection.toWorld);
    const raisedStair = terraceRoofs.length > 0 &&
      ["w789366442", "w789366448"].includes(path.osmId ?? "");
    const startLevel = raisedStair && path.osmId === "w789366448"
      ? terraceLevel + 0.07 : groundAt(points[0].x, points[0].z);
    const lastPoint = points[points.length - 1];
    const endLevel = raisedStair && path.osmId === "w789366442"
      ? terraceLevel + 0.07 : groundAt(lastPoint.x, lastPoint.z);
    let totalLength = 0;
    for (let i = 1; i < points.length; i++)
      totalLength += Math.hypot(
        points[i].x - points[i - 1].x,
        points[i].z - points[i - 1].z,
      );
    let distanceBefore = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      const dx = b.x - a.x,
        dz = b.z - a.z,
        length = Math.hypot(dx, dz);
      if (length < 0.8) {
        distanceBefore += length;
        continue;
      }
      const surfaceAt = (t: number, x: number, z: number) =>
        raisedStair
          ? THREE.MathUtils.lerp(startLevel, endLevel,
            (distanceBefore + t * length) / totalLength)
          : groundAt(x, z);
      const ux = dx / length,
        uz = dz / length,
        nx = uz,
        nz = -ux;
      const yaw = Math.atan2(ux, uz),
        width = Math.max(1.1, path.widthMeters - 0.16);
      const count = Math.min(
        48,
        Math.max(
          2,
          path.stepCount
            ? Math.round((path.stepCount * length) / Math.max(totalLength, 0.1))
            : Math.round(length / 0.48),
        ),
      );
      for (let step = 0; step < count; step++) {
        const t = (step + 0.5) / count;
        const x = a.x + dx * t, z = a.z + dz * t;
        const surface = surfaceAt(t, x, z);
        const depth = Math.min(0.42, (length / count) * 0.86);
        box(
          "tread",
          x,
          surface - groundAt(x, z) + 0.052,
          z,
          width,
          0.055,
          depth,
          yaw,
        );
        platforms.push({ x, z, rot: yaw, hw: width / 2,
          hd: raisedStair ? length / count / 2 + 0.06 : depth / 2,
          h: surface + 0.0795 });
      }
      for (const side of [-1, 1]) {
        const offset = side * (width / 2 + 0.14);
        for (let railPart = 0; railPart < count; railPart++) {
          const t0 = railPart / count;
          const t1 = (railPart + 1) / count;
          const t = (t0 + t1) / 2;
          const x = a.x + dx * t + nx * offset;
          const z = a.z + dz * t + nz * offset;
          const ax = a.x + dx * t0 + nx * offset;
          const az = a.z + dz * t0 + nz * offset;
          const bx = a.x + dx * t1 + nx * offset;
          const bz = a.z + dz * t1 + nz * offset;
          const base0 = surfaceAt(t0, ax, az);
          const base1 = surfaceAt(t1, bx, bz);
          const base = (base0 + base1) / 2;
          const run = length / count;
          const rise = base1 - base0;
          const pitch = -Math.atan2(rise, run);
          const barLength = Math.hypot(run, rise) + 0.025;
          // The cap follows the stair grade; the low bar and pickets share its
          // path. Collision uses this same segment at walking height.
          box("rail", x, base - groundAt(x, z) + 1.02,
            z, 0.065, 0.065, barLength, yaw, pitch);
          box("rail", x, base - groundAt(x, z) + 0.14,
            z, 0.038, 0.038, barLength, yaw, pitch);
          stairRails.push({
            a: { x: ax, z: az }, b: { x: bx, z: bz },
            bottom: Math.min(base0, base1),
            top: Math.max(base0, base1) + 1.06,
          });
        }
        const pickets = Math.max(1, Math.ceil(length / 0.42));
        for (let post = 0; post <= pickets; post++) {
          const t = post / pickets;
          const x = a.x + dx * t + nx * offset;
          const z = a.z + dz * t + nz * offset;
          const anchor = post === 0 || post === pickets || post % 5 === 0;
          box(
            "rail",
            x,
            surfaceAt(t, x, z) - groundAt(x, z) + 0.51,
            z,
            anchor ? 0.056 : 0.026,
            1.04,
            anchor ? 0.056 : 0.026,
            yaw,
          );
        }
      }
      distanceBefore += length;
    }
  }

  const roads: (Edge & { width: number })[] = [];
  for (const path of map.paths) {
    if (path.kind !== "road") continue;
    const points = path.points.map(projection.toWorld);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i],
        dx = b.x - a.x,
        dz = b.z - a.z,
        length = Math.hypot(dx, dz);
      if (length > 1)
        roads.push({
          a,
          b,
          dx,
          dz,
          length,
          nx: dz / length,
          nz: -dx / length,
          width: path.widthMeters,
        });
    }
  }
  for (const crossing of map.crossings ?? []) {
    const point = projection.toWorld(crossing.coordinates);
    const hit = nearest(point, roads);
    if (!hit || hit.distance > 4.5) continue;
    const { edge } = hit;
    const ux = edge.dx / edge.length,
      uz = edge.dz / edge.length,
      yaw = Math.atan2(ux, uz);
    const width = Math.max(
      3,
      Math.min(11, (edge as Edge & { width: number }).width - 0.6),
    );
    for (let stripe = 0; stripe < 6; stripe++) {
      const offset = (stripe - 2.5) * 0.62;
      box(
        "crossing",
        hit.x + ux * offset,
        0.048,
        hit.z + uz * offset,
        width,
        0.018,
        0.34,
        yaw,
      );
    }
  }

  const materials: Record<string, THREE.Material> = {
    door: new THREE.MeshStandardMaterial({
      color: "#354a50",
      roughness: 0.38,
      metalness: 0.16,
    }),
    frame: new THREE.MeshStandardMaterial({
      color: "#c7c2b5",
      roughness: 0.76,
    }),
    metal: new THREE.MeshStandardMaterial({
      color: "#b4a785",
      roughness: 0.38,
      metalness: 0.45,
    }),
    stone: new THREE.MeshStandardMaterial({
      color: "#c9c2b5",
      roughness: 0.96,
    }),
    lamp: new THREE.MeshStandardMaterial({
      color: "#f3dfb5",
      emissive: "#916d45",
      emissiveIntensity: 0.35,
    }),
    tread: new THREE.MeshStandardMaterial({
      color: "#ddd6c7",
      roughness: 0.94,
    }),
    rail: new THREE.MeshStandardMaterial({
      color: "#282e32",
      roughness: 0.65,
      metalness: 0.48,
    }),
    crossing: new THREE.MeshStandardMaterial({
      color: "#e5e0d5",
      roughness: 0.95,
    }),
  };
  const unit = new THREE.BoxGeometry(1, 1, 1);
  const transform = new THREE.Object3D();
  const cells: Cell[] = [];
  for (const group of groups.values()) {
    const mesh = new THREE.InstancedMesh(
      unit,
      materials[group.kind],
      group.parts.length,
    );
    group.parts.forEach((part, index) => {
      transform.position.set(part.x, part.y, part.z);
      transform.rotation.set(part.pitch, part.yaw, 0, "YXZ");
      transform.scale.set(part.width, part.height, part.depth);
      transform.updateMatrix();
      mesh.setMatrixAt(index, transform.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.name = `outdoor ${group.kind}`;
    mesh.frustumCulled = false;
    mesh.castShadow = group.kind === "stone" || group.kind === "frame";
    mesh.receiveShadow = true;
    scene.add(mesh);
    cells.push({ x: group.x, z: group.z, kind: group.kind, mesh });
  }
  let detail = 1,
    last = -Infinity;
  return {
    lights,
    platforms,
    entranceApproaches,
    ceiling(x: number, z: number, minY: number, maxY: number) {
      let nearest: number | null = null;
      for (const canopy of entranceCanopies) {
        if (canopy.bottom <= minY || canopy.bottom >= maxY ||
          (nearest !== null && canopy.bottom >= nearest)) continue;
        const dx = x - canopy.x, dz = z - canopy.z;
        const c = Math.cos(canopy.rot), s = Math.sin(canopy.rot);
        if (Math.abs(dx * c - dz * s) <= canopy.hw &&
          Math.abs(dx * s + dz * c) <= canopy.hd) nearest = canopy.bottom;
      }
      return nearest;
    },
    collide(position: THREE.Vector3, radius = 0.45) {
      let hitX = 0, hitZ = 0, hits = 0;
      for (const rail of stairRails) {
        if (position.y > rail.top || position.y + 1.8 < rail.bottom) continue;
        const dx = rail.b.x - rail.a.x, dz = rail.b.z - rail.a.z;
        const t = THREE.MathUtils.clamp(
          ((position.x - rail.a.x) * dx + (position.z - rail.a.z) * dz) /
            (dx * dx + dz * dz), 0, 1);
        const qx = rail.a.x + t * dx, qz = rail.a.z + t * dz;
        const nx = position.x - qx, nz = position.z - qz;
        const distance = Math.hypot(nx, nz);
        const limit = radius + 0.055;
        if (distance >= limit) continue;
        const sideX = distance > 0.001 ? nx / distance : dz / Math.hypot(dx, dz);
        const sideZ = distance > 0.001 ? nz / distance : -dx / Math.hypot(dx, dz);
        position.x += sideX * (limit - distance);
        position.z += sideZ * (limit - distance);
        hitX += sideX; hitZ += sideZ; hits++;
      }
      if (!hits) return { x: 0, z: 0, n: 0 };
      const length = Math.hypot(hitX, hitZ) || 1;
      return { x: hitX / length, z: hitZ / length, n: 1 };
    },
    setDetail(value: number) {
      detail = value;
      last = -Infinity;
    },
    update(position: Point) {
      const now = performance.now();
      if (now - last < 300) return;
      last = now;
      for (const cell of cells) {
        const distance = Math.hypot(position.x - cell.x, position.z - cell.z);
        const range =
          cell.kind === "crossing"
            ? 260
            : cell.kind === "tread" || cell.kind === "rail"
              ? 300
              : 360;
        cell.mesh.visible =
          distance < range &&
          (detail >= 0.4 || (cell.kind !== "metal" && cell.kind !== "lamp"));
      }
    },
  };
}
