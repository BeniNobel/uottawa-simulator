import * as THREE from "three";
import { createApp, styleMat, U } from "./engine/kit.js";
import { bakeNightLights } from "./engine/sky.js";
import { buildWorld } from "./world/buildWorld.ts";
import { loadWorld } from "./world/loadWorld.ts";
import { addNature } from "./world/nature.js";
import { addLandmarks } from "./world/landmarks.ts";
import { addTransit } from "./world/transit.ts";
import { addRoadBridges } from "./world/roadBridges.ts";
import { addProps } from "./world/props.js";
import { addOutdoorDetails } from "./world/outdoorDetails.ts";
import { addHandModelledAreas } from "./world/handModelledAreas.ts";
import { createWarmup } from "./world/warmup.js";
import { createCampusProjection } from "./world/coordinates.ts";
import { walkSurfaceAt } from "./world/walkSurfaces.ts";
import { createSolidIndex } from "./world/solidIndex.ts";
import { createFarDetailLod } from "./world/places/lod.ts";
import { CAMPUS_DATA } from "./data/campus.ts";
import { FOUNTAIN_COURSE } from "./data/fountains.ts";
import { character } from "./character.ts";
import { startMultiplayer } from "./multiplayer.ts";
import { tagGame } from "./tag.js";
import "./fonts.css";
import "./hud.css";

const { data, measurements, terrain, styles } = await loadWorld();
const projection = createCampusProjection(CAMPUS_DATA.origin);
terrain.gradeBuildings(
  data.buildings,
  data.paths,
  measurements,
  CAMPUS_DATA.origin,
);
const uncutRailGroundAt = terrain.gradeTransitUnderpass(
  data.paths,
  CAMPUS_DATA.origin,
);
terrain.gradeLeesRailTrench(
  data.paths,
  data.railways ?? [],
  CAMPUS_DATA.origin,
);
const leesStation = data.stations?.find((station) => station.name === "Lees");
const leesX = leesStation
  ? projection.toWorld(leesStation.coordinates).x
  : Infinity;
const railGroundAt = (x, z) =>
  x > leesX - 140 ? terrain.heightAt(x, z) : uncutRailGroundAt(x, z);
const nw = projection.toWorld([data.bounds.west, data.bounds.north]);
const se = projection.toWorld([data.bounds.east, data.bounds.south]);
const bound = Math.ceil(
  Math.max(
    Math.hypot(nw.x, nw.z),
    Math.hypot(nw.x, se.z),
    Math.hypot(se.x, nw.z),
    Math.hypot(se.x, se.z),
  ) + 60,
);
const start = projection.toWorld(CAMPUS_DATA.anchors[0].coordinates);
let landmarks;
let nature;
let props;
let outdoorDetails;
let handModelledAreas;
let transit;
let roadBridges;

