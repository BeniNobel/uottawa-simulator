type Point = { x: number; z: number };

// The main front is a chain of short OSM edges. Select its end points from
// the building's relative bounds so the portico and staircase share one axis.
export function tabaretFront(points: Point[]) {
  const xs = points.map((point) => point.x),
    zs = points.map((point) => point.z);
  const minX = Math.min(...xs),
    minZ = Math.min(...zs);
  const width = Math.max(...xs) - minX,
    depth = Math.max(...zs) - minZ;
  const nearest = (tx: number, tz: number) =>
    points.reduce((best, point) =>
      Math.hypot(point.x - tx, point.z - tz) <
      Math.hypot(best.x - tx, best.z - tz)
        ? point
        : best,
    );
  const a = nearest(minX + width * 0.6, minZ + depth * 0.16);
  const b = nearest(minX + width * 0.8, minZ + depth * 0.67);
  return { a, b, length: Math.hypot(b.x - a.x, b.z - a.z) };
}
