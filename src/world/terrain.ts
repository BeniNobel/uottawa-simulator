import * as THREE from "three";
import type { BuildingMeasurements, CampusBuilding, CampusPath, CampusRailway, LonLat } from "./schema";
import { createCampusProjection } from "./coordinates";
import { isOpenSubgradePath } from "./routeLevels";

const MESH_STEP = 4;
const BUILDING_RAMP = 6;

export type TerrainMetadata = {
  version: 1;
  x0: number;
  z0: number;
  step: number;
  width: number;
  height: number;
  originElevationMetres: number;
  source: string;
  sourceUrl: string;
  horizontalCrs: string;
  verticalDatum: string;
  unit: string;
  tiles: string[];
};

export type Terrain = {
  metadata: TerrainMetadata;
  // The visible triangle surface used by feet, wheels, props, and paths.
  heightAt: (x: number, z: number) => number;
  // The underlying measured grid, before triangle interpolation.
  rawHeightAt: (x: number, z: number) => number;
  gradeBuildings: (buildings: CampusBuilding[], paths: CampusPath[], measurements: BuildingMeasurements, origin: LonLat) => void;
  gradeTransitUnderpass: (paths: CampusPath[], origin: LonLat) => (x: number, z: number) => number;
  gradeLeesRailTrench: (paths: CampusPath[], railways: CampusRailway[], origin: LonLat) => void;
  createMesh: (resolution?: number) => THREE.Mesh;
  createHeightField: () => {
    js: (x: number, z: number) => number;
    uniforms: Record<string, THREE.IUniform>;
    glsl: (name: string) => string;
  };
};

