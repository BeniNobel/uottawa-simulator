import * as THREE from "three";
import type { BuildingMeasurements, CampusGeometry, LonLat } from "./schema";
import type { Terrain } from "./terrain";
import { createCampusProjection } from "./coordinates";
import { buildingHeight, createBuildingStyles, type BuildingStyleData } from "./buildingStyles";
import { createWorldCollision } from "./collision";
import { createGroundPaint } from "./groundPaint";
import { mappedBuildingPassages } from "./buildingPassages";
import { createFoundationSkirt, createPassageShell } from "./buildingShell";
import { pitchedRoofRise, hipRoofRise, wallOnlyGeometry,
  createPitchedRoof, createHipRoof } from "./roofDetails";

export function buildWorld(
  scene: THREE.Scene,
  geometry: CampusGeometry,
  origin: LonLat,
  terrain: Terrain,
  measurements: BuildingMeasurements,
  styles: BuildingStyleData,
) {
  const projection = createCampusProjection(origin);
  const groundAt = terrain.heightAt;
  const ground = terrain.createMesh();
  const groundMaterial = ground.material as THREE.MeshStandardMaterial;
  groundMaterial.color.set("#ffffff");
  groundMaterial.map = createGroundPaint(geometry, origin, terrain.metadata);
  groundMaterial.needsUpdate = true;
  scene.add(ground);

  function shape(outline: LonLat[]) {
    const first = projection.toWorld(outline[0]);
    const result = new THREE.Shape();
    result.moveTo(first.x, -first.z);

    for (const point of outline.slice(1)) {
      const { x, z } = projection.toWorld(point);
      result.lineTo(x, -z);
    }

    result.closePath();
    return result;
  }

  const curbFaces: number[] = [];
  const crossingPoints = (geometry.crossings ?? []).map((crossing) =>
    projection.toWorld(crossing.coordinates),
  );
  for (const path of geometry.paths) {
    if (path.kind !== "road" || path.bridge) continue;
    for (let i = 1; i < path.points.length; i++) {
      const a = projection.toWorld(path.points[i - 1]);
      const b = projection.toWorld(path.points[i]);
      const dx = b.x - a.x,
        dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < 0.01) continue;
      const nx = -dz / length,
        nz = dx / length;
      const cuts: [number, number][] = [];
      for (const crossing of crossingPoints) {
        const t =
          ((crossing.x - a.x) * dx + (crossing.z - a.z) * dz) /
          (length * length);
        if (t < -0.03 || t > 1.03) continue;
        const distance = Math.hypot(
          crossing.x - (a.x + dx * t),
          crossing.z - (a.z + dz * t),
        );
        if (distance <= Math.max(3, path.widthMeters / 2)) {
          cuts.push([
            Math.max(0, t - 1.8 / length),
            Math.min(1, t + 1.8 / length),
          ]);
        }
      }
      cuts.sort((first, second) => first[0] - second[0]);
      const spans: [number, number][] = [];
      let from = 0;
      for (const [start, end] of cuts) {
        if (start > from) spans.push([from, start]);
        from = Math.max(from, end);
      }
      if (from < 1) spans.push([from, 1]);
      for (const side of [-1, 1]) {
        const offset = side * (path.widthMeters / 2 + 0.18);
        for (const [start, end] of spans) {
          if ((end - start) * length < 0.25) continue;
          const ax = a.x + dx * start + nx * offset,
            az = a.z + dz * start + nz * offset;
          const bx = a.x + dx * end + nx * offset,
            bz = a.z + dz * end + nz * offset;
          const count = Math.max(
            1,
            Math.ceil(Math.hypot(bx - ax, bz - az) / 4),
          );
          for (let part = 0; part < count; part++) {
            const t0 = part / count,
              t1 = (part + 1) / count;
            const x0 = ax + (bx - ax) * t0,
              z0 = az + (bz - az) * t0;
            const x1 = ax + (bx - ax) * t1,
              z1 = az + (bz - az) * t1;
            const y0 = groundAt(x0, z0),
              y1 = groundAt(x1, z1);
            curbFaces.push(
              x0,
              y0 + 0.025,
              z0,
              x1,
              y1 + 0.025,
              z1,
              x1,
              y1 + 0.12,
              z1,
              x0,
              y0 + 0.025,
              z0,
              x1,
              y1 + 0.12,
              z1,
              x0,
              y0 + 0.12,
              z0,
            );
          }
        }
      }
    }
  }
  const curbGeometry = new THREE.BufferGeometry();
  curbGeometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(curbFaces, 3),
  );
  curbGeometry.computeVertexNormals();
  const curbs = new THREE.Mesh(
    curbGeometry,
    new THREE.MeshStandardMaterial({
      color: "#aca9a1",
      roughness: 1,
      side: THREE.DoubleSide,
    }),
  );
  curbs.receiveShadow = true;
  scene.add(curbs);

  const materialsFor = createBuildingStyles(styles);
  const passages = mappedBuildingPassages(geometry, origin);
  const passagesByBuilding = new Map<string, typeof passages>();
  for (const passage of passages) {
    const local = passagesByBuilding.get(passage.buildingId) ?? [];
    local.push(passage);
    passagesByBuilding.set(passage.buildingId, local);
  }
  const solids: THREE.Mesh[] = [];
  const plinthFaces: number[] = [];
  const doorPoints = (geometry.entrances ?? []).map((entrance) =>
    projection.toWorld(entrance.coordinates));
  const buildings = geometry.buildings.map((building) => {
    const measured = building.osmId
      ? measurements.buildings[building.osmId]
      : undefined;
    const first = projection.toWorld(building.outline[0]);
    // Grading can restore a mapped path along a facade after the measured
    // footprint was flattened. Keep the wall on the finished terrain where
    // that restoration is substantial, rather than burying its ground floor.
    const edgeHeights: number[] = [];
    const outline = building.outline.map(projection.toWorld);
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i], b = outline[(i + 1) % outline.length];
      const count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 3));
      for (let j = 0; j < count; j++) {
        const t = j / count;
        edgeHeights.push(groundAt(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t));
      }
    }
    edgeHeights.sort((a, b) => a - b);
    const measuredBase = measured?.ground ?? groundAt(first.x, first.z);
    const finishedMedian = edgeHeights[Math.floor(edgeHeights.length / 2)] ?? measuredBase;
    const groundMeters = finishedMedian > measuredBase + 0.35
      ? finishedMedian : measuredBase;
    const documented = buildingHeight(building);
    const name = (building.name ?? "").toLowerCase();
    // A complex roof can contain several different levels. Its median is not a
    // usable extrusion height when the roof measurement itself is low confidence
    // (STEM is one such case). Hagen is a photographed exception: its measured
    // eave and median agree, and the mapped fallback cuts off an entire floor.
    const measuredHeight = measured?.roof === "complex"
      ? ["w682193273", "w789366444", "w152488094"].includes(building.osmId ?? "")
        ? measured.eave
        : measured.roofConfidence === "low" ? null : measured.median
      : measured?.eave;
    // The 141 Louis-Pasteur survey documents a two-storey structure; its
    // mixed roof surfaces make the DSM eave sample too low for the whole mass.
    const heightMeters =
      building.buildingType === "train_station" && measured?.eave
        ? measured.eave
        : name === "desmarais building" || name === "faculty of social sciences" ||
          name === "141 louis pasteur" ||
          name === "academic writing help centre" ||
          name === "bernard syron student centre"
        ? documented
        : measured &&
            measured.coverage >= 0.8 &&
            measuredHeight &&
            measuredHeight >= 3
          ? measuredHeight
          : documented;
    return {
      ...building,
      groundMeters,
      heightMeters,
    };
  });

  for (const building of buildings) {
    if (building.outline.length < 3 || building.buildingType === "train_station") continue;
    const points = building.outline.map(projection.toWorld);
    const localPassages = passagesByBuilding.get(building.osmId ?? building.id) ?? [];
    if (localPassages.length) {
      const shell = createPassageShell(points, building.groundMeters!,
        building.groundMeters! + building.heightMeters, groundAt,
        localPassages, materialsFor(building));
      for (const mesh of shell) {
        scene.add(mesh);
        solids.push(mesh);
      }
    } else {
      const lift = Math.max(0, building.layer ?? 0) * 3.4;
      const measured = building.osmId ? measurements.buildings[building.osmId] : undefined;
      const roofRise = !lift && !styles.buildings[building.osmId ?? ""]
        ? pitchedRoofRise(points, measured) : null;
      const hipRise = !lift && roofRise === null &&
        !styles.buildings[building.osmId ?? ""]
        ? hipRoofRise(points, measured) : null;
      const materials = materialsFor(building);
      const roof = roofRise !== null
        ? createPitchedRoof(points, building.groundMeters! + building.heightMeters,
            roofRise, materials)
        : hipRise !== null
          ? createHipRoof(points, building.groundMeters! + building.heightMeters,
              hipRise, materials[0])
          : null;
      const extrusion = new THREE.ExtrudeGeometry(shape(building.outline), {
        depth: Math.max(0.25, building.heightMeters - lift),
        bevelEnabled: false,
      });
      const mesh = new THREE.Mesh(
        roof === null ? extrusion : wallOnlyGeometry(extrusion),
        roof === null ? materials : materials[1],
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = building.groundMeters! + lift;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.updateMatrixWorld();
      scene.add(mesh);
      solids.push(mesh);
      if (roof) {
        roof.name = `${building.name ?? building.osmId ?? building.id} measured pitched roof`;
        scene.add(roof);
        solids.push(roof);
      }
      // Facade texture repeats windows down to the extrusion origin. A short
      // continuous foundation keeps the lowest row above the plaza grade.
      const base = building.groundMeters! + lift;
      const signedArea = points.reduce((sum, a, i) => {
        const b = points[(i + 1) % points.length];
        return sum + a.x * b.z - b.x * a.z;
      }, 0);
      const winding = Math.sign(signedArea) || 1;
      for (let i = 0; i < points.length; i++) {
        const a = points[i], b = points[(i + 1) % points.length];
        const length = Math.hypot(b.x - a.x, b.z - a.z);
        if (length < 0.01) continue;
        // Keep the new band physically clear of the wall depth plane. A
        // polygon offset alone can still shimmer at camera distance.
        const offsetX = winding * (b.z - a.z) / length * 0.09;
        const offsetZ = -winding * (b.x - a.x) / length * 0.09;
        const count = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 1.4));
        for (let j = 0; j < count; j++) {
          const t0 = j / count, t1 = (j + 1) / count;
          const x0 = a.x + (b.x - a.x) * t0, z0 = a.z + (b.z - a.z) * t0;
          const x1 = a.x + (b.x - a.x) * t1, z1 = a.z + (b.z - a.z) * t1;
          const midX = (x0 + x1) / 2, midZ = (z0 + z1) / 2;
          if (doorPoints.some((door) => Math.hypot(door.x - midX, door.z - midZ) < 1.45)) continue;
          plinthFaces.push(
            x0 + offsetX, base + 0.015, z0 + offsetZ,
            x1 + offsetX, base + 0.015, z1 + offsetZ,
            x1 + offsetX, base + 0.85, z1 + offsetZ,
            x0 + offsetX, base + 0.015, z0 + offsetZ,
            x1 + offsetX, base + 0.85, z1 + offsetZ,
            x0 + offsetX, base + 0.85, z0 + offsetZ,
          );
        }
      }
    }
    if ((building.layer ?? 0) <= 0) {
      const skirt = createFoundationSkirt(points, building.groundMeters!,
        groundAt, localPassages);
      if (skirt) {
        scene.add(skirt);
        solids.push(skirt);
      }
    }
  }
  const plinthGeometry = new THREE.BufferGeometry();
  plinthGeometry.setAttribute("position", new THREE.Float32BufferAttribute(plinthFaces, 3));
  plinthGeometry.computeVertexNormals();
  const plinth = new THREE.Mesh(plinthGeometry, new THREE.MeshStandardMaterial({
    color: "#747b79", roughness: 0.96, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  }));
  plinth.receiveShadow = true;
  scene.add(plinth);

  const collision = createWorldCollision(
    { ...geometry, buildings: buildings.filter((building) => building.buildingType !== "train_station") },
    origin,
    groundAt,
  );

  function cameraRay(ray: THREE.Raycaster) {
    return ray.intersectObjects(solids, false)[0]?.distance ?? Infinity;
  }

  return {
    ...collision,
    cameraRay,
    solids,
    buildings,
  };
}
