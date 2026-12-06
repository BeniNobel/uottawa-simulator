// These OSM negative-layer walks are exposed courtyard/concourse routes at
// the measured terrain surface. The layer describes their relation to the
// surrounding building, not a buried tunnel floor. Keep this list narrow:
// true underground routes need separate excavation and access geometry.
const OPEN_SUBGRADE_PATHS = new Set([
  "w789366445", // UCU lower concourse, joined to surface steps and east walk
  "w789700961", "w789700962", "w789700963",
  "w789700964", "w789700965", "w789700966", // Simard courtyard
]);

export function isOpenSubgradePath(osmId: string | undefined) {
  return !!osmId && OPEN_SUBGRADE_PATHS.has(osmId);
}

// The mapped Brooks–Fauteux connector is enclosed by a roof about 8.6 m
// above its measured ground. This deck rise leaves a walkable interior and
// clearance for the mapped road beneath it.
export const BROOKS_FAUTEUX_DECK_RISE = 5.3;
