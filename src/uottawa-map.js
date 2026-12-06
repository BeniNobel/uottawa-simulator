import { createMinimap } from "./world/minimap.ts";
import "./world/minimap.css";

export function minimap(ottawa, triton) {
  const map = createMinimap({
    parent: document.body,
    worldCanvas: triton.renderer.domElement,
    camera: triton.camera,
    geometry: ottawa.data,
    origin: ottawa.origin,
    getPosition: () => ottawa.pos,
    isBlocked: ottawa.isBlocked,
    teleport(x, z) {
      const bike = triton.player?.bike;
      if (triton.player?.riding && bike) {
        bike.x += x - ottawa.pos.x;
        bike.z += z - ottawa.pos.z;
        bike.v = 0;
      }
      ottawa.pos.set(x, ottawa.heightAt(x, z), z);
      triton.player.vel.set(0, 0, 0);
      triton.player.vy = 0;
    },
  });
  ottawa.map = map;
  triton.minimap = map;
  triton.settings.addRow("display", {
    type: "toggle",
    label: "Minimap north-up",
    get: () => map.northUp,
    set: (value) => {
      map.northUp = value;
    },
  });
  triton.onFrame(() => map.update());
}
