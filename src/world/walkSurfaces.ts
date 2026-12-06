export type WalkSurface = {
  x: number;
  z: number;
  rot: number;
  hw: number;
  hd: number;
  h: number;
};

// Raised treads and connectors count as ground only when the mover is near
// their height. A top-down footprint check would lift players under a bridge.
export function walkSurfaceAt(
  surfaces: WalkSurface[],
  x: number,
  z: number,
  fromY: number | undefined,
  terrainHeight: number,
) {
  const reach = (Number.isFinite(fromY) ? fromY! : terrainHeight) + 0.65;
  let height = -Infinity;
  for (const surface of surfaces) {
    if (surface.h > reach || surface.h <= height) continue;
    const dx = x - surface.x, dz = z - surface.z;
    const c = Math.cos(surface.rot), s = Math.sin(surface.rot);
    const lx = dx * c - dz * s, lz = dx * s + dz * c;
    if (Math.abs(lx) <= surface.hw && Math.abs(lz) <= surface.hd)
      height = surface.h;
  }
  return height;
}
