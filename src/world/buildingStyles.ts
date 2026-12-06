import * as THREE from "three";
import type { CampusBuilding } from "./schema";

export type BuildingKind =
  | "historic"
  | "glass"
  | "institutional"
  | "concrete"
  | "house"
  | "residence"
  | "ordinary";
type Palette = { wall: string; window: string; roof: string; trim: string };
type BuildingPalette = Palette & { kind: BuildingKind };
export type BuildingStyleData = {
  archetypes: Record<BuildingKind, Palette>;
  buildings: Record<string, BuildingPalette>;
};
const researched = (building: CampusBuilding, styles: BuildingStyleData) =>
  styles.buildings[building.osmId ?? `w${building.id}`];

export function buildingHeight(building: CampusBuilding) {
  const name = (building.name ?? "").toLowerCase();
  // The map's generic four-storey estimates obscure these two documented towers.
  // https://www.uottawa.ca/faculty-social-sciences/about-fss-building
  // https://www.uottawa.ca/notre-universite/administration-services/immeubles/cartes-campus/batiments/pavillon-desmarais
  if (name === "faculty of social sciences") return 48;
  if (name === "desmarais building") return 38.4;
  // The Capital Modern survey documents a one-storey pavilion, not the
  // generic four-storey height carried by its OSM footprint.
  if (name === "academic writing help centre") return 4.3;
  // The photographed three-storey street facade is taller than the DSM's
  // roof-edge sample, which catches its low adjoining roof.
  if (name === "bernard syron student centre") return 9.6;
  return Math.max(3, building.heightMeters);
}

export function buildingKind(building: CampusBuilding, styles: BuildingStyleData): BuildingKind {
  const observed = researched(building, styles);
  if (observed) return observed.kind;
  const name = (building.name ?? "").toLowerCase();
  const mappedType = (building.buildingType ?? "").toLowerCase();
  if (
    name.includes("tabaret") ||
    name.includes("academic hall") ||
    name.includes("hagen hall") ||
    name.includes("simard hall") ||
    name.includes("sacré-coeur")
  )
    return "historic";
  if (
    name.includes("residence") ||
    name.includes("apartments") ||
    name.includes("student housing")
  )
    return "residence";
  if (
    name.includes("site") ||
    name.includes("desmarais") ||
    name.includes("social sciences") ||
    name.includes("crossroads") ||
    name.includes("stem complex") ||
    name.includes("advanced research") ||
    name.includes("minto sports")
  )
    return "glass";
  if (
    name.includes("hall") ||
    name.includes("university centre") ||
    name.includes("pavillon") ||
    name.includes("faculty") ||
    name.includes("building") ||
    name.includes("complex")
  )
    return "institutional";
  // An unnamed footprint still has useful OSM building semantics. Keep the
  // photographed/name-based campus overrides above these broad fallbacks.
  if (["house", "terrace", "detached", "semidetached_house", "bungalow", "cabin"].includes(mappedType))
    return "house";
  if (["apartments", "residential", "residence", "dormitory"].includes(mappedType))
    return "residence";
  if (["university", "college", "school", "hospital", "public", "civic"].includes(mappedType))
    return "institutional";
  return "ordinary";
}

export function trimColor(kind: BuildingKind, styles: BuildingStyleData) {
  return styles.archetypes[kind].trim;
}

