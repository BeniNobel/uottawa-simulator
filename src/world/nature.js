import * as THREE from "three";
import { styleMat } from "../engine/kit.js";
import { makeTree } from "../engine/trees.js";
import { birds, field, grassLayer } from "../engine/nature.js";
import FOLIAGE from "../engine/foliage-presets.js";
import { createCampusProjection } from "./coordinates.ts";
import { bakeImpostors } from "./treeImpostors.js";
import { createForest } from "./forest.js";

function hash(id) {
  let h = 2166136261;
  for (const c of String(id)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

export function addNature(scene, geometry, origin, renderer, terrain) {
  const projection = createCampusProjection(origin);
  const nw = projection.toWorld([geometry.bounds.west, geometry.bounds.north]);
  const se = projection.toWorld([geometry.bounds.east, geometry.bounds.south]);
  const cx = (nw.x + se.x) / 2,
    cz = (nw.z + se.z) / 2;
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(
      Math.max(3000, se.x - nw.x + 1600),
      Math.max(3000, se.z - nw.z + 1600),
    ),
    styleMat("#84947a", "#84947a", 0, 1),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(cx, -30, cz);
  ground.receiveShadow = true;
  scene.add(ground);

  const size = 1024,
    width = se.x - nw.x,
    depth = se.z - nw.z;
  const lawnCanvas = document.createElement("canvas");
  lawnCanvas.width = lawnCanvas.height = size;
  const ctx = lawnCanvas.getContext("2d");
  ctx.setTransform(
    size / width,
    0,
    0,
    size / depth,
    (-nw.x * size) / width,
    (-nw.z * size) / depth,
  );
  ctx.fillStyle = "#fff";
  for (const lawn of geometry.lawns) {
    if (lawn.outline.length < 3) continue;
    ctx.beginPath();
    lawn.outline.forEach((point, i) => {
      const p = projection.toWorld(point);
      if (i) ctx.lineTo(p.x, p.z);
      else ctx.moveTo(p.x, p.z);
    });
    ctx.closePath();
    ctx.fill();
  }
  ctx.strokeStyle = "#000";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const path of geometry.paths) {
    if (path.points.length < 2) continue;
    ctx.lineWidth = path.widthMeters + 0.5;
    ctx.beginPath();
    path.points.forEach((point, i) => {
      const p = projection.toWorld(point);
      if (i) ctx.lineTo(p.x, p.z);
      else ctx.moveTo(p.x, p.z);
    });
    ctx.stroke();
  }
  const lawnTexture = new THREE.CanvasTexture(lawnCanvas);
  lawnTexture.needsUpdate = true;
  lawnTexture.minFilter = THREE.LinearFilter;
  const mask = {
    uniforms: {
      uLawnMask: { value: lawnTexture },
      uLawnRect: { value: new THREE.Vector4(nw.x, nw.z, 1 / width, 1 / depth) },
    },
    glsl: (name) => `uniform sampler2D uLawnMask; uniform vec4 uLawnRect;
float ${name}(vec2 p){ vec2 uv = (p - uLawnRect.xy) * uLawnRect.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 0.0;
  return texture2D(uLawnMask, vec2(uv.x, 1.0 - uv.y)).r; }`,
  };
  const turf = {
    height: terrain.createHeightField(),
    mask,
    lush: field("1.0"),
  };
  const near = grassLayer(FOLIAGE.grass, turf, "near");
  const far = grassLayer(FOLIAGE.grass, turf, "far");
  scene.add(near, far);
  scene.add(
    birds({
      count: 40,
      center: [cx, cz],
      spread: 500,
      y: [30, 75],
      radius: [20, 70],
    }),
  );

  const species = ["plane", "oakSmall", "cedar"];
  const treeTops = [];
  const trunks = [];
  const noCast = [];
  const prototypes = species.map((name) =>
    makeTree(FOLIAGE.trees[name], hash(name)),
  );
  for (const prototype of prototypes) prototype.group.updateMatrixWorld(true);
  const forest = createForest(scene, prototypes, noCast, renderer);
  const speciesIndex = new Map(species.map((name, index) => [name, index]));
  // OSM tree points occasionally fall in the exported carriageway. Keep the
  // same tree out of both the forest and its trunk collider.
  const roadSegments = geometry.paths.filter((path) => path.kind === "road" &&
    !path.bridge && !path.tunnel && (path.layer ?? 0) === 0).flatMap((path) => {
    const points = path.points.map(projection.toWorld);
    const segments = [];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const dx = b.x - a.x, dz = b.z - a.z;
      const lengthSquared = dx * dx + dz * dz;
      if (lengthSquared < 0.01) continue;
      // Keep trees near curbs and sidewalks; only reject trunks in the
      // central travelled strip where the reported obstruction occurs.
      const radius = Math.min(2, path.widthMeters / 2 - 0.5);
      segments.push({ a, dx, dz, lengthSquared, radius,
        minX: Math.min(a.x, b.x) - radius, maxX: Math.max(a.x, b.x) + radius,
        minZ: Math.min(a.z, b.z) - radius, maxZ: Math.max(a.z, b.z) + radius });
    }
    return segments;
  });
  for (const tree of geometry.trees) {
    const point = projection.toWorld(tree.coordinates);
    if (roadSegments.some((road) => {
      if (point.x < road.minX || point.x > road.maxX ||
        point.z < road.minZ || point.z > road.maxZ) return false;
      const t = Math.max(0, Math.min(1, ((point.x - road.a.x) * road.dx +
        (point.z - road.a.z) * road.dz) / road.lengthSquared));
      return Math.hypot(point.x - road.a.x - t * road.dx,
        point.z - road.a.z - t * road.dz) < road.radius;
    })) continue;
    const h = hash(tree.id);
    const kind = h % 10 < 7 ? "plane" : h % 10 < 9 ? "oakSmall" : "cedar";
    const index = speciesIndex.get(kind);
    const prototype = prototypes[index];
    const scale = 0.72 + (((h >>> 8) % 1000) / 1000) * 0.52;
    const yaw = (((h >>> 18) % 360) * Math.PI) / 180;
    const height = prototype.size[0] * scale;
    const crown = prototype.size[1] * scale;
    const y = terrain.heightAt(point.x, point.z);
    forest.plant(index, point.x, point.z, scale, scale, yaw, height, crown, y);
    treeTops.push([point.x, y + FOLIAGE.trees[kind].height * scale, point.z]);
    trunks.push({
      x: point.x,
      z: point.z,
      radius: Math.min(1.2, Math.max(0.15, prototype.trunkR * scale)),
      top: y + height * 0.45,
    });
  }

  function update(position, dt, player) {
    near.userData.follow(position);
    far.userData.follow(position, null, position);
    const feet = [];
    const planted = player?.avatar?.legs?.feet;
    if (
      !player?.riding &&
      planted?.[0]?.w &&
      planted?.[1]?.w &&
      Math.hypot(planted[0].w.x - position.x, planted[0].w.z - position.z) < 1.5
    ) {
      feet.push([
        (planted[0].w.x + planted[1].w.x) / 2,
        (planted[0].w.z + planted[1].w.z) / 2,
      ]);
      feet.push(
        [planted[0].w.x, planted[0].w.z],
        [planted[1].w.x, planted[1].w.z],
      );
    } else if (!player?.riding) feet.push([position.x, position.z]);
    const bike = player?.bike;
    if (bike && bike.pop > 0.5) {
      const fx = Math.sin(bike.yaw) * 0.53,
        fz = Math.cos(bike.yaw) * 0.53;
      feet.push([bike.x + fx, bike.z + fz], [bike.x - fx, bike.z - fz]);
    }
    near.userData.tread(dt, feet);
    forest.refresh(position);
  }
  function setDetail(k) {
    forest.setDetail(k);
    near.userData.density(k < 0.5 ? 0.45 : 0.4 + 0.6 * k);
    far.userData.density(k < 0.5 ? 0.25 : 0.2 + 0.8 * k);
  }
  function relight() {
    for (const [, info] of forest.atlas.info)
      if (!info.gbuf) {
        setTimeout(
          () => bakeImpostors(renderer, prototypes, forest.atlas, info.row),
          info.row * 20,
        );
      }
  }
  function cull(camera, position, sunAt) {
    forest.cull(camera, position, sunAt);
  }
  function shadowPass(on) {
    forest.shadowPass(on);
  }
  setDetail(1);
  return {
    update,
    setDetail,
    relight,
    cull,
    shadowPass,
    treeTops,
    trunks,
    canopyScene: forest.canopy,
    noCast,
    atlas: forest.atlas,
  };
}