createApp({
  floor: "none",
  shade: 0.58,
  shadeModel: 1,
  grain: 0.02,
  bloom: 1,
  glowKnee: [0.35, 1.1, 0.04],
  bloomLite: true,
  diffusion: 0.24,
  vignette: 0.18,
  exposure: 1.07,
  grade: { lift: [0.002, 0.007, 0.02], gain: [0.02, 0.008, 0], sat: 1.05 },
  fogNear: 200,
  fogFar: 4000,
  fogPow: 1.5,
  rig: 0,
  zoom: 1,
  pauseMenu: true,
  bounds: bound,
  start: { x: start.x + 80, z: start.z - 20, yaw: Math.PI / 2 },
  walkSpeed: 4.8,
  sprintSpeed: 9.5,
  funWalk: 4.8,
  funSprint: 12,
  avatar: "student",
  wind: [0.8, 0.5],
  sun: { dir: [-0.5, 0.55, -0.5], extent: 180, size: 4096 },
  tod: { hour: 15.5 },
  palette: {
    skyTop: "#3b78cc",
    skyMid: "#8db6e4",
    horizon: "#efe0c9",
    floor: "#ffffff",
    shade: "#7f86bd",
    sun: "#fff0d6",
  },
  build({ scene, renderer }) {
    const campus = buildWorld(
      scene,
      data,
      CAMPUS_DATA.origin,
      terrain,
      measurements,
      styles,
    );
    transit = addTransit(
      scene,
      { ...data, buildings: campus.buildings },
      CAMPUS_DATA.origin,
      terrain.heightAt,
      railGroundAt,
    );
    roadBridges = addRoadBridges(
      scene,
      data,
      CAMPUS_DATA.origin,
      terrain.heightAt,
      uncutRailGroundAt,
    );
    nature = addNature(scene, data, CAMPUS_DATA.origin, renderer, terrain);
    campus.setTreeColliders(nature.trunks);
    props = addProps(
      scene,
      data,
      CAMPUS_DATA.origin,
      campus.isBlocked,
      terrain.heightAt,
    );
    outdoorDetails = addOutdoorDetails(
      scene,
      { ...data, buildings: campus.buildings },
      CAMPUS_DATA.origin,
      terrain.heightAt,
    );
    landmarks = addLandmarks(
      scene,
      campus.buildings,
      CAMPUS_DATA.origin,
      styles,
    );
    handModelledAreas = addHandModelledAreas(
      scene,
      campus.buildings,
      CAMPUS_DATA.origin,
      terrain.heightAt,
      campus.isBlocked,
      measurements,
      data.entrances ?? [],
    );
    const nightLights = [
      ...props.lights,
      ...outdoorDetails.lights,
      ...handModelledAreas.lights,
      ...transit.lights,
    ];
    for (const anchor of CAMPUS_DATA.anchors) {
      const p = projection.toWorld(anchor.coordinates);
      nightLights.push([p.x, terrain.heightAt(p.x, p.z), p.z, 27, 18, 0.35]);
    }
    for (const fountain of FOUNTAIN_COURSE) {
      const p = projection.toWorld(fountain.coordinates);
      nightLights.push([p.x, terrain.heightAt(p.x, p.z), p.z, 14, 6, 0.35]);
    }
    bakeNightLights(U, nightLights);
    const materials = new Map();
    const paint = (original) => {
      if (!original.isMeshStandardMaterial || original.transparent)
        return original;
      if (materials.has(original)) return materials.get(original);
      const next = styleMat(original.color, original.color, 0, 1, {
        side: original.side,
        map: original.map,
      });
      if (original.map) {
        next.uniforms.uBuildingUv = { value: original.map.repeat.clone() };
        next.fragmentShader = next.fragmentShader.replace(
          "vec3 col = mix(uBottom, uTop, t);",
          "vec3 col = mix(uBottom, uTop, t) * texture2D(uMap, vUv * uBuildingUv).rgb;",
        );
        next.fragmentShader = next.fragmentShader.replace(
          "uniform sampler2D uMap;",
          "uniform vec2 uBuildingUv; uniform sampler2D uMap;",
        );
        if (original.userData.windowMask) {
          next.uniforms.uWindowMask = { value: original.userData.windowMask };
          next.uniforms.uWindowCells = { value: original.userData.windowCells };
          next.fragmentShader = next.fragmentShader.replace(
            "uniform vec2 uBuildingUv; uniform sampler2D uMap;",
            "uniform vec2 uBuildingUv, uWindowCells; uniform sampler2D uMap, uWindowMask;",
          );
          next.fragmentShader = next.fragmentShader.replace(
            "gl_FragColor = vec4(applyFogE(col, uNightGlow * uNight * (0.35 + 0.65 * t), vWorld), 1.0);",
            `vec2 windowUv = vUv * uBuildingUv;
  vec2 room = floor(windowUv * uWindowCells);
  float seed = fract(sin(dot(room, vec2(127.1, 311.7))) * 43758.5453);
  float tint = fract(seed * 37.17);
  float switchedOn = 1.0 - step(uNight * 0.48, seed);
  vec3 lamp = mix(vec3(1.35, 0.78, 0.38), vec3(1.08, 0.94, 0.72), tint);
  lamp = mix(lamp, vec3(0.65, 0.81, 1.12), step(0.96, tint));
  vec3 windows = lamp * texture2D(uWindowMask, windowUv).r * switchedOn
    * smoothstep(0.08, 0.42, uNight) * 1.35;
  gl_FragColor = vec4(applyFogE(col, windows + uNightGlow * uNight * (0.35 + 0.65 * t), vWorld), 1.0);`,
          );
        }
      }
      materials.set(original, next);
      return next;
    };
    scene.traverse((object) => {
      if (!object.isMesh || !object.material) return;
      object.material = Array.isArray(object.material)
        ? object.material.map(paint)
        : paint(object.material);
    });
    const warmDraws = createWarmup(scene, renderer, U.uShadowMap);
    const walkSurfaces = [
      ...outdoorDetails.platforms,
      ...handModelledAreas.platforms,
      ...transit.platforms,
      ...roadBridges.platforms,
    ];
    const structuralSolids = [
      ...campus.solids,
      ...landmarks.solids,
      ...handModelledAreas.solids,
      ...transit.solids,
      ...roadBridges.solids,
    ];
    const solidIndex = createSolidIndex(structuralSolids);
    const farDetailLod = createFarDetailLod([
      ...landmarks.detailMeshes,
      ...handModelledAreas.detailMeshes,
    ]);
    const world = {
      colliders: [],
      // The kit's simple platform list ignores height. Use the height-aware
      // query below for stairs and the elevated SITE connector instead.
      platforms: [],
      billboards: [],
      pools: [],
      shadows: [],
      noCast: nature.noCast,
      canopyScene: nature.canopyScene,
      solids: structuralSolids,
      treeTops(x, z, range) {
        return nature.treeTops.filter(
          (p) => Math.hypot(p[0] - x, p[2] - z) <= range,
        );
      },
      height(x, z, y) {
        const ground = solidIndex.ready
          ? terrain.heightAt(x, z)
          : campus.heightAt(x, z, y);
        return Math.max(
          ground,
          walkSurfaceAt(walkSurfaces, x, z, y, ground),
          solidIndex.surfaceAt(x, z, y ?? ground),
        );
      },
      collide(position, radius) {
        const ground = solidIndex.ready
          ? campus.collideEnvironment(position, radius)
          : campus.collide(position, radius);
        const structure = solidIndex.collide(position, radius);
        const bridge = roadBridges.collide(position, radius);
        const rail = transit.collide(position, radius);
        const columns = landmarks.collide(position, radius);
        const stairs = outdoorDetails.collide(position, radius);
        const rooftop = handModelledAreas.collide(position, radius);
        const furniture = props.collide(position, radius);
        const x =
          ground.x +
          structure.x +
          bridge.x +
          rail.x +
          columns.x +
          stairs.x +
          rooftop.x +
          furniture.x;
        const z =
          ground.z +
          structure.z +
          bridge.z +
          rail.z +
          columns.z +
          stairs.z +
          rooftop.z +
          furniture.z;
        const length = Math.hypot(x, z);
        return length > 0
          ? { x: x / length, z: z / length, n: 1 }
          : { x: 0, z: 0, n: 0 };
      },
      ceiling(x, z, minY, maxY) {
        const road = roadBridges.ceiling(x, z, minY, maxY);
        const rail = transit.ceiling(x, z, minY, maxY);
        const building = solidIndex.ready
          ? solidIndex.ceilingAt(x, z, minY, maxY)
          : campus.ceiling(x, z, minY, maxY);
        const modelled = handModelledAreas.ceiling(x, z, minY, maxY);
        const entrance = outdoorDetails.ceiling(x, z, minY, maxY);
        const overhead = [road, rail, building, modelled, entrance].filter(
          (height) => height !== null,
        );
        return overhead.length ? Math.min(...overhead) : null;
      },
      cameraRay(ray) {
        return solidIndex.ready && Number.isFinite(ray.far)
          ? (solidIndex.raycast(ray.ray.origin, ray.ray.direction, ray.far)
              ?.d ?? Infinity)
          : (ray.intersectObjects(this.solids, false)[0]?.distance ?? Infinity);
      },
      relight() {
        nature?.relight();
      },
      setDetail(k) {
        nature?.setDetail(k);
        props?.setDetail(k);
        outdoorDetails?.setDetail(k);
        farDetailLod.setDetail(k);
      },
      beforeRender(camera, position) {
        nature?.cull(camera, position, this.sunCentre);
        farDetailLod.update(camera);
      },
      shadowPass(on) {
        nature?.shadowPass(on);
        props?.shadowPass(on, this.sunCentre);
      },
      raycast(origin, direction, range = 100) {
        return solidIndex.raycast(origin, direction, range);
      },
      update(dt) {
        landmarks?.update(window.triton.camera);
        nature?.update(window.triton.player.pos, dt, window.triton.player);
        props?.update(window.triton.player.pos);
        outdoorDetails?.update(window.triton.player.pos);
        warmDraws();
      },
    };
    window.uottawa = {
      data,
      anchors: CAMPUS_DATA.anchors,
      origin: CAMPUS_DATA.origin,
      projection,
      heightAt: world.height.bind(world),
      isBlocked: campus.isBlocked,
      collide: world.collide.bind(world),
      go(lon, lat) {
        const p = projection.toWorld([lon, lat]);
        window.triton.player.pos.set(p.x, campus.heightAt(p.x, p.z), p.z);
      },
    };
    return world;
  },
});