function facadeTexture(wall: string, window: string, trim: string, kind: BuildingKind) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const c = canvas.getContext("2d");
  if (!c) throw new Error("Could not paint a building facade");
  const lightCanvas = document.createElement("canvas");
  lightCanvas.width = lightCanvas.height = 128;
  const light = lightCanvas.getContext("2d");
  if (!light) throw new Error("Could not paint a building window mask");
  light.fillStyle = "#000";
  light.fillRect(0, 0, 128, 128);
  c.fillStyle = wall;
  c.fillRect(0, 0, 128, 128);
  // Small-scale material rhythm belongs in the texture, not thousands of
  // separate meshes. It is a style-family treatment, not a surveyed facade.
  if (kind === "historic" || kind === "institutional" || kind === "residence" || kind === "house") {
    const course = kind === "historic" ? 9 : kind === "residence" || kind === "house" ? 7 : 13;
    c.fillStyle = kind === "residence" || kind === "house" ? "rgba(57,45,42,.19)" : "rgba(63,61,53,.13)";
    for (let y = course; y < 128; y += course) c.fillRect(0, y, 128, 1);
    for (let row = 0, y = 0; y < 128; row++, y += course)
      for (let x = (row % 2) * course * 1.5; x < 128; x += course * 3)
        c.fillRect(x, y + 1, 1, course - 2);
  }
  if (kind === "concrete") {
    // Broad precast panels, rather than brick courses, suit the photographed
    // Morisset, Montpetit and Vanier facades.
    c.fillStyle = "rgba(55,62,63,.15)";
    for (const x of [0, 42, 85, 127]) c.fillRect(x, 0, 1, 128);
    for (const y of [0, 43, 85, 127]) c.fillRect(0, y, 128, 1);
  }
  const floors = kind === "historic" || kind === "house" ? 2 : 3;
  const columns = kind === "glass" ? 4 : kind === "house" ? 2 : 3;
  const cellW = 128 / columns,
    cellH = 128 / floors;
  for (let row = 0; row < floors; row++)
    for (let col = 0; col < columns; col++) {
      const x = col * cellW,
        y = row * cellH;
      c.fillStyle = trim;
      c.fillRect(x, y, cellW, Math.max(2, cellH * (kind === "historic" ? 0.075 : 0.045)));
      const marginX =
        kind === "glass" ? 3 : kind === "historic" ? cellW * 0.3 : kind === "house" ? cellW * 0.28 : cellW * 0.18;
      const marginY = kind === "historic" || kind === "house" ? 12 : 5;
      const wx = x + marginX,
        wy = y + marginY,
        ww = cellW - 2 * marginX,
        wh = cellH - marginY - (kind === "historic" || kind === "house" ? 14 : 7);
      c.fillStyle = "rgba(24,31,36,.34)";
      c.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
      c.fillStyle = trim;
      c.fillRect(wx - 1, wy - 1, ww + 2, wh + 2);
      c.fillStyle = window;
      c.fillRect(wx, wy, ww, wh);
      light.fillStyle = "#fff";
      light.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);
      light.fillStyle = "#000";
      light.fillRect(x + cellW / 2 - 1, wy, 2, wh);
      c.fillStyle = "rgba(216,231,226,.27)";
      c.fillRect(wx + 2, wy + 2, Math.max(2, cellW * 0.13), wh - 5);
      c.fillStyle = "rgba(22,31,39,.32)";
      c.fillRect(x + cellW / 2 - 1, wy, 2, wh);
      if (kind !== "glass") {
        c.fillStyle = trim;
        c.fillRect(wx - 3, wy + wh + 1, ww + 6, kind === "historic" || kind === "house" ? 3 : 2);
        if (kind === "historic" || kind === "house") c.fillRect(wx - 3, wy - 4, ww + 6, 2);
      } else {
        c.fillStyle = "rgba(210,225,224,.42)";
        c.fillRect(wx + ww * 0.34, wy + 1, 1, wh - 2);
        c.fillRect(wx + ww * 0.68, wy + 1, 1, wh - 2);
      }
    }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(
    kind === "historic" ? 0.10 : kind === "house" ? 0.16 : 0.13,
    kind === "historic" ? 0.16 : kind === "house" ? 0.17 : 0.12,
  );
  texture.anisotropy = 4;
  const windowMask = new THREE.CanvasTexture(lightCanvas);
  windowMask.wrapS = windowMask.wrapT = THREE.RepeatWrapping;
  windowMask.minFilter = THREE.LinearMipmapLinearFilter;
  windowMask.anisotropy = 4;
  return { texture, windowMask, cells: new THREE.Vector2(columns, floors) };
}

export function createBuildingStyles(styleData: BuildingStyleData) {
  const PALETTE = styleData.archetypes;
  const RESEARCHED = styleData.buildings;
  const styles = new Map<
    BuildingKind,
    [THREE.MeshStandardMaterial, THREE.MeshStandardMaterial]
  >();
  const custom = new Map<
    string,
    [THREE.MeshStandardMaterial, THREE.MeshStandardMaterial]
  >();
  const wallMaterial = (palette: Palette, kind: BuildingKind) => {
    const facade = facadeTexture(palette.wall, palette.window, palette.trim, kind);
    const material = new THREE.MeshStandardMaterial({
      map: facade.texture,
      roughness: 0.9,
    });
    material.userData.windowMask = facade.windowMask;
    material.userData.windowCells = facade.cells;
    return material;
  };
  for (const kind of Object.keys(PALETTE) as BuildingKind[]) {
    const p = PALETTE[kind];
    styles.set(kind, [
      new THREE.MeshStandardMaterial({ color: p.roof, roughness: 1 }),
      wallMaterial(p, kind),
    ]);
  }
  for (const [osmId, observed] of Object.entries(RESEARCHED)) {
    custom.set(osmId, [
      new THREE.MeshStandardMaterial({ color: observed.roof, roughness: 1 }),
      wallMaterial(observed, observed.kind),
    ]);
  }
  return (building: CampusBuilding) =>
    custom.get(building.osmId ?? `w${building.id}`) ??
    styles.get(buildingKind(building, styleData))!;
}
