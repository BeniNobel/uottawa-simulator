import * as THREE from "three";
import type { BuildingMeasurement } from "./schema";

type Point = { x: number; z: number };

// A pitched DSM classification says there is a rise; it does not provide an
// architectural roof mesh. Limit this stylised gable to near-rectangles whose
// measured eave-to-top difference is credible. Complex/landmark roofs stay in
// their explicit modelling path.
export function pitchedRoofRise(
  points: Point[],
  measure?: BuildingMeasurement,
): number | null {
  if (
    points.length !== 4 ||
    !measure ||
    measure.roof !== "pitched" ||
    measure.roofConfidence === "low" ||
    measure.coverage < 0.8 ||
    measure.eave === null ||
    measure.max === null
  )
    return null;
  if (measure.eave < 3) return null;
  const rise = measure.max - measure.eave;
  if (rise < 0.65 || rise > 4.5) return null;
  const edges = points.map((a, i) => {
    const b = points[(i + 1) % 4];
    return {
      x: b.x - a.x,
      z: b.z - a.z,
      length: Math.hypot(b.x - a.x, b.z - a.z),
    };
  });
  if (edges.some((edge) => edge.length < 3)) return null;
  for (let i = 0; i < 4; i++) {
    const a = edges[i],
      b = edges[(i + 1) % 4];
    if (Math.abs((a.x * b.x + a.z * b.z) / (a.length * b.length)) > 0.14)
      return null;
  }
  if (
    Math.abs(edges[0].length - edges[2].length) > edges[0].length * 0.12 ||
    Math.abs(edges[1].length - edges[3].length) > edges[1].length * 0.12
  )
    return null;
  return rise;
}

// A simple hip follows the distance to the footprint edge. It is a restrained
// fallback for small, mapped pitched roofs with more than four corners. Some
// terraces and residences have many surveyed corners despite a compact roof;
// their measured rise can still shape the cap. Large multi-level footprints
// and the photo-reviewed buildings keep their explicit forms.
export function hipRoofRise(
  points: Point[],
  measure?: BuildingMeasurement,
): number | null {
  if (points.length < 5 || points.length > 32 || !measure ||
      measure.roof !== "pitched" || measure.roofConfidence === "low" ||
      measure.coverage < 0.8 || measure.eave === null || measure.max === null ||
      measure.eave < 3) return null;
  const rise = measure.max - measure.eave;
  if (rise < 0.65 || rise > 4.5) return null;
  const area = Math.abs(points.reduce((sum, a, i) => {
    const b = points[(i + 1) % points.length];
    return sum + a.x * b.z - b.x * a.z;
  }, 0)) / 2;
  const maxArea = points.length > 12 ? 800 : 1200;
  return area >= 18 && area <= maxArea ? rise : null;
}

export function createHipRoof(
  points: Point[],
  eaveY: number,
  rise: number,
  material: THREE.MeshStandardMaterial,
): THREE.Mesh | null {
  const triangles = THREE.ShapeUtils.triangulateShape(
    points.map((p) => new THREE.Vector2(p.x, p.z)), [],
  );
  if (!triangles.length) return null;
  type Triangle = [Point, Point, Point];
  let faces: Triangle[] = triangles.map(([a, b, c]) =>
    [points[a], points[b], points[c]]);
  const middle = (a: Point, b: Point): Point =>
    ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
  for (let level = 0; level < 2; level++) {
    const next: Triangle[] = [];
    for (const [a, b, c] of faces) {
      const ab = middle(a, b), bc = middle(b, c), ca = middle(c, a);
      next.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    }
    faces = next;
  }
  const edgeDistance = (p: Point) => {
    let nearest = Infinity;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      const dx = b.x - a.x, dz = b.z - a.z;
      const length2 = dx * dx + dz * dz;
      if (length2 < 1e-8) continue;
      const t = THREE.MathUtils.clamp(
        ((p.x - a.x) * dx + (p.z - a.z) * dz) / length2, 0, 1);
      nearest = Math.min(nearest,
        Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz));
    }
    return nearest;
  };
  const distances = faces.flatMap((face) => face.map(edgeDistance));
  const peak = Math.max(...distances);
  if (peak < 0.9 || !Number.isFinite(peak)) return null;
  const positions: number[] = [], uvs: number[] = [];
  let i = 0;
  for (const face of faces) for (const p of face) {
    positions.push(p.x, eaveY + rise * distances[i++] / peak, p.z);
    uvs.push(p.x, p.z);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  const roofMaterial = material.clone();
  roofMaterial.side = THREE.DoubleSide;
  const mesh = new THREE.Mesh(geometry, roofMaterial);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function wallOnlyGeometry(
  extrusion: THREE.ExtrudeGeometry,
): THREE.BufferGeometry {
  const side = extrusion.groups.find((group) => group.materialIndex === 1);
  if (!side) throw new Error("Building extrusion has no wall group");
  const geometry = new THREE.BufferGeometry();
  for (const name of ["position", "normal", "uv"] as const) {
    const source = extrusion.getAttribute(name) as THREE.BufferAttribute;
    const start = side.start * source.itemSize;
    const end = (side.start + side.count) * source.itemSize;
    geometry.setAttribute(
      name,
      new THREE.BufferAttribute(
        new Float32Array((source.array as Float32Array).slice(start, end)),
        source.itemSize,
      ),
    );
  }
  extrusion.dispose();
  return geometry;
}

export function createPitchedRoof(
  points: Point[],
  eaveY: number,
  rise: number,
  materials: [THREE.MeshStandardMaterial, THREE.MeshStandardMaterial],
): THREE.Mesh {
  const length = (i: number) =>
    Math.hypot(
      points[(i + 1) % 4].x - points[i].x,
      points[(i + 1) % 4].z - points[i].z,
    );
  const start = length(0) >= length(1) ? 0 : 1;
  const [a, b, c, d] = [0, 1, 2, 3].map((i) => points[(start + i) % 4]);
  const e = (p: Point): [number, number, number] => [p.x, eaveY, p.z];
  const r0: [number, number, number] = [
    (a.x + d.x) / 2,
    eaveY + rise,
    (a.z + d.z) / 2,
  ];
  const r1: [number, number, number] = [
    (b.x + c.x) / 2,
    eaveY + rise,
    (b.z + c.z) / 2,
  ];
  const triangles: number[] = [];
  const uvs: number[] = [];
  const tri = (u: number[], v: number[], w: number[], gable = false) => {
    triangles.push(...u, ...v, ...w);
    for (const point of [u, v, w])
      uvs.push(point[0], gable ? point[1] : point[2]);
  };
  tri(e(a), e(b), r1);
  tri(e(a), r1, r0);
  tri(e(c), e(d), r0);
  tri(e(c), r0, r1);
  tri(e(a), r0, e(d), true);
  tri(e(b), e(c), r1, true);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(triangles, 3),
  );
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  geometry.addGroup(0, 12, 0);
  geometry.addGroup(12, 6, 1);
  const roofMaterials = materials.map((material) => {
    const copy = material.clone();
    copy.side = THREE.DoubleSide;
    return copy;
  });
  const mesh = new THREE.Mesh(geometry, roofMaterials);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