export function createTerrain(metadata: TerrainMetadata, buffer: ArrayBuffer): Terrain {
  if (
    metadata.version !== 1 ||
    metadata.step <= 0 ||
    metadata.width < 2 ||
    metadata.height < 2 ||
    buffer.byteLength !== metadata.width * metadata.height * 2
  ) {
    throw new Error("Unsupported campus terrain data");
  }
  const view = new DataView(buffer);
  const heights = new Float32Array(metadata.width * metadata.height);
  for (let i = 0; i < heights.length; i++)
    heights[i] = view.getInt16(i * 2, true) / 100;
  const at = (i: number, j: number, source = heights) => source[j * metadata.width + i];

  function rawHeightAt(x: number, z: number, source = heights) {
    const gx = THREE.MathUtils.clamp(
      (x - metadata.x0) / metadata.step,
      0,
      metadata.width - 1,
    );
    const gz = THREE.MathUtils.clamp(
      (z - metadata.z0) / metadata.step,
      0,
      metadata.height - 1,
    );
    const i = Math.min(metadata.width - 2, Math.floor(gx));
    const j = Math.min(metadata.height - 2, Math.floor(gz));
    const tx = gx - i,
      tz = gz - j;
    return THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(at(i, j, source), at(i + 1, j, source), tx),
      THREE.MathUtils.lerp(at(i, j + 1, source), at(i + 1, j + 1, source), tx),
      tz,
    );
  }

  // Grade a level building footprint into the measured grid before drawing
  // the terrain. Keep the edit on this in-memory copy of the source grid so
  // geometry, grass, and movement all see the same adjusted site levels.
  function gradeBuildings(buildings: CampusBuilding[], paths: CampusPath[], measurements: BuildingMeasurements, origin: LonLat) {
    const sourceTerrain = heights.slice();
    const projection = createCampusProjection(origin);
    const sites = buildings.filter((building) =>
      building.outline.length >= 3 && building.buildingType !== "train_station").map((building) => {
      const points = building.outline.map((point) => projection.toWorld(point));
      const area = Math.abs(points.reduce((sum, a, i) => {
        const b = points[(i + 1) % points.length];
        return sum + a.x * b.z - b.x * a.z;
      }, 0)) / 2;
      const measured = building.osmId ? measurements.buildings[building.osmId] : undefined;
      const measuredGround = measured && Number.isFinite(measured.ground)
        ? measured.ground
        : points.reduce((sum, point) => sum + rawHeightAt(point.x, point.z), 0) / points.length;
      const edgeHeights: number[] = [];
      for (let i = 0; i < points.length; i++) {
        const a = points[i], b = points[(i + 1) % points.length];
        const count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 3));
        for (let j = 0; j < count; j++) {
          const t = j / count;
          edgeHeights.push(rawHeightAt(a.x + (b.x - a.x) * t,
            a.z + (b.z - a.z) * t, sourceTerrain));
        }
      }
      edgeHeights.sort((a, b) => a - b);
      const edgeMedian = edgeHeights[Math.floor(edgeHeights.length / 2)] ?? measuredGround;
      // Some DSM bases fall below the surrounding DTM. Grade those sites to
      // the actual facade level before the terrain and building are drawn.
      const ground = edgeMedian > measuredGround + 0.35 ? edgeMedian : measuredGround;
      return {
        points, area, ground,
        minX: Math.min(...points.map((p) => p.x)),
        maxX: Math.max(...points.map((p) => p.x)),
        minZ: Math.min(...points.map((p) => p.z)),
        maxZ: Math.max(...points.map((p) => p.z)),
      };
    }).sort((a, b) => b.area - a.area);

    for (const { points, ground, minX: siteMinX, maxX: siteMaxX,
      minZ: siteMinZ, maxZ: siteMaxZ } of sites) {
      const minX = siteMinX - BUILDING_RAMP;
      const maxX = siteMaxX + BUILDING_RAMP;
      const minZ = siteMinZ - BUILDING_RAMP;
      const maxZ = siteMaxZ + BUILDING_RAMP;
      const i0 = Math.max(0, Math.floor((minX - metadata.x0) / metadata.step));
      const i1 = Math.min(metadata.width - 1, Math.ceil((maxX - metadata.x0) / metadata.step));
      const j0 = Math.max(0, Math.floor((minZ - metadata.z0) / metadata.step));
      const j1 = Math.min(metadata.height - 1, Math.ceil((maxZ - metadata.z0) / metadata.step));
      for (let j = j0; j <= j1; j++) {
        const z = metadata.z0 + j * metadata.step;
        for (let i = i0; i <= i1; i++) {
          const x = metadata.x0 + i * metadata.step;
          let inside = false;
          let distanceSquared = Infinity;
          for (let k = 0, last = points.length - 1; k < points.length; last = k++) {
            const a = points[last], b = points[k];
            if ((a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x)
              inside = !inside;
            const dx = b.x - a.x, dz = b.z - a.z;
            const lengthSquared = dx * dx + dz * dz;
            const t = lengthSquared ? THREE.MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / lengthSquared, 0, 1) : 0;
            distanceSquared = Math.min(distanceSquared, (x - a.x - dx * t) ** 2 + (z - a.z - dz * t) ** 2);
          }
          if (!inside && distanceSquared >= BUILDING_RAMP ** 2) continue;
          // Inside the footprint t=0 gives a level base. Across the 6 m rim,
          // smoothstep blends back to the measured ground without a hard curb.
          const t = inside ? 0 : Math.sqrt(distanceSquared) / BUILDING_RAMP;
          const blend = t * t * (3 - 2 * t);
          const index = j * metadata.width + i;
          heights[index] = ground + (heights[index] - ground) * blend;
        }
      }
    }

    // A single measured building base can be several metres below a path
    // beside it (SITE's rail-side footpath is one example). Keep the source
    // DTM through mapped surface routes, then blend back into the building
    // grade outside the route. Bridges and tunnels have their own levels.
    const routeWeight = new Float32Array(heights.length);
    const openSubgradeWeight = new Float32Array(heights.length);
    for (const path of paths) {
      const openSubgrade = isOpenSubgradePath(path.osmId);
      if (path.bridge || path.tunnel ||
        ((path.layer ?? 0) !== 0 && !openSubgrade) || path.points.length < 2)
        continue;
      const line = path.points.map(projection.toWorld);
      const inner = path.widthMeters / 2 + 0.8;
      const reach = inner + 3;
      for (let k = 1; k < line.length; k++) {
        const a = line[k - 1], b = line[k];
        const dx = b.x - a.x, dz = b.z - a.z;
        const lengthSquared = dx * dx + dz * dz;
        if (lengthSquared < 0.01) continue;
        const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - reach - metadata.x0) / metadata.step));
        const i1 = Math.min(metadata.width - 1, Math.ceil((Math.max(a.x, b.x) + reach - metadata.x0) / metadata.step));
        const j0 = Math.max(0, Math.floor((Math.min(a.z, b.z) - reach - metadata.z0) / metadata.step));
        const j1 = Math.min(metadata.height - 1, Math.ceil((Math.max(a.z, b.z) + reach - metadata.z0) / metadata.step));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const x = metadata.x0 + i * metadata.step,
            z = metadata.z0 + j * metadata.step;
          const t = THREE.MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / lengthSquared, 0, 1);
          const distance = Math.hypot(x - a.x - t * dx, z - a.z - t * dz);
          if (distance >= reach) continue;
          const weight = distance <= inner ? 1 : 1 - THREE.MathUtils.smoothstep(distance, inner, reach);
          const index = j * metadata.width + i;
          routeWeight[index] = Math.max(routeWeight[index], weight);
          if (openSubgrade)
            openSubgradeWeight[index] = Math.max(openSubgradeWeight[index], weight);
        }
      }
    }
    const bucketSize = 32;
    const buildingBuckets = new Map<string, typeof sites>();
    const bucketKey = (x: number, z: number) => `${Math.floor(x / bucketSize)},${Math.floor(z / bucketSize)}`;
    for (const site of sites) {
      for (let bx = Math.floor(site.minX / bucketSize); bx <= Math.floor(site.maxX / bucketSize); bx++)
        for (let bz = Math.floor(site.minZ / bucketSize); bz <= Math.floor(site.maxZ / bucketSize); bz++) {
          const key = `${bx},${bz}`;
          const bucket = buildingBuckets.get(key) ?? [];
          bucket.push(site);
          buildingBuckets.set(key, bucket);
        }
    }
    for (let j = 0; j < metadata.height; j++) for (let i = 0; i < metadata.width; i++) {
      const index = j * metadata.width + i;
      const weight = routeWeight[index];
      if (weight === 0) continue;
      const x = metadata.x0 + i * metadata.step,
        z = metadata.z0 + j * metadata.step;
      // Keep the deep interior graded, but restore a narrow strip just inside
      // the outline too: four-metre terrain triangles straddle the facade.
      const deepInBuilding = (buildingBuckets.get(bucketKey(x, z)) ?? []).some(({ points, minX, maxX, minZ, maxZ }) => {
        if (x < minX || x > maxX || z < minZ || z > maxZ) return false;
        let inside = false;
        let distanceSquared = Infinity;
        for (let k = 0, last = points.length - 1; k < points.length; last = k++) {
          const a = points[last], b = points[k];
          if ((a.z > z) !== (b.z > z) && x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x)
            inside = !inside;
          const dx = b.x - a.x, dz = b.z - a.z;
          const lengthSquared = dx * dx + dz * dz;
          const t = lengthSquared ? THREE.MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / lengthSquared, 0, 1) : 0;
          distanceSquared = Math.min(distanceSquared, (x - a.x - dx * t) ** 2 + (z - a.z - dz * t) ** 2);
        }
        return inside && distanceSquared > MESH_STEP ** 2;
      });
      if (!deepInBuilding || openSubgradeWeight[index] > 0)
        heights[index] = THREE.MathUtils.lerp(heights[index], sourceTerrain[index], weight);
    }
  }

  // The terrain mesh uses two triangles per four-metre cell. Bilinear height
  // from the two-metre grid can lie below either triangle in a hollow, making
  // the avatar's feet disappear. Sample the exact same diagonal as the mesh.
  function heightAt(x: number, z: number, source = heights) {
    const x1 = metadata.x0 + (metadata.width - 1) * metadata.step;
    const z1 = metadata.z0 + (metadata.height - 1) * metadata.step;
    const px = THREE.MathUtils.clamp(x, metadata.x0, x1);
    const pz = THREE.MathUtils.clamp(z, metadata.z0, z1);
    const i = Math.min(Math.ceil((x1 - metadata.x0) / MESH_STEP) - 1,
      Math.floor((px - metadata.x0) / MESH_STEP));
    const j = Math.min(Math.ceil((z1 - metadata.z0) / MESH_STEP) - 1,
      Math.floor((pz - metadata.z0) / MESH_STEP));
    const ax = metadata.x0 + i * MESH_STEP, az = metadata.z0 + j * MESH_STEP;
    const bx = Math.min(x1, ax + MESH_STEP), bz = Math.min(z1, az + MESH_STEP);
    const u = (px - ax) / (bx - ax), v = (pz - az) / (bz - az);
    const h00 = rawHeightAt(ax, az, source), h10 = rawHeightAt(bx, az, source);
    const h01 = rawHeightAt(ax, bz, source), h11 = rawHeightAt(bx, bz, source);
    return u + v <= 1
      ? h00 + (h10 - h00) * u + (h01 - h00) * v
      : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
  }

  // The two through paths and the short station entrance connector under
  // uOttawa are tagged tunnel=yes and layer=-1 in OSM. Lower their walking
  // corridor together, while retaining the pre-cut rail grade for
  // the deck overhead. The dimensions are stylised, not surveyed clearances.
  function gradeTransitUnderpass(paths: CampusPath[], origin: LonLat) {
    const uncut = heights.slice();
    const projection = createCampusProjection(origin);
    const tunnels = paths.filter((path) => path.tunnel &&
      (path.osmId === "w27955871" || path.osmId === "w1013581188" ||
        path.osmId === "w789366424"));
    const throughPath = tunnels.find((path) => path.osmId === "w27955871");
    if (!throughPath || throughPath.points.length < 2)
      return (x: number, z: number) => heightAt(x, z, uncut);
    const crossing = projection.toWorld(throughPath.points[1]);
    const crossingFloor = heightAt(crossing.x, crossing.z, uncut) - 4.05;
    const pathHeight = (osmId: string, index: number) => {
      const path = paths.find((candidate) => candidate.osmId === osmId);
      if (!path) return crossingFloor;
      const point = projection.toWorld(path.points[index < 0 ? path.points.length + index : index]);
      return heightAt(point.x, point.z, uncut);
    };
    // The mapped ways join the tunnel at four different grades. Use the next
    // visible point on each approach, not the elevated source sample directly
    // beneath the road, to establish a walkable entrance level.
    const northWalkFloor = pathHeight("w27955925", -2);
    const southWalkFloor = pathHeight("w27955902", 1);
    const southCycleFloor = pathHeight("w1013581190", 1);
    const cycleEntryFloor = crossingFloor;
    const profiles = [
      ...tunnels.map((path) => ({
        path,
        start: path.osmId === "w27955871" ? northWalkFloor : crossingFloor,
        end: path.osmId === "w27955871" ? southWalkFloor
          : path.osmId === "w1013581188" ? southCycleFloor : crossingFloor,
        approach: 12,
      })),
      ...paths.filter((path) => ["w1278293613", "w27955902", "w1013581190"]
        .includes(path.osmId ?? "")).map((path) => ({
          path,
          start: path.osmId === "w1278293613" ? cycleEntryFloor
            : path.osmId === "w27955902" ? southWalkFloor : southCycleFloor,
          end: path.osmId === "w1278293613"
            ? pathHeight("w1278293613", -1)
            : path.osmId === "w27955902" ? southWalkFloor : southCycleFloor,
          approach: Infinity,
        })),
    ];
    for (const { path, start, end, approach: transition } of profiles) {
      const line = path.points.map(projection.toWorld);
      const lengths = [0];
      for (let k = 1; k < line.length; k++)
        lengths.push(lengths[k - 1] + Math.hypot(line[k].x - line[k - 1].x, line[k].z - line[k - 1].z));
      const total = lengths[lengths.length - 1];
      const approach = Math.min(transition, total * 0.25);
      for (let k = 1; k < line.length; k++) {
        const a = line[k - 1], b = line[k];
        const dx = b.x - a.x, dz = b.z - a.z;
        const length = Math.hypot(dx, dz);
        if (length < 0.1) continue;
        // Keep the tunnel cut inside its mapped corridor so it does not pull
        // down the upper end of the short entrance stair.
        const radius = path.tunnel ? path.widthMeters / 2 + 0.75
          : path.widthMeters / 2 + 2.1;
        const x0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - radius - 2 - metadata.x0) / metadata.step));
        const x1 = Math.min(metadata.width - 1, Math.ceil((Math.max(a.x, b.x) + radius + 2 - metadata.x0) / metadata.step));
        const z0 = Math.max(0, Math.floor((Math.min(a.z, b.z) - radius - 2 - metadata.z0) / metadata.step));
        const z1 = Math.min(metadata.height - 1, Math.ceil((Math.max(a.z, b.z) + radius + 2 - metadata.z0) / metadata.step));
        for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
          const x = metadata.x0 + i * metadata.step, z = metadata.z0 + j * metadata.step;
          const t = THREE.MathUtils.clamp(((x - a.x) * dx + (z - a.z) * dz) / (length * length), 0, 1);
          const distance = Math.hypot(x - a.x - t * dx, z - a.z - t * dz);
          const across = THREE.MathUtils.clamp((radius + 2 - distance) / 2, 0, 1);
          const position = lengths[k - 1] + t * length;
          // The source grid records the rail/road surface above this route.
          // Give the passage a continuous floor instead of subtracting a
          // constant depth from those uneven overhead samples.
          let floor = crossingFloor;
          if (path.osmId === "w1278293613")
            floor = THREE.MathUtils.lerp(start, end, position / total);
          else if (path.osmId === "w27955902" || path.osmId === "w1013581190")
            floor = start;
          else if (path.osmId !== "w789366424" && position < approach)
            floor = THREE.MathUtils.lerp(start, crossingFloor,
              THREE.MathUtils.smoothstep(position, 0, approach));
          else if (path.osmId !== "w789366424" && position > total - approach)
            floor = THREE.MathUtils.lerp(end, crossingFloor,
              THREE.MathUtils.smoothstep(total - position, 0, approach));
          const index = j * metadata.width + i;
          heights[index] = Math.min(heights[index], THREE.MathUtils.lerp(uncut[index], floor, across));
        }
      }
    }
    return (x: number, z: number) => heightAt(x, z, uncut);
  }

  // The source terrain includes the Lees Avenue bridge in samples beside the
  // railway. Grade only the rail corridor through the crossing, using two
  // clear rail points on either side. The road keeps a separate bridge deck.
  function gradeLeesRailTrench(paths: CampusPath[], railways: CampusRailway[], origin: LonLat) {
    const projection = createCampusProjection(origin);
    const bridges = paths.filter((path) => path.bridge &&
      (path.osmId === "w110965466" || path.osmId === "w110965467"));
    const west = railways.find((railway) => railway.osmId === "w724386319");
    const east = railways.find((railway) => railway.osmId === "w637670312");
    if (!bridges.length || !west || !east || west.points.length < 2 || east.points.length < 5) return;
    const start = projection.toWorld(west.points[1]);
    const end = projection.toWorld(east.points[4]);
    const startY = rawHeightAt(start.x, start.z);
    const endY = rawHeightAt(end.x, end.z);
    const dx = end.x - start.x, dz = end.z - start.z;
    const lengthSquared = dx * dx + dz * dz;
    const bridgePoints = bridges.flatMap((path) => path.points.map(projection.toWorld));
    const center = {
      x: bridgePoints.reduce((sum, p) => sum + p.x, 0) / bridgePoints.length,
      z: bridgePoints.reduce((sum, p) => sum + p.z, 0) / bridgePoints.length,
    };
    const source = heights.slice();
    const nearRails = railways.filter((railway) => [
      "w724386319", "w724386321", "w637670312", "w637670314",
    ].includes(railway.osmId ?? ""));
    for (const railway of nearRails) {
      const line = railway.points.map(projection.toWorld);
      for (let k = 1; k < line.length; k++) {
        const a = line[k - 1], b = line[k];
        const vx = b.x - a.x, vz = b.z - a.z;
        const segmentSquared = vx * vx + vz * vz;
        if (segmentSquared < 0.01) continue;
        const reach = 6.2;
        const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - reach - metadata.x0) / metadata.step));
        const i1 = Math.min(metadata.width - 1, Math.ceil((Math.max(a.x, b.x) + reach - metadata.x0) / metadata.step));
        const j0 = Math.max(0, Math.floor((Math.min(a.z, b.z) - reach - metadata.z0) / metadata.step));
        const j1 = Math.min(metadata.height - 1, Math.ceil((Math.max(a.z, b.z) + reach - metadata.z0) / metadata.step));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const x = metadata.x0 + i * metadata.step, z = metadata.z0 + j * metadata.step;
          const fromCrossing = Math.hypot(x - center.x, z - center.z);
          if (fromCrossing >= 42) continue;
          const t = THREE.MathUtils.clamp(((x - a.x) * vx + (z - a.z) * vz) / segmentSquared, 0, 1);
          const distance = Math.hypot(x - a.x - t * vx, z - a.z - t * vz);
          if (distance >= reach) continue;
          const lateral = 1 - THREE.MathUtils.smoothstep(distance, 2.1, reach);
          const radial = 1 - THREE.MathUtils.smoothstep(fromCrossing, 34, 42);
          const along = THREE.MathUtils.clamp(((x - start.x) * dx + (z - start.z) * dz) / lengthSquared, 0, 1);
          const railLevel = THREE.MathUtils.lerp(startY, endY, along);
          const index = j * metadata.width + i;
          heights[index] = Math.min(heights[index], THREE.MathUtils.lerp(source[index], railLevel, lateral * radial));
        }
      }
    }
  }

  function createMesh(resolution = MESH_STEP) {
    const x1 = metadata.x0 + (metadata.width - 1) * metadata.step;
    const z1 = metadata.z0 + (metadata.height - 1) * metadata.step;
    const nx = Math.ceil((x1 - metadata.x0) / resolution);
    const nz = Math.ceil((z1 - metadata.z0) / resolution);
    const positions = new Float32Array((nx + 1) * (nz + 1) * 3);
    const uvs = new Float32Array((nx + 1) * (nz + 1) * 2);
    const indices: number[] = [];
    for (let j = 0; j <= nz; j++)
      for (let i = 0; i <= nx; i++) {
        const x = Math.min(x1, metadata.x0 + i * resolution);
        const z = Math.min(z1, metadata.z0 + j * resolution);
        const k = (j * (nx + 1) + i) * 3;
        positions[k] = x;
        positions[k + 1] = rawHeightAt(x, z);
        positions[k + 2] = z;
        const uv = (j * (nx + 1) + i) * 2;
        uvs[uv] = (x - metadata.x0) / (x1 - metadata.x0);
        uvs[uv + 1] = 1 - (z - metadata.z0) / (z1 - metadata.z0);
        if (i < nx && j < nz) {
          const a = j * (nx + 1) + i,
            b = a + 1,
            c = a + nx + 1,
            d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        color: "#738b69",
        roughness: 1,
        side: THREE.DoubleSide,
      }),
    );
    mesh.receiveShadow = true;
    mesh.name = "Ottawa measured terrain";
    return mesh;
  }

  function createHeightField() {
    const texture = new THREE.DataTexture(
      heights,
      metadata.width,
      metadata.height,
      THREE.RedFormat,
      THREE.FloatType,
    );
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.needsUpdate = true;
    return {
      js: rawHeightAt,
      uniforms: {
        uTerrainGrid: { value: texture },
        uTerrainRect: {
          value: new THREE.Vector4(
            metadata.x0,
            metadata.z0,
            metadata.step * (metadata.width - 1),
            metadata.step * (metadata.height - 1),
          ),
        },
      },
      glsl: (name: string) =>
        `uniform sampler2D uTerrainGrid; uniform vec4 uTerrainRect;\nfloat ${name}(vec2 p) { vec2 uv = clamp((p - uTerrainRect.xy) / uTerrainRect.zw, 0.0, 1.0); return texture2D(uTerrainGrid, uv).r; }\n`,
    };
  }

  return { metadata, heightAt, rawHeightAt, gradeBuildings, gradeTransitUnderpass, gradeLeesRailTrench, createMesh, createHeightField };
}
