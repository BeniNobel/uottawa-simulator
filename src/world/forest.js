// Batch and cull campus trees while keeping their mapped trunk positions.
import * as THREE from "three";
import { U } from "../engine/kit.js";
import { bakeImpostors, impostorMat, blobMaterial } from "./treeImpostors.js";
import { blobSectors } from "./blobSectors.js";

const V3 = THREE.Vector3;
const SUN_EXTENT = 180;
const LOD = { full: 220, imp: 650, far: 1500, bush: 130 };
const PALM_K = 1.4,
  BAND = 0.8,
  IMP_BAND = 0.88;
const MAX_INST = 2500,
  MAX_IMP = 40000,
  MAX_FAR = 18000,
  MAX_BUSH = 6000;

export function createForest(scene, protos, noCast, renderer) {
  const atlas = bakeImpostors(renderer, protos);
  const prelit = new Set(
    [...atlas.info.values()].filter((inf) => !inf.gbuf).map((inf) => inf.row),
  );
  atlas.rebake = (row = null) => {
    if (row === null ? prelit.size : prelit.has(row))
      bakeImpostors(renderer, protos, atlas, row);
  }; // time of day: only the rows baked lit (the palm)
  const quad = new THREE.PlaneGeometry(2, 1).translate(0, 0.5, 0);
  const canopy = new THREE.Scene();
  canopy.userData.version = 0;
  canopy.matrixAutoUpdate = false; // komorebi: the crowns' blobs, drawn only into the canopy map (kit.js renderShadows)
  const sets = protos.map(
    ({ group, leaves, always, bush, size, leaf, tall }, k) => {
      const cap = bush ? MAX_BUSH : MAX_INST;
      const parts = group.children.map((m) => {
        const im = new THREE.InstancedMesh(m.geometry, m.material, cap);
        im.frustumCulled = false;
        im.count = 0;
        im.isLeaves = m === leaves;
        (m.userData.canopy ? canopy : scene).add(im);
        im.layers.mask = m.layers.mask;
        im.caster = !!m.userData.shadowOnly; // shadow-only casters (trees.js) stay on layer 1
        if (im.isLeaves) im.renderOrder = 2; // alpha-tested cards after all plain opaques (cheaper on tile GPUs)
        if (im.isLeaves || bush || m.userData.noCast) noCast.push(im);
        return im;
      });
      const imp = atlas.info.get(k) ?? null; // its row in the impostor atlas
      const lc = new THREE.Color(leaf?.[1] ?? "#4f7a3c"),
        code =
          Math.round(lc.r * 255) * 65536 +
          Math.round(lc.g * 255) * 256 +
          Math.round(lc.b * 255); // far blob colour
      // drawn: what the camera sees, filled by view (cull). casters: the shadow-only parts, filled by place (castAround).
      const drawn = parts.filter((im) => !im.caster),
        casters = parts.filter((im) => im.caster);
      return {
        items: [],
        always,
        bush,
        parts,
        drawn,
        casters,
        imp,
        size,
        code,
        tall,
        cast: drawn.some((im) => !noCast.includes(im)),
        shown: new Int32Array(cap).fill(-1),
        near: [],
      };
    },
  );
  // Canopy blobs with smooth sphere normals: rounder (80 faces) out to MID_R, 20 faces beyond, where they are a
  // few pixels across. Both share one material, so the near/far switch is invisible.
  const blobMat = blobMaterial();
  const blobMesh = (detail) => {
    const g = new THREE.IcosahedronGeometry(1, detail),
      bp = g.attributes.position,
      bn = g.attributes.normal;
    for (let i = 0; i < bp.count; i++) {
      const l = Math.hypot(bp.getX(i), bp.getY(i), bp.getZ(i));
      bn.setXYZ(i, bp.getX(i) / l, bp.getY(i) / l, bp.getZ(i) / l);
    }
    const m = new THREE.InstancedMesh(g, blobMat, MAX_FAR);
    m.frustumCulled = false;
    m.count = 0;
    scene.add(m);
    noCast.push(m);
    return m;
  };
  const blobs = [blobMesh(1), blobMesh(0)],
    blobCull = blobSectors(THREE, blobs, MAX_FAR);
  const mtx = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    e = new THREE.Euler(),
    sc = new V3(),
    p = new V3();
  const plant = (k, x, z, sxz, sy, rot, h = 1, crown = 1, groundY = 0) => {
    const y = groundY - 0.2;
    const m = mtx
      .compose(
        p.set(x, y, z),
        q.setFromEuler(e.set(0, rot, 0)),
        sc.set(sxz, sy, sxz),
      )
      .toArray();
    const vr = sets[k].tall ? h * 0.42 : Math.min(crown * 0.85, h * 0.33),
      bm = sets[k].bush
        ? null
        : mtx
            .compose(
              p.set(x, y + h - vr, z),
              q.setFromEuler(e.set(0, rot, 0)),
              sc.set(crown, vr, crown),
            )
            .toArray(); // blob spans the canopy, not the trunk
    if (bm) bm[3] = sets[k].code;
    const S = sets[k],
      H = S.size[0] * sy * 0.5,
      it = { x, z, m, bm, cy: y + H, r: Math.hypot(H, S.size[1] * sxz) + 1 };
    S.items.push(it);
    const key = (Math.floor(x / 100) + 500) * 1000 + Math.floor(z / 100) + 500;
    (S.cells ??= new Map()).has(key)
      ? S.cells.get(key).push(it)
      : S.cells.set(key, [it]);
  };
  // Two cadences: full trees/shrubs re-pick every 25 m (they only touch nearby grid cells). Impostors and blobs
  // span hundreds of metres, so they re-pick every 120 m, and that work is spread over a few frames (one tree
  // set per frame, into back buffers, swapped in together) so no single frame hitches.
  let last = null,
    lastFar = null,
    farJob = null;
  const cellsAround = (s, pos, R, fn) => {
    const ci = Math.floor(pos.x / 100),
      cj = Math.floor(pos.z / 100),
      cr = Math.ceil(R / 100);
    for (let i = ci - cr; i <= ci + cr; i++)
      for (let j = cj - cr; j <= cj + cr; j++)
        for (const it of s.cells?.get((i + 500) * 1000 + j + 500) ?? [])
          fn(it, Math.hypot(it.x - pos.x, it.z - pos.z));
  };
  const fullR = (s) =>
    s.bush ? LOD.bush : s.always ? LOD.full * PALM_K : LOD.full; // palms: tall, so their full detail reaches further
  const impR = (s) => (s.always ? LOD.far : LOD.imp); // palms stay impostors (trunk and crown) all the way out: a canopy blob would be a ball in the air
  const impSets = sets.filter((s) => s.imp);
  const impMesh = new THREE.InstancedMesh(
      quad,
      impostorMat(atlas, protos),
      MAX_IMP,
    ),
    impBack = new Float32Array(MAX_IMP * 16);
  impMesh.frustumCulled = false;
  impMesh.count = 0;
  impMesh.renderOrder = 1;
  scene.add(impMesh);
  noCast.push(impMesh);
  const blobBack = blobs.map(
    (b) => new Float32Array(b.instanceMatrix.array.length),
  );
  const farStep = () => {
    // impostors one set per call, then blobs one set per call, then swap everything in
    const { pos, k } = farJob,
      K = impSets.length;
    if (k < K) {
      const s = impSets[k];
      let ni = farJob.ni ?? 0;
      cellsAround(s, pos, impR(s) + 130, (it, d) => {
        if (d >= fullR(s) * BAND - 130 && d < impR(s) + 130 && ni < MAX_IMP) {
          impBack.set(it.m, 16 * ni);
          impBack[16 * ni++ + 3] = s.imp.row;
        } // overlap band, padded for travel
      });
      farJob.ni = ni;
      farJob.k++;
      return;
    }
    const nb = (farJob.nb ??= [0, 0]);
    if (k < 2 * K) {
      if (!impSets[k - K].always)
        cellsAround(impSets[k - K], pos, LOD.far, (it, d) => {
          if (d >= LOD.imp * IMP_BAND - 130 && d < LOD.far) {
            const t = d < LOD.imp * 1.25 ? 0 : 1;
            if (nb[t] < MAX_FAR) blobBack[t].set(it.bm, 16 * nb[t]++);
          }
        });
      farJob.k++;
      return;
    }
    {
      const n = farJob.ni ?? 0,
        a = impMesh.instanceMatrix;
      a.array.set(impBack.subarray(0, n * 16));
      impMesh.count = n;
      a.clearUpdateRanges?.();
      a.addUpdateRange?.(0, n * 16);
      a.needsUpdate = true;
    }
    for (const s of sets) {
      if (s.imp)
        impMesh.material.uniforms.uBandA.value[s.imp.row].set(
          fullR(s) * BAND,
          fullR(s),
          impR(s) * (s.always ? 0.95 : IMP_BAND),
          impR(s),
        );
      for (const im of s.parts)
        im.material.uniforms.uLodFade.value.set(fullR(s) * BAND, fullR(s), 1); // full trees (and shrubs) dissolve out
    }
    blobs.forEach((b, t) =>
      blobCull.set(
        t,
        blobBack[t],
        nb[t],
        pos,
        t ? LOD.imp * 1.25 : LOD.imp * IMP_BAND - 130,
      ),
    ); // cull() puts the ones in view in the buffer
    blobMat.uniforms.uLodFade.value.set(LOD.imp * IMP_BAND, LOD.imp, -1); // blobs dissolve in as impostors leave
    farJob = null;
  };
  const refresh = (pos, force = false) => {
    if (farJob && !force) farStep();
    if (
      force ||
      !lastFar ||
      Math.hypot(pos.x - lastFar.x, pos.z - lastFar.z) >= 120
    ) {
      lastFar = { x: pos.x, z: pos.z };
      farJob = { pos: { x: pos.x, z: pos.z }, k: 0 };
      if (force) while (farJob) farStep(); // forced (load, quality change): do it all now
    }
    if (!force && last && Math.hypot(pos.x - last.x, pos.z - last.z) < 25)
      return;
    last = { x: pos.x, z: pos.z };
    for (const s of sets) {
      const near = [],
        R = fullR(s) + 25; // padded for the 25 m of travel before the next pick
      cellsAround(s, pos, R, (it, d) => {
        if (d < R) near.push([d, it]);
      });
      near.sort((a, b) => a[0] - b[0]);
      s.near = near.slice(0, s.bush ? MAX_BUSH : MAX_INST).map((e) => e[1]);
      s.shown.fill(-1);
      // Instance buffers sized to this pick, not to the cap: cull() rewrites them whenever the view moves, and three sends the whole
      // buffer each time (2500-6000 slots a part, ~5 MB a frame across the sets: the 0.1-2 s frames of a fast ride were these uploads).
      const slots = Math.max(8, s.near.length);
      for (const im of s.parts)
        if (im.instanceMatrix.count !== slots) {
          im.dispose();
          im.instanceMatrix = new THREE.InstancedBufferAttribute(
            new Float32Array(slots * 16),
            16,
          );
          im.count = 0;
        }
    }
    cullAt = null;
    castAt = null; // re-cull against the camera, and re-pick the casters, next frame
  };
  // Shadow casters (trunks and limbs into the sun's depth map, crowns into the canopy map) are every near tree that can
  // reach the sun's shadow box (pos: its middle, kit.js renderShadows), whichever of them the view is drawing: re-picked
  // after the box has moved 20 m or the light has turned (canopy.userData.version tells kit.js to redraw the canopy map).
  let castAt = null;
  const castAround = (pos) => {
    const L = U.uLightDir.value;
    if (
      castAt &&
      Math.hypot(pos.x - castAt.x, pos.z - castAt.z) < 20 &&
      Math.abs(L.x - castAt.lx) +
        Math.abs(L.y - castAt.ly) +
        Math.abs(L.z - castAt.lz) <
        0.02
    )
      return;
    castAt = { x: pos.x, z: pos.z, lx: L.x, ly: L.y, lz: L.z };
    // The shadow map's box, in the sun camera's axes (kit.js renderShadows), wider by the travel before the next pick.
    const lh = Math.hypot(L.x, L.z),
      ll = L.length() || 1,
      rx = lh ? L.z / lh : 1,
      rz = lh ? -L.x / lh : 0,
      ux = (-rz * L.y) / ll,
      uy = (rz * L.x - rx * L.z) / ll,
      uz = (rx * L.y) / ll;
    for (const s of sets) {
      if (!s.casters.length) continue;
      let n = 0;
      if (U.uShadowOn.value > 0.01 && L.y > 0)
        for (const it of s.near) {
          const dx = it.x - pos.x,
            dz = it.z - pos.z,
            lim = SUN_EXTENT + it.r + 32;
          if (
            Math.abs(dx * rx + dz * rz) > lim ||
            Math.abs(dx * ux + it.cy * uy + dz * uz) > lim
          )
            continue;
          for (const im of s.casters) im.instanceMatrix.array.set(it.m, n * 16);
          n++;
        }
      for (const im of s.casters) {
        im.count = n;
        const a = im.instanceMatrix;
        a.clearUpdateRanges?.();
        a.addUpdateRange?.(0, n * 16);
        a.needsUpdate = true;
      }
    }
    canopy.userData.version++;
  };
  // Every frame, just before drawing: only the near trees inside the view (or, for trees that cast, whose shadow
  // can reach into it) go into the instance buffers, so the camera and shadow passes skip everything behind you.
  const frustum = new THREE.Frustum(),
    pm = new THREE.Matrix4(),
    sph = new THREE.Sphere(),
    shp = new THREE.Sphere();
  let cullAt = null,
    cullX = 0,
    cullZ = 0,
    cullL = 0;
  const cull = (camera, pos, sunAt) => {
    camera.updateMatrixWorld();
    blobCull.update(camera);
    castAround(sunAt ?? pos);
    pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const e = pm.elements,
      L = U.uLightDir.value,
      keyL = L.x + L.y * 3 + L.z * 7;
    if (
      cullAt &&
      cullX === pos.x &&
      cullZ === pos.z &&
      cullL === keyL &&
      e.every((v, i) => Math.abs(v - cullAt[i]) < 1e-5)
    )
      return; // nothing moved
    cullAt = e.slice();
    cullX = pos.x;
    cullZ = pos.z;
    cullL = keyL;
    frustum.setFromProjectionMatrix(pm);
    const lh = Math.hypot(L.x, L.z),
      sx = -L.x / (lh || 1),
      sz = -L.z / (lh || 1);
    const slope = Math.min(4, lh / Math.max(0.05, L.y)),
      shadows = U.uShadowOn.value > 0.01 && L.y > 0; // shadow length per metre of height
    // The shadow map's box, in the sun camera's axes (kit.js renderShadows): trees outside it can't write to it.
    const ll = L.length() || 1,
      rx = lh ? L.z / lh : 1,
      rz = lh ? -L.x / lh : 0,
      ux = (-rz * L.y) / ll,
      uy = (rz * L.x - rx * L.z) / ll,
      uz = (rx * L.y) / ll;
    const inSun = (it) => {
      const dx = it.x - pos.x,
        dz = it.z - pos.z,
        lim = SUN_EXTENT + it.r + 4;
      return (
        Math.abs(dx * rx + dz * rz) < lim &&
        Math.abs(dx * ux + it.cy * uy + dz * uz) < lim
      );
    };
    for (const s of sets) {
      let n = 0,
        dirty = false;
      // Those in the shadow map's box first: the shadow pass draws only that many (shadowPass below).
      for (let pass = s.cast && shadows ? 0 : 1; pass < 2; pass++) {
        if (pass) s.nCast = n;
        for (let i = 0; i < s.near.length; i++) {
          const it = s.near[i];
          if (s.cast && shadows && inSun(it) === (pass === 1)) continue;
          let vis = frustum.intersectsSphere(
            sph.set(p.set(it.x, it.cy, it.z), it.r),
          );
          if (
            !vis &&
            s.cast &&
            shadows &&
            Math.hypot(it.x - pos.x, it.z - pos.z) < 140
          ) {
            // its shadow: a sphere stretched along the light
            const len = Math.min(120, (it.cy + it.r - 0) * slope) * 0.5;
            vis = frustum.intersectsSphere(
              shp.set(
                p.set(it.x + sx * len, it.cy, it.z + sz * len),
                it.r + len,
              ),
            );
          }
          if (!vis) continue;
          if (s.shown[n] !== i) {
            s.shown[n] = i;
            dirty = true;
            for (const im of s.drawn) im.instanceMatrix.array.set(it.m, n * 16);
          }
          n++;
        }
      }
      s.nAll = n;
      if (n !== s.drawn[0].count) dirty = true;
      if (dirty)
        for (const im of s.drawn) {
          im.count = n;
          im.instanceMatrix.needsUpdate = true;
        }
      if (s.cast && (dirty || s.nCast !== s.wasCast)) {
        s.wasCast = s.nCast;
        canopy.userData.version++;
      } // (a set whose drawn parts cast themselves: none today)
    }
  };
  const shadowPass = (on) => {
    for (const s of sets)
      if (s.cast && s.nAll !== undefined)
        for (const im of s.drawn) im.count = on ? s.nCast : s.nAll;
  };
  const leafMats = protos
    .filter((p) => !p.bush)
    .map((p) => p.leaves?.material)
    .filter(Boolean);
  const setDetail = (k) => {
    LOD.full = 220 * (0.55 + 0.45 * k);
    LOD.imp = 650 * (0.6 + 0.4 * k);
    LOD.far = 1500 * (0.55 + 0.45 * k);
    for (const m of leafMats) m.uniforms.uFadeFar.value = LOD.full * 1.06;
    if (last) refresh(last, true);
  };
  return {
    plant,
    refresh,
    cull,
    shadowPass,
    frustum,
    sets,
    leafMats,
    atlas,
    canopy,
    setDetail,
  };
}
