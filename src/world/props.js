import * as THREE from "three";
import { createCampusProjection } from "./coordinates.ts";

// OSM furniture positions; parts of each kind share geometry and draw as instances.
export function addProps(
  scene,
  geometry,
  origin,
  isBlocked,
  groundAt = () => 0,
) {
  const projection = createCampusProjection(origin);
  const groups = new Map();
  const lights = [];
  const colliderCells = new Map();
  const cellSize = 8;
  const cellKey = (x, z) => `${Math.floor(x / cellSize)},${Math.floor(z / cellSize)}`;
  for (const prop of geometry.props ?? []) {
    const p = projection.toWorld(prop.coordinates);
    if (isBlocked(p.x, p.z)) continue;
    const tx = Math.floor(p.x / 160),
      tz = Math.floor(p.z / 160);
    const key = `${prop.kind}:${tx}:${tz}`;
    if (!groups.has(key))
      groups.set(key, {
        kind: prop.kind,
        x: (tx + 0.5) * 160,
        z: (tz + 0.5) * 160,
        positions: [],
      });
    const placed = {
      ...p,
      y: groundAt(p.x, p.z),
      angle: ((Number(prop.id) % 360) * Math.PI) / 180,
    };
    groups.get(key).positions.push(placed);
    const radius = prop.kind === "bench" ? 1.15
      : prop.kind === "bike_rack" ? 0.65
      : prop.kind === "bin" ? 0.34 : prop.kind === "lamp" ? 0.09 : 0;
    if (radius) {
      const obstacle = { ...placed, kind: prop.kind, radius,
        top: placed.y + (prop.kind === "lamp" ? 3.9 : 1.1) };
      const reach = Math.ceil(radius / cellSize);
      for (let ix = Math.floor(p.x / cellSize) - reach; ix <= Math.floor(p.x / cellSize) + reach; ix++)
        for (let iz = Math.floor(p.z / cellSize) - reach; iz <= Math.floor(p.z / cellSize) + reach; iz++) {
          const cell = `${ix},${iz}`;
          if (!colliderCells.has(cell)) colliderCells.set(cell, []);
          colliderCells.get(cell).push(obstacle);
        }
    }
    if (prop.kind === "lamp")
      lights.push([p.x, groundAt(p.x, p.z), p.z, 17, 8, 0.6]);
  }

  const dark = new THREE.MeshStandardMaterial({
    color: "#45484a",
    roughness: 0.88,
  });
  const steel = new THREE.MeshStandardMaterial({
    color: "#9fa8a8",
    roughness: 0.72,
  });
  const wood = new THREE.MeshStandardMaterial({
    color: "#9a7552",
    roughness: 0.94,
  });
  const glass = new THREE.MeshBasicMaterial({ color: "#fff1d4" });
  const parts = {
    lamp: [
      [
        new THREE.CylinderGeometry(0.055, 0.07, 3.4, 6).translate(0, 1.7, 0),
        dark,
      ],
      [
        new THREE.CylinderGeometry(0.2, 0.09, 0.38, 8).translate(0, 3.48, 0),
        dark,
      ],
      [new THREE.SphereGeometry(0.24, 8, 6).translate(0, 3.65, 0), glass],
    ],
    bench: [
      [new THREE.BoxGeometry(1.8, 0.09, 0.48).translate(0, 0.47, 0), wood],
      [new THREE.BoxGeometry(1.8, 0.43, 0.07).translate(0, 0.75, -0.25), wood],
      [
        new THREE.BoxGeometry(0.06, 0.76, 0.58).translate(-0.8, 0.38, -0.03),
        dark,
      ],
      [
        new THREE.BoxGeometry(0.06, 0.76, 0.58).translate(0.8, 0.38, -0.03),
        dark,
      ],
    ],
    bin: [
      [
        new THREE.CylinderGeometry(0.26, 0.32, 0.9, 8).translate(0, 0.45, 0),
        dark,
      ],
      [
        new THREE.CylinderGeometry(0.32, 0.32, 0.06, 8).translate(0, 0.92, 0),
        steel,
      ],
    ],
    bike_rack: [
      [
        new THREE.TorusGeometry(0.55, 0.045, 5, 12, Math.PI).translate(
          0,
          0.57,
          0,
        ),
        steel,
      ],
      [
        new THREE.CylinderGeometry(0.045, 0.045, 0.48, 5).translate(
          -0.55,
          0.24,
          0,
        ),
        steel,
      ],
      [
        new THREE.CylinderGeometry(0.045, 0.045, 0.48, 5).translate(
          0.55,
          0.24,
          0,
        ),
        steel,
      ],
    ],
  };
  const cells = [];
  const transform = new THREE.Object3D();
  for (const { kind, x, z, positions } of groups.values()) {
    for (const [shape, material] of parts[kind] ?? []) {
      const mesh = new THREE.InstancedMesh(shape, material, positions.length);
      positions.forEach((p, i) => {
        transform.position.set(p.x, p.y, p.z);
        transform.rotation.set(0, p.angle, 0);
        transform.updateMatrix();
        mesh.setMatrixAt(i, transform.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.castShadow = kind !== "lamp";
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      scene.add(mesh);
      cells.push({ mesh, kind, x, z });
    }
  }
  let detail = 1;
  let lastUpdate = -Infinity;
  const hiddenForShadow = [];
  return {
    lights,
    collide(position, radius = 0.45) {
      let hitX = 0, hitZ = 0, hits = 0;
      for (const obstacle of colliderCells.get(cellKey(position.x, position.z)) ?? []) {
        if (position.y >= obstacle.top || position.y + 1.8 <= obstacle.y) continue;
        let dx = position.x - obstacle.x, dz = position.z - obstacle.z;
        let penetration, nx, nz;
        if (obstacle.kind === "bench") {
          const c = Math.cos(obstacle.angle), s = Math.sin(obstacle.angle);
          const lx = dx * c - dz * s, lz = dx * s + dz * c;
          const qx = Math.max(-0.94, Math.min(0.94, lx));
          const qz = Math.max(-0.34, Math.min(0.34, lz));
          let px = lx - qx, pz = lz - qz;
          const distance = Math.hypot(px, pz);
          if (distance >= radius) continue;
          if (distance < 0.001) {
            const side = 0.34 + radius - Math.abs(lz);
            const end = 0.94 + radius - Math.abs(lx);
            if (side < end) { px = 0; pz = Math.sign(lz || 1); penetration = side; }
            else { px = Math.sign(lx || 1); pz = 0; penetration = end; }
          } else { px /= distance; pz /= distance; penetration = radius - distance; }
          nx = px * c + pz * s;
          nz = -px * s + pz * c;
        } else {
          const distance = Math.hypot(dx, dz);
          const limit = obstacle.radius + radius;
          if (distance >= limit) continue;
          nx = distance > 0.001 ? dx / distance : 1;
          nz = distance > 0.001 ? dz / distance : 0;
          penetration = limit - distance;
        }
        position.x += nx * penetration;
        position.z += nz * penetration;
        hitX += nx; hitZ += nz; hits++;
      }
      if (!hits) return { x: 0, z: 0, n: 0 };
      const length = Math.hypot(hitX, hitZ) || 1;
      return { x: hitX / length, z: hitZ / length, n: 1 };
    },
    shadowPass(on, sunAt) {
      if (!on) {
        for (const mesh of hiddenForShadow) mesh.visible = true;
        hiddenForShadow.length = 0;
        return;
      }
      if (!sunAt) return;
      for (const { mesh } of cells) {
        if (!mesh.visible) continue;
        const sphere = mesh.boundingSphere;
        if (
          !sphere ||
          Math.hypot(sphere.center.x - sunAt.x, sphere.center.z - sunAt.z) <
            sphere.radius + 90
        )
          continue;
        mesh.visible = false;
        hiddenForShadow.push(mesh);
      }
    },
    setDetail(k) {
      detail = k;
      lastUpdate = -Infinity;
    },
    update(position) {
      const now = performance.now();
      if (now - lastUpdate < 300) return;
      lastUpdate = now;
      for (const cell of cells) {
        const distance = Math.hypot(position.x - cell.x, position.z - cell.z);
        const range = cell.kind === "lamp" ? 380 : 240;
        cell.mesh.visible =
          distance < range && (cell.kind === "lamp" || detail >= 0.45);
      }
    },
  };
}
