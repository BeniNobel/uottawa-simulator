import type { BuildingMeasurements, CampusGeometry } from "./schema";
import type { BuildingStyleData } from "./buildingStyles";
import { createTerrain, type Terrain, type TerrainMetadata } from "./terrain";

type WorldManifest = {
  version: 1;
  map: CampusGeometry;
  measurements: BuildingMeasurements;
  terrain: TerrainMetadata;
  styles: BuildingStyleData;
};

export type LoadedWorld = {
  data: CampusGeometry;
  measurements: BuildingMeasurements;
  terrain: Terrain;
  styles: BuildingStyleData;
};

const HEADER_BYTES = 20;
const MAGIC = "UOWORLD1";

export async function loadWorld(
  url = `${import.meta.env.BASE_URL}data/world.pack.gz`,
): Promise<LoadedWorld> {
  const response = await fetch(url);
  if (!response.ok)
    throw new Error("Campus world pack is unavailable");
  // Servers may send .gz as a raw file or with Content-Encoding: gzip.
  // Fetch transparently decodes the latter, so sniff the bytes before
  // decompressing to avoid trying to inflate the same pack twice.
  const received = await response.arrayBuffer();
  const bytes = new Uint8Array(received);
  let payload = received;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream === "undefined")
      throw new Error("This browser cannot decompress campus data");
    payload = await new Response(
      new Blob([received]).stream().pipeThrough(new DecompressionStream("gzip")),
    ).arrayBuffer();
  }
  if (payload.byteLength < HEADER_BYTES)
    throw new Error("Campus world pack is truncated");
  const view = new DataView(payload);
  const magic = String.fromCharCode(...new Uint8Array(payload, 0, 8));
  const version = view.getUint32(8, true);
  const jsonLength = view.getUint32(12, true);
  const terrainLength = view.getUint32(16, true);
  if (magic !== MAGIC || version !== 1 ||
      HEADER_BYTES + jsonLength + terrainLength !== payload.byteLength)
    throw new Error("Unsupported campus world pack");
  const manifest = JSON.parse(new TextDecoder().decode(
    new Uint8Array(payload, HEADER_BYTES, jsonLength),
  )) as WorldManifest;
  if (manifest.version !== 1 || manifest.map.version !== 1 ||
      manifest.measurements.version !== 1 || manifest.terrain.version !== 1 ||
      !manifest.styles?.archetypes || !manifest.styles?.buildings)
    throw new Error("Unsupported campus world data");
  const terrainBytes = payload.slice(HEADER_BYTES + jsonLength);
  return {
    data: manifest.map,
    measurements: manifest.measurements,
    terrain: createTerrain(manifest.terrain, terrainBytes),
    styles: manifest.styles,
  };
}
