import * as THREE from "three";
import type { CampusGeometry, LonLat } from "./schema";
import type { TerrainMetadata } from "./terrain";
import { createCampusProjection } from "./coordinates";
import { isOpenSubgradePath } from "./routeLevels";

// Paint mapped surfaces onto the terrain itself. Separate lawn and road sheets
// cross the terrain triangles on slopes, leaving the torn patches seen underfoot.
export function createGroundPaint(geometry: CampusGeometry, origin: LonLat, terrain: TerrainMetadata) {
  const size = 4096;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not paint campus ground");
  const projection = createCampusProjection(origin);
  const width = (terrain.width - 1) * terrain.step;
  const depth = (terrain.height - 1) * terrain.step;
  context.setTransform(size / width, 0, 0, size / depth,
    -terrain.x0 * size / width, -terrain.z0 * size / depth);
  context.lineCap = "round";
  context.lineJoin = "round";
  context.fillStyle = "#738b69";
  context.fillRect(terrain.x0, terrain.z0, width, depth);

  context.fillStyle = "#81966d";
  for (const lawn of geometry.lawns) {
    if (lawn.outline.length < 3) continue;
    context.beginPath();
    lawn.outline.forEach((point, index) => {
      const { x, z } = projection.toWorld(point);
      if (index) context.lineTo(x, z);
      else context.moveTo(x, z);
    });
    context.closePath();
    context.fill();
  }

  const stroke = (kind: "road" | "walkway", extra: number, color: string) => {
    context.strokeStyle = color;
    for (const path of geometry.paths) {
      const stationUnderpass = ["w27955871", "w1013581188", "w789366424"]
        .includes(path.osmId ?? "");
      if (path.kind !== kind || path.bridge || path.points.length < 2 ||
        ((path.layer ?? 0) !== 0 && path.tunnelType !== "building_passage" &&
          !stationUnderpass && !isOpenSubgradePath(path.osmId))) continue;
      context.lineWidth = path.widthMeters + extra;
      context.beginPath();
      path.points.forEach((point, index) => {
        const { x, z } = projection.toWorld(point);
        if (index) context.lineTo(x, z);
        else context.moveTo(x, z);
      });
      context.stroke();
    }
  };
  stroke("road", 0.85, "#aaa69d");
  stroke("road", 0, "#777674");
  stroke("walkway", 0.32, "#b5ad9e");
  stroke("walkway", 0, "#c6bfae");

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}
