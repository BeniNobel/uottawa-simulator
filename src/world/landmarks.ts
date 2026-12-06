import * as THREE from "three";
import type { CampusBuilding, LonLat } from "./schema";
import { buildingKind, trimColor, type BuildingKind, type BuildingStyleData } from "./buildingStyles";
import { createCampusProjection } from "./coordinates";
import { tabaretFront } from "./tabaretFront";

type Point = { x: number; z: number };
const KINDS: BuildingKind[] = [
  "historic",
  "glass",
  "institutional",
  "concrete",
  "house",
  "residence",
  "ordinary",
];

function quad(
  out: number[],
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  d: [number, number, number],
) {
  out.push(...a, ...b, ...c, ...a, ...c, ...d);
}

function band(out: number[], a: Point, b: Point, y: number, h: number) {
  quad(out, [a.x, y, a.z], [b.x, y, b.z], [b.x, y + h, b.z], [a.x, y + h, a.z]);
}

function centroid(points: Point[]) {
  let twice = 0,
    x = 0,
    z = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i],
      b = points[(i + 1) % points.length];
    const cross = a.x * b.z - b.x * a.z;
    twice += cross;
    x += (a.x + b.x) * cross;
    z += (a.z + b.z) * cross;
  }
  if (Math.abs(twice) < 1e-5)
    return {
      x: points.reduce((s, p) => s + p.x, 0) / points.length,
      z: points.reduce((s, p) => s + p.z, 0) / points.length,
    };
  return { x: x / (3 * twice), z: z / (3 * twice) };
}

function tabaretPortico(
  scene: THREE.Scene,
  points: Point[],
  roof: number,
  colliders: { x: number; z: number; r: number; bottom: number; top: number }[],
  base: number,
  solids: THREE.Object3D[],
) {
  const middle = centroid(points);
  const front = tabaretFront(points);
  if (front.length < 18) return;
  const ux = (front.b.x - front.a.x) / front.length;
  const uz = (front.b.z - front.a.z) / front.length;
  const ex = (front.a.x + front.b.x) / 2,
    ez = (front.a.z + front.b.z) / 2;
  let nx = -uz,
    nz = ux;
  if (nx * (ex - middle.x) + nz * (ez - middle.z) < 0) {
    nx = -nx;
    nz = -nz;
  }
  const span = Math.min(34, front.length - 4);
  const place = (u: number, v: number) => ({
    x: ex + ux * u + nx * v,
    z: ez + uz * u + nz * v,
  });
  const stone = new THREE.MeshStandardMaterial({
    color: "#e4d5bd",
    roughness: 1,
  });
  const shadowStone = new THREE.MeshStandardMaterial({
    color: "#ac9a81",
    roughness: 1,
  });
  const column = new THREE.CylinderGeometry(0.48, 0.58, 8.8, 10);
  for (let i = 0; i < 8; i++) {
    const p = place((i / 7 - 0.5) * (span - 2.5), 0.9);
    const shaft = new THREE.Mesh(column, stone);
    shaft.position.set(p.x, base + 5.15, p.z);
    shaft.castShadow = true;
    scene.add(shaft);
    solids.push(shaft);
    colliders.push({ x: p.x, z: p.z, r: 0.58,
      bottom: base + 0.3, top: base + 9.76 });
    for (const [y, radius, height] of [
      [0.5, 0.78, 0.3],
      [9.6, 0.72, 0.32],
    ] as const) {
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(radius, radius, height, 10),
        shadowStone,
      );
      cap.position.set(p.x, base + y, p.z);
      cap.castShadow = true;
      scene.add(cap);
      solids.push(cap);
    }
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(span, 1.05, 2.1), stone);
  const bp = place(0, 0.75);
  beam.position.set(bp.x, base + 10.1, bp.z);
  beam.rotation.y = -Math.atan2(uz, ux);
  beam.castShadow = true;
  scene.add(beam);
  solids.push(beam);
  const pediment: number[] = [];
  const left = place(-span / 2, 1.9),
    right = place(span / 2, 1.9),
    peak = place(0, 1.9);
  pediment.push(
    left.x,
    base + 10.6,
    left.z,
    right.x,
    base + 10.6,
    right.z,
    peak.x,
    base + Math.max(12.4, roof + 0.55),
    peak.z,
  );
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pediment, 3));
  g.computeVertexNormals();
  const face = new THREE.Mesh(
    g,
    new THREE.MeshStandardMaterial({
      color: "#ddd0b8",
      side: THREE.DoubleSide,
    }),
  );
  face.castShadow = true;
  scene.add(face);
  solids.push(face);
}

function towerCrown(
  scene: THREE.Scene,
  points: Point[],
  height: number,
  color: string,
  solids: THREE.Object3D[],
) {
  const c = centroid(points);
  const xs = points.map((p) => p.x),
    zs = points.map((p) => p.z);
  const w = Math.max(5, (Math.max(...xs) - Math.min(...xs)) * 0.3);
  const d = Math.max(5, (Math.max(...zs) - Math.min(...zs)) * 0.25);
  const crown = new THREE.Mesh(
    new THREE.BoxGeometry(w, 1.4, d),
    new THREE.MeshStandardMaterial({ color, roughness: 1 }),
  );
  crown.position.set(c.x, height + 0.7, c.z);
  crown.castShadow = true;
  scene.add(crown);
  solids.push(crown);
}

