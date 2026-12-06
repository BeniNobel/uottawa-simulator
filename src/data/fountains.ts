import type { LonLat } from "../world/schema";

// Stylised game fountains at fixed outdoor sites, not claims of real basins.
export const FOUNTAIN_COURSE: { code: string; name: string; coordinates: LonLat }[] = [
  { code: "TBT", name: "Tabaret Lawn", coordinates: [-75.687396, 45.424543] },
  { code: "DMS", name: "Desmarais Walk", coordinates: [-75.68785, 45.42535] },
  { code: "UCU", name: "University Square", coordinates: [-75.683243, 45.423489] },
  { code: "FSS", name: "FSS Plaza", coordinates: [-75.681251, 45.421181] },
  { code: "STE", name: "S.I.T.E. Green", coordinates: [-75.678465, 45.419698] },
];
