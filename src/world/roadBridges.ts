import * as THREE from "three";
import type { CampusGeometry, LonLat } from "./schema";
import type { WalkSurface } from "./walkSurfaces";
import { createCampusProjection } from "./coordinates";
import { BROOKS_FAUTEUX_DECK_RISE } from "./routeLevels";

type Point = { x: number; z: number };
type Guard = {
  a: Point;
  b: Point;
  halfWidth: number;
  at: (t: number) => number;
};

// Bridge-tagged roads and paths need their own deck. Painting them onto the
// terrain puts an overhead route at the height of whatever passes below it.
export function addRoadBridges(
  scene: THREE.Scene,
  geometry: CampusGeometry,
  origin: LonLat,
  groundAt: (x: number, z: number) => number,
  uncutAt: (x: number, z: number) => number = groundAt,
) {
  const projection = createCampusProjection(origin);
  const solids: THREE.Object3D[] = [];
  const platforms: WalkSurface[] = [];
  const guards: Guard[] = [];
  const abutments: { x: number; z: number; bottom: number; top: number }[] = [];
  const asphalt = new THREE.MeshStandardMaterial({
    color: "#777674",
    roughness: 1,
    side: THREE.DoubleSide,
  });
  const concrete = new THREE.MeshStandardMaterial({
    color: "#b5b0a5",
    roughness: 1,
    side: THREE.DoubleSide,
  });
  const lightEdge = new THREE.MeshStandardMaterial({
    color: "#d3cabc",
    roughness: 1,
    side: THREE.DoubleSide,
  });

  function face(
    target: number[],
    a: number[],
    b: number[],
    c: number[],
    d: number[],
  ) {
    target.push(...a, ...b, ...c, ...a, ...c, ...d);
  }
  function surface(name: string, vertices: number[], material: THREE.Material) {
    if (!vertices.length) return;
    const buffer = new THREE.BufferGeometry();
    buffer.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(vertices, 3),
    );
    buffer.computeVertexNormals();
    const mesh = new THREE.Mesh(buffer, material);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    solids.push(mesh);
  }
  const bridges: {
    line: Point[];
    kind: "road" | "walkway";
    width: number;
    heightAt: (x: number, z: number) => number;
    label: string;
  }[] = geometry.paths
    .filter((path) =>
      (path.bridge || ["w141116010", "w734521109"].includes(path.osmId ?? "")) &&
      path.points.length >= 2)
    .map((path) => ({
      line: path.points.map(projection.toWorld),
      kind: path.kind,
      width: path.widthMeters,
      // Bridge endpoints must keep their road/path grade when a rail trench
      // is cut beneath them (Lees Avenue is the mapped example).
      heightAt: path.level && path.level > 0
        ? (x, z) => uncutAt(x, z) + (path.osmId === "w402845970"
          ? BROOKS_FAUTEUX_DECK_RISE : path.level! * 3.4)
        : uncutAt,
      label: path.kind === "road" ? "road" : "walkway",
    }));

  // The two mapped paths below uOttawa station also pass under ordinary road
  // and footway lines. Add short surface spans over the cut instead of letting
  // those routes follow the lowered tunnel terrain.
  const underpasses = geometry.paths.filter(
    (path) =>
      path.tunnel &&
      (path.osmId === "w27955871" || path.osmId === "w1013581188"),
  );
  const intersection = (a: Point, b: Point, c: Point, d: Point) => {
    const ux = b.x - a.x,
      uz = b.z - a.z;
    const vx = d.x - c.x,
      vz = d.z - c.z;
    const wx = c.x - a.x,
      wz = c.z - a.z;
    const denominator = ux * vz - uz * vx;
    if (Math.abs(denominator) < 0.001) return null;
    const t = (wx * vz - wz * vx) / denominator;
    const s = (wx * uz - wz * ux) / denominator;
    return t > 0 && t < 1 && s > 0 && s < 1 ? t : null;
  };
  for (const path of geometry.paths) {
    if (path.bridge || path.tunnel || (path.layer ?? 0) < 0) continue;
    const line = path.points.map(projection.toWorld);
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1],
        b = line[i];
      const dx = b.x - a.x,
        dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < 1) continue;
      const spans: [number, number][] = [];
      for (const underpass of underpasses) {
        const lower = underpass.points.map(projection.toWorld);
        for (let k = 1; k < lower.length; k++) {
          const t = intersection(a, b, lower[k - 1], lower[k]);
          if (t === null) continue;
          const reach = (underpass.widthMeters / 2 + 2.1) / length;
          spans.push([Math.max(0, t - reach), Math.min(1, t + reach)]);
        }
      }
      if (!spans.length) continue;
      spans.sort((first, second) => first[0] - second[0]);
      const merged: [number, number][] = [];
      for (const span of spans) {
        const last = merged[merged.length - 1];
        if (last && span[0] <= last[1] + 1 / length)
          last[1] = Math.max(last[1], span[1]);
        else merged.push([...span]);
      }
      for (const [start, end] of merged) {
        if ((end - start) * length < 1) continue;
        bridges.push({
          line: [
            { x: a.x + dx * start, z: a.z + dz * start },
            { x: a.x + dx * end, z: a.z + dz * end },
          ],
          kind: path.kind,
          width: path.widthMeters,
          heightAt: uncutAt,
          label: `uOttawa ${path.kind}`,
        });
      }
    }
  }

  for (const bridge of bridges) {
    const { line } = bridge;
    const first = line[0],
      last = line[line.length - 1];
    const yFirst = bridge.heightAt(first.x, first.z),
      yLast = bridge.heightAt(last.x, last.z);
    const lengths = [0];
    for (let i = 1; i < line.length; i++)
      lengths.push(
        lengths[i - 1] +
          Math.hypot(line[i].x - line[i - 1].x, line[i].z - line[i - 1].z),
      );
    const total = lengths[lengths.length - 1];
    const at = (distance: number) =>
      THREE.MathUtils.lerp(yFirst, yLast, distance / total);
    const deck: number[] = [],
      edges: number[] = [],
      parapets: number[] = [];
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1],
        b = line[i];
      const dx = b.x - a.x,
        dz = b.z - a.z,
        length = Math.hypot(dx, dz);
      if (length < 0.01) continue;
      const nx = -dz / length,
        nz = dx / length;
      const yaw = -Math.atan2(dz, dx);
      const halfWidth = bridge.width / 2;
      guards.push({
        a,
        b,
        halfWidth,
        at: (t) => at(lengths[i - 1] + t * length),
      });
      const count = Math.ceil(length / 2);
      for (let part = 0; part < count; part++) {
        const t0 = part / count,
          t1 = (part + 1) / count;
        const p = { x: a.x + dx * t0, z: a.z + dz * t0 };
        const q = { x: a.x + dx * t1, z: a.z + dz * t1 };
        const y0 = at(lengths[i - 1] + t0 * length) + 0.06;
        const y1 = at(lengths[i - 1] + t1 * length) + 0.06;
        const left0 = [p.x + nx * halfWidth, y0, p.z + nz * halfWidth];
        const right0 = [p.x - nx * halfWidth, y0, p.z - nz * halfWidth];
        const left1 = [q.x + nx * halfWidth, y1, q.z + nz * halfWidth];
        const right1 = [q.x - nx * halfWidth, y1, q.z - nz * halfWidth];
        const below = (vertex: number[]) => [
          vertex[0],
          vertex[1] - 0.38,
          vertex[2],
        ];
        face(deck, left0, left1, right1, right0);
        face(deck, below(right0), below(right1), below(left1), below(left0));
        face(deck, left0, below(left0), below(left1), left1);
        face(deck, right1, below(right1), below(right0), right0);
        const mid = { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 };
        platforms.push({
          x: mid.x,
          z: mid.z,
          rot: yaw,
          hw: length / count / 2 + 0.02,
          hd: halfWidth - 0.18,
          h: (y0 + y1) / 2,
        });
        for (const side of [-1, 1]) {
          const edge0 = [
            p.x + nx * side * (halfWidth - 0.22),
            y0 + 0.012,
            p.z + nz * side * (halfWidth - 0.22),
          ];
          const edge1 = [
            q.x + nx * side * (halfWidth - 0.22),
            y1 + 0.012,
            q.z + nz * side * (halfWidth - 0.22),
          ];
          const inner0 = [
            p.x + nx * side * (halfWidth - 0.4),
            y0 + 0.012,
            p.z + nz * side * (halfWidth - 0.4),
          ];
          const inner1 = [
            q.x + nx * side * (halfWidth - 0.4),
            y1 + 0.012,
            q.z + nz * side * (halfWidth - 0.4),
          ];
          face(edges, edge0, edge1, inner1, inner0);
          const near0 = [
            p.x + nx * side * halfWidth,
            y0,
            p.z + nz * side * halfWidth,
          ];
          const near1 = [
            q.x + nx * side * halfWidth,
            y1,
            q.z + nz * side * halfWidth,
          ];
          const far0 = [
            p.x + nx * side * (halfWidth + 0.19),
            y0,
            p.z + nz * side * (halfWidth + 0.19),
          ];
          const far1 = [
            q.x + nx * side * (halfWidth + 0.19),
            y1,
            q.z + nz * side * (halfWidth + 0.19),
          ];
          const up = (vertex: number[]) => [
            vertex[0],
            vertex[1] + 1.05,
            vertex[2],
          ];
          face(parapets, near0, near1, up(near1), up(near0));
          face(parapets, up(far0), up(far1), far1, far0);
          face(parapets, up(near0), up(near1), up(far1), up(far0));
        }
      }
    }
    const label = bridge.label;
    surface(
      `${label} bridge deck`,
      deck,
      bridge.kind === "road" ? asphalt : concrete,
    );
    surface(`${label} bridge edge lines`, edges, lightEdge);
    surface(`${label} bridge parapets`, parapets, concrete);
    // The marked bridge ends are its abutments. The span stays open above the
    // tracks; no central pier is placed in the train clearance.
    for (const end of [first, last]) {
      const near = line[0] === end ? line[1] : line[line.length - 2];
      const dx = end.x - near.x,
        dz = end.z - near.z,
        length = Math.hypot(dx, dz);
      if (length < 0.01) continue;
      const nx = -dz / length,
        nz = dx / length;
      for (const side of [-1, 1]) {
        const x = end.x + nx * side * (bridge.width / 2 + 0.2);
        const z = end.z + nz * side * (bridge.width / 2 + 0.2);
        const road = bridge.heightAt(end.x, end.z),
          base = groundAt(x, z);
        if (road - base < 0.35) continue;
        const support = new THREE.Mesh(
          new THREE.BoxGeometry(0.5, road - base, 0.5),
          concrete,
        );
        support.name = `${label} bridge abutment`;
        support.position.set(x, (road + base) / 2, z);
        support.castShadow = true;
        support.receiveShadow = true;
        scene.add(support);
        solids.push(support);
        abutments.push({ x, z, bottom: base, top: road });
      }
    }
  }

  // Guard collision applies only at deck height. A walker under the bridge can
  // cross its footprint without hitting an invisible 2D railing.
  function collide(position: THREE.Vector3, radius = 0.45) {
    for (const support of abutments) {
      if (position.y >= support.top || position.y + 1.8 <= support.bottom)
        continue;
      const dx = position.x - support.x, dz = position.z - support.z;
      const qx = THREE.MathUtils.clamp(dx, -0.25, 0.25);
      const qz = THREE.MathUtils.clamp(dz, -0.25, 0.25);
      let nx = dx - qx, nz = dz - qz;
      const distance = Math.hypot(nx, nz);
      if (distance >= radius) continue;
      let push = radius - distance;
      if (distance > 0.001) { nx /= distance; nz /= distance; }
      else {
        const side = 0.25 + radius - Math.abs(dx);
        const end = 0.25 + radius - Math.abs(dz);
        if (side < end) { nx = Math.sign(dx || 1); nz = 0; push = side; }
        else { nx = 0; nz = Math.sign(dz || 1); push = end; }
      }
      position.x += nx * push;
      position.z += nz * push;
      return { x: nx, z: nz, n: 1 };
    }
    for (const guard of guards) {
      const dx = guard.b.x - guard.a.x,
        dz = guard.b.z - guard.a.z;
      const length = Math.hypot(dx, dz);
      const ux = dx / length,
        uz = dz / length;
      const along =
        (position.x - guard.a.x) * ux + (position.z - guard.a.z) * uz;
      if (along < 0 || along > length) continue;
      const level = guard.at(along / length);
      if (position.y < level - 0.4 || position.y > level + 1.8) continue;
      const across =
        -(position.x - guard.a.x) * uz + (position.z - guard.a.z) * ux;
      const limit = guard.halfWidth - radius - 0.18;
      if (
        Math.abs(across) <= limit ||
        Math.abs(across) > guard.halfWidth + radius
      )
        continue;
      const push = Math.sign(across) * (limit - Math.abs(across));
      position.x -= uz * push;
      position.z += ux * push;
      return { x: -uz * Math.sign(push), z: ux * Math.sign(push), n: 1 };
    }
    return { x: 0, z: 0, n: 0 };
  }
  function ceiling(x: number, z: number, minY: number, maxY: number) {
    let hit: number | null = null;
    for (const guard of guards) {
      const dx = guard.b.x - guard.a.x,
        dz = guard.b.z - guard.a.z;
      const length = Math.hypot(dx, dz);
      const ux = dx / length,
        uz = dz / length;
      const along = (x - guard.a.x) * ux + (z - guard.a.z) * uz;
      const across = -(x - guard.a.x) * uz + (z - guard.a.z) * ux;
      if (along < 0 || along > length || Math.abs(across) > guard.halfWidth)
        continue;
      const underside = guard.at(along / length) - 0.32;
      if (underside >= minY && underside <= maxY)
        hit = hit === null ? underside : Math.min(hit, underside);
    }
    return hit;
  }
  return { solids, platforms, collide, ceiling };
}
