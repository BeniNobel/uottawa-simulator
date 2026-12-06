import * as THREE from "three";
import type {
  BuildingMeasurements,
  CampusBuilding,
  CampusEntrance,
  LonLat,
} from "./schema";
import { createCampusProjection } from "./coordinates";
import { tabaretFront } from "./tabaretFront";
import type { WalkSurface } from "./walkSurfaces";

type Point = { x: number; z: number };
type Edge = {
  a: Point;
  b: Point;
  length: number;
  ux: number;
  uz: number;
  nx: number;
  nz: number;
};
type Collider = { x: number; z: number; rot: number; hw: number; hd: number;
  bottom: number; top: number };
type Overhead = Collider;
type RoofGuard = { a: Point; b: Point; bottom: number; top: number };
type Platform = WalkSurface;

// These areas use mapped footprints and the observations in data/references.
// Small architectural dimensions are stylised; no unknown roof levels or inaccessible passages are inferred.
const FEATURES: Record<
  string,
  {
    facing: "east" | "south" | "north" | "west";
    color: string;
    rhythm: number;
    width: number;
    kind: string;
  }
> = {
  w68665449: {
    facing: "east",
    color: "#e3d8c2",
    rhythm: 5.2,
    width: 0.26,
    kind: "Tabaret",
  },
  w34244676: {
    facing: "south",
    color: "#b9c9c8",
    rhythm: 5.8,
    width: 0.24,
    kind: "SITE",
  },
  w34244686: {
    facing: "east",
    color: "#c9c0b4",
    rhythm: 5.0,
    width: 0.22,
    kind: "UCU",
  },
  w638327780: {
    facing: "south",
    color: "#d9e0dc",
    rhythm: 4.2,
    width: 0.16,
    kind: "CRX",
  },
  w264538297: {
    facing: "east",
    color: "#c5d0ce",
    rhythm: 4.5,
    width: 0.18,
    kind: "Desmarais",
  },
  w638327786: {
    facing: "east",
    color: "#e2e7dc",
    rhythm: 4.1,
    width: 0.18,
    kind: "FSS",
  },
  w1095291061: {
    facing: "south",
    color: "#e4e9e4",
    rhythm: 5.0,
    width: 0.18,
    kind: "Lees",
  },
  w68665290: {
    facing: "east",
    color: "#d0c9bc",
    rhythm: 4.8,
    width: 0.24,
    kind: "Morisset",
  },
  w162799164: {
    facing: "south",
    color: "#e2e3dc",
    rhythm: 5,
    width: 0.2,
    kind: "Montpetit",
  },
  w638327782: {
    facing: "east",
    color: "#d9d5cb",
    rhythm: 2.55,
    width: 0.18,
    kind: "Vanier",
  },
  w123936823: {
    facing: "south",
    color: "#e4dfd0",
    rhythm: 4.2,
    width: 0.2,
    kind: "Hamelin",
  },
  w638327766: {
    facing: "south",
    color: "#d8e0df",
    rhythm: 4.8,
    width: 0.16,
    kind: "STEM",
  },
  w172333296: {
    facing: "north",
    color: "#dedbd1",
    rhythm: 5.4,
    width: 0.17,
    kind: "Minto",
  },
  w55448742: {
    facing: "south",
    color: "#e0d8c8",
    rhythm: 4.6,
    width: 0.22,
    kind: "Academic",
  },
  w165790733: {
    facing: "east",
    color: "#e9e7df",
    rhythm: 4.1,
    width: 0.18,
    kind: "Perez",
  },
  w164257817: {
    facing: "south",
    color: "#dadad0",
    rhythm: 4.4,
    width: 0.18,
    kind: "Lamoureux",
  },
  w152488094: {
    facing: "south",
    color: "#d8c9aa",
    rhythm: 3.6,
    width: 0.24,
    kind: "Hagen",
  },
  w60923578: {
    facing: "north",
    color: "#e1dfd3",
    rhythm: 4.6,
    width: 0.17,
    kind: "D'Iorio",
  },
  w68709953: {
    facing: "east",
    color: "#d7d3c6",
    rhythm: 5.5,
    width: 0.18,
    kind: "Marion",
  },
  w638327769: {
    facing: "south",
    color: "#ddd5c5",
    rhythm: 4.2,
    width: 0.18,
    kind: "Brooks",
  },
  w60923582: {
    facing: "south",
    color: "#e1e2d9",
    rhythm: 5.0,
    width: 0.18,
    kind: "Biosciences",
  },
  w68710212: {
    facing: "south",
    color: "#cac5b8",
    rhythm: 5.5,
    width: 0.22,
    kind: "Colonel By",
  },
  w68665287: {
    facing: "north",
    color: "#ded8c9",
    rhythm: 4.0,
    width: 0.24,
    kind: "100 Laurier",
  },
  w307247853: {
    facing: "east",
    color: "#aebbc0",
    rhythm: 4.6,
    width: 0.18,
    kind: "ARC",
  },
  w68665491: {
    facing: "east",
    color: "#e1ddd2",
    rhythm: 5.2,
    width: 0.18,
    kind: "Fauteux",
  },
  w68665368: {
    facing: "south",
    color: "#e3dccc",
    rhythm: 4.3,
    width: 0.2,
    kind: "Simard",
  },
  w211354756: {
    facing: "south", color: "#d1a15d", rhythm: 3.1,
    width: 0.18, kind: "1 Stewart",
  },
  w460374516: {
    facing: "south", color: "#a35a42", rhythm: 2.8,
    width: 0.16, kind: "Seraphin house",
  },
  w460374515: {
    facing: "south", color: "#a35a42", rhythm: 2.8,
    width: 0.16, kind: "Seraphin house",
  },
  w34244683: {
    facing: "south", color: "#b56e56", rhythm: 4.0,
    width: 0.16, kind: "90 University",
  },
  w255242862: {
    facing: "south", color: "#d9d5c8", rhythm: 4.2,
    width: 0.14, kind: "Hyman Soloway",
  },
  w68710071: {
    facing: "south", color: "#35413f", rhythm: 3.4,
    width: 0.14, kind: "45 Mann",
  },
  w684646555: {
    facing: "south", color: "#ad705d", rhythm: 3.4,
    width: 0.14, kind: "Annex",
  },
  w264398863: {
    facing: "south", color: "#e1dfca", rhythm: 3.2,
    width: 0.16, kind: "Thompson",
  },
  w55411744: {
    facing: "south", color: "#746f6b", rhythm: 3.2,
    width: 0.15, kind: "Rideau residence",
  },
  w152493249: {
    facing: "east", color: "#d5cbbb", rhythm: 3.4,
    width: 0.15, kind: "Friel",
  },
  w264398853: {
    facing: "south", color: "#c9c6b7", rhythm: 3.2,
    width: 0.16, kind: "Stanton",
  },
  w264398854: {
    facing: "west", color: "#a6a49a", rhythm: 3.2,
    width: 0.16, kind: "Marchand",
  },
  w60923581: {
    facing: "west", color: "#edf0eb", rhythm: 2.8,
    width: 0.14, kind: "141 Louis Pasteur",
  },
  w264398861: { facing: "south", color: "#c7c5ba", rhythm: 4.3, width: 0.16, kind: "CAREG" },
  w68710222: { facing: "south", color: "#c9c7bc", rhythm: 4.2, width: 0.16, kind: "Gendron Hall" },
  w638327765: { facing: "north", color: "#c7baa7", rhythm: 4.2, width: 0.16, kind: "100 Marie Curie" },
  w638327787: { facing: "south", color: "#bcb6a9", rhythm: 3.2, width: 0.16, kind: "Academic Writing Help Centre" },
  w460673432: { facing: "south", color: "#c8c9bb", rhythm: 4, width: 0.16, kind: "Thompson Hall" },
  w485160833: { facing: "east", color: "#9b6351", rhythm: 3.4, width: 0.16, kind: "Bernard Syron Student Centre" },
  w68665305: { facing: "north", color: "#aa6b4b", rhythm: 3.5, width: 0.16, kind: "200 Wilbrod" },
  w638313811: { facing: "south", color: "#d5d2c8", rhythm: 3.2, width: 0.16, kind: "William Commanda Hall" },
  w460374513: { facing: "south", color: "#c9bca9", rhythm: 3.1, width: 0.16, kind: "Alex Trebek Alumni Hall" },
};

function centroid(points: Point[]): Point {
  return {
    x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
    z: points.reduce((sum, p) => sum + p.z, 0) / points.length,
  };
}

function facingEdge(
  points: Point[],
  facing: "east" | "south" | "north" | "west",
): Edge | null {
  const middle = centroid(points);
  const candidates: (Edge & { score: number })[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i],
      b = points[(i + 1) % points.length];
    const dx = b.x - a.x,
      dz = b.z - a.z,
      length = Math.hypot(dx, dz);
    if (length < 6) continue;
    const ux = dx / length,
      uz = dz / length;
    let nx = -uz,
      nz = ux;
    const mx = (a.x + b.x) / 2,
      mz = (a.z + b.z) / 2;
    if (nx * (mx - middle.x) + nz * (mz - middle.z) < 0) {
      nx = -nx;
      nz = -nz;
    }
    const alignment = facing === "east" ? nx : facing === "west" ? -nx : facing === "south" ? nz : -nz;
    if (alignment < 0.25) continue;
    candidates.push({
      a,
      b,
      length,
      ux,
      uz,
      nx,
      nz,
      score: alignment * 24 + Math.min(length, 75) * 0.25,
    });
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] ?? null;
}

function edgeAtPoint(points: Point[], point: Point, minLength = 5) {
  const middle = centroid(points);
  return points.map((a, i) => {
    const b = points[(i + 1) % points.length];
    const dx = b.x - a.x, dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    if (length < minLength) return null;
    const t = THREE.MathUtils.clamp(
      ((point.x - a.x) * dx + (point.z - a.z) * dz) / (length * length), 0, 1);
    const x = a.x + dx * t, z = a.z + dz * t;
    const ux = dx / length, uz = dz / length;
    let nx = -uz, nz = ux;
    if (nx * (x - middle.x) + nz * (z - middle.z) < 0) {
      nx = -nx; nz = -nz;
    }
    return { a, b, length, x, z, ux, uz, nx, nz,
      distance: Math.hypot(point.x - x, point.z - z) };
  }).filter((candidate) => candidate !== null)
    .sort((a, b) => a!.distance - b!.distance)[0] ?? null;
}

