import * as THREE from "three";
import type { Passage } from "./buildingPassages";
import { passagesAt } from "./buildingPassages";

type Point = { x: number; z: number };

function inside(x: number, z: number, polygon: Point[]) {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.z > z) !== (b.z > z) &&
      x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x)
      hit = !hit;
  }
  return hit;
}

// Keep the building roof and upper walls, but cut its boundary walls at the
// entry and exit of passages assigned to this footprint.
export function createPassageShell(
  points: Point[],
  base: number,
  top: number,
  groundAt: (x: number, z: number) => number,
  passages: Passage[],
  materials: [THREE.MeshStandardMaterial, THREE.MeshStandardMaterial],
) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0].x, -points[0].z);
  for (const point of points.slice(1)) shape.lineTo(point.x, -point.z);
  shape.closePath();
  const roof = new THREE.Mesh(new THREE.ShapeGeometry(shape), materials[0]);
  roof.rotation.x = -Math.PI / 2;
  roof.position.y = top;
  roof.castShadow = true;
  roof.receiveShadow = true;
  roof.updateMatrixWorld();

  const vertices: number[] = [];
  const uvs: number[] = [];
  const quad = (a: Point, b: Point, bottom: number, upper: number,
    u0: number, u1: number) => {
    if (upper <= bottom + 0.01) return;
    vertices.push(
      a.x, bottom, a.z, b.x, bottom, b.z, b.x, upper, b.z,
      a.x, bottom, a.z, b.x, upper, b.z, a.x, upper, a.z,
    );
    uvs.push(
      u0, bottom - base, u1, bottom - base, u1, upper - base,
      u0, bottom - base, u1, upper - base, u0, upper - base,
    );
  };
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const dx = b.x - a.x, dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    if (length < 0.01) continue;
    const count = Math.ceil(length / 0.45);
    for (let j = 0; j < count; j++) {
      const t0 = j / count, t1 = (j + 1) / count;
      const first = { x: a.x + dx * t0, z: a.z + dz * t0 };
      const last = { x: a.x + dx * t1, z: a.z + dz * t1 };
      const x = (first.x + last.x) / 2, z = (first.z + last.z) / 2;
      const ground = groundAt(x, z);
      const openings = passagesAt(x, z, passages)
        .map((passage) => [ground + passage.floorOffset,
          ground + passage.floorOffset + passage.clearance] as const)
        .sort((left, right) => left[0] - right[0]);
      let wallFrom = base;
      for (const [openingFloor, openingCeiling] of openings) {
        quad(first, last, wallFrom, Math.min(top, openingFloor),
          length * t0, length * t1);
        wallFrom = Math.max(wallFrom, openingCeiling);
      }
      quad(first, last, wallFrom, top, length * t0, length * t1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  const wallMaterial = materials[1].clone();
  // Material.clone JSON-copies userData, which would strip the texture object.
  wallMaterial.userData.windowMask = materials[1].userData.windowMask;
  wallMaterial.userData.windowCells = materials[1].userData.windowCells;
  wallMaterial.side = THREE.DoubleSide;
  const walls = new THREE.Mesh(geometry, wallMaterial);
  walls.castShadow = true;
  walls.receiveShadow = true;
  const ceilingVertices: number[] = [];
  for (const passage of passages) {
    const dx = passage.b.x - passage.a.x;
    const dz = passage.b.z - passage.a.z;
    const length = Math.hypot(dx, dz);
    if (length < 0.1) continue;
    const nx = -dz / length, nz = dx / length;
    const count = Math.ceil(length);
    for (let i = 0; i < count; i++) {
      const t0 = i / count, t1 = (i + 1) / count;
      const t = (t0 + t1) / 2;
      const x = passage.a.x + dx * t, z = passage.a.z + dz * t;
      if (!inside(x, z, points)) continue;
      const a = { x: passage.a.x + dx * t0, z: passage.a.z + dz * t0 };
      const b = { x: passage.a.x + dx * t1, z: passage.a.z + dz * t1 };
      const y = Math.min(top - 0.08,
        groundAt(x, z) + passage.floorOffset + passage.clearance);
      const leftA = [a.x + nx * passage.halfWidth, y, a.z + nz * passage.halfWidth];
      const rightA = [a.x - nx * passage.halfWidth, y, a.z - nz * passage.halfWidth];
      const leftB = [b.x + nx * passage.halfWidth, y, b.z + nz * passage.halfWidth];
      const rightB = [b.x - nx * passage.halfWidth, y, b.z - nz * passage.halfWidth];
      ceilingVertices.push(...leftA, ...rightB, ...leftB, ...leftA, ...rightA, ...rightB);
    }
  }
  const ceilingGeometry = new THREE.BufferGeometry();
  ceilingGeometry.setAttribute("position",
    new THREE.Float32BufferAttribute(ceilingVertices, 3));
  ceilingGeometry.computeVertexNormals();
  const ceiling = new THREE.Mesh(ceilingGeometry,
    new THREE.MeshStandardMaterial({ color: "#828684", roughness: 1,
      side: THREE.DoubleSide }));
  ceiling.castShadow = true;
  ceiling.receiveShadow = true;
  return [roof, walls, ceiling];
}

// A footprint has one level base, while the surrounding graded ground can
// fall away along a facade. Close that exposed gap without moving the roof.
export function createFoundationSkirt(
  points: Point[], base: number,
  groundAt: (x: number, z: number) => number,
  passages: Passage[],
) {
  const vertices: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const count = Math.ceil(length / 0.8);
    for (let j = 0; j < count; j++) {
      const t0 = j / count, t1 = (j + 1) / count;
      const first = { x: a.x + (b.x - a.x) * t0, z: a.z + (b.z - a.z) * t0 };
      const last = { x: a.x + (b.x - a.x) * t1, z: a.z + (b.z - a.z) * t1 };
      const x = (first.x + last.x) / 2, z = (first.z + last.z) / 2;
      if (passagesAt(x, z, passages).some((passage) => passage.floorOffset === 0))
        continue;
      const bottom = Math.min(base, groundAt(first.x, first.z),
        groundAt(x, z), groundAt(last.x, last.z)) - 0.1;
      if (base - bottom < 0.12) continue;
      vertices.push(
        first.x, bottom, first.z, last.x, bottom, last.z, last.x, base + 0.04, last.z,
        first.x, bottom, first.z, last.x, base + 0.04, last.z, first.x, base + 0.04, first.z,
      );
    }
  }
  if (!vertices.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    color: "#626d70", roughness: 0.94, side: THREE.DoubleSide,
  }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