export function addLandmarks(
  scene: THREE.Scene,
  buildings: CampusBuilding[],
  origin: LonLat,
  styles: BuildingStyleData,
) {
  const projection = createCampusProjection(origin);
  const solids: THREE.Object3D[] = [];
  const colliders: { x: number; z: number; r: number;
    bottom: number; top: number }[] = [];
  const strips = new Map<BuildingKind, number[]>();
  const dark = new Map<BuildingKind, number[]>();
  const detailBins = new Map<BuildingKind, Map<string, number[]>>();
  for (const kind of KINDS) {
    strips.set(kind, []);
    dark.set(kind, []);
    detailBins.set(kind, new Map());
  }
  for (const building of buildings) {
    if (building.outline.length < 3) continue;
    const points = building.outline.map(projection.toWorld);
    const kind = buildingKind(building, styles);
    const trim = strips.get(kind)!;
    const shadow = dark.get(kind)!;
    const height = building.heightMeters;
    const base = building.groundMeters ?? 0;
    const lift = Math.max(0, building.layer ?? 0) * 3.4;
    const wallBase = base + lift;
    const wallHeight = Math.max(0.25, height - lift);
    const named = !!building.name;
    const middle = centroid(points);
    for (let i = 0; i < points.length; i++) {
      const a = points[i],
        b = points[(i + 1) % points.length];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 0.4) continue;
      let nx = -(b.z - a.z) / length,
        nz = (b.x - a.x) / length;
      if (nx * ((a.x + b.x) / 2 - middle.x) +
          nz * ((a.z + b.z) / 2 - middle.z) < 0) {
        nx = -nx; nz = -nz;
      }
      // Stand detail clear of the facade plane; coplanar bands shimmer as
      // the camera moves. The small offset is shared by every style family.
      const faceA = { x: a.x + nx * 0.12, z: a.z + nz * 0.12 };
      const faceB = { x: b.x + nx * 0.12, z: b.z + nz * 0.12 };
      const tile = `${Math.floor((a.x + b.x) / 500)},${Math.floor((a.z + b.z) / 500)}`;
      const bins = detailBins.get(kind)!;
      if (!bins.has(tile)) bins.set(tile, []);
      const detail = bins.get(tile)!;
      band(trim, faceA, faceB, base + height - 0.25, 0.5);
      band(shadow, faceA, faceB, wallBase + 0.45, 0.16);
      // The facade texture supplies windows; these batched bands give every
      // footprint actual floor articulation without a mesh per floor or bay.
      const floors = Math.min(20, Math.max(1, Math.round(wallHeight / 3.2)));
      for (let floor = 1; floor < floors; floor++) {
        const y = (floor * wallHeight) / floors;
        band(detail, faceA, faceB, wallBase + y,
          kind === "historic" ? 0.18 : kind === "glass" ? 0.06 : 0.09);
      }
      if ((kind === "concrete" || kind === "historic") && length > 3.5) {
        const corner = { x: faceA.x + (b.x - a.x) * 0.018,
          z: faceA.z + (b.z - a.z) * 0.018 };
        band(detail, faceA, corner, wallBase + 0.85,
          Math.max(0.1, wallHeight - 1.3));
      }
      if (kind === "glass" && wallHeight > 2.5 && (named || height > 16)) {
        for (let d = 3.5; d < length - 1; d += 3.8) {
          const x = faceA.x + ((b.x - a.x) * d) / length;
          const z = faceA.z + ((b.z - a.z) * d) / length;
          band(
            detail,
            { x, z },
            {
              x: x + ((b.x - a.x) / length) * 0.1,
              z: z + ((b.z - a.z) / length) * 0.1,
            },
            wallBase + 1,
            wallHeight - 1.5,
          );
        }
      }
    }
    const name = (building.name ?? "").toLowerCase();
    if (name === "tabaret hall")
      tabaretPortico(scene, points, height, colliders, base, solids);
    if (name === "desmarais building")
      towerCrown(scene, points, base + height, "#6b8288", solids);
    if (name === "faculty of social sciences") {
      towerCrown(scene, points, base + height, "#607b80", solids);
    }
  }
  const meshes: THREE.Mesh[] = [];
  const detailMeshes: THREE.Mesh[] = [];
  for (const kind of KINDS)
    for (const [data, color] of [
      [strips.get(kind)!, trimColor(kind, styles)],
      [dark.get(kind)!, kind === "glass" ? "#40565d" : "#8b8074"],
    ] as const) {
      if (!data.length) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(data, 3),
      );
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({
          color,
          roughness: 1,
          side: THREE.DoubleSide,
        }),
      );
      mesh.receiveShadow = true;
      scene.add(mesh);
      meshes.push(mesh);
    }
  for (const kind of KINDS)
    for (const data of detailBins.get(kind)!.values()) {
      if (!data.length) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(data, 3));
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
        color: kind === "glass" ? "#40565d" : "#8b8074",
        roughness: 1,
        side: THREE.DoubleSide,
      }));
      mesh.receiveShadow = true;
      scene.add(mesh);
      detailMeshes.push(mesh);
    }
  function collide(position: THREE.Vector3, radius = 0.45) {
    for (const column of colliders) {
      if (position.y >= column.top || position.y + 1.8 <= column.bottom) continue;
      const dx = position.x - column.x, dz = position.z - column.z;
      const distance = Math.hypot(dx, dz), limit = radius + column.r;
      if (distance >= limit) continue;
      const nx = distance > 0.001 ? dx / distance : 1;
      const nz = distance > 0.001 ? dz / distance : 0;
      position.x += nx * (limit - distance);
      position.z += nz * (limit - distance);
      return { x: nx, z: nz, n: 1 };
    }
    return { x: 0, z: 0, n: 0 };
  }
  return { meshes, detailMeshes, solids, colliders, collide, update(_camera: THREE.Camera) {} };
}