export function addHandModelledAreas(
  scene: THREE.Scene,
  buildings: CampusBuilding[],
  origin: LonLat,
  groundAt: (x: number, z: number) => number,
  isBlocked: (x: number, z: number) => boolean,
  measurements: BuildingMeasurements,
  entrances: CampusEntrance[],
) {
  const projection = createCampusProjection(origin);
  const solids: THREE.Object3D[] = [];
  const colliders: Collider[] = [];
  const overheads: Overhead[] = [];
  const roofGuards: RoofGuard[] = [];
  const detailMeshes: THREE.Mesh[] = [];
  const platforms: Platform[] = [];
  const lights: number[][] = [];
  const byId = new Map(buildings.map((building) => [building.osmId, building]));
  const entrance = (id: string) => {
    const found = entrances.find((item) => item.osmId === id || item.id === id);
    return found ? projection.toWorld(found.coordinates) : null;
  };
  const stone = new THREE.MeshStandardMaterial({
    color: "#d8c9b0",
    roughness: 0.96,
  });
  const roofDark = new THREE.MeshStandardMaterial({
    color: "#7d7e79",
    roughness: 0.92,
    side: THREE.DoubleSide,
  });
  const glass = new THREE.MeshStandardMaterial({
    color: "#65848e",
    roughness: 0.37,
    metalness: 0.12,
  });
  const metal = new THREE.MeshStandardMaterial({
    color: "#879493",
    roughness: 0.68,
    metalness: 0.18,
  });
  const paleRoof = new THREE.MeshStandardMaterial({
    color: "#c1c9c4",
    roughness: 0.9,
  });
  const planting = new THREE.MeshStandardMaterial({
    color: "#6b886b",
    roughness: 1,
  });
  const pavingBatches = new Map<
    THREE.Material,
    { name: string; vertices: number[] }
  >();
  const box = (
    name: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    yaw: number,
    material: THREE.Material,
    solid = false,
  ) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.rotation.y = yaw;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    if (solid) solids.push(mesh);
    if (/rail|mullion|transom|facade bay|roof light band|planted roof border/i.test(name))
      detailMeshes.push(mesh);
    if (solid && h <= 0.3 && w > 0.5 && d > 0.5 &&
      (name.includes("canopy") || name.includes("bridge roof")))
      overheads.push({ x, z, rot: yaw, hw: w / 2, hd: d / 2,
        bottom: y - h / 2, top: y + h / 2 });
    return mesh;
  };
  const groundTile = (
    name: string,
    x: number,
    z: number,
    w: number,
    d: number,
    edge: Edge,
    material: THREE.Material,
  ) => {
    // A single planar tile crosses the measured terrain triangles on slopes.
    // Follow the height field in small cells and keep a real depth gap.
    const nx = Math.max(1, Math.ceil(w / 0.6));
    const nz = Math.max(1, Math.ceil(d / 0.6));
    const vertex = (u: number, v: number) => {
      const px = x + edge.ux * u + edge.nx * v;
      const pz = z + edge.uz * u + edge.nz * v;
      return [px, groundAt(px, pz) + 0.08, pz];
    };
    const vertices: number[] = [];
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const u0 = -w / 2 + w * i / nx, u1 = -w / 2 + w * (i + 1) / nx;
      const v0 = -d / 2 + d * j / nz, v1 = -d / 2 + d * (j + 1) / nz;
      const a = vertex(u0, v0), b = vertex(u1, v0);
      const c = vertex(u1, v1), e = vertex(u0, v1);
      vertices.push(...a, ...b, ...c, ...a, ...c, ...e);
    }
    if (!pavingBatches.has(material))
      pavingBatches.set(material, { name, vertices: [] });
    pavingBatches.get(material)!.vertices.push(...vertices);
  };
  const roofSurface = (
    name: string,
    triangles: number[],
    material: THREE.Material,
  ) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(triangles, 3),
    );
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    solids.push(mesh);
  };
  const roofParapet = (
    building: CampusBuilding,
    material: THREE.Material,
    height = 0.42,
  ) => {
    if (building.outline.length < 3) return;
    const points = building.outline.map((coordinate) =>
      projection.toWorld(coordinate),
    );
    const y =
      (building.groundMeters ?? groundAt(points[0].x, points[0].z)) +
      building.heightMeters +
      height / 2;
    for (let i = 0; i < points.length; i++) {
      const a = points[i],
        b = points[(i + 1) % points.length];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 1.5) continue;
      roofGuards.push({ a, b, bottom: y - height / 2, top: y + height / 2 });
      box(
        `${building.name ?? "Campus"} roof parapet`,
        (a.x + b.x) / 2,
        y,
        (a.z + b.z) / 2,
        length,
        height,
        0.24,
        -Math.atan2(b.z - a.z, b.x - a.x),
        material,
        true,
      );
    }
  };
  const entranceCanopy = (
    name: string,
    edge: Edge,
    t: number,
    ground: number,
    width: number,
    material: THREE.Material,
  ) => {
    const px = edge.a.x + (edge.b.x - edge.a.x) * t;
    const pz = edge.a.z + (edge.b.z - edge.a.z) * t;
    const yaw = -Math.atan2(edge.uz, edge.ux);
    const x = px + edge.nx * 1.05,
      z = pz + edge.nz * 1.05;
    box(
      `${name} entry canopy`,
      x,
      ground + 3.05,
      z,
      width,
      0.18,
      2.3,
      yaw,
      material,
      true,
    );
    for (const side of [-1, 1]) {
      const sx = x + edge.ux * side * (width / 2 - 0.2) + edge.nx * 0.75;
      const sz = z + edge.uz * side * (width / 2 - 0.2) + edge.nz * 0.75;
      box(
        `${name} canopy post`,
        sx,
        groundAt(sx, sz) + 1.43,
        sz,
        0.09,
        2.86,
        0.09,
        0,
        metal,
        true,
      );
      colliders.push({ x: sx, z: sz, rot: 0, hw: 0.07, hd: 0.07,
        bottom: groundAt(sx, sz), top: groundAt(sx, sz) + 2.86 });
    }
    lights.push([x, groundAt(x, z), z, 10, 5, 0.3]);
  };
  const edgeFraction = (edge: Edge, point: Point) =>
    THREE.MathUtils.clamp(
      ((point.x - edge.a.x) * edge.ux + (point.z - edge.a.z) * edge.uz) /
        edge.length,
      0.1,
      0.9,
    );

  for (const building of buildings) {
    const feature = FEATURES[building.osmId ?? ""];
    if (!feature || building.outline.length < 3) continue;
    const points = building.outline.map((coordinate) =>
      projection.toWorld(coordinate),
    );
    const tabaret = feature.kind === "Tabaret" ? tabaretFront(points) : null;
    const edge =
      tabaret && tabaret.length > 18
        ? (() => {
            const ux = (tabaret.b.x - tabaret.a.x) / tabaret.length;
            const uz = (tabaret.b.z - tabaret.a.z) / tabaret.length;
            return { ...tabaret, ux, uz, nx: uz, nz: -ux };
          })()
        : facingEdge(points, feature.facing);
    if (!edge) continue;
    const base = building.groundMeters ?? groundAt(edge.a.x, edge.a.z);
    const height = building.heightMeters;
    const yaw = -Math.atan2(edge.uz, edge.ux);
    const color = new THREE.MeshStandardMaterial({
      color: feature.color,
      roughness: 0.82,
    });
    const dark = new THREE.MeshStandardMaterial({
      color: "#49616a",
      roughness: 0.52,
      metalness: 0.12,
    });
    const span = Math.min(
      edge.length - 2,
      feature.kind === "Tabaret" ? 31 : 75,
    );
    const start = (edge.length - span) / 2;
    const count = Math.max(2, Math.floor(span / feature.rhythm));
    const detailHeight = Math.min(
      height - 1.2,
      feature.kind === "Tabaret" ? 10 : 24,
    );

    // Bays sit just outside the existing wall. The footprint remains the solid collision surface.
    for (let i = 0; i <= count &&
      !["Montpetit", "STEM", "Minto", "Perez", "D'Iorio", "Hagen", "Marion", "Brooks", "Biosciences", "Colonel By", "100 Laurier", "ARC", "Fauteux", "Simard", "1 Stewart", "Seraphin house", "90 University", "Hyman Soloway", "45 Mann", "Annex", "Thompson", "Rideau residence", "Friel", "Stanton", "Marchand", "141 Louis Pasteur", "CAREG", "Gendron Hall", "100 Marie Curie", "Academic Writing Help Centre", "Thompson Hall", "Bernard Syron Student Centre", "200 Wilbrod", "William Commanda Hall", "Alex Trebek Alumni Hall"].includes(feature.kind); i++) {
      const t = (start + (span * i) / count) / edge.length;
      const x = edge.a.x + (edge.b.x - edge.a.x) * t + edge.nx * 0.22;
      const z = edge.a.z + (edge.b.z - edge.a.z) * t + edge.nz * 0.22;
      box(
        `${feature.kind} facade bay`,
        x,
        base + detailHeight / 2 + 0.55,
        z,
        feature.width,
        detailHeight,
        0.34,
        yaw,
        color,
      );
    }
    if (feature.kind === "90 University") {
      // The housing photograph shows a brick plaza podium, a tall glazed
      // strip, and a lighter tower. Keep the detail on this frontage only;
      // the photo does not establish a footprint for a separate tower mass.
      const mx = (edge.a.x + edge.b.x) / 2 + edge.nx * 0.22;
      const mz = (edge.a.z + edge.b.z) / 2 + edge.nz * 0.22;
      const podiumWidth = Math.min(22, span * 0.72);
      const podiumHeight = Math.min(14, height * 0.3);
      box("90 University photographed brick podium", mx, base + podiumHeight / 2,
        mz, podiumWidth, podiumHeight, 0.22, yaw, color);
      const glassWidth = Math.min(4.8, podiumWidth * 0.26);
      const glassX = mx - edge.ux * (podiumWidth * 0.25) + edge.nx * 0.14;
      const glassZ = mz - edge.uz * (podiumWidth * 0.25) + edge.nz * 0.14;
      box("90 University tall plaza glazing", glassX,
        base + podiumHeight * 0.49, glassZ,
        glassWidth, podiumHeight * 0.82, 0.1, yaw, glass);
      for (let floor = 1; floor < 4; floor++)
        box("90 University glass transom", glassX,
          base + floor * podiumHeight / 4, glassZ + edge.nz * 0.08,
          glassWidth, 0.08, 0.12, yaw, metal);
      for (const side of [-1, 0, 1]) {
        const mullionX = glassX + edge.ux * side * glassWidth / 4 + edge.nx * 0.08;
        const mullionZ = glassZ + edge.uz * side * glassWidth / 4 + edge.nz * 0.08;
        box("90 University glass mullion", mullionX,
          base + podiumHeight * 0.49, mullionZ,
          0.07, podiumHeight * 0.82, 0.1, yaw, metal);
      }
    }
    if (feature.kind === "Hyman Soloway") {
      // The official exterior photo has a pale top storey and a continuous
      // light cornice above the brick lower floors.
      const mx = (edge.a.x + edge.b.x) / 2 + edge.nx * 0.22;
      const mz = (edge.a.z + edge.b.z) / 2 + edge.nz * 0.22;
      const upperHeight = Math.min(3.8, height * 0.22);
      box("Hyman Soloway pale upper facade", mx,
        base + height - upperHeight / 2, mz,
        span, upperHeight, 0.22, yaw, color);
      box("Hyman Soloway light cornice", mx + edge.nx * 0.09,
        base + height - upperHeight, mz + edge.nz * 0.09,
        span + 0.35, 0.25, 0.4, yaw, color);
      const windows = Math.max(2, Math.floor(span / 3.8));
      for (let i = 0; i < windows; i++) {
        const along = (i + 0.5 - windows / 2) * span / windows;
        box("Hyman Soloway upper window",
          mx + edge.ux * along + edge.nx * 0.16,
          base + height - upperHeight * 0.5,
          mz + edge.uz * along + edge.nz * 0.16,
          Math.min(1.2, span / windows * 0.45),
          upperHeight * 0.52, 0.08, yaw, dark);
      }
    }
    if (feature.kind === "45 Mann") {
      // The housing photo shows a charcoal half and a narrow, varied panel
      // half above a green-framed glazed ground storey.
      const mx = (edge.a.x + edge.b.x) / 2 + edge.nx * 0.21;
      const mz = (edge.a.z + edge.b.z) / 2 + edge.nz * 0.21;
      const frontage = Math.min(span, 35);
      const leftX = mx - edge.ux * frontage / 4;
      const leftZ = mz - edge.uz * frontage / 4;
      box("45 Mann patterned frontage", leftX,
        base + 3.2 + (height - 3.2) / 2, leftZ,
        frontage / 2, height - 3.2, 0.21, yaw,
        new THREE.MeshStandardMaterial({ color: "#b7c5c3", roughness: 0.9 }));
      const darkX = mx + edge.ux * frontage / 4;
      const darkZ = mz + edge.uz * frontage / 4;
      box("45 Mann dark frontage", darkX,
        base + 3.2 + (height - 3.2) / 2, darkZ,
        frontage / 2, height - 3.2, 0.21, yaw, color);
      const panelColors = ["#6b8080", "#e0e7e2", "#94aca6", "#4f6361"]
        .map((shade) => new THREE.MeshStandardMaterial({ color: shade, roughness: 0.88 }));
      const columns = Math.max(4, Math.floor(frontage / 2.3));
      for (let i = 0; i < columns / 2; i++) {
        const along = -frontage / 2 + (i + 0.5) * frontage / columns;
        const x = mx + edge.ux * along + edge.nx * 0.16;
        const z = mz + edge.uz * along + edge.nz * 0.16;
        box("45 Mann vertical facade panel", x, base + height * 0.55, z,
          Math.min(0.78, frontage / columns * 0.42), height - 5.2,
          0.08, yaw, panelColors[(i * 3 + 1) % panelColors.length]);
      }
      const windowWidth = Math.min(1.4, frontage / 12);
      for (let floor = 0; floor < Math.floor((height - 4) / 3.2); floor++)
        for (let col = 0; col < 10; col++) {
          const along = (col + 0.5 - 5) * frontage / 10;
          const x = mx + edge.ux * along + edge.nx * 0.16;
          const z = mz + edge.uz * along + edge.nz * 0.16;
          box("45 Mann facade window", x, base + 4.1 + floor * 3.2,
            z, windowWidth, 1.55, 0.08, yaw, glass);
        }
      box("45 Mann glazed street level", mx + edge.nx * 0.16,
        base + 1.6, mz + edge.nz * 0.16,
        frontage, 2.7, 0.11, yaw, glass);
      box("45 Mann green ground band", mx + edge.nx * 0.2,
        base + 3.15, mz + edge.nz * 0.2,
        frontage + 0.2, 0.38, 0.35, yaw,
        new THREE.MeshStandardMaterial({ color: "#4d8069", roughness: 0.82 }));
    }
    if (feature.kind === "Annex") {
      // The published street view shows brick lower levels below light upper
      // panels, separated by dark horizontal floor bands.
      const mx = (edge.a.x + edge.b.x) / 2 + edge.nx * 0.22;
      const mz = (edge.a.z + edge.b.z) / 2 + edge.nz * 0.22;
      const brickHeight = Math.min(10.5, height * 0.4);
      box("Annex photographed brick base", mx, base + brickHeight / 2,
        mz, span, brickHeight, 0.23, yaw, color);
      const columns = Math.max(2, Math.floor(span / 3.6));
      for (let floor = 0; floor < Math.floor((brickHeight - 1) / 3.2); floor++)
        for (let col = 0; col < columns; col++) {
          const along = (col + 0.5 - columns / 2) * span / columns;
          box("Annex brick-level window",
            mx + edge.ux * along + edge.nx * 0.16,
            base + 1.9 + floor * 3.2,
            mz + edge.uz * along + edge.nz * 0.16,
            Math.min(1.3, span / columns * 0.45), 1.55,
            0.08, yaw, dark);
        }
      const band = new THREE.MeshStandardMaterial({ color: "#737e80", roughness: 0.9 });
      for (let y = brickHeight; y < height - 0.5; y += 3.3)
        box("Annex horizontal facade band", mx + edge.nx * 0.12,
          base + y, mz + edge.nz * 0.12,
          span + 0.15, 0.23, 0.28, yaw, band);
    }
    if (feature.kind === "Thompson") {
      const mx = (edge.a.x + edge.b.x) / 2 + edge.nx * 0.2;
      const mz = (edge.a.z + edge.b.z) / 2 + edge.nz * 0.2;
      const frontage = Math.min(span, 40);
      // The official photo shows concrete piers framing dark horizontal
      // window ribbons, with taller glazing at the bottom.
      for (let y = 4.2; y < height - 0.6; y += 3.25)
        box("Thompson horizontal concrete band", mx + edge.nx * 0.1,
          base + y, mz + edge.nz * 0.1,
          frontage, 0.42, 0.33, yaw, color);
      const columns = Math.max(3, Math.floor(frontage / 4.4));
      for (let i = 0; i <= columns; i++) {
        const along = (i / columns - 0.5) * frontage;
        box("Thompson vertical concrete pier",
          mx + edge.ux * along + edge.nx * 0.1,
          base + height / 2,
          mz + edge.uz * along + edge.nz * 0.1,
          0.3, height - 0.5, 0.32, yaw, color);
      }
      box("Thompson glazed lower frontage", mx + edge.nx * 0.14,
        base + 2.15, mz + edge.nz * 0.14,
        frontage - 0.5, 3.8, 0.1, yaw, glass);
    }
    if (feature.kind === "Rideau residence") {
      const mx = (edge.a.x + edge.b.x) / 2 + edge.nx * 0.22;
      const mz = (edge.a.z + edge.b.z) / 2 + edge.nz * 0.22;
      const frontage = Math.min(span, 35);
      const stripWidth = Math.min(5.5, frontage * 0.22);
      const gx = mx - edge.ux * (frontage - stripWidth) / 2 + edge.nx * 0.14;
      const gz = mz - edge.uz * (frontage - stripWidth) / 2 + edge.nz * 0.14;
      box("Rideau residence glazed corner", gx, base + height * 0.53,
        gz, stripWidth, height * 0.83, 0.11, yaw, glass);
      for (let y = 3.4; y < height - 1.5; y += 3.25)
        box("Rideau residence glass transom", gx + edge.nx * 0.08,
          base + y, gz + edge.nz * 0.08,
          stripWidth, 0.14, 0.15, yaw, metal);
      box("Rideau residence light base", mx, base + 1.55, mz,
        frontage, 3.1, 0.2, yaw,
        new THREE.MeshStandardMaterial({ color: "#a9a49b", roughness: 0.9 }));
    }
    if (feature.kind === "Friel") {
      const mx = (edge.a.x + edge.b.x) / 2 + edge.nx * 0.22;
      const mz = (edge.a.z + edge.b.z) / 2 + edge.nz * 0.22;
      const stoneHeight = Math.min(7.2, height * 0.32);
      box("Friel photographed stone base", mx,
        base + stoneHeight / 2, mz, span, stoneHeight, 0.22, yaw, color);
      box("Friel stone-brick transition", mx + edge.nx * 0.1,
        base + stoneHeight, mz + edge.nz * 0.1,
        span + 0.2, 0.28, 0.36, yaw, color);
      const columns = Math.max(2, Math.floor(span / 4.1));
      for (let floor = 0; floor < Math.floor((stoneHeight - 1) / 3.1); floor++)
        for (let col = 0; col < columns; col++) {
          const along = (col + 0.5 - columns / 2) * span / columns;
          box("Friel lower window",
            mx + edge.ux * along + edge.nx * 0.15,
            base + 1.85 + floor * 3.1,
            mz + edge.uz * along + edge.nz * 0.15,
            Math.min(1.55, span / columns * 0.5), 1.65,
            0.08, yaw, dark);
        }
    }
    if (feature.kind === "Stanton") {
      const mx = (edge.a.x + edge.b.x) / 2 + edge.nx * 0.22;
      const mz = (edge.a.z + edge.b.z) / 2 + edge.nz * 0.22;
      // The building-specific photograph shows punched windows between
      // brick piers, with pale concrete spandrels and a concrete plinth.
      box("Stanton concrete plinth", mx, base + 1.65, mz,
        span, 3.3, 0.22, yaw, color);
      const bays = Math.max(2, Math.floor(span / 3.1));
      const floorHeight = 3.35;
      for (let y = 4.5; y < height - 1.3; y += floorHeight) {
        box("Stanton concrete spandrel", mx + edge.nx * 0.09,
          base + y, mz + edge.nz * 0.09,
          span, 0.54, 0.22, yaw, color);
        for (let i = 0; i < bays; i++) {
          const along = (i + 0.5 - bays / 2) * span / bays;
          box("Stanton punched window",
            mx + edge.ux * along + edge.nx * 0.15,
            base + y + 1.18,
            mz + edge.uz * along + edge.nz * 0.15,
            Math.min(1.45, span / bays * 0.58), 1.36, 0.08, yaw, dark);
        }
      }
    }
    if (feature.kind === "Marchand") {
      const mx = (edge.a.x + edge.b.x) / 2 + edge.nx * 0.22;
      const mz = (edge.a.z + edge.b.z) / 2 + edge.nz * 0.22;
      // The documented west face has a broad concrete window strip
      // between uninterrupted brown-brick vertical masses.
      const ribbonWidth = Math.min(span * 0.55, 7.5);
      box("Marchand concrete window strip", mx,
        base + height / 2, mz,
        ribbonWidth, height - 0.6, 0.21, yaw, color);
      for (let y = 3.3; y < height - 1.5; y += 3.6) {
        box("Marchand horizontal window ribbon",
          mx + edge.nx * 0.13,
          base + y + 0.95,
          mz + edge.nz * 0.13,
          ribbonWidth - 0.35, 1.25, 0.09, yaw, glass);
      }
    }
    if (feature.kind === "141 Louis Pasteur") {
      const mx = (edge.a.x + edge.b.x) / 2 + edge.nx * 0.23;
      const mz = (edge.a.z + edge.b.z) / 2 + edge.nz * 0.23;
      const frontage = Math.min(span, 18);
      const charcoal = new THREE.MeshStandardMaterial({ color: "#343b3d", roughness: 0.84 });
      // The official survey cover shows a dark ribbed upper frontage over
      // pale panels. The exact photographed entrance point is not mapped.
      box("141 Louis Pasteur dark upper cladding", mx,
        base + height - 1.2, mz,
        frontage, 2.25, 0.18, yaw, charcoal);
      for (let along = -frontage / 2 + 0.18; along < frontage / 2; along += 0.36)
        box("141 Louis Pasteur cladding rib",
          mx + edge.ux * along + edge.nx * 0.11,
          base + height - 1.2,
          mz + edge.uz * along + edge.nz * 0.11,
          0.045, 2.25, 0.07, yaw, metal);
      for (const along of [-frontage * 0.27, 0, frontage * 0.27])
        box("141 Louis Pasteur upper window",
          mx + edge.ux * along + edge.nx * 0.16,
          base + height - 1.55,
          mz + edge.uz * along + edge.nz * 0.16,
          Math.min(2.1, frontage * 0.12), 0.95, 0.1, yaw, dark);
      box("141 Louis Pasteur pale panel bay", mx + edge.ux * frontage * 0.3,
        base + 2.05, mz + edge.uz * frontage * 0.3,
        frontage * 0.35, 3.7, 0.2, yaw, color);
    }
    if (["CAREG", "Gendron Hall", "100 Marie Curie", "Academic Writing Help Centre",
      "Thompson Hall", "Bernard Syron Student Centre", "200 Wilbrod",
      "William Commanda Hall", "Alex Trebek Alumni Hall"].includes(feature.kind)) {
      const mx = (edge.a.x + edge.b.x) / 2 + edge.nx * 0.24;
      const mz = (edge.a.z + edge.b.z) / 2 + edge.nz * 0.24;
      const frontage = Math.min(span, 28);
      const onFace = (along: number, offset = 0) => ({
        x: mx + edge.ux * along + edge.nx * offset,
        z: mz + edge.uz * along + edge.nz * offset,
      });
      const draw = (label: string, along: number, y: number, w: number, h: number,
        material: THREE.Material, offset = 0.12) => {
        const p = onFace(along, offset);
        box(`${feature.kind} ${label}`, p.x, base + y, p.z, w, h, 0.1, yaw, material);
      };
      const floorCount = feature.kind === "Academic Writing Help Centre" ? 1
        : feature.kind === "William Commanda Hall" || feature.kind === "200 Wilbrod" ||
          feature.kind === "Alex Trebek Alumni Hall" ? 2 : Math.max(2, Math.min(5, Math.floor(height / 3.1)));
      const floor = height / floorCount;
      const bays = Math.max(2, Math.floor(frontage / feature.rhythm));
      const darkBrick = new THREE.MeshStandardMaterial({ color: "#854e41", roughness: 0.95 });
      const paleStone = new THREE.MeshStandardMaterial({ color: "#d4c9b7", roughness: 0.94 });
      const glassBlock = new THREE.MeshStandardMaterial({ color: "#9db7b4", roughness: 0.58 });
      if (feature.kind === "Academic Writing Help Centre") {
        // Surveyed one-storey concrete colonnade with recessed glazing. The
        // footprint shell remains closed until a mapped passage is available.
        draw("recessed glazed wall", 0, height * 0.48, frontage - 0.4,
          height * 0.73, glass, 0.02);
        for (let i = 0; i <= bays; i++)
          draw("concrete column", (i / bays - 0.5) * frontage, height * 0.48,
            0.32, height * 0.93, color, 0.2);
        draw("canopy fascia", 0, height - 0.25, frontage, 0.48, color, 0.34);
      } else {
        if (feature.kind === "200 Wilbrod" || feature.kind === "Bernard Syron Student Centre") {
          draw("brick frontage", 0, height / 2, frontage, height - 0.35, darkBrick, 0.01);
        }
        if (feature.kind === "CAREG" || feature.kind === "Gendron Hall" ||
          feature.kind === "100 Marie Curie" || feature.kind === "Thompson Hall") {
          const glassHeight = feature.kind === "Thompson Hall" ? Math.min(2.3, height * 0.36) : Math.min(5.6, height * 0.5);
          draw("ground glazing", 0, glassHeight / 2 + 0.22, frontage * 0.8,
            glassHeight, glass, 0.05);
        }
        for (let row = 0; row < floorCount; row++) {
          const y = (row + 0.53) * floor;
          if (y > height - 0.38) continue;
          if (feature.kind === "200 Wilbrod")
            draw("concrete floor band", 0, row * floor + 0.18, frontage, 0.28, paleStone);
          if (feature.kind === "Thompson Hall")
            draw("concrete floor band", 0, row * floor + 0.1, frontage, 0.36, color);
          for (let i = 0; i < bays; i++) {
            const along = (i + 0.5 - bays / 2) * frontage / bays;
            const width = Math.min(frontage / bays * 0.64,
              feature.kind === "William Commanda Hall" || feature.kind === "Alex Trebek Alumni Hall" ? 0.95 : 2.3);
            const windowHeight = Math.min(floor * 0.57,
              feature.kind === "100 Marie Curie" && row === 0 ? 2.8 : floor * 0.65);
            draw(feature.kind === "200 Wilbrod" ? "glass-block window" : "window",
              along, y, width, windowHeight,
              feature.kind === "200 Wilbrod" ? glassBlock : dark);
          }
        }
        if (feature.kind === "Gendron Hall" || feature.kind === "CAREG" ||
            feature.kind === "100 Marie Curie") {
          for (let i = 0; i <= bays; i++)
            draw("vertical pier", (i / bays - 0.5) * frontage, height * 0.52,
              0.23, height - 0.7, color, 0.22);
        }
        if (feature.kind === "Bernard Syron Student Centre") {
          draw("glass-block stair strip", frontage * 0.34, height * 0.51,
            Math.min(1.2, frontage * 0.1), height * 0.78, glassBlock, 0.22);
          for (let row = 1; row < floorCount; row++)
            draw("horizontal masonry band", 0, row * floor, frontage, 0.22, color);
        }
        if (feature.kind === "William Commanda Hall" || feature.kind === "Alex Trebek Alumni Hall") {
          draw("historic cornice", 0, height - 0.18, frontage, 0.3,
            feature.kind === "William Commanda Hall" ? metal : paleStone, 0.2);
        }
      }
    }
    if (feature.kind === "Hamelin") {
      const door = entrance("hamelin-south");
      if (door) {
        // The photographed stone arch is anchored to the mapped south door.
        // Find its actual wall rather than centering it on the whole footprint.
        const wall = edgeAtPoint(points, door);
        if (wall && wall.distance < 2.5) {
          const { ux, uz, nx, nz } = wall;
          const archBase = groundAt(wall.x, wall.z);
          const archPoints: THREE.Vector3[] = [];
          for (let i = 0; i <= 16; i++) {
            const angle = Math.PI - Math.PI * i / 16;
            const across = Math.cos(angle) * 2.05;
            const rise = Math.sin(angle) * 2.05;
            archPoints.push(new THREE.Vector3(
              wall.x + ux * across + nx * 0.46,
              archBase + 2.85 + rise,
              wall.z + uz * across + nz * 0.46,
            ));
          }
          const arch = new THREE.Mesh(
            new THREE.TubeGeometry(new THREE.CatmullRomCurve3(archPoints), 48, 0.25, 6, false),
            color,
          );
          arch.name = "Hamelin photographed entrance arch";
          arch.castShadow = true;
          arch.receiveShadow = true;
          scene.add(arch);
          solids.push(arch);
          detailMeshes.push(arch);
          for (const side of [-1, 1]) {
            const x = wall.x + ux * side * 2.05 + nx * 0.46;
            const z = wall.z + uz * side * 2.05 + nz * 0.46;
            box("Hamelin arch pier", x, archBase + 1.42, z,
              0.45, 2.84, 0.48, -Math.atan2(uz, ux), color, true);
          }
        }
      }
    }
    if (feature.kind === "Minto") {
      const door = entrance("minto-north-approach");
      const wall = door ? edgeAtPoint(points, door, 8) : null;
      if (wall && wall.distance < 2.5) {
        const { ux, uz, nx, nz } = wall;
        const width = Math.min(7.4, wall.length - 1.2);
        const towerHeight = Math.min(10.2, height + 2.8);
        const facadeYaw = -Math.atan2(uz, ux);
        const gx = wall.x + nx * 0.45, gz = wall.z + nz * 0.45;
        const ground = groundAt(wall.x, wall.z);
        const red = new THREE.MeshStandardMaterial({
          color: "#a51c32", roughness: 0.8,
        });
        // The official photo has a red volume around a tall glazed grid.
        // Keep the ground-level doorway clear for the mapped entrance.
        for (const side of [-1, 1]) {
          box("Minto red entry pier", gx + ux * side * (width / 2 - 0.5),
            ground + towerHeight / 2, gz + uz * side * (width / 2 - 0.5),
            1.0, towerHeight, 0.32, facadeYaw, red, true);
        }
        box("Minto red entry crown", gx, ground + towerHeight - 0.55, gz,
          width, 1.1, 0.4, facadeYaw, red, true);
        const paneWidth = width - 2.1;
        box("Minto upper entry glazing", gx + nx * 0.03,
          ground + (towerHeight + 2.8) / 2, gz + nz * 0.03,
          paneWidth, towerHeight - 2.8, 0.08, facadeYaw, dark);
        for (let col = 1; col < 5; col++) {
          const u = -paneWidth / 2 + paneWidth * col / 5;
          box("Minto entry mullion", gx + ux * u + nx * 0.12,
            ground + (towerHeight + 2.8) / 2, gz + uz * u + nz * 0.12,
            0.085, towerHeight - 2.8, 0.11, facadeYaw, color);
        }
        for (let row = 1; row < 5; row++) {
          box("Minto entry transom", gx + nx * 0.12,
            ground + 2.8 + (towerHeight - 2.8) * row / 5,
            gz + nz * 0.12, paneWidth, 0.09, 0.1, facadeYaw, color);
        }
      }
    }
    if (feature.kind === "Academic") {
      // The official photo shows a pale stone facade, arched upper windows,
      // a horizontal string course, and a dark projecting cornice. These are
      // facade details only; no unverified entrance is created.
      const midX = (edge.a.x + edge.b.x) / 2;
      const midZ = (edge.a.z + edge.b.z) / 2;
      const windowCount = Math.max(3, Math.floor(span / 5.2));
      box("Academic stone string course", midX + edge.nx * 0.26,
        base + height * 0.57, midZ + edge.nz * 0.26,
        span, 0.19, 0.48, yaw, color);
      box("Academic dark roof cornice", midX + edge.nx * 0.34,
        base + height - 0.14, midZ + edge.nz * 0.34,
        span + 0.6, 0.34, 0.72, yaw, roofDark, true);
      for (let i = 0; i < windowCount; i++) {
        const u = span * ((i + 0.5) / windowCount - 0.5);
        const px = midX + edge.ux * u + edge.nx * 0.34;
        const pz = midZ + edge.uz * u + edge.nz * 0.34;
        const springY = base + height - 3.15;
        box("Academic upper arched window", px, springY - 0.9, pz,
          1.55, 1.85, 0.07, yaw, dark);
        const arcPoints: THREE.Vector3[] = [];
        const fan: number[] = [];
        for (let step = 0; step <= 8; step++) {
          const angle = Math.PI - Math.PI * step / 8;
          const across = Math.cos(angle) * 0.78;
          const rise = Math.sin(angle) * 0.78;
          arcPoints.push(new THREE.Vector3(
            px + edge.ux * across + edge.nx * 0.09,
            springY + rise,
            pz + edge.uz * across + edge.nz * 0.09,
          ));
        }
        for (let step = 0; step < 8; step++) {
          fan.push(px + edge.nx * 0.08, springY, pz + edge.nz * 0.08);
          for (const vertex of [arcPoints[step], arcPoints[step + 1]])
            fan.push(vertex.x, vertex.y, vertex.z);
        }
        const fanGeometry = new THREE.BufferGeometry();
        fanGeometry.setAttribute("position", new THREE.Float32BufferAttribute(fan, 3));
        fanGeometry.computeVertexNormals();
        const glazing = new THREE.Mesh(fanGeometry,
          new THREE.MeshStandardMaterial({ color: "#4c5050", roughness: 0.48,
            side: THREE.DoubleSide }));
        glazing.name = "Academic upper arched glazing";
        scene.add(glazing);
        detailMeshes.push(glazing);
        const arch = new THREE.Mesh(
          new THREE.TubeGeometry(new THREE.CatmullRomCurve3(arcPoints), 20, 0.12, 5, false),
          color,
        );
        arch.name = "Academic upper window arch trim";
        scene.add(arch);
        detailMeshes.push(arch);
      }
    }
    if (feature.kind === "Perez") {
      const door = entrance("n12021442743");
      const wall = door ? edgeAtPoint(points, door, 10) : null;
      if (wall && wall.distance < 1.5) {
        const { ux, uz, nx, nz } = wall;
        const facadeYaw = -Math.atan2(uz, ux);
        const x = wall.x + nx * 0.38, z = wall.z + nz * 0.38;
        const ground = groundAt(wall.x, wall.z);
        const portalHeight = Math.min(11.4, height - 0.5);
        const portalWidth = 5.4;
        // The dark glazed portal is photographed at this mapped OSM entrance.
        // Trim sits beside and above the opening, preserving door clearance.
        for (const side of [-1, 1]) {
          box("Perez portal stone pier", x + ux * side * portalWidth / 2,
            ground + portalHeight / 2, z + uz * side * portalWidth / 2,
            0.58, portalHeight, 0.48, facadeYaw, color, true);
        }
        box("Perez portal upper glazing", x + nx * 0.04,
          ground + (portalHeight + 2.6) / 2,
          z + nz * 0.04, portalWidth - 0.72,
          portalHeight - 2.6, 0.08, facadeYaw, dark);
        for (const side of [-1, 1]) {
          box("Perez portal mullion", x + ux * side * 0.9 + nx * 0.13,
            ground + (portalHeight + 2.6) / 2,
            z + uz * side * 0.9 + nz * 0.13,
            0.09, portalHeight - 2.6, 0.12, facadeYaw, color);
        }
        for (let row = 1; row < 4; row++)
          box("Perez portal transom", x + nx * 0.13,
            ground + 2.6 + (portalHeight - 2.6) * row / 4,
            z + nz * 0.13, portalWidth - 0.72, 0.1, 0.12, facadeYaw, color);
        box("Perez portal stone crown", x, ground + portalHeight - 0.14, z,
          portalWidth + 0.7, 0.3, 0.58, facadeYaw, color, true);
      }
    }
    if (feature.kind === "Lamoureux") {
      // The rounded stair cores are already present in the OSM footprint as
      // short polygon arcs. Add the photographed vertical ribbing to those
      // mapped sections without widening the building into the sidewalk.
      for (const [start, end] of [[5, 11], [18, 25]]) {
        const arc = points.slice(start, end + 1);
        if (arc.length < 3) continue;
        for (let i = 1; i < arc.length - 1; i++) {
          const prev = arc[i - 1], next = arc[i + 1], p = arc[i];
          const dx = next.x - prev.x, dz = next.z - prev.z;
          const length = Math.hypot(dx, dz);
          if (length < 0.1) continue;
          let nx = -dz / length, nz = dx / length;
          const middle = centroid(points);
          if (nx * (p.x - middle.x) + nz * (p.z - middle.z) < 0) {
            nx = -nx; nz = -nz;
          }
          box("Lamoureux curved stair rib", p.x + nx * 0.13,
            base + height / 2, p.z + nz * 0.13,
            0.075, height, 0.09, -Math.atan2(dz, dx), color);
        }
        for (let i = 0; i < arc.length - 1; i++) {
          const a = arc[i], b = arc[i + 1];
          const dx = b.x - a.x, dz = b.z - a.z;
          const length = Math.hypot(dx, dz);
          if (length < 0.12) continue;
          box("Lamoureux curved stair crown", (a.x + b.x) / 2,
            base + height + 0.35, (a.z + b.z) / 2,
            length + 0.08, 0.7, 0.22, -Math.atan2(dz, dx), color, true);
        }
      }
    }
    if (feature.kind === "Hagen") {
      // The stone Gothic facade has closely spaced buttresses and pointed
      // upper window trim. No entrance is inferred from the photograph.
      const bays = Math.max(3, Math.floor(span / 3.7));
      const midX = (edge.a.x + edge.b.x) / 2;
      const midZ = (edge.a.z + edge.b.z) / 2;
      const pointedGlass = new THREE.MeshStandardMaterial({
        color: "#343a3b", roughness: 0.55, side: THREE.DoubleSide,
      });
      for (let i = 0; i <= bays; i++) {
        const u = span * (i / bays - 0.5);
        box("Hagen stone buttress",
          midX + edge.ux * u + edge.nx * 0.42,
          base + (height - 0.6) / 2,
          midZ + edge.uz * u + edge.nz * 0.42,
          0.36, height - 0.6, 0.5, yaw, color, true);
      }
      for (let i = 0; i < bays; i++) {
        const u = span * ((i + 0.5) / bays - 0.5);
        const x = midX + edge.ux * u + edge.nx * 0.37;
        const z = midZ + edge.uz * u + edge.nz * 0.37;
        const spring = base + height - 2.45;
        box("Hagen upper Gothic window", x, spring - 0.83, z,
          1.25, 1.68, 0.08, yaw, dark);
        const tip = new THREE.Vector3(x + edge.nx * 0.09,
          spring + 0.75, z + edge.nz * 0.09);
        const left = new THREE.Vector3(x - edge.ux * 0.63 + edge.nx * 0.09,
          spring, z - edge.uz * 0.63 + edge.nz * 0.09);
        const right = new THREE.Vector3(x + edge.ux * 0.63 + edge.nx * 0.09,
          spring, z + edge.uz * 0.63 + edge.nz * 0.09);
        const paneGeometry = new THREE.BufferGeometry();
        paneGeometry.setAttribute("position", new THREE.Float32BufferAttribute([
          ...left.toArray(), ...right.toArray(), ...tip.toArray(),
        ], 3));
        paneGeometry.computeVertexNormals();
        const pane = new THREE.Mesh(paneGeometry, pointedGlass);
        pane.name = "Hagen pointed window glazing";
        scene.add(pane);
        detailMeshes.push(pane);
        const hood = new THREE.Mesh(new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3([left, tip, right]), 8, 0.11, 5, false), color);
        hood.name = "Hagen pointed stone window trim";
        scene.add(hood);
        detailMeshes.push(hood);
      }
      roofParapet(building, roofDark, 0.32);
    }
    if (feature.kind === "D'Iorio") {
      // The exterior photo shows wide glazed upper bands above an open
      // ground-floor passage, already cut by the mapped OSM passage shell.
      const width = Math.min(28, span);
      const midX = (edge.a.x + edge.b.x) / 2;
      const midZ = (edge.a.z + edge.b.z) / 2;
      const glassHeight = Math.min(8.4, Math.max(4.5, height - 5.2));
      box("D'Iorio upper glazed frontage", midX + edge.nx * 0.31,
        base + 5.2 + glassHeight / 2, midZ + edge.nz * 0.31,
        width, glassHeight, 0.1, yaw, glass);
      for (let row = 1; row < 3; row++)
        box("D'Iorio glass transom", midX + edge.nx * 0.4,
          base + 5.2 + glassHeight * row / 3,
          midZ + edge.nz * 0.4, width, 0.16, 0.14, yaw, color);
      for (let col = 1; col < 8; col++) {
        const u = width * (col / 8 - 0.5);
        box("D'Iorio glass mullion", midX + edge.ux * u + edge.nx * 0.4,
          base + 5.2 + glassHeight / 2,
          midZ + edge.uz * u + edge.nz * 0.4,
          0.1, glassHeight, 0.13, yaw, color);
      }
      box("D'Iorio curved wing roof rim", midX + edge.nx * 0.38,
        base + height + 0.17, midZ + edge.nz * 0.38,
        width + 0.55, 0.34, 0.7, yaw, color, true);
    }
    if (feature.kind === "Marion") {
      const door = entrance("n7377204808");
      const wall = door ? edgeAtPoint(points, door, 5) : null;
      if (wall && wall.distance < 1.5) {
        const facadeYaw = -Math.atan2(wall.uz, wall.ux);
        const x = wall.x + wall.nx * 1.2;
        const z = wall.z + wall.nz * 1.2;
        const ground = groundAt(wall.x, wall.z);
        // The low roofline and cantilevered metal canopy frame the mapped
        // main entrance in the official Marion photograph.
        box("Marion entrance canopy", x, ground + 3.05, z,
          6.4, 0.2, 2.7, facadeYaw, paleRoof, true);
        box("Marion entry glazing", wall.x + wall.nx * 0.24,
          ground + 2.1, wall.z + wall.nz * 0.24,
          5.5, 1.6, 0.08, facadeYaw, glass);
        for (const side of [-1, 1])
          box("Marion entry mullion",
            wall.x + wall.ux * side * 1.65 + wall.nx * 0.32,
            ground + 2.1,
            wall.z + wall.uz * side * 1.65 + wall.nz * 0.32,
            0.1, 1.6, 0.1, facadeYaw, metal);
      }
    }
    if (feature.kind === "Brooks") {
      // The official photo alternates pale panels with red brick verticals.
      const midX = (edge.a.x + edge.b.x) / 2;
      const midZ = (edge.a.z + edge.b.z) / 2;
      const brick = new THREE.MeshStandardMaterial({
        color: "#a86750", roughness: 0.95,
      });
      const wallHeight = Math.min(height - 0.5, 10.8);
      for (const u of [-0.43, -0.16, 0.16, 0.43])
        box("Brooks brick pier", midX + edge.ux * span * u + edge.nx * 0.34,
          base + wallHeight / 2, midZ + edge.uz * span * u + edge.nz * 0.34,
          0.75, wallHeight, 0.35, yaw, brick, true);
      for (let floor = 1; floor <= 3; floor++)
        box("Brooks light panel floor band", midX + edge.nx * 0.26,
          base + floor * wallHeight / 4,
          midZ + edge.nz * 0.26, span, 0.14, 0.36, yaw, color);
    }
    if (feature.kind === "Biosciences") {
      // Light masonry wings frame a broad glazed frontage in the photo.
      // Keep the ground-level wall governed by its mapped footprint.
      const width = Math.min(38, span);
      const midX = (edge.a.x + edge.b.x) / 2;
      const midZ = (edge.a.z + edge.b.z) / 2;
      const glassHeight = Math.min(11.5, height - 3.8);
      box("Biosciences glazed frontage", midX + edge.nx * 0.3,
        base + 3.1 + glassHeight / 2, midZ + edge.nz * 0.3,
        width, glassHeight, 0.09, yaw, glass);
      for (let col = 1; col < 9; col++) {
        const u = width * (col / 9 - 0.5);
        box("Biosciences glass mullion",
          midX + edge.ux * u + edge.nx * 0.4,
          base + 3.1 + glassHeight / 2,
          midZ + edge.uz * u + edge.nz * 0.4,
          0.1, glassHeight, 0.12, yaw, color);
      }
      for (let floor = 1; floor < 4; floor++)
        box("Biosciences glass transom", midX + edge.nx * 0.4,
          base + 3.1 + glassHeight * floor / 4,
          midZ + edge.nz * 0.4, width, 0.13, 0.11, yaw, color);
      for (const side of [-1, 1])
        box("Biosciences masonry wing pier",
          midX + edge.ux * side * (width / 2 + 0.45) + edge.nx * 0.36,
          base + height / 2,
          midZ + edge.uz * side * (width / 2 + 0.45) + edge.nz * 0.36,
          0.75, height, 0.5, yaw, color, true);
    }
    if (feature.kind === "Colonel By") {
      // Deep concrete bands and a narrow stack of dark stair glazing are
      // the visible rhythm of the plaza-facing facade. No door is added.
      const width = Math.min(42, span);
      const midX = (edge.a.x + edge.b.x) / 2;
      const midZ = (edge.a.z + edge.b.z) / 2;
      const bandHeight = Math.min(height, 22);
      for (let floor = 1; floor < 5; floor++)
        box("Colonel By projecting floor band", midX + edge.nx * 0.42,
          base + bandHeight * floor / 5,
          midZ + edge.nz * 0.42,
          width, 0.58, 0.68, yaw, color, true);
      box("Colonel By stair glazing", midX + edge.nx * 0.5,
        base + bandHeight / 2, midZ + edge.nz * 0.5,
        4.5, bandHeight - 0.8, 0.08, yaw, dark);
      for (let floor = 1; floor < 5; floor++)
        box("Colonel By stair transom", midX + edge.nx * 0.58,
          base + bandHeight * floor / 5,
          midZ + edge.nz * 0.58, 4.5, 0.16, 0.12, yaw, color);
    }
    if (feature.kind === "1 Stewart") {
      // The official photo shows an ochre upper facade, rust-red ground
      // floor, a dark cornice, and a projecting corner bay. The photo does
      // not establish an exact interactive door position.
      const brick = new THREE.MeshStandardMaterial({ color: "#884536", roughness: 0.94 });
      const ochre = new THREE.MeshStandardMaterial({ color: "#d1a15d", roughness: 0.91 });
      const trim = new THREE.MeshStandardMaterial({ color: "#b8aa90", roughness: 0.93 });
      const darkRoof = new THREE.MeshStandardMaterial({ color: "#493d37", roughness: 0.86 });
      const width = Math.min(span, 38);
      const midX = (edge.a.x + edge.b.x) / 2;
      const midZ = (edge.a.z + edge.b.z) / 2;
      const faceX = midX + edge.nx * 0.27;
      const faceZ = midZ + edge.nz * 0.27;
      box("1 Stewart brick ground facade", faceX, base + 1.52, faceZ,
        width, 3.04, 0.18, yaw, brick);
      box("1 Stewart stone floor belt", faceX + edge.nx * 0.15,
        base + 3.16, faceZ + edge.nz * 0.15,
        width, 0.3, 0.43, yaw, trim, true);
      const floors = Math.min(2, Math.max(1, Math.floor((height - 3.1) / 2.6)));
      const bays = Math.max(4, Math.floor(width / 3.2));
      for (let floor = 0; floor < floors; floor++) for (let i = 0; i < bays; i++) {
        const u = width * ((i + 0.5) / bays - 0.5);
        box("1 Stewart narrow glazed window",
          faceX + edge.ux * u + edge.nx * 0.14,
          base + 4.15 + floor * 2.58,
          faceZ + edge.uz * u + edge.nz * 0.14,
          Math.min(1.14, width / bays * 0.43), 1.55, 0.08, yaw, dark);
      }
      box("1 Stewart dark projecting cornice", faceX + edge.nx * 0.18,
        base + height - 0.18, faceZ + edge.nz * 0.18,
        width + 0.45, 0.36, 0.58, yaw, darkRoof, true);
      const cornerU = -width * 0.28;
      const cornerX = faceX + edge.ux * cornerU + edge.nx * 0.4;
      const cornerZ = faceZ + edge.uz * cornerU + edge.nz * 0.4;
      box("1 Stewart projecting corner bay", cornerX,
        base + height * 0.61, cornerZ,
        5.2, height * 0.77, 0.75, yaw, ochre, true);
      box("1 Stewart corner bay glazing", cornerX + edge.nx * 0.43,
        base + height - 1.85, cornerZ + edge.nz * 0.43,
        3.8, 1.75, 0.08, yaw, dark);
      box("1 Stewart corner bay cap", cornerX,
        base + height + 0.15, cornerZ,
        5.8, 0.3, 1.25, yaw, darkRoof, true);
    }
    if (feature.kind === "Seraphin house") {
      // 143 and 145 are separate OSM footprints. The uOttawa photo labels
      // both houses and shows their red-brick front gables and pale trim.
      const brick = new THREE.MeshStandardMaterial({
        color: "#a35a42", roughness: 0.98, side: THREE.DoubleSide,
      });
      const pale = new THREE.MeshStandardMaterial({ color: "#d6c9a9", roughness: 0.94 });
      const slate = new THREE.MeshStandardMaterial({
        color: "#555d53", roughness: 0.95, side: THREE.DoubleSide,
      });
      const width = Math.min(span, 11.5);
      const midX = (edge.a.x + edge.b.x) / 2;
      const midZ = (edge.a.z + edge.b.z) / 2;
      const frontX = midX + edge.nx * 0.28;
      const frontZ = midZ + edge.nz * 0.28;
      for (let floor = 0; floor < 2; floor++) for (const side of [-1, 1]) {
        box("Seraphin arched-window recess",
          frontX + edge.ux * side * width * 0.22 + edge.nx * 0.08,
          base + 2.1 + floor * 3.0,
          frontZ + edge.uz * side * width * 0.22 + edge.nz * 0.08,
          1.15, 1.85, 0.08, yaw, dark);
      }
      box("Seraphin pale window lintel", frontX + edge.nx * 0.18,
        base + 6.03, frontZ + edge.nz * 0.18,
        width * 0.72, 0.2, 0.38, yaw, pale);
      const peak = base + height + 2.25;
      const eave = base + height + 0.04;
      const half = width * 0.48;
      const back = 4.4;
      const left = [frontX - edge.ux * half, eave, frontZ - edge.uz * half];
      const right = [frontX + edge.ux * half, eave, frontZ + edge.uz * half];
      const apex = [frontX, peak, frontZ];
      const offset = [edge.nx * -back, 0, edge.nz * -back];
      const behind = (p: number[]) => [p[0] + offset[0], p[1], p[2] + offset[2]];
      roofSurface("Seraphin brick gable", [...left, ...right, ...apex], brick);
      roofSurface("Seraphin slate gable roof", [
        ...left, ...apex, ...behind(apex), ...left, ...behind(apex), ...behind(left),
        ...apex, ...right, ...behind(right), ...apex, ...behind(right), ...behind(apex),
      ], slate);
      box("Seraphin upper gable window", frontX + edge.nx * 0.09,
        base + height + 0.71, frontZ + edge.nz * 0.09,
        0.9, 1.05, 0.08, yaw, dark);
    }
    if (feature.kind === "100 Laurier") {
      // The historic stone block has a dark parapet and a raised central
      // front bay. The photo does not locate an entrance precisely enough
      // to add one here.
      const midX = (edge.a.x + edge.b.x) / 2;
      const midZ = (edge.a.z + edge.b.z) / 2;
      const faceWidth = Math.min(42, span);
      box("100 Laurier stone string course", midX + edge.nx * 0.28,
        base + height * 0.64, midZ + edge.nz * 0.28,
        faceWidth, 0.24, 0.48, yaw, color);
      box("100 Laurier dark roof cornice", midX + edge.nx * 0.36,
        base + height - 0.18, midZ + edge.nz * 0.36,
        faceWidth + 0.6, 0.36, 0.7, yaw, roofDark, true);
      const measured = measurements.buildings[building.osmId ?? ""];
      const upperRise = Math.max(2.8,
        Math.min(5.5, (measured?.median ?? height + 4) - height));
      const towerX = midX - edge.nx * 3.2;
      const towerZ = midZ - edge.nz * 3.2;
      box("100 Laurier raised stone front bay", towerX,
        base + height + upperRise / 2, towerZ,
        8.5, upperRise, 6.0, yaw, color, true);
      box("100 Laurier raised bay roof cap", towerX,
        base + height + upperRise + 0.2, towerZ,
        9.2, 0.4, 6.7, yaw, roofDark, true);
      for (const side of [-1, 1])
        box("100 Laurier stone turret", towerX + edge.ux * side * 4.0,
          base + height + upperRise + 0.25,
          towerZ + edge.uz * side * 4.0,
          1.05, 0.9, 1.05, yaw, color, true);
    }
    if (feature.kind === "ARC") {
      // The official facility page confirms five storeys; LiDAR puts the
      // taller roof near 27 m while the mapped shell is the lower wing.
      // Concentrate the upper mass at the east end of the mapped footprint.
      const midX = (edge.a.x + edge.b.x) / 2;
      const midZ = (edge.a.z + edge.b.z) / 2;
      const width = Math.min(23, edge.length - 2);
      const measured = measurements.buildings[building.osmId ?? ""];
      const upperHeight = Math.max(0, Math.min(12,
        (measured?.median ?? height) - height));
      const upperX = midX - edge.nx * 5;
      const upperZ = midZ - edge.nz * 5;
      if (upperHeight > 2) {
        box("ARC five-storey upper mass", upperX,
          base + height + upperHeight / 2, upperZ,
          width, upperHeight, 9.0, yaw, dark, true);
        box("ARC upper glass face", upperX + edge.nx * 4.6,
          base + height + upperHeight / 2,
          upperZ + edge.nz * 4.6,
          width - 1.4, upperHeight - 0.8, 0.1, yaw, glass);
        box("ARC dark roof overhang", upperX,
          base + height + upperHeight + 0.18, upperZ,
          width + 1.5, 0.36, 10.5, yaw, roofDark, true);
        for (const side of [-1, 1])
          box("ARC upper roof guard", upperX + edge.ux * side * (width / 2),
            base + height + upperHeight + 0.62,
            upperZ + edge.uz * side * (width / 2),
            0.24, 0.55, 9.8, yaw, roofDark, true);
      }
      box("ARC lower glazed frontage", midX + edge.nx * 0.36,
        base + height * 0.56, midZ + edge.nz * 0.36,
        width, height * 0.78, 0.09, yaw, glass);
      for (let floor = 1; floor < 4; floor++)
        box("ARC facade transom", midX + edge.nx * 0.44,
          base + height * floor / 4,
          midZ + edge.nz * 0.44, width, 0.14, 0.12, yaw, color);
    }
    if (feature.kind === "Fauteux") {
      // The official photo shows a light upper volume with continuous
      // horizontal glazing. Keep its known elevated passage clear below.
      const width = Math.min(42, span);
      const midX = (edge.a.x + edge.b.x) / 2;
      const midZ = (edge.a.z + edge.b.z) / 2;
      box("Fauteux upper light cladding", midX + edge.nx * 0.27,
        base + height - 1.55, midZ + edge.nz * 0.27,
        width, 3.1, 0.14, yaw, color);
      box("Fauteux horizontal glass ribbon", midX + edge.nx * 0.39,
        base + height - 4.0, midZ + edge.nz * 0.39,
        width, 1.25, 0.1, yaw, glass);
      for (let col = 1; col < 9; col++) {
        const u = width * (col / 9 - 0.5);
        box("Fauteux window mullion", midX + edge.ux * u + edge.nx * 0.45,
          base + height - 4.0,
          midZ + edge.uz * u + edge.nz * 0.45,
          0.09, 1.25, 0.11, yaw, color);
      }
    }
    if (feature.kind === "Simard") {
      // Simard's photo shows pale brick, a compact window grid and a modest
      // arched doorway. Place the arch only at the mapped OSM entrance.
      const door = entrance("n7383394813");
      const wall = door ? edgeAtPoint(points, door, 4) : null;
      if (wall && wall.distance < 1.5) {
        const facadeYaw = -Math.atan2(wall.uz, wall.ux);
        const ground = groundAt(wall.x, wall.z);
        const x = wall.x + wall.nx * 0.36;
        const z = wall.z + wall.nz * 0.36;
        const radius = 1.55;
        for (const side of [-1, 1])
          box("Simard entrance stone pier",
            x + wall.ux * side * radius,
            ground + 1.35,
            z + wall.uz * side * radius,
            0.38, 2.7, 0.42, facadeYaw, color, true);
        const archPoints: THREE.Vector3[] = [];
        for (let step = 0; step <= 12; step++) {
          const angle = Math.PI - Math.PI * step / 12;
          archPoints.push(new THREE.Vector3(
            x + wall.ux * Math.cos(angle) * radius + wall.nx * 0.04,
            ground + 2.7 + Math.sin(angle) * radius,
            z + wall.uz * Math.cos(angle) * radius + wall.nz * 0.04,
          ));
        }
        const arch = new THREE.Mesh(
          new THREE.TubeGeometry(new THREE.CatmullRomCurve3(archPoints), 36, 0.2, 6, false),
          color);
        arch.name = "Simard mapped entrance arch";
        arch.castShadow = true;
        scene.add(arch);
        solids.push(arch);
        detailMeshes.push(arch);
      }
    }
    if (feature.kind === "STEM") {
      // The official photo shows a blue perforated screen, small square
      // windows, a dark glazed base, and an upper dark service band.
      const width = Math.min(38, span);
      const x = (edge.a.x + edge.b.x) / 2;
      const z = (edge.a.z + edge.b.z) / 2;
      const canvas = document.createElement("canvas");
      canvas.width = 768; canvas.height = 384;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#3975a1";
        ctx.fillRect(0, 0, 768, 384);
        for (let row = 0; row < 17; row++) for (let col = 0; col < 42; col++) {
          const seed = (row * 37 + col * 61 + row * col * 13) % 101;
          const px = col * 18 + 8, py = row * 21 + 10;
          const edgeBias = Math.abs(col - 20.5) / 20.5;
          if (seed < 20 + edgeBias * 37) {
            ctx.fillStyle = seed % 4 === 0 ? "#e7edf0" : "#d0e3eb";
            ctx.beginPath();
            ctx.arc(px, py, 2.2 + seed % 6, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        for (let row = 1; row < 16; row += 3) for (let col = 2; col < 40; col += 4) {
          const px = col * 18 + 2, py = row * 21 + 1;
          ctx.fillStyle = "#235575";
          ctx.fillRect(px, py, 13, 14);
          ctx.strokeStyle = "#a3c3d3";
          ctx.lineWidth = 2;
          ctx.strokeRect(px, py, 13, 14);
        }
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = 4;
        const panel = new THREE.Mesh(new THREE.PlaneGeometry(width, Math.max(6, height - 5)),
          new THREE.MeshStandardMaterial({ map: texture, roughness: 0.82, side: THREE.DoubleSide }));
        panel.name = "STEM photographed patterned screen";
        panel.position.set(x + edge.nx * 0.38, base + (height + 4.3) / 2,
          z + edge.nz * 0.38);
        panel.rotation.y = yaw;
        panel.receiveShadow = true;
        scene.add(panel);
        detailMeshes.push(panel);
      }
      box("STEM glazed base", x + edge.nx * 0.4, base + 2.1,
        z + edge.nz * 0.4, width, 2.9, 0.1, yaw, dark, true);
      box("STEM dark roof service band", x - edge.nx * 1.5,
        base + height + 1.05, z - edge.nz * 1.5,
        width * 0.72, 2.1, 3.1, yaw, dark, true);
    }
    if (feature.kind === "Morisset") {
      // The official building photograph shows concrete boxes projecting over
      // narrow dark window ribbons. Recreate their rhythm on the long frontage;
      // their exact bay count remains an art-direction estimate.
      const bays = Math.max(3, Math.floor(Math.min(span, 54) / 5.2));
      for (let i = 0; i < bays; i++) {
        const along = (i + 0.5 - bays / 2) * 5.2;
        const x = (edge.a.x + edge.b.x) / 2 + edge.ux * along + edge.nx * 0.72;
        const z = (edge.a.z + edge.b.z) / 2 + edge.uz * along + edge.nz * 0.72;
        box("Morisset upper concrete bay", x, base + height - 1.05, z,
          4.65, 2.1, 1.32, yaw, color, true);
        box("Morisset window ribbon", x, base + height - 3.05,
          z + edge.nz * 0.04, 3.8, 1.25, 0.14, yaw, dark);
      }
      const door = entrance("morisset-plaza-approach");
      if (door) {
        // A uOttawa Library exterior photo identifies the bilingual sign at
        // the plaza entrance already represented by the mapped door override.
        const candidates = points.map((a, i) => {
          const b = points[(i + 1) % points.length];
          const dx = b.x - a.x, dz = b.z - a.z;
          const length = Math.hypot(dx, dz);
          if (length < 2.5) return null;
          const t = THREE.MathUtils.clamp(
            ((door.x - a.x) * dx + (door.z - a.z) * dz) / (length * length), 0, 1);
          const px = a.x + dx * t, pz = a.z + dz * t;
          return { a, b, length, px, pz,
            distance: Math.hypot(door.x - px, door.z - pz) };
        }).filter((candidate) => candidate !== null)
          .sort((a, b) => a!.distance - b!.distance);
        const wall = candidates[0];
        if (wall && wall.distance < 2.5) {
          const ux = (wall.b.x - wall.a.x) / wall.length;
          const uz = (wall.b.z - wall.a.z) / wall.length;
          let nx = -uz, nz = ux;
          const middle = centroid(points);
          if (nx * (wall.px - middle.x) + nz * (wall.pz - middle.z) < 0) {
            nx = -nx; nz = -nz;
          }
          // PlaneGeometry's front faces +Z. Rotate that normal toward the
          // outward side of this wall so the lettering is readable outside.
          const signYaw = Math.atan2(nx, nz);
          const y = groundAt(wall.px, wall.pz) + 3.26;
          box("Morisset library sign backing", wall.px + nx * 0.36, y,
            wall.pz + nz * 0.36, 3.5, 0.78, 0.12, signYaw, dark, true);
          const canvas = document.createElement("canvas");
          canvas.width = 700; canvas.height = 156;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.fillStyle = "#1c4148"; ctx.fillRect(0, 0, 700, 156);
            ctx.fillStyle = "#f3f3e8";
            ctx.font = "600 42px sans-serif";
            ctx.textAlign = "center";
            ctx.fillText("Bibliothèque Morisset", 350, 66);
            ctx.fillText("Morisset Library", 350, 123);
            const texture = new THREE.CanvasTexture(canvas);
            texture.colorSpace = THREE.SRGBColorSpace;
            const face = new THREE.Mesh(new THREE.PlaneGeometry(3.44, 0.73),
              new THREE.MeshStandardMaterial({ map: texture, side: THREE.DoubleSide }));
            face.name = "Morisset library entrance sign";
            face.position.set(wall.px + nx * 0.44, y, wall.pz + nz * 0.44);
            face.rotation.y = signYaw;
            scene.add(face);
          }
        }
      }
    }
    if (feature.kind === "Montpetit") {
      // The official exterior photo shows a sloping, glazed south atrium above
      // the stairs and the open ground passage. Keep the glazing above doors.
      const width = Math.min(34, span * 0.68);
      const middleX = (edge.a.x + edge.b.x) / 2;
      const middleZ = (edge.a.z + edge.b.z) / 2;
      const p = (u: number, y: number, out: number) => [
        middleX + edge.ux * u + edge.nx * out,
        base + y,
        middleZ + edge.uz * u + edge.nz * out,
      ];
      const lowA = p(-width / 2, 3.45, 0.8), lowB = p(width / 2, 3.45, 0.8);
      const highA = p(-width / 2, height - 0.5, 0.24);
      const highB = p(width / 2, height - 0.5, 0.24);
      const atriumGlass = glass.clone();
      atriumGlass.side = THREE.DoubleSide;
      roofSurface("Montpetit sloping glazed atrium",
        [...lowA, ...lowB, ...highA, ...lowB, ...highB, ...highA], atriumGlass);
      for (let i = 1; i < 8; i++) {
        const u = width * (i / 8 - 0.5);
        const x = middleX + edge.ux * u + edge.nx * 0.6;
        const z = middleZ + edge.uz * u + edge.nz * 0.6;
        box("Montpetit atrium mullion", x, base + height / 2 + 1.4,
          z, 0.085, height - 4.1, 0.09, yaw, metal);
      }
      box("Montpetit atrium cap", middleX + edge.nx * 0.24,
        base + height - 0.42, middleZ + edge.nz * 0.24,
        width + 0.45, 0.22, 0.42, yaw, color, true);
    }
    if (
      feature.kind === "SITE" ||
      feature.kind === "Desmarais" ||
      feature.kind === "Lees"
    ) {
      const mx = (edge.a.x + edge.b.x) / 2 + edge.nx * 0.23;
      const mz = (edge.a.z + edge.b.z) / 2 + edge.nz * 0.23;
      for (let floor = 1; floor < Math.floor(detailHeight / 4); floor++)
        box(
          `${feature.kind} glass transom`,
          mx,
          base + 0.55 + floor * 4,
          mz,
          span,
          0.12,
          0.35,
          yaw,
          dark,
        );
    }

    if (feature.kind === "SITE") {
      // The rail-facing atrium is the signature exterior volume, with broad glazing between structural bays.
      const mx = (edge.a.x + edge.b.x) / 2 + edge.nx * 0.16;
      const mz = (edge.a.z + edge.b.z) / 2 + edge.nz * 0.16;
      const pane = box(
        "SITE south glass atrium",
        mx,
        base + Math.min(height, 23) / 2,
        mz,
        span - 0.5,
        Math.min(height - 0.7, 22.5),
        0.1,
        yaw,
        glass,
      );
      pane.castShadow = false;
      const sill = box(
        "SITE atrium roof edge",
        mx,
        base + height - 0.3,
        mz,
        span + 0.7,
        0.38,
        0.8,
        yaw,
        metal,
      );
      sill.castShadow = true;
      const north = facingEdge(points, "north");
      const main = entrance("n3824912796");
      if (north && main) {
        const t = edgeFraction(north, main);
        entranceCanopy(
          "SITE north",
          north,
          t,
          groundAt(main.x, main.z),
          6.4,
          paleRoof,
        );
      }
    }

    if (feature.kind === "Desmarais") {
      // The narrower glazed section reads separately from the two broad roof masses.
      const mx = (edge.a.x + edge.b.x) / 2 + edge.nx * 0.28;
      const mz = (edge.a.z + edge.b.z) / 2 + edge.nz * 0.28;
      const glass = new THREE.MeshStandardMaterial({
        color: "#66818a",
        roughness: 0.37,
        metalness: 0.12,
      });
      box(
        "Desmarais glazed spine",
        mx,
        base + height * 0.48,
        mz,
        Math.min(9, span * 0.18),
        Math.max(4, height - 3),
        0.2,
        yaw,
        glass,
      );
      for (let floor = 1; floor < Math.floor(height / 3.2); floor++)
        box(
          "Desmarais glazed spine transom",
          mx + edge.nx * 0.14,
          base + floor * 3.2,
          mz + edge.nz * 0.14,
          Math.min(9, span * 0.18),
          0.11,
          0.24,
          yaw,
          color,
        );
    }

    if (feature.kind === "Tabaret") {
      const stone = new THREE.MeshStandardMaterial({
        color: "#d9cbb3",
        roughness: 0.96,
      });
      const width = Math.min(24, span - 2);
      const stepDepth = 0.7;
      for (let i = 0; i < 8; i++) {
        const out = (8 - i - 0.5) * stepDepth + 0.5;
        const x = (edge.a.x + edge.b.x) / 2 + edge.nx * out;
        const z = (edge.a.z + edge.b.z) / 2 + edge.nz * out;
        const rise = (i + 1) * 0.065;
        const floor = groundAt(x, z);
        const h = Math.max(0.07, rise);
        box(
          "Tabaret front stair",
          x,
          floor + h / 2,
          z,
          width,
          h,
          stepDepth + 0.025,
          yaw,
          stone,
          true,
        );
        platforms.push({
          x,
          z,
          rot: yaw,
          hw: width / 2,
          hd: stepDepth / 2,
          h: floor + h,
        });
      }
      const landingX = (edge.a.x + edge.b.x) / 2 + edge.nx * 0.48;
      const landingZ = (edge.a.z + edge.b.z) / 2 + edge.nz * 0.48;
      lights.push([
        landingX,
        groundAt(landingX, landingZ),
        landingZ,
        12,
        6,
        0.35,
      ]);
      const ridgeRise = Math.min(
        4.2,
        Math.max(
          1.8,
          (measurements.buildings[building.osmId ?? ""]?.max ?? height + 3.2) -
            height,
        ),
      );
      const roofLength = Math.min(44, edge.length - 2);
      const roofPoint = (u: number, inward: number, y: number) => [
        (edge.a.x + edge.b.x) / 2 + edge.ux * u - edge.nx * inward,
        base + y,
        (edge.a.z + edge.b.z) / 2 + edge.uz * u - edge.nz * inward,
      ];
      const left = -roofLength / 2,
        right = roofLength / 2;
      const frontL = roofPoint(left, 0.5, height + 0.08),
        frontR = roofPoint(right, 0.5, height + 0.08);
      const ridgeL = roofPoint(left, 8, height + ridgeRise),
        ridgeR = roofPoint(right, 8, height + ridgeRise);
      const backL = roofPoint(left, 15.5, height + 0.08),
        backR = roofPoint(right, 15.5, height + 0.08);
      roofSurface(
        "Tabaret front roof mass",
        [
          ...frontL,
          ...ridgeL,
          ...frontR,
          ...frontR,
          ...ridgeL,
          ...ridgeR,
          ...ridgeL,
          ...backL,
          ...ridgeR,
          ...ridgeR,
          ...backL,
          ...backR,
          ...frontL,
          ...backL,
          ...ridgeL,
          ...frontR,
          ...ridgeR,
          ...backR,
        ],
        roofDark,
      );
    }

    if (feature.kind === "UCU") {
      // The three OSM wings already have different measured heights; roof edges make those steps read clearly.
      for (const id of ["w34244686", "w255243603", "w789366444"]) {
        const wing = byId.get(id);
        if (wing) roofParapet(wing, stone, 0.38);
      }
      const eastDoor = entrance("n7380723858");
      if (eastDoor) {
        const t = edgeFraction(edge, eastDoor);
        const ux = edge.ux,
          uz = edge.uz;
        const originX = edge.a.x + (edge.b.x - edge.a.x) * t;
        const originZ = edge.a.z + (edge.b.z - edge.a.z) * t;
        const railLength = 6.4;
        for (const side of [-1, 1]) {
          const x = originX + edge.nx * 4 + ux * side * 1.35;
          const z = originZ + edge.nz * 4 + uz * side * 1.35;
          const railYaw = Math.atan2(edge.nx, edge.nz);
          box(
            "UCU east ramp rail",
            x,
            groundAt(x, z) + 0.93,
            z,
            0.07,
            0.08,
            railLength,
            railYaw,
            metal,
          );
          colliders.push({ x, z, rot: railYaw, hw: 0.06, hd: railLength / 2,
            bottom: groundAt(x, z) + 0.85, top: groundAt(x, z) + 1.01 });
          for (const end of [-1, 1]) {
            const px = x + (edge.nx * end * railLength) / 2;
            const pz = z + (edge.nz * end * railLength) / 2;
            box(
              "UCU east ramp post",
              px,
              groundAt(px, pz) + 0.46,
              pz,
              0.07,
              0.92,
              0.07,
              0,
              metal,
            );
          }
        }
        entranceCanopy(
          "UCU east",
          edge,
          t,
          groundAt(originX, originZ),
          4.6,
          paleRoof,
        );
      }
    }

    if (feature.kind === "CRX" || feature.kind === "Lees") {
      // The south approaches use terrain-fitted paving outside the building footprints.
      const paving = (
        feature.kind === "CRX" ? ["#b9b6ae", "#c6c4bd"] : ["#c5c7c2", "#d2d4ce"]
      ).map(
        (color) =>
          new THREE.MeshStandardMaterial({
            color,
            roughness: 1,
            side: THREE.DoubleSide,
          }),
      );
      const midX = (edge.a.x + edge.b.x) / 2,
        midZ = (edge.a.z + edge.b.z) / 2;
      for (let row = 0; row < 4; row++)
        for (let col = -8; col <= 8; col++) {
          const along = col * 2.2,
            away = 3 + row * 2.2;
          const x = midX + edge.ux * along + edge.nx * away;
          const z = midZ + edge.uz * along + edge.nz * away;
          if (isBlocked(x, z)) continue;
          groundTile(
            `${feature.kind} approach paving`,
            x,
            z,
            2.13,
            2.13,
            edge,
            paving[(row + col + 20) % 2],
          );
        }
    }

    if (feature.kind === "FSS") {
      roofParapet(building, paleRoof, 0.5);
      // The source confirms substantial green-roof sections, though their exact boundaries are not mapped.
      for (const along of [-0.22, 0.22]) {
        const x =
          (edge.a.x + edge.b.x) / 2 + edge.ux * span * along - edge.nx * 7;
        const z =
          (edge.a.z + edge.b.z) / 2 + edge.uz * span * along - edge.nz * 7;
        box(
          "FSS planted roof border",
          x,
          base + height + 0.12,
          z,
          15.3,
          0.22,
          9.3,
          yaw,
          paleRoof,
        );
        box(
          "FSS planted roof",
          x,
          base + height + 0.25,
          z,
          14.7,
          0.12,
          8.7,
          yaw,
          planting,
        );
      }
    }

    if (feature.kind === "CRX") {
      roofParapet(building, paleRoof, 0.36);
      const midX = (edge.a.x + edge.b.x) / 2,
        midZ = (edge.a.z + edge.b.z) / 2;
      const part = (u: number, inward: number, y: number) => [
        midX + edge.ux * u - edge.nx * inward,
        base + y,
        midZ + edge.uz * u - edge.nz * inward,
      ];
      const a = part(-11, 3, height + 0.08),
        b = part(11, 3, height + 0.08);
      const c = part(-11, 12, height + 1.6),
        d = part(11, 12, height + 1.6);
      roofSurface(
        "CRX angled roof section",
        [...a, ...c, ...b, ...b, ...c, ...d],
        roofDark,
      );
      entranceCanopy(
        "CRX southeast",
        edge,
        0.76,
        groundAt(midX + edge.ux * span * 0.26, midZ + edge.uz * span * 0.26),
        5.2,
        paleRoof,
      );
    }

    if (feature.kind === "Lees") {
      roofParapet(building, paleRoof, 0.38);
      const x = (edge.a.x + edge.b.x) / 2 - edge.nx * 7;
      const z = (edge.a.z + edge.b.z) / 2 - edge.nz * 7;
      box(
        "Lees roof light band",
        x,
        base + height + 0.11,
        z,
        Math.min(28, span * 0.6),
        0.21,
        5.5,
        yaw,
        paleRoof,
      );
      entranceCanopy(
        "Lees river side",
        edge,
        0.5,
        groundAt((edge.a.x + edge.b.x) / 2, (edge.a.z + edge.b.z) / 2),
        6.2,
        paleRoof,
      );
      // Two low planters frame the river approach without closing its central walking line.
      for (const side of [-1, 1]) {
        const px =
          (edge.a.x + edge.b.x) / 2 + edge.ux * side * 15 + edge.nx * 7;
        const pz =
          (edge.a.z + edge.b.z) / 2 + edge.uz * side * 15 + edge.nz * 7;
        if (isBlocked(px, pz)) continue;
        box(
          "Lees courtyard planter",
          px,
          groundAt(px, pz) + 0.28,
          pz,
          5.4,
          0.56,
          1.3,
          yaw,
          stone,
          true,
        );
        box(
          "Lees courtyard planting",
          px,
          groundAt(px, pz) + 0.59,
          pz,
          5.0,
          0.12,
          1.0,
          yaw,
          planting,
        );
        colliders.push({ x: px, z: pz, rot: yaw, hw: 2.7, hd: 0.65,
          bottom: groundAt(px, pz), top: groundAt(px, pz) + 0.56 });
      }
    }
  }

  const site = byId.get("w34244676"),
    colonelBy = byId.get("w68710212");
  if (site && colonelBy) {
    const sitePoints = site.outline.map((coordinate) =>
      projection.toWorld(coordinate),
    );
    const cbyPoints = colonelBy.outline.map((coordinate) =>
      projection.toWorld(coordinate),
    );
    let bridge: { a: Point; b: Point; distance: number } | null = null;
    for (const a of sitePoints)
      for (const b of cbyPoints) {
        const distance = Math.hypot(a.x - b.x, a.z - b.z);
        if (!bridge || distance < bridge.distance) bridge = { a, b, distance };
      }
    if (bridge && bridge.distance > 2 && bridge.distance < 16) {
      const { a, b, distance } = bridge;
      const dx = b.x - a.x,
        dz = b.z - a.z;
      const ux = dx / distance,
        uz = dz / distance;
      const yaw = Math.atan2(ux, uz);
      const x = (a.x + b.x) / 2,
        z = (a.z + b.z) / 2;
      const y =
        Math.max(
          site.groundMeters ?? groundAt(a.x, a.z),
          colonelBy.groundMeters ?? groundAt(b.x, b.z),
        ) + 4.1;
      box(
        "SITE to Colonel By enclosed bridge deck",
        x,
        y,
        z,
        3.1,
        0.22,
        distance + 0.7,
        yaw,
        paleRoof,
        true,
      );
      platforms.push({
        x,
        z,
        rot: yaw,
        hw: 1.55,
        hd: (distance + 0.7) / 2,
        h: y + 0.11,
      });
      box(
        "SITE to Colonel By bridge roof",
        x,
        y + 2.62,
        z,
        3.25,
        0.2,
        distance + 0.85,
        yaw,
        paleRoof,
        true,
      );
      for (const side of [-1, 1]) {
        const rx = x + uz * side * 1.44,
          rz = z - ux * side * 1.44;
        box(
          "SITE bridge lower spandrel",
          rx,
          y + 0.36,
          rz,
          0.12,
          0.72,
          distance + 0.6,
          yaw,
          metal,
          true,
        );
        box(
          "SITE bridge glazed wall",
          rx,
          y + 1.52,
          rz,
          0.07,
          1.62,
          distance + 0.56,
          yaw,
          glass,
          true,
        );
        colliders.push({ x: rx, z: rz, rot: yaw, hw: 0.12,
          hd: (distance + 0.6) / 2, bottom: y, top: y + 2.33 });
        for (const along of [-0.36, 0, 0.36])
          box(
            "SITE bridge window mullion",
            rx + ux * distance * along,
            y + 1.53,
            rz + uz * distance * along,
            0.09,
            1.78,
            0.09,
            0,
            metal,
          );
      }
      // The shared walk-surface query checks height, so players can pass below.
    }
  }

  // The official outdoor-spaces map places University Square between FSS,
  // Lamoureux, Montpetit and Vanier, well south of the UCU buildings.
  const footprint = (osmId: string) => {
    const building = buildings.find((item) => item.osmId === osmId);
    if (!building) return null;
    const points = building.outline.map((coordinate) =>
      projection.toWorld(coordinate),
    );
    return {
      minX: Math.min(...points.map((p) => p.x)),
      maxX: Math.max(...points.map((p) => p.x)),
      minZ: Math.min(...points.map((p) => p.z)),
      maxZ: Math.max(...points.map((p) => p.z)),
    };
  };
  const fss = footprint("w638327786"),
    lamoureux = footprint("w164257817");
  const montpetit = footprint("w162799164"),
    vanier = footprint("w638327782");
  if (fss && lamoureux && montpetit && vanier) {
    const x0 = fss.maxX + 2,
      x1 = lamoureux.minX - 2;
    const z0 = montpetit.maxZ + 2,
      z1 = vanier.minZ - 2;
    const paving = ["#c4b8a7", "#d2c8b9"].map(
      (color) =>
        new THREE.MeshStandardMaterial({
          color,
          roughness: 1,
          side: THREE.DoubleSide,
        }),
    );
    const axis: Edge = {
      a: { x: 0, z: 0 },
      b: { x: 1, z: 0 },
      length: 1,
      ux: 1,
      uz: 0,
      nx: 0,
      nz: 1,
    };
    for (let row = 0, z = z0 + 1.5; z < z1 - 1; row++, z += 3)
      for (let col = 0, x = x0 + 1.5; x < x1 - 1; col++, x += 3) {
        if (isBlocked(x, z)) continue;
        groundTile(
          "University Square paving",
          x,
          z,
          2.88,
          2.88,
          axis,
          paving[(row + col) % 2],
        );
      }
  }

  for (const [material, batch] of pavingBatches) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(batch.vertices, 3),
    );
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = batch.name;
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  function collide(position: THREE.Vector3, radius = 0.45) {
    let hitX = 0, hitZ = 0;
    for (const guard of roofGuards) {
      if (position.y >= guard.top || position.y + 1.8 <= guard.bottom)
        continue;
      const dx = guard.b.x - guard.a.x, dz = guard.b.z - guard.a.z;
      const t = THREE.MathUtils.clamp(
        ((position.x - guard.a.x) * dx + (position.z - guard.a.z) * dz) /
          (dx * dx + dz * dz), 0, 1);
      const nearestX = guard.a.x + t * dx;
      const nearestZ = guard.a.z + t * dz;
      const nx = position.x - nearestX, nz = position.z - nearestZ;
      const distance = Math.hypot(nx, nz);
      const limit = radius + 0.12;
      if (distance >= limit) continue;
      const sideX = distance > 0.001 ? nx / distance : dz / Math.hypot(dx, dz);
      const sideZ = distance > 0.001 ? nz / distance : -dx / Math.hypot(dx, dz);
      position.x += sideX * (limit - distance);
      position.z += sideZ * (limit - distance);
      hitX += sideX;
      hitZ += sideZ;
    }
    for (const barrier of colliders) {
      if (position.y >= barrier.top || position.y + 1.8 <= barrier.bottom)
        continue;
      const dx = position.x - barrier.x, dz = position.z - barrier.z;
      const c = Math.cos(barrier.rot), s = Math.sin(barrier.rot);
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      const qx = THREE.MathUtils.clamp(lx, -barrier.hw, barrier.hw);
      const qz = THREE.MathUtils.clamp(lz, -barrier.hd, barrier.hd);
      let nx = lx - qx, nz = lz - qz;
      const distance = Math.hypot(nx, nz);
      if (distance >= radius) continue;
      let amount = radius - distance;
      if (distance > 0.001) { nx /= distance; nz /= distance; }
      else {
        const side = barrier.hw + radius - Math.abs(lx);
        const end = barrier.hd + radius - Math.abs(lz);
        if (side < end) { nx = Math.sign(lx || 1); nz = 0; amount = side; }
        else { nx = 0; nz = Math.sign(lz || 1); amount = end; }
      }
      const worldX = nx * c + nz * s, worldZ = -nx * s + nz * c;
      position.x += worldX * amount;
      position.z += worldZ * amount;
      hitX += worldX;
      hitZ += worldZ;
    }
    const length = Math.hypot(hitX, hitZ);
    return length > 0 ? { x: hitX / length, z: hitZ / length, n: 1 }
      : { x: 0, z: 0, n: 0 };
  }
  function ceiling(x: number, z: number, minY: number, maxY: number) {
    let nearest: number | null = null;
    for (const roof of overheads) {
      if (roof.bottom <= minY || roof.bottom >= maxY ||
        (nearest !== null && roof.bottom >= nearest)) continue;
      const dx = x - roof.x, dz = z - roof.z;
      const c = Math.cos(roof.rot), s = Math.sin(roof.rot);
      if (Math.abs(dx * c - dz * s) <= roof.hw &&
        Math.abs(dx * s + dz * c) <= roof.hd) nearest = roof.bottom;
    }
    return nearest;
  }
  return { solids, detailMeshes, colliders, platforms, lights, collide, ceiling };
}
