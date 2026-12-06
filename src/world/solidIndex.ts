import * as THREE from "three";
import { buildSolidData, createSolidQueries, type SolidData, type SolidJob } from "./solidGeometry";

type Queries = ReturnType<typeof createSolidQueries>;

function collectJobs(roots: THREE.Object3D[]): SolidJob[] {
  // Copy just vertex/index buffers and transforms for the worker. Instanced
  // decorations keep their dedicated colliders instead of expanding every
  // repeated blade, tread, or piece of furniture into triangles.
  const jobs: SolidJob[] = [];
  for (const root of roots) root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || object instanceof THREE.InstancedMesh)
      return;
    const attribute = object.geometry.getAttribute("position");
    if (!attribute || attribute.itemSize !== 3) return;
    object.updateWorldMatrix(true, false);
    const positions = new Float32Array(attribute.count * 3);
    for (let i = 0; i < attribute.count; i++) {
      positions[i * 3] = attribute.getX(i);
      positions[i * 3 + 1] = attribute.getY(i);
      positions[i * 3 + 2] = attribute.getZ(i);
    }
    const source = object.geometry.getIndex();
    const indices = source ? new Uint32Array(source.count) : null;
    if (indices && source)
      for (let i = 0; i < source.count; i++) indices[i] = source.getX(i);
    jobs.push({ positions, indices, matrix: object.matrixWorld.elements.slice() });
  });
  return jobs;
}

export function createSolidIndex(roots: THREE.Object3D[]) {
  const jobs = collectJobs(roots);
  let queries: Queries | null = null;
  let resolveReady!: () => void;
  const whenReady = new Promise<void>((resolve) => { resolveReady = resolve; });
  const index = {
    get ready() { return queries !== null; },
    get triangles() { return queries?.triangles ?? 0; },
    whenReady,
    collide(position: THREE.Vector3, radius = 0.45) {
      return queries?.collide(position, radius) ?? { x: 0, z: 0, n: 0 };
    },
    surfaceAt(x: number, z: number, feetY: number) {
      return queries?.surfaceAt(x, z, feetY) ?? -Infinity;
    },
    ceilingAt(x: number, z: number, minY: number, maxY: number) {
      return queries?.ceilingAt(x, z, minY, maxY) ?? null;
    },
    raycast(origin: THREE.Vector3, direction: THREE.Vector3, far: number) {
      return queries?.raycast(origin, direction, far) ?? null;
    },
  };
  const finish = (data: SolidData) => {
    queries = createSolidQueries(data);
    performance.mark("uottawa:solid-index-ready");
    resolveReady();
  };
  const buildLocally = () => {
    // Worker creation can fail in restricted browser contexts.
    setTimeout(() => finish(buildSolidData(jobs)), 0);
  };
  try {
    const worker = new Worker(new URL("./solidGeometryWorker.ts", import.meta.url),
      { type: "module" });
    worker.onmessage = (event: MessageEvent<SolidData>) => {
      worker.terminate();
      finish(event.data);
    };
    worker.onerror = () => { worker.terminate(); buildLocally(); };
    // Structured cloning preserves the render geometry. The worker owns its copy.
    worker.postMessage(jobs);
  } catch { buildLocally(); }
  return index;
}
