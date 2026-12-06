// Geographic coordinates follow GeoJSON order: [longitude, latitude].
export type LonLat = readonly [longitude: number, latitude: number];

export type CampusAnchor = {
  code: string;
  name: string;
  coordinates: LonLat;
};

export type CampusBuilding = {
  id: string;
  osmId?: string;
  name?: string;
  buildingType?: string;
  outline: LonLat[];
  heightMeters: number;
  groundMeters?: number;
  layer?: number;
};

// Step 3's separate measured building pack, keyed by type-qualified OSM ID.
// Heights are metres above the building's measured ground; ground is metres
// relative to the terrain grid's Tabaret origin.
export type BuildingMeasurement = {
  ground: number;
  eave: number | null;
  median: number | null;
  max: number | null;
  roof: "flat" | "pitched" | "complex" | "unknown";
  ridgeDeg: number | null;
  roofConfidence: "high" | "medium" | "low";
  confidence: "high" | "medium" | "low";
  samples: number;
  coverage: number;
  override?: boolean;
  overrideSource?: string;
};

export type BuildingMeasurements = {
  version: 1;
  terrainOriginElevationMetres: number;
  buildings: Record<string, BuildingMeasurement>;
};

export type CampusPath = {
  id: string;
  osmId?: string;
  kind: "walkway" | "road";
  points: LonLat[];
  widthMeters: number;
  steps?: boolean;
  stepCount?: number;
  covered?: boolean;
  level?: number;
} & TransitLevel;

export type CampusEntrance = {
  id: string;
  osmId?: string;
  building?: string;
  approachPath?: string;
  stairSteps?: number;
  stairRiseMeters?: number;
  kind: "main" | "yes" | "secondary" | "staircase";
  coordinates: LonLat;
};

export type CampusCrossing = {
  id: string;
  osmId?: string;
  coordinates: LonLat;
};

export type CampusLawn = {
  id: string;
  osmId?: string;
  outline: LonLat[];
};

export type CampusTree = {
  id: string;
  osmId?: string;
  coordinates: LonLat;
};
export type CampusProp = {
  id: string;
  osmId?: string;
  kind: "lamp" | "bench" | "bin" | "bike_rack";
  coordinates: LonLat;
};

export type TransitLevel = { bridge?: boolean; tunnel?: boolean; tunnelType?: string; layer?: number };
export type CampusRailway = { id: string; osmId?: string; points: LonLat[] } & TransitLevel;
export type CampusPlatform = { id: string; osmId?: string; outline: LonLat[] } & TransitLevel;
export type CampusStation = {
  id: string;
  osmId?: string;
  name: string;
  coordinates: LonLat;
};

export type CampusData = {
  version: 1;
  origin: LonLat;
  anchors: CampusAnchor[];
  buildings: CampusBuilding[];
  paths: CampusPath[];
  lawns: CampusLawn[];
};

export type CampusGeometry = {
  version: 1;
  bounds: {
    west: number;
    south: number;
    east: number;
    north: number;
  };
  buildings: CampusBuilding[];
  paths: CampusPath[];
  lawns: CampusLawn[];
  trees: CampusTree[];
  props?: CampusProp[];
  entrances?: CampusEntrance[];
  crossings?: CampusCrossing[];
  railways?: CampusRailway[];
  platforms?: CampusPlatform[];
  stations?: CampusStation[];
};
