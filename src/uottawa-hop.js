import { createFountainHop } from "./fountainHop.ts";
import { CAMPUS_DATA } from "./data/campus.ts";
import { addJet, addWater, clearWater, createWater } from "./engine/water.js";
import { swimPose } from "./engine/swim.js";

export function fountainHop(ottawa, triton) {
  const hop = createFountainHop({
    parent: document.body,
    scene: triton.scene,
    camera: triton.camera,
    origin: CAMPUS_DATA.origin,
    getPosition: () => ottawa.pos,
    heightAt: ottawa.heightAt,
    getWaterBody: (x, z) => ottawa.water?.at(x, z) ?? null,
    isClimbing: () => triton.player.mv?.mode === "climb",
    isPlaying: () => !triton.title,
    isPaused: () => !!ottawa.map?.isOpen() || !!triton.settings?.isOpen,
    isFun: () => !!triton.settings?.on,
  });
  clearWater();
  for (const f of hop.fountains) {
    addWater({
      shape: "poly",
      x: f.x,
      z: f.z,
      y: f.y + 0.38,
      r: 2.25,
      n: 40,
      depth: 0.25,
      floor: "#b7d0c7",
    });
    addJet({
      p: [f.x, f.y + 1.42, f.z],
      v: [0, 2.2, 0],
      land: f.y + 0.38,
      w: 0.055,
      ring: 0.3,
      foam: 0.4,
    });
  }
  const water = createWater({
    scene: triton.scene,
    noCast: triton.world.noCast,
  });
  ottawa.water = water;
  triton.world.water = water.at;
  ottawa.hop = hop;
  triton.onFrame((dt) => {
    hop.update(dt);
    swimPose(triton.player, water, dt);
    water.update(dt, triton, triton.camera);
  });
}
