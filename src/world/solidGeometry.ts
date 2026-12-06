// Spatial queries over the world-space triangles that are actually drawn.
// Decorative instanced meshes remain under their dedicated prop/detail colliders.
export type SolidJob = { positions: Float32Array; indices: Uint32Array | null;
  matrix: number[] };
export type SolidData = {
  vertices: Float32Array;
  kinds: Uint8Array;
  wallCells: [number, Uint32Array][];
  surfaceCells: [number, Uint32Array][];
};
type Vec3 = { x: number; y: number; z: number };

const CELL = 4;
// Offset signed cell coordinates before packing x and z into one map key.
// The campus lies well inside this range; every query must use the same key.
const key = (x: number, z: number) =>
  (Math.floor(x / CELL) + 8192) * 16384 + Math.floor(z / CELL) + 8192;

export function buildSolidData(jobs: SolidJob[]): SolidData {
  const vertices: number[] = [], kinds: number[] = [];
  const walls = new Map<number, number[]>(), surfaces = new Map<number, number[]>();
  for (const job of jobs) {
    const { positions, indices, matrix: m } = job;
    const count = indices?.length ?? positions.length / 3;
    for (let i = 0; i + 2 < count; i += 3) {
      const tri: number[] = [];
      // Vertices arrive in each mesh's local coordinates. Multiply by its
      // world matrix so collision matches the rotated, translated drawing.
      for (let corner = 0; corner < 3; corner++) {
        const p = 3 * (indices ? indices[i + corner] : i + corner);
        const x = positions[p], y = positions[p + 1], z = positions[p + 2];
        tri.push(m[0] * x + m[4] * y + m[8] * z + m[12],
          m[1] * x + m[5] * y + m[9] * z + m[13],
          m[2] * x + m[6] * y + m[10] * z + m[14]);
      }
      const ux = tri[3] - tri[0], uy = tri[4] - tri[1], uz = tri[5] - tri[2];
      const vx = tri[6] - tri[0], vy = tri[7] - tri[1], vz = tri[8] - tri[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      const length = Math.hypot(nx, ny, nz);
      if (length < 1e-6) continue;
      // Near-vertical triangles block horizontal motion; flatter triangles
      // supply walkable heights and overhead clearance at a given x,z.
      const kind = Math.abs(ny) / length < 0.35 ? 1 : 2;
      const id = kinds.length;
      kinds.push(kind);
      vertices.push(...tri);
      // A player can touch a wall from a neighboring cell. Surfaces need no
      // horizontal padding because they are queried at a point.
      const pad = kind === 1 ? 0.7 : 0;
      const x0 = Math.floor((Math.min(tri[0], tri[3], tri[6]) - pad) / CELL);
      const x1 = Math.floor((Math.max(tri[0], tri[3], tri[6]) + pad) / CELL);
      const z0 = Math.floor((Math.min(tri[2], tri[5], tri[8]) - pad) / CELL);
      const z1 = Math.floor((Math.max(tri[2], tri[5], tri[8]) + pad) / CELL);
      if ((x1 - x0 + 1) * (z1 - z0 + 1) > 4000) continue;
      const grid = kind === 1 ? walls : surfaces;
      for (let gx = x0; gx <= x1; gx++)
        for (let gz = z0; gz <= z1; gz++) {
          const cell = (gx + 8192) * 16384 + gz + 8192;
          const ids = grid.get(cell) ?? [];
          ids.push(id);
          grid.set(cell, ids);
        }
    }
  }
  const pack = (grid: Map<number, number[]>) =>
    [...grid].map(([cell, ids]): [number, Uint32Array] =>
      [cell, new Uint32Array(ids)]);
  return { vertices: new Float32Array(vertices), kinds: new Uint8Array(kinds),
    wallCells: pack(walls), surfaceCells: pack(surfaces) };
}

export function createSolidQueries(data: SolidData) {
  const walls = new Map(data.wallCells), surfaces = new Map(data.surfaceCells);
  const v = data.vertices;
  const visited = new Uint32Array(data.kinds.length);
  let rayMark = 0;
  const verticalSpan = (o: number, a: number, b: number, t: number) => {
    // Project the query onto the triangle's longest horizontal edge, then
    // interpolate where its other edges cross that projection. This gives the
    // wall's vertical interval at the player's actual contact position.
    const ax = v[o + 3 * a], az = v[o + 3 * a + 2];
    const bx = v[o + 3 * b], bz = v[o + 3 * b + 2];
    const dx = bx - ax, dz = bz - az, d2 = dx * dx + dz * dz;
    let lo = Infinity, hi = -Infinity;
    const ts = [0, 1, 2].map((c) => d2 > 1e-8
      ? ((v[o + 3 * c] - ax) * dx + (v[o + 3 * c + 2] - az) * dz) / d2 : 0);
    for (let c = 0; c < 3; c++) {
      const d = (c + 1) % 3, t0 = ts[c], t1 = ts[d];
      if (t < Math.min(t0, t1) - 1e-3 || t > Math.max(t0, t1) + 1e-3)
        continue;
      const y0 = v[o + 3 * c + 1], y1 = v[o + 3 * d + 1];
      const y = Math.abs(t1 - t0) < 1e-6 ? y0
        : y0 + (y1 - y0) * (t - t0) / (t1 - t0);
      lo = Math.min(lo, y, Math.abs(t1 - t0) < 1e-6 ? y1 : y);
      hi = Math.max(hi, y, Math.abs(t1 - t0) < 1e-6 ? y1 : y);
    }
    return { lo, hi };
  };
  const surfaceY = (id: number, x: number, z: number) => {
    // Barycentric coordinates in the ground plane locate the height within
    // one sloping triangle, so feet and wheels follow the drawn surface.
    const o = id * 9, ax = v[o], az = v[o + 2];
    const bx = v[o + 3] - ax, bz = v[o + 5] - az;
    const cx = v[o + 6] - ax, cz = v[o + 8] - az;
    const det = bx * cz - cx * bz;
    if (Math.abs(det) < 1e-9) return NaN;
    const px = x - ax, pz = z - az;
    const u = (px * cz - pz * cx) / det;
    const w = (pz * bx - px * bz) / det;
    if (u < -1e-4 || w < -1e-4 || u + w > 1.0001) return NaN;
    return v[o + 1] + u * (v[o + 4] - v[o + 1]) +
      w * (v[o + 7] - v[o + 1]);
  };
  return {
    triangles: data.kinds.length,
    // Web aiming walks the same spatial cells as collision and returns the
    // closest drawn triangle, accepting hits from either side of a face.
    raycast(origin: Vec3, direction: Vec3, far: number) {
      if (!(far > 0) || !Number.isFinite(far)) return null;
      if (++rayMark === 0xffffffff) { visited.fill(0); rayMark = 1; }
      const mark = rayMark;
      let ix = Math.floor(origin.x / CELL), iz = Math.floor(origin.z / CELL);
      // Step from grid cell to grid cell along the ray. We can stop once the
      // nearest hit lies before the next boundary, avoiding a world-wide scan.
      const sx = direction.x >= 0 ? 1 : -1;
      const sz = direction.z >= 0 ? 1 : -1;
      const stepX = Math.abs(direction.x) > 1e-9 ? CELL / Math.abs(direction.x) : Infinity;
      const stepZ = Math.abs(direction.z) > 1e-9 ? CELL / Math.abs(direction.z) : Infinity;
      let nextX = Number.isFinite(stepX)
        ? (direction.x > 0 ? (ix + 1) * CELL - origin.x : origin.x - ix * CELL) / Math.abs(direction.x)
        : Infinity;
      let nextZ = Number.isFinite(stepZ)
        ? (direction.z > 0 ? (iz + 1) * CELL - origin.z : origin.z - iz * CELL) / Math.abs(direction.z)
        : Infinity;
      let best = far, hit = -1;
      for (let guard = 0; guard < 400; guard++) {
        const cell = (ix + 8192) * 16384 + iz + 8192;
        for (const grid of [walls, surfaces])
          for (const id of grid.get(cell) ?? []) {
            if (visited[id] === mark) continue;
            visited[id] = mark;
            const o = id * 9;
            const e1x = v[o + 3] - v[o], e1y = v[o + 4] - v[o + 1], e1z = v[o + 5] - v[o + 2];
            const e2x = v[o + 6] - v[o], e2y = v[o + 7] - v[o + 1], e2z = v[o + 8] - v[o + 2];
            const px = direction.y * e2z - direction.z * e2y;
            const py = direction.z * e2x - direction.x * e2z;
            const pz = direction.x * e2y - direction.y * e2x;
            const det = e1x * px + e1y * py + e1z * pz;
            if (Math.abs(det) < 1e-9) continue;
            const inv = 1 / det;
            const ox = origin.x - v[o], oy = origin.y - v[o + 1], oz = origin.z - v[o + 2];
            const u = (ox * px + oy * py + oz * pz) * inv;
            if (u < 0 || u > 1) continue;
            const qx = oy * e1z - oz * e1y, qy = oz * e1x - ox * e1z, qz = ox * e1y - oy * e1x;
            const w = (direction.x * qx + direction.y * qy + direction.z * qz) * inv;
            if (w < 0 || u + w > 1) continue;
            const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
            if (t > 0.05 && t < best) { best = t; hit = id; }
          }
        const next = Math.min(nextX, nextZ);
        if ((hit >= 0 && best <= next) || next > far || !Number.isFinite(next)) break;
        if (nextX < nextZ) { nextX += stepX; ix += sx; }
        else { nextZ += stepZ; iz += sz; }
      }
      if (hit < 0) return null;
      const o = hit * 9;
      const e1x = v[o + 3] - v[o], e1y = v[o + 4] - v[o + 1], e1z = v[o + 5] - v[o + 2];
      const e2x = v[o + 6] - v[o], e2y = v[o + 7] - v[o + 1], e2z = v[o + 8] - v[o + 2];
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      const length = Math.hypot(nx, ny, nz) || 1;
      nx /= length; ny /= length; nz /= length;
      if (nx * direction.x + ny * direction.y + nz * direction.z > 0) {
        nx = -nx; ny = -ny; nz = -nz;
      }
      return { x: origin.x + direction.x * best, y: origin.y + direction.y * best,
        z: origin.z + direction.z * best, nx, ny, nz, d: best,
        wall: data.kinds[hit] === 1, id: hit };
    },
    collide(position: Vec3, radius = 0.45) {
      let pushX = 0, pushZ = 0, contacts = 0;
      for (let pass = 0; pass < 2; pass++) {
        for (const id of walls.get(key(position.x, position.z)) ?? []) {
          const o = id * 9;
          const pairs = [[0, 1], [0, 2], [1, 2]];
          let a = 0, b = 1, longest = 0;
          for (const [p, q] of pairs) {
            const d = Math.hypot(v[o + p * 3] - v[o + q * 3],
              v[o + p * 3 + 2] - v[o + q * 3 + 2]);
            if (d > longest) { longest = d; a = p; b = q; }
          }
          if (longest < 0.01) continue;
          const ax = v[o + a * 3], az = v[o + a * 3 + 2];
          const ex = v[o + b * 3] - ax, ez = v[o + b * 3 + 2] - az;
          const t = Math.max(0, Math.min(1,
            ((position.x - ax) * ex + (position.z - az) * ez) / (longest * longest)));
          const dx = position.x - ax - ex * t, dz = position.z - az - ez * t;
          const distance = Math.hypot(dx, dz);
          if (distance >= radius || distance < 1e-5) continue;
          const span = verticalSpan(o, a, b, t);
          // Only the player's torso band is blocked. An overhead bridge or
          // railing at another elevation must not close the route below it.
          if (span.hi < position.y + 0.55 || span.lo > position.y + 1.75)
            continue;
          const amount = (radius - distance) / distance;
          position.x += dx * amount; position.z += dz * amount;
          pushX += dx * amount; pushZ += dz * amount; contacts++;
        }
      }
      const length = Math.hypot(pushX, pushZ);
      return length > 0 ? { x: pushX / length, z: pushZ / length, n: contacts }
        : { x: 0, z: 0, n: 0 };
    },
    surfaceAt(x: number, z: number, feetY: number) {
      let best = -Infinity;
      for (const id of surfaces.get(key(x, z)) ?? []) {
        const h = surfaceY(id, x, z);
        if (h <= feetY + 0.55 && h > best) best = h;
      }
      return best;
    },
    ceilingAt(x: number, z: number, minY: number, maxY: number) {
      let best: number | null = null;
      for (const id of surfaces.get(key(x, z)) ?? []) {
        const h = surfaceY(id, x, z);
        if (h > minY && h <= maxY && (best === null || h < best)) best = h;
      }
      return best;
    },
  };
}