const triton = window.triton;
triton.renderer.domElement.id = "world";
window.uottawa.pos = triton.player.pos;
window.uottawa.scene = triton.scene;
triton.player.avatar.setLook(character.look);
let multiplayerOn = true;
try {
  multiplayerOn = localStorage.getItem("uottawa.multiplayer") !== "0";
} catch {}
let onlineStatus = multiplayerOn ? "Connecting…" : "Offline";
triton.settings.section("online", "Online", [
  {
    type: "toggle",
    label: "Show other players",
    get: () => multiplayerOn,
    set: (on) => {
      multiplayerOn = on;
      try {
        localStorage.setItem("uottawa.multiplayer", on ? "1" : "0");
      } catch {}
      onlineStatus = on ? "Connecting…" : "Offline";
      window.dispatchEvent(
        new CustomEvent("uottawa:online-toggle", { detail: { enabled: on } }),
      );
      triton.settings.refresh();
    },
  },
  { type: "note", get: () => onlineStatus },
]);
import("./uottawa-ui.js").then((m) => m.ui(window.uottawa, triton));
import("./uottawa-map.js").then((m) => m.minimap(window.uottawa, triton));
import("./uottawa-areas.js").then((m) => m.areas(window.uottawa, triton));
import("./uottawa-hop.js").then((m) => m.fountainHop(window.uottawa, triton));

let onlineCount = 0;
triton.net = {
  count: onlineCount,
  chat: () => document.querySelector(".emoji-chat__toggle")?.click(),
};
window.addEventListener("uottawa:online", (event) => {
  onlineCount = event.detail?.count ?? 0;
  triton.net.count = onlineCount;
  const state = event.detail?.state;
  onlineStatus =
    state === "online"
      ? onlineCount > 1
        ? `${onlineCount} people on campus`
        : "Just you on campus right now"
      : state === "connecting"
        ? "Connecting…"
        : state === "reconnecting"
          ? "Reconnecting…"
          : state === "full"
            ? "Campus is full, trying again soon"
            : "Offline";
  triton.settings.refresh();
});
startMultiplayer(triton.scene, () => triton.player.pos).then((connection) => {
  triton.net = connection;
  triton.net.count = onlineCount;
  triton.net.chat = () =>
    document.querySelector(".emoji-chat__toggle")?.click();
  triton.onFrame((dt) => connection.update(dt));
  tagGame(connection, triton);
});
