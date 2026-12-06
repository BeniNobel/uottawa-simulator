// Parametric trees for the uOttawa map, tuned by hand in treelab.html (presets: foliage-presets.js).
//   branchTree: a real branching skeleton (one continuous tapered tube per branch, parallel-transport frames,
//     gnarl / rise / droop bending each segment) with leaf-cluster cards in clumps along the outer twigs, so the
//     crown is layered rounded masses with branches showing through instead of one leaf ball on a pole. Crowns,
//     bark, impostors and the far canopy share one light model (FOLIAGE_GLSL below).
//   palmTree: the Canary Island date palm of Palm Drive.
// Both return { group, leaves, trunkR, size: [height, crown radius] }; group.children = [wood, fill?, leaves?],
// the shape forest() instances and bakes impostors from.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  styleMat,
  segGeo,
  at,
  rng,
  U,
  FOG,
  SHADOW,
  CAMFADE,
  TOON,
} from "./kit.js";

// ---------------------------------------------------------------- broadleaf shading (crowns, impostors, far canopy)
// One light model for every tier, so a tree keeps its colours from the full mesh to the impostor to the far blob:
//   treeTint: each tree its own hue, value and saturation (broad ranges: groves get depth),
//   treeLod: the LOD crossfade. Each tree hands over inside its own narrow slice of the band, with complementary
//     interleaved-gradient noise on the two tiers (no holes, no Bayer screen-door),
//   foliageDab: albedo -> three mixes as a painter lays them (cool dark shade, half-tone, light: the species' leaf
//     colours), stepped, each dab (jit) falling into one a little differently from its neighbours; darker toward the
//     crown's heart (ao) and under the canopy overhead (sh); a few warmer, lighter dabs where the sun lands squarely;
//     and where the foliage is thin (thin: the crown's edge leaves) light comes through it against the sun, a
//     brighter, yellower rim. foliageLight is the same without the per-dab terms (impostors, far canopy).
// Hosts include CAMFADE, SHADOW and TOON first and declare uLightDir and uSunTint.
export const FOLIAGE_GLSL = /* glsl */ `
float fHash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float fIgn(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 treeTint(vec3 c, vec2 o){
  float h = fHash(o), h2 = fract(h * 7.31), h3 = fract(h * 23.71);
  c *= mix(vec3(1.07, 1.0, 0.86), vec3(0.88, 0.98, 1.10), h) * mix(0.8, 1.12, h2); // cool blue-greens to a few warmer ones: never yellow
  return mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, mix(0.78, 1.06, h3));
}
void treeLod(vec3 o, vec3 band){ // band: x..y metres from the character, z = +1 dissolve out beyond it, -1 dissolve in
  if (band.z == 0.0) return;
  float w = (band.y - band.x) * 0.3, a = band.x + (band.y - band.x - w) * fHash(o.xz + 3.7);
  float k = smoothstep(a, a + w, distance(o.xz, uFocus.xz)), b = fIgn(gl_FragCoord.xy);
  if (band.z > 0.0 ? b < k : b >= k) discard;
}
vec3 foliageDab(vec3 alb, vec3 kS, vec3 kL, vec3 n, float sh, float ao, vec3 V, float jit, float thin){
  const vec3 Y = vec3(0.2126, 0.7152, 0.0722);
  float w = (dot(n, uLightDir) * 0.5 + 0.5) * mix(0.5, 1.0, sh) * mix(0.55, 1.0, ao) + jit * 0.14;
  vec3 sun = mix(vec3(dot(uSunTint, Y)), uSunTint, 0.55) * 1.1; // leaves take the sun's colour only part-way: gold, never orange
  alb *= 0.67; // the leaf colours are the mixes as they should read on screen: this takes back what the haze and the cards' lighter leaves add
  vec3 shade = alb * kS * (uFill / vec3(0.40, 0.50, 0.62)) * 0.9, mid = alb * mix(vec3(1.0), sun, 0.5), lit = alb * kL * sun;
  vec3 c = mix(shade, mid, smoothstep(0.31, 0.39, w));
  c = mix(c, lit, smoothstep(0.6, 0.68, w));
  c = mix(c, lit * vec3(1.24, 1.17, 0.9), smoothstep(0.84, 0.9, w + jit * 0.2) * sh); // the sun side's few lighter, warmer dabs
  // Light through thin leaves: only at the crown's outline against the sun (the soft normal across the view), never on
  // the faces turned to the eye. From underneath a crown is its dark leaf masses, with a thin bright rim.
  float back = max(dot(V, uLightDir), 0.0); back *= back; back *= back * back;
  float rim = 1.0 - smoothstep(0.25, 0.6, abs(dot(n, V)));
  float under = max(smoothstep(0.1, 0.7, -n.y), smoothstep(0.3, 0.8, V.y) * (1.0 - rim)); // faces turned down, and whatever is seen from below
  c = mix(c, shade * 0.8, under * 0.85); // undersides sit in the crown's own shade
  return mix(c, lit * vec3(1.7, 1.62, 0.6), back * thin * rim * smoothstep(0.3, 0.9, sh) * min(uShadowOn, 1.0));
}
vec3 foliageLight(vec3 alb, vec3 kS, vec3 kL, vec3 n, float sh, float ao, vec3 V){ return foliageDab(alb, kS, kL, n, sh, ao, V, 0.0, 0.25 * ao); }`;

// Leaf-cluster cards. Each card is a small bough: a lumpy clump of many little leaves over a dark heart, so a crown
// built from a few hundred cards reads as foliage masses with a leafy fringe, not as single giant leaves.
// Red = leaf tone (dark gaps .. light outer leaves), alpha = silhouette. Styles follow the campus trees:
//   'oak' small stiff ovals (coast live oak, most broadleaf trees), 'fine' slim little leaves (olive, shrubs),
//   'euc' long hanging sickles (eucalyptus), 'needle' short sprays along twigs (cedar, redwood, cypress).
const crownTex = new Map(),
  STYLES = ["oak", "fine", "euc", "needle"];
export function crownTexture(style) {
  if (!STYLES.includes(style)) style = "oak";
  if (crownTex.has(style)) return crownTex.get(style);
  const S = 256,
    c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d"),
    rnd = rng(STYLES.indexOf(style) * 97 + 5);
  const lobes = [[S / 2, S / 2, S * 0.2]],
    nl = style === "euc" ? 4 : 6;
  for (let i = 0; i < nl; i++) {
    const a = ((i + rnd() * 0.7) / nl) * Math.PI * 2,
      d = S * (0.12 + 0.07 * rnd()) * (style === "euc" ? 0.7 : 1);
    lobes.push([
      S / 2 + Math.cos(a) * d,
      S / 2 +
        Math.sin(a) * d * (style === "euc" ? 0.6 : 0.92) -
        (style === "euc" ? S * 0.1 : 0),
      S * (0.15 + 0.04 * rnd()),
    ]);
  }
  const heart = { oak: 0.74, fine: 0.62, euc: 0.4, needle: 0.6 }[style];
  const leaves = [],
    N = { oak: 170, fine: 210, euc: 64, needle: 230 }[style];
  for (let i = 0; i < N; i++) {
    const [lx, ly, lr] = lobes[Math.floor(rnd() * lobes.length)],
      a = rnd() * Math.PI * 2,
      e = Math.sqrt(rnd()),
      d = lr * e;
    const px = lx + Math.cos(a) * d,
      py = ly + Math.sin(a) * d,
      out = Math.atan2(py - S / 2, px - S / 2);
    let len, wid, ang;
    if (style === "oak") {
      len = S * (0.066 + 0.034 * rnd());
      wid = len * 0.52;
      ang = out + (rnd() - 0.5) * 1.8;
    } else if (style === "fine") {
      len = S * (0.07 + 0.035 * rnd());
      wid = len * 0.24;
      ang = out + (rnd() - 0.5) * 1.5;
    } else if (style === "euc") {
      len = S * (0.17 + 0.09 * rnd());
      wid = len * 0.15;
      ang = Math.PI / 2 + (rnd() - 0.5) * 1.0;
    } else {
      len = S * (0.05 + 0.03 * rnd());
      wid = len * 0.2;
      ang = out + (rnd() - 0.5) * 1.1;
    }
    leaves.push([
      px,
      py,
      ang,
      len,
      wid,
      112 + 88 * e + 34 * (1 - py / S) + rnd() * 34,
      rnd() - 0.5,
    ]);
  }
  for (const [lx, ly, lr] of lobes)
    for (let j = 0; j < (style === "euc" ? 9 : 16); j++) {
      // the bough's heart: dark leaves, never a disc
      const a = rnd() * Math.PI * 2,
        d = lr * heart * 0.85 * Math.sqrt(rnd()),
        len = S * (style === "euc" ? 0.2 : 0.085 + 0.04 * rnd());
      leaves.push([
        lx + Math.cos(a) * d,
        ly + Math.sin(a) * d,
        style === "euc" ? Math.PI / 2 + (rnd() - 0.5) : rnd() * Math.PI * 2,
        len,
        len * (style === "oak" ? 0.5 : style === "euc" ? 0.16 : 0.3),
        56 + rnd() * 26,
        rnd() - 0.5,
      ]);
    }
  leaves.sort((a, b) => a[5] - b[5]); // darker inner leaves first, the light outer ones over them
  for (const [px, py, ang, len, wid, v, bend] of leaves) {
    x.save();
    x.translate(px, py);
    x.rotate(ang);
    const g = x.createLinearGradient(0, 0, len, 0),
      v0 = Math.max(0, v - 46) | 0,
      v1 = Math.min(255, v + 12) | 0;
    g.addColorStop(0, `rgb(${v0},${v0},${v0})`);
    g.addColorStop(1, `rgb(${v1},${v1},${v1})`);
    x.fillStyle = g;
    x.beginPath();
    x.moveTo(0, 0);
    const k = style === "euc" ? bend * len * 0.5 : 0; // sickle curve
    x.quadraticCurveTo(len * 0.45, -wid + k, len, k * 0.6);
    x.quadraticCurveTo(len * 0.5, wid + k, 0, 0);
    x.fill();
    x.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 4;
  crownTex.set(style, t);
  return t;
}

// Camera-facing leaf cards (geometry: position = card centre, normal = the crown's soft shading normal, aCorner, uv,
// aRand, aAO = 0 at the crown's heart .. 1 on its surface). size = card half-width (m); aspect > 1 makes cards wider
// than tall; spin < 1 keeps them near level (painted light side up). puff: each card bulges like a small cushion.
// leaf = [shade, mid, lit]: mid is the albedo, the other two set the species' shade and lit tints (foliageLight).
// uBake selects the impostor atlas pass: 1 writes unlit albedo; 2 writes the
// normal, whose length stores ambient occlusion.
export function crownMaterial({
  size,
  leaf,
  baseY,
  topY,
  sway = 0,
  aspect = 1,
  spin = 1,
  tex = "oak",
  puff = 0.55,
}) {
  const [s, m, l] = leaf.map((h) => new THREE.Color(h)),
    ratio = (a, b) =>
      new THREE.Vector3(
        a.r / Math.max(b.r, 0.02),
        a.g / Math.max(b.g, 0.02),
        a.b / Math.max(b.b, 0.02),
      );
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      ...U,
      uMap: { value: crownTexture(tex) },
      uLeaf: { value: size },
      uLeafMid: { value: m },
      uKS: { value: ratio(s, m) },
      uKL: { value: ratio(l, m) },
      uBaseY: { value: baseY },
      uTopY: { value: topY },
      uFadeFar: { value: 0 },
      uLodFade: { value: new THREE.Vector3() },
      uTint: { value: 1 },
      uSway: { value: sway },
      uAspect: { value: aspect },
      uSpin: { value: spin },
      uPuff: { value: puff },
      uBake: { value: 0 },
    },
    vertexShader: /* glsl */ `
    uniform float uTime, uLeaf, uSway, uAspect, uSpin, uPuff, uBake; uniform vec3 uFocus; attribute vec2 aCorner; attribute float aRand, aAO;
    varying vec3 vWorld, vN, vOrigin, vBulge; varying vec2 vUv; varying float vRand, vLY, vAO;
    void main(){
      vLY = position.y; vAO = aAO;
      mat4 M = modelMatrix;
      #ifdef USE_INSTANCING
      M = modelMatrix * instanceMatrix;
      #endif
      vec4 wc = M * vec4(position, 1.0);
      float k = uSway * max(wc.y - M[3].y, 0.) * 0.02; // kit.js VS: cards stay on their branches
      wc.x += sin(uTime * 1.4 + M[3].x * 0.3 + wc.y * 0.15) * k; wc.z += cos(uTime * 1.1 + M[3].z * 0.3) * k * 0.7;
      vWorld = wc.xyz; vOrigin = M[3].xyz; vN = normalize(mat3(M) * normal); vUv = uv; vRand = aRand;
      vec4 mv = viewMatrix * wc;
      float a = (aRand - 0.5) * 6.2831 * uSpin + sin(uTime * 1.7 + aRand * 20.0) * 0.06 * min(uSway, 1.0), fade = 1.0;
      if (uBake < 0.5) { // whole cards shrink away near the lens and around the camera-to-character sightline (never a slab in view)
        vec3 ab = uFocus - cameraPosition; float t = dot(wc.xyz - cameraPosition, ab) / max(dot(ab, ab), 1e-4);
        fade = smoothstep(0.9, 2.6, distance(wc.xyz, cameraPosition)); // low boughs stay whole until they are nearly at the lens: dark leaves framing the shot
        if (t > 0.0 && t < 1.0) { float r = mix(4.2, 1.8, t); fade *= smoothstep(r * 0.55, r, distance(wc.xyz, cameraPosition + ab * t)); }
        fade *= max(smoothstep(2.2, 3.4, distance(wc.xz, uFocus.xz)), smoothstep(uFocus.y + 1.6, uFocus.y + 2.8, wc.y)); // head-room pocket
      }
      vec2 c = mat2(cos(a), -sin(a), sin(a), cos(a)) * (aCorner * vec2(sqrt(uAspect), 1.0 / sqrt(uAspect)));
      mv.xy += c * uLeaf * length(M[0].xyz) * fade * (0.8 + 0.4 * fract(aRand * 7.0));
      vBulge = (vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) * c.x + vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]) * c.y) * uPuff;
      gl_Position = projectionMatrix * mv;
    }`,
    fragmentShader: /* glsl */ `${FOG}${SHADOW}${CAMFADE}
    uniform vec3 uLightDir, uShadeColor, uSunTint;
    ${TOON}${FOLIAGE_GLSL}
    uniform sampler2D uMap; uniform vec3 uLeafMid, uKS, uKL; uniform float uBaseY, uTopY, uTint, uBake;
    varying vec3 vWorld, vN, vOrigin, vBulge; varying vec2 vUv; varying float vRand, vLY, vAO;
    void main(){
      vec4 tx = texture2D(uMap, vUv);
      vec3 n = normalize(vN + vBulge);
      float ao = clamp(vAO * (0.5 + 0.62 * tx.r), 0.0, 1.0);
      if (uBake > 1.5) { if (length(vUv - 0.5) > 0.5) discard; gl_FragColor = vec4(0.5 + 0.5 * n * (0.35 + 0.65 * ao), 1.0); return; } // whole discs: the normal map is dilated past the leaf edges
      float dist = distance(vWorld, cameraPosition);
      if (tx.a < (uBake > 0.5 ? 0.5 : mix(0.5, 0.3, smoothstep(30.0, 150.0, dist)))) discard; // far cards keep their coverage as the mips blur the leaves
      vec3 alb = uLeafMid * (0.8 + 0.3 * tx.r) * mix(0.84, 1.0, ao) * mix(0.92, 1.06, clamp((vLY - uBaseY) / (uTopY - uBaseY), 0., 1.));
      alb *= mix(vec3(1.07, 1.02, 0.86), vec3(0.93, 1.0, 1.08), fract(vRand * 13.7)); // bough to bough
      if (uBake > 0.5) { gl_FragColor = vec4(alb, 1.0); return; }
      treeLod(vOrigin, uLodFade); // no camFade: near the lens and the character whole cards shrink away (vertex shader), so leaves never screen-door
      if (uTint > 0.) alb = mix(alb, treeTint(alb, vOrigin.xz), uTint);
      // one dab per card: its own step between the mixes; the outer leaves of the crown's edge cards let the sun through
      vec3 col = foliageDab(alb, uKS, uKL, n, shadowSoft(vWorld + uLightDir * 1.6 + n * 0.8), ao, normalize(vWorld - cameraPosition),
        fract(vRand * 7.7) - 0.5, smoothstep(0.45, 0.95, vAO) * smoothstep(0.55, 0.9, tx.r));
      gl_FragColor = vec4(applyFog(col, vWorld), 1.0);
    }`,
  });
}

// Trunk and limbs: bark plates, a foot sunk into contact shade, limbs darkening as they enter the crown.
export function barkMaterial({ bark, topY, crownY, sway = 0 }) {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...U,
      uBark0: { value: new THREE.Color(bark[0]) },
      uBark1: { value: new THREE.Color(bark[1]) },
      uTopY: { value: topY },
      uCrownY: { value: crownY },
      uSway: { value: sway },
      uLodFade: { value: new THREE.Vector3() },
      uTint: { value: 1 },
      uBake: { value: 0 },
    },
    vertexShader: /* glsl */ `
    uniform float uTime, uSway;
    varying vec3 vWorld, vN, vOrigin; varying vec2 vUv; varying float vLY;
    void main(){ vUv = uv; vLY = position.y;
      mat4 m = modelMatrix;
      #ifdef USE_INSTANCING
      m = modelMatrix * instanceMatrix;
      #endif
      vec4 wp = m * vec4(position, 1.0);
      float k = uSway * max(wp.y - m[3].y, 0.) * 0.02;
      wp.x += sin(uTime * 1.4 + m[3].x * 0.3 + wp.y * 0.15) * k; wp.z += cos(uTime * 1.1 + m[3].z * 0.3) * k * 0.7;
      vOrigin = m[3].xyz; vWorld = wp.xyz; vN = normalize(mat3(m) * normal); gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */ `${FOG}${SHADOW}${CAMFADE}
    uniform vec3 uLightDir, uShadeColor, uSunTint, uBark0, uBark1; uniform float uShade, uTopY, uCrownY, uTint, uBake;
    ${TOON}${FOLIAGE_GLSL}
    varying vec3 vWorld, vN, vOrigin; varying vec2 vUv; varying float vLY;
    void main(){
      vec3 n = normalize(vN);
      if (uBake > 1.5) { gl_FragColor = vec4(0.5 + 0.5 * n, 0.0); return; }
      vec3 col = mix(uBark0, uBark1, smoothstep(0.0, 0.5, vLY / uTopY));
      col *= 0.88 + 0.2 * smoothstep(0.3, 0.7, fract(vUv.x * 4.0 + sin(vUv.y * 1.9) * 0.3)); // bark plates
      col *= mix(0.45, 1.0, smoothstep(0.15, 1.5, vLY)); // the foot stands in contact shade
      col *= mix(1.0, 0.58, smoothstep(uCrownY - 0.8, uCrownY + 1.6, vLY)); // limbs go dark inside the crown
      if (uBake > 0.5) { gl_FragColor = vec4(col, 1.0); return; }
      treeLod(vOrigin, uLodFade); // wood stays visible beside the player; only leaves clear the camera sightline
      col *= mix(1.0, 0.86 + 0.26 * fHash(vOrigin.xz + 1.3), uTint);
      col = komoGlow(toonShade(col, n, dot(n, uLightDir), shadowAt(vWorld + n * 0.08), uShade * 0.85)); // sun flecks on the trunk burn a little warm
      gl_FragColor = vec4(applyFog(col, vWorld), 1.0);
    }`,
  });
}
import { leafMaterial } from "./nature.js";

// Komorebi (kit.js SHADOW): crowns cast through the canopy map, not the sun's depth map. Each leaf clump is a low blob
// drawn additively into it by this material (r: one more leaf mass on this ray to the sun, g: its height above the
// gap plane), so the map holds how much foliage is overhead and how high. Shared by every tree; only the sun camera
// draws it; shadow casters live in their own scene.
export const canopyCasterMat = new THREE.ShaderMaterial({
  uniforms: {
    uKomoA: U.uKomoA,
    uLodFade: { value: new THREE.Vector3() },
    uAmt: { value: new THREE.Vector2(1, 0) },
  }, // uAmt: broadleaf mass, palm frond mass
  vertexShader: /* glsl */ `
    varying float vY;
    void main(){
      mat4 m = modelMatrix;
      #ifdef USE_INSTANCING
      m = modelMatrix * instanceMatrix;
      #endif
      vec4 wp = m * vec4(position, 1.0); vY = wp.y; gl_Position = projectionMatrix * viewMatrix * wp; }`,
  fragmentShader: /* glsl */ `uniform vec4 uKomoA; uniform vec2 uAmt; varying float vY; void main(){ gl_FragColor = vec4(uAmt.x, (vY - uKomoA.z) * (uAmt.x + uAmt.y), uAmt.y, 1.0); }`,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneFactor,
  depthTest: false,
  depthWrite: false,
});

const V3 = THREE.Vector3,
  DEG = Math.PI / 180;

// One continuous tube along pts (radii rads), rings of `radial` sides carried by parallel transport (no twist).
function tube(pts, rads, radial, out) {
  const n = pts.length,
    T = new V3(),
    nrm = new V3(),
    bin = new V3(),
    d = new V3();
  const base = out.P.length / 3;
  T.subVectors(pts[1], pts[0]).normalize();
  nrm
    .set(Math.abs(T.y) < 0.9 ? 0 : 1, Math.abs(T.y) < 0.9 ? 1 : 0, 0)
    .cross(T)
    .normalize();
  let v = 0;
  for (let i = 0; i < n; i++) {
    T.subVectors(
      pts[Math.min(i + 1, n - 1)],
      pts[Math.max(i - 1, 0)],
    ).normalize();
    nrm.addScaledVector(T, -nrm.dot(T)).normalize();
    bin.crossVectors(T, nrm);
    if (i) v += pts[i].distanceTo(pts[i - 1]);
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      d.copy(nrm).multiplyScalar(Math.cos(a)).addScaledVector(bin, Math.sin(a));
      out.P.push(
        pts[i].x + d.x * rads[i],
        pts[i].y + d.y * rads[i],
        pts[i].z + d.z * rads[i],
      );
      out.N.push(d.x, d.y, d.z);
      out.UV.push(j / radial, v);
    }
  }
  for (let i = 0; i < n - 1; i++)
    for (let j = 0; j < radial; j++) {
      const a = base + i * (radial + 1) + j,
        b = a + radial + 1;
      out.I.push(a, b, a + 1, a + 1, b, b + 1);
    }
}
const toGeo = ({ P, N, UV, I }) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(UV, 2));
  g.setIndex(I);
  return g;
};
// a direction tilted `tilt` from `axis`, turned `az` around it
function tilted(axis, tilt, az) {
  const ref = Math.abs(axis.y) < 0.95 ? new V3(0, 1, 0) : new V3(1, 0, 0);
  const u = new V3().crossVectors(axis, ref).normalize(),
    w = new V3().crossVectors(axis, u);
  return new V3()
    .copy(axis)
    .multiplyScalar(Math.cos(tilt))
    .addScaledVector(u, Math.sin(tilt) * Math.cos(az))
    .addScaledVector(w, Math.sin(tilt) * Math.sin(az))
    .normalize();
}

// P (all lengths in metres, angles in degrees):
//   height, trunkH (clear trunk to the first limb), trunkR, flare (root swell), lean, leader (0..1: how far the
//   trunk carries on above trunkH toward the top), limbs, limbAngle (from vertical), limbLen (x height),
//   crownTaper (upper limbs shorter), rise / droop (limbs curve up / sag toward their tips), gnarl (wobble),
//   levels (1-3 branch generations), twigs (children per branch), twigAngle, twigLen (x parent), childRad, tipRad,
//   clumpsPerM (leaf clumps per metre of outer twig), clumpR, leafSize (card half-width), density (cards per m²),
//   flatten (0 round clumps .. 1 flat pads), stretch (pads drawn out along their twig), cardAspect (leaf cards
//   wider than tall), cardSpin (0 cards stay level .. 1 any rotation),
//   shell (0 cards fill each clump .. 1 cards sit on its surface), leafTex ('oak' | 'fine' | 'euc' | 'needle'),
//   softness (0 = each clump shades as its own cloud, 1 = the whole crown as one ball), puff (card cushion),
//   radial (tube sides), sway, leaf [shade, mid, lit], bark [dark, light], tall (far blob spans the height: spires).
export function branchTree(seed, P) {
  const r = rng(seed * 7919 + 13),
    rr = (a, b) => a + (b - a) * r();
  const wood = { P: [], N: [], UV: [], I: [] },
    stem = { P: [], N: [], UV: [], I: [] },
    clumps = [];
  const H = P.height,
    levels = Math.round(P.levels);

  // grows one branch, returns its polyline so children can sprout from it
  const grow = (o, dir, len, rad, level) => {
    const segs = Math.max(
      3,
      Math.min(level ? 7 : 10, Math.round(len / (level ? 0.8 : 1.1)) + 2),
    );
    const pts = [o.clone()],
      rads = [rad * (level ? 1 : 1 + P.flare)],
      d = dir.clone(),
      wob = new V3();
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      wob
        .set(rr(-1, 1), rr(-0.5, 0.5), rr(-1, 1))
        .multiplyScalar(P.gnarl * (level ? 0.32 : 0.12));
      d.add(wob);
      if (level) d.y += P.rise * 0.22 * (1 - t) - P.droop * 0.3 * t;
      d.normalize();
      pts.push(pts[i - 1].clone().addScaledVector(d, len / segs));
      rads.push(Math.max(0.012, rad * (1 - (1 - P.tipRad) * t)));
    }
    if (level === 0 && P.flare > 0) rads[1] = rad * (1 + P.flare * 0.35);
    tube(pts, rads, Math.max(3, Math.round(P.radial) - level), wood);
    if (!level) tube(pts, rads, 5, stem); // the trunk: what casts a solid shadow (the limbs' are lost in the crown's shade)
    return { pts, rads, len, level };
  };
  const sample = (b, t) => {
    // point and radius at fraction t along a branch
    const f = t * (b.pts.length - 1),
      i = Math.min(Math.floor(f), b.pts.length - 2),
      k = f - i;
    return [
      b.pts[i].clone().lerp(b.pts[i + 1], k),
      b.rads[i] + (b.rads[i + 1] - b.rads[i]) * k,
      b.pts[i + 1].clone().sub(b.pts[i]).normalize(),
    ];
  };
  const level = (v) => {
    const t = new V3(v.x, 0, v.z);
    return t.lengthSq() > 1e-4
      ? t.normalize()
      : new V3(Math.cos(r() * 6.28), 0, Math.sin(r() * 6.28));
  }; // a pad's long axis: its twig, flattened
  const addClumps = (b, from) => {
    const n = Math.max(1, Math.round(b.len * (1 - from) * P.clumpsPerM));
    for (let k = 0; k < n; k++) {
      const t = n === 1 ? 1 : from + ((1 - from) * (k + rr(0.2, 0.8))) / n;
      const [p, , tan] = sample(b, Math.min(1, t));
      clumps.push({
        c: p.add(
          new V3(rr(-1, 1), rr(-0.3, 0.6), rr(-1, 1)).multiplyScalar(
            P.clumpR * 0.35,
          ),
        ),
        r: P.clumpR * rr(0.75, 1.2),
        t: level(tan),
      });
    }
  };
  const children = (b) => {
    if (b.level >= levels) {
      addClumps(b, 0.45);
      return;
    }
    const n = Math.round(P.twigs);
    for (let k = 0; k < n; k++) {
      const t = 0.3 + (0.62 * (k + rr(0.1, 0.9))) / Math.max(n, 1);
      const [p, rad, tan] = sample(b, t);
      const dir = tilted(
        tan,
        P.twigAngle * DEG * rr(0.75, 1.25),
        k * 2.4 + rr(-0.5, 0.5) + b.level,
      );
      children(
        grow(
          p,
          dir,
          b.len * P.twigLen * (1 - 0.35 * t) * rr(0.8, 1.15),
          rad * P.childRad,
          b.level + 1,
        ),
      );
    }
    clumps.push({
      c: b.pts[b.pts.length - 1].clone(),
      r: P.clumpR * rr(0.8, 1.15),
      t: level(sample(b, 1)[2]),
    }); // the branch tip itself
  };

  // trunk, then limbs spiralling up it from trunkH to its top
  const leanDir = new V3(Math.cos(seed), 0, Math.sin(seed));
  const trunkLen = Math.max(
    P.trunkH + 0.3,
    P.trunkH + P.leader * (H - P.trunkH),
  );
  const trunk = grow(
    new V3(0, -0.3, 0),
    new V3(0, 1, 0).addScaledVector(leanDir, P.lean).normalize(),
    trunkLen + 0.3,
    P.trunkR,
    0,
  );
  const nl = Math.round(P.limbs),
    az0 = rr(0, 6.28);
  for (let i = 0; i < nl; i++) {
    const f = nl > 1 ? i / (nl - 1) : 0,
      t = Math.min(
        0.97,
        (P.trunkH + 0.3 + f * (trunkLen - P.trunkH) * 0.92) / (trunkLen + 0.3),
      );
    const [p, rad] = sample(trunk, t);
    const tilt = P.limbAngle * DEG * (1 - 0.35 * f) * rr(0.85, 1.15),
      az = az0 + i * 2.39996 + rr(-0.3, 0.3);
    const dir = new V3(
      Math.sin(tilt) * Math.cos(az),
      Math.cos(tilt),
      Math.sin(tilt) * Math.sin(az),
    );
    children(
      grow(
        p,
        dir,
        P.limbLen * H * (1 - P.crownTaper * f) * rr(0.82, 1.15),
        rad * P.childRad,
        1,
      ),
    );
  }
  if (P.leader > 0.25 || nl === 0) addClumps(trunk, 0.85);

  // crown extents (for scaling to LiDAR sizes) and the leaf cards
  // Clumps are ellipsoid pads: `flatten` squashes them vertically, `stretch` draws them out along their twig.
  const flat = 1 - 0.8 * (P.flatten ?? 0),
    stretch = 1 + (P.stretch ?? 0);
  let top = 0,
    crownR = 0,
    lo = Infinity;
  const cc = new V3();
  for (const { c, r: cr } of clumps) {
    cc.add(c);
    top = Math.max(top, c.y + cr * flat);
    lo = Math.min(lo, c.y - cr * flat);
    crownR = Math.max(crownR, Math.hypot(c.x, c.z) + cr * stretch);
  }
  cc.divideScalar(Math.max(clumps.length, 1));
  // Shading normals: part the whole crown's dome (softness), part the pad's own cushion, tipped up a little so tops
  // catch the sun and undersides fall into shade. aAO: 0 at the crown's heart, 1 at its surface.
  const CP = [],
    CN = [],
    CC = [],
    CU = [],
    CR = [],
    CA = [],
    CI = [],
    d = new V3(),
    side = new V3(),
    on = new V3(),
    shell = P.shell ?? 0;
  const mid = new V3(cc.x, (top + lo) / 2, cc.z),
    rx = Math.max(crownR, 0.5),
    ry = Math.max((top - lo) / 2, 0.5),
    heart = new V3(cc.x, lo + (top - lo) * 0.3, cc.z);
  let q = 0;
  for (const { c, r: cr, t } of clumps) {
    side.set(-t.z, 0, t.x);
    const n = Math.round(10 * P.density * cr * cr + 4);
    for (let j = 0; j < n; j++) {
      do d.set(rr(-1, 1), rr(-1, 1), rr(-1, 1));
      while (d.lengthSq() > 1 || d.lengthSq() < 0.03);
      d.normalize();
      if (d.y < 0) d.y *= 0.55; // rounder on top, flatter underneath
      const f = rr(0.5 + 0.38 * shell, 1 + 0.06 * shell),
        k = cr * f,
        p = c
          .clone()
          .addScaledVector(t, d.x * stretch * k)
          .addScaledVector(side, d.z * k);
      p.y += d.y * flat * k;
      on.copy(t)
        .multiplyScalar(d.x / stretch)
        .addScaledVector(side, d.z);
      on.y = d.y / flat;
      on.normalize(); // the pad's own surface normal: lit tops, shaded undersides
      const nrm = p
        .clone()
        .sub(heart)
        .normalize()
        .multiplyScalar(P.softness)
        .addScaledVector(on, 1 - P.softness);
      nrm.y += 0.18;
      nrm.normalize();
      const rel = Math.min(
          1,
          Math.hypot(
            (p.x - mid.x) / rx,
            (p.y - mid.y) / ry,
            (p.z - mid.z) / rx,
          ),
        ),
        ao = Math.min(1, (0.3 + 0.9 * rel * rel) * (0.72 + 0.28 * f));
      const ra = r();
      for (const [x, y] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        CP.push(p.x, p.y, p.z);
        CN.push(nrm.x, nrm.y, nrm.z);
        CC.push(x, y);
        CU.push((x + 1) / 2, (y + 1) / 2);
        CR.push(ra);
        CA.push(ao);
      }
      CI.push(q, q + 1, q + 2, q, q + 2, q + 3);
      q += 4;
    }
  }

  const g = new THREE.Group(),
    sway = P.sway ?? 1;
  const woodGeo = toGeo(wood),
    bark = new THREE.Mesh(
      woodGeo,
      barkMaterial({
        bark: P.bark,
        topY: Math.max(top, 1),
        crownY: clumps.length ? lo + (top - lo) * 0.25 : 1e3,
        sway,
      }),
    );
  g.add(bark);
  // Shadows. The leaf cards turn to face the camera, so they can't cast. Instead (both on layer 1: only the sun camera
  // draws them, kit.js renderShadows):
  //   the trunk and limbs cast a solid shadow into the sun's depth map (a lighter copy of the wood; the twigs stay out),
  //   each leaf clump is a low blob in the canopy map (userData.canopy; canopyCasterMat), which turns into dappled
  //   shade with sun flecks where it is received (kit.js SHADOW).
  if (clumps.length && P.shadow !== 0) {
    const k = 0.8 * (P.shadow ?? 1);
    bark.userData.noCast = true;
    const solid = new THREE.Mesh(toGeo(stem), styleMat("#000", "#000", 0, 1));
    solid.layers.set(1);
    solid.userData.shadowOnly = true;
    g.add(solid);
    const caster = new THREE.Mesh(
      mergeGeometries(
        clumps.map(({ c, r: cr, t }) =>
          at(
            new THREE.IcosahedronGeometry(1, 0),
            c.x,
            c.y,
            c.z,
            cr * k * stretch,
            cr * k * flat,
            cr * k,
            Math.atan2(-t.z, t.x),
          ),
        ),
      ),
      canopyCasterMat,
    );
    caster.layers.set(1);
    caster.userData.shadowOnly = caster.userData.canopy = true;
    g.add(caster);
  }
  let leaves = null;
  if (CP.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(CP, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(CN, 3));
    geo.setAttribute("aCorner", new THREE.Float32BufferAttribute(CC, 2));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(CU, 2));
    geo.setAttribute("aRand", new THREE.Float32BufferAttribute(CR, 1));
    geo.setAttribute("aAO", new THREE.Float32BufferAttribute(CA, 1));
    geo.setIndex(CI);
    leaves = new THREE.Mesh(
      geo,
      crownMaterial({
        size: P.leafSize,
        leaf: P.leaf,
        baseY: lo,
        topY: top,
        sway,
        aspect: P.cardAspect ?? 1,
        spin: P.cardSpin ?? 1,
        tex: P.leafTex,
        puff: P.puff ?? 0.55,
      }),
    );
    leaves.frustumCulled = false;
    g.add(leaves);
  }
  return {
    group: g,
    leaves,
    trunkR: P.trunkR * (1 + P.flare * 0.5),
    size: [top, Math.max(crownR, 0.5)],
    leaf: P.leaf,
    tall: !!P.tall,
  };
}

// ---------------------------------------------------------------- palm
// Canary Island date palm (Phoenix canariensis), the palm of Palm Drive, built the way a stylised game's foliage
// artist would: read as a mass first, detail second.
//   trunk: a stout grey-brown column, flared at the foot, with the leaf-base scars as a small painted diamond
//     texture (no relief), swelling under the crown into the orange-brown "pineapple" of pruned frond bases, which
//     carries a few rows of cut stubs for its knobbly outline.
//   crown: ~110 fronds on a golden-angle spiral, the youngest upright in the middle, the oldest arching out and
//     hanging below the pineapple, so the outline is a full weeping dome. Each frond is one broad card, V-folded
//     along its midrib and bent along its arc, painted with overlapping leaflets (solid toward the midrib, a
//     feathered edge). Normals lean toward the crown's own sphere, so the crown shades as one lit-above,
//     shaded-below volume; a dark core fills its middle.
//   orange date stalks hang from among the lowest fronds.
// Two meshes (wood, fronds), two materials shared by every instance.
// P: height (clear trunk), trunkR, flare, lean, knob (pineapple width x trunk), knobH, fronds, frondLen, frondW,
//    rise (youngest fronds' angle above horizontal, rad), spread (oldest fronds' angle below it), droop (arch),
//    fold (V), fruit, sway, frond [shade, mid, lit], rachis, bark [dark, light], boss [dark, light], fruitCol [2].
// opts.height overrides P.height (the map builds a short, a medium and a tall palm from the one preset).
const palmTex = {};
function frondTexture() {
  // R: painted value, G: midrib, A: silhouette. u across the frond (0.5 = midrib), v base -> tip
  if (palmTex.frond) return palmTex.frond;
  const W = 256,
    H = 1024,
    c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const x = c.getContext("2d", { willReadFrequently: true }),
    rnd = rng(77),
    cx = W / 2,
    N = 40,
    half = W / 2 - 3;
  const ss = (a, b, v) => {
    const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  for (let i = N - 1; i >= 0; i--)
    for (const sgn of [-1, 1]) {
      // tip first: leaflets nearer the base lie over the next
      const t = 0.04 + (0.83 * (i + (sgn > 0 ? 0.5 : 0) + rnd() * 0.3)) / N,
        y0 = t * H;
      const env =
        (0.3 + 0.7 * ss(0.04, 0.3, t)) *
        (1 - 0.62 * ss(0.5, 0.87, t)) *
        (0.88 + rnd() * 0.12); // short spines at the base, long mid-frond, shorter to the tip
      const th = (72 - 50 * (t / 0.87) ** 1.5 + (rnd() - 0.5) * 8) * DEG,
        lat = half * env,
        along = Math.min(lat / Math.tan(th), H * 0.995 - y0); // leaflets sweep toward the tip
      const wb = ((H * 0.83) / N) * (t < 0.12 ? 0.6 : 1.22),
        tx = cx + sgn * lat,
        ty = y0 + along,
        v = Math.round(255 * (0.58 + rnd() * 0.42));
      const g = x.createLinearGradient(cx, y0, tx, ty);
      g.addColorStop(0, `rgb(${Math.round(v * 0.62)},0,0)`);
      g.addColorStop(0.55, `rgb(${v},0,0)`);
      g.addColorStop(1, `rgb(${Math.min(255, v + 30)},0,0)`);
      x.fillStyle = g;
      x.beginPath();
      x.moveTo(cx, y0 - wb * 0.5);
      x.quadraticCurveTo(
        cx + sgn * lat * 0.55,
        y0 + along * 0.5 - wb * 0.62,
        tx,
        ty,
      );
      x.quadraticCurveTo(
        cx + sgn * lat * 0.5,
        y0 + along * 0.5 + wb * 0.5,
        cx,
        y0 + wb * 0.6,
      );
      x.fill();
    }
  x.fillStyle = "rgb(255,255,0)";
  x.beginPath();
  x.moveTo(cx - 7, 0);
  x.lineTo(cx + 7, 0);
  x.lineTo(cx + 1.2, H * 0.97);
  x.lineTo(cx - 1.2, H * 0.97);
  x.fill(); // the midrib
  const d = x.getImageData(0, 0, W, H).data;
  for (let i = 0; i < d.length; i += 4)
    if (d[i + 3] < 8) {
      d[i] = 190;
      d[i + 1] = 0;
    } // no dark fringe in the mips
  const t = new THREE.DataTexture(
    new Uint8Array(d.buffer),
    W,
    H,
    THREE.RGBAFormat,
  );
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return (palmTex.frond = t);
}
function barkTexture() {
  // one tile = two leaf-base scars across, two rows: lit upper face, dark groove under each
  if (palmTex.bark) return palmTex.bark;
  const S = 64,
    c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d"),
    rnd = rng(5);
  x.fillStyle = "rgb(70,70,70)";
  x.fillRect(0, 0, S, S);
  for (const [cx, cy] of [
    [0, 0],
    [S, 0],
    [0, S],
    [S, S],
    [S / 2, S / 2],
  ]) {
    const hw = S / 2 - 2.5,
      hh = S / 2 - 3.5,
      g = x.createLinearGradient(0, cy - hh, 0, cy + hh);
    g.addColorStop(0, "rgb(235,235,235)");
    g.addColorStop(0.55, "rgb(180,180,180)");
    g.addColorStop(1, "rgb(120,120,120)");
    x.fillStyle = g;
    x.beginPath();
    x.moveTo(cx - hw, cy - 2);
    x.quadraticCurveTo(cx, cy - hh * 1.5, cx + hw, cy - 2);
    x.quadraticCurveTo(cx, cy + hh * 1.9, cx - hw, cy - 2);
    x.fill();
  }
  for (let i = 0; i < 26; i++) {
    x.fillStyle = `rgba(${rnd() < 0.5 ? 40 : 250},0,0,0.1)`;
    x.fillRect(rnd() * S, rnd() * S, 2 + rnd() * 7, 1.5);
  } // fibre flecks
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 4;
  return (palmTex.bark = t);
}
const PALM_VS = /* glsl */ `
uniform float uTime, uSway; uniform vec2 uWind;
attribute vec4 aF; attribute vec3 aCol;
varying vec3 vWorld, vN, vOrigin, vCol; varying vec2 vUv; varying vec4 vF;
void main(){
  mat4 M = modelMatrix;
  #ifdef USE_INSTANCING
  M = modelMatrix * instanceMatrix;
  #endif
  vec4 wc = M * vec4(position, 1.0);
  #ifdef FROND
  // each frond bobs and swings from its base, tips most (aF.z = 0 at the base .. 1 at the tip, aF.w = its phase)
  float ph = aF.w * 6.2831 + M[3].x * 0.37 + M[3].z * 0.23, w = aF.z * uSway * length(M[1].xyz), ws = clamp(length(uWind), 0.3, 1.5);
  wc.y += (sin(uTime * 1.25 + ph) * 0.2 + sin(uTime * 2.7 + ph * 2.3) * 0.05) * w * ws;
  wc.xz += normalize(uWind + 1e-4) * (sin(uTime * 0.9 + ph * 0.5) * 0.16 + 0.08) * w * ws + vec2(cos(ph * 5.0), sin(ph * 5.0)) * sin(uTime * 1.6 + ph) * 0.07 * w;
  #endif
  vWorld = wc.xyz; vOrigin = M[3].xyz; vN = normalize(mat3(M) * normal); vUv = uv; vF = aF; vCol = aCol;
  gl_Position = projectionMatrix * viewMatrix * wc;
}`;
const PALM_TINT = /* glsl */ `
  float th = fract(sin(dot(vOrigin.xz, vec2(12.9898, 78.233))) * 43758.5453); // each palm its own hue (as the other trees)
  col *= mix(vec3(1.0), mix(vec3(1.06, 1.03, 0.86), vec3(0.88, 0.98, 1.05), th) * (0.92 + 0.14 * fract(th * 7.3)), uTint);`;
const FROND_FS = /* glsl */ `${FOG}${SHADOW}${CAMFADE}
uniform sampler2D uMap; uniform vec3 uLeafShade, uLeafMid, uLeafLit, uRachis, uLightDir, uSunTint; uniform float uTint;
varying vec3 vWorld, vN, vOrigin; varying vec2 vUv; varying vec4 vF;
void main(){
  vec4 tx = texture2D(uMap, vUv); if (tx.a < 0.38) discard;
  camFade(vWorld); lodFade(vOrigin);
  vec3 n = normalize(vN);
  float under = gl_FrontFacing ? 0.0 : 1.0, sh = shadowSoft(vWorld + n * 0.35), d = dot(n, uLightDir), day = min(uShadowOn, 1.0);
  // three toon bands across the crown's volume, broken up by the painted leaflets; vF.x: this frond's own value,
  // vF.y: depth inside the crown
  float l = (d * 0.5 + 0.5) * mix(0.74, 1.0, sh) + (tx.r - 0.72) * 0.42 + vF.x - vF.y * 0.26 - under * 0.14;
  vec3 col = mix(uLeafShade, uLeafMid, smoothstep(0.38, 0.52, l));
  col = mix(col, uLeafLit * uSunTint, smoothstep(0.70, 0.84, l));
  col *= 0.84 + 0.24 * tx.r; // the painted leaflets still show inside a band
  col = mix(col, uRachis * mix(0.55, 1.0, sh * smoothstep(-0.1, 0.3, d)), tx.g * 0.65); // the pale midrib
  // seen from underneath, sunlit leaflets glow yellow-green
  col = mix(col, uLeafLit * uSunTint * vec3(1.08, 1.0, 0.62), under * 0.42 * sh * day * smoothstep(0.0, 0.5, d) * (1.0 - tx.g));
  ${PALM_TINT}
  col += uLeafLit * 0.3 * pow(max(dot(normalize(vWorld - cameraPosition), uLightDir), 0.0), 5.0) * sh * day; // backlit rim
  gl_FragColor = vec4(applyFog(col, vWorld), 1.0);
}`;
const PALM_WOOD_FS = /* glsl */ `${FOG}${SHADOW}${CAMFADE}
uniform vec3 uLightDir, uShadeColor, uSunTint; uniform float uShade, uShadeScale, uTint;
${TOON}
uniform sampler2D uMap; uniform vec2 uTile;
varying vec3 vWorld, vN, vOrigin, vCol; varying vec2 vUv; varying vec4 vF;
void main(){
  lodFade(vOrigin); // palm trunks remain visible at their collision boundary
  vec3 col = vCol * mix(1.0, 0.5 + 0.72 * texture2D(uMap, vUv * uTile).r, vF.x); // vF.x: how much of the scar pattern shows
  vec3 n = normalize(vN);
  col = toonShade(col, n, dot(n, uLightDir), shadowSoft(vWorld + n * 0.08), uShade * uShadeScale); // (no sun flecks on palm trunks)
  gl_FragColor = vec4(applyFog(col, vWorld), 1.0);
}`;
const frondCasterMat = canopyCasterMat.clone(); // (clone copies the uniforms: tie the shared ones back)
frondCasterMat.uniforms.uKomoA = U.uKomoA;
frondCasterMat.uniforms.uAmt.value = new THREE.Vector2(0, 1);
frondCasterMat.side = THREE.DoubleSide;
const palmFrondMat = (P) =>
  new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    defines: { FROND: 1 },
    vertexShader: PALM_VS,
    fragmentShader: FROND_FS,
    uniforms: {
      ...U,
      uMap: { value: frondTexture() },
      uSway: { value: P.sway ?? 1 },
      uTint: { value: 0.6 },
      uLodFade: { value: new V3() },
      uLeafShade: { value: new THREE.Color(P.frond[0]) },
      uLeafMid: { value: new THREE.Color(P.frond[1]) },
      uLeafLit: { value: new THREE.Color(P.frond[2]) },
      uRachis: { value: new THREE.Color(P.rachis ?? "#b9c26a") },
    },
  });
const palmWoodMat = (P, tile) =>
  new THREE.ShaderMaterial({
    vertexShader: PALM_VS,
    fragmentShader: PALM_WOOD_FS,
    uniforms: {
      ...U,
      uMap: { value: barkTexture() },
      uSway: { value: 0 },
      uTint: { value: 0 },
      uLodFade: { value: new V3() },
      uShadeScale: { value: 0.8 },
      uTile: { value: tile },
    },
  });

export function palmTree(seed, P, { height } = {}) {
  const r = rng(seed * 7919 + 13),
    rr = (a, b) => a + (b - a) * r(),
    lerp = THREE.MathUtils.lerp,
    ss = THREE.MathUtils.smoothstep;
  const H = height ?? P.height,
    tr = P.trunkR,
    knobH = P.knobH ?? 1.7,
    knob = P.knob ?? 1.7,
    flare = P.flare ?? 0.35,
    top0 = H + knobH;
  const la = r() * 6.283,
    lean = (P.lean ?? 0) * H;
  const axis = (y) => {
    const k = Math.max(0, y / H) ** 2 * lean;
    return new V3(Math.cos(la) * k, y, Math.sin(la) * k);
  }; // a gently curved trunk
  const rad = (y) => {
    if (y <= H)
      return (
        tr *
        (1 + flare * Math.exp(-Math.max(0, y) / 0.9)) *
        (1 + 0.1 * ss(y, H - 2.5, H))
      );
    const k = (y - H) / knobH;
    return (
      tr * (1.1 + (knob - 1.1) * ss(k, 0, 0.42)) * (1 - 0.3 * ss(k, 0.7, 1))
    );
  };
  const col = (h) => new THREE.Color(h),
    bark = P.bark.map(col),
    boss = (P.boss ?? ["#6f4a2c", "#a8743f"]).map(col),
    fruitC = (P.fruitCol ?? ["#c8641e", "#eda03c"]).map(col);

  // ---- wood: trunk + pineapple (one tube), stubs, the crown's dark core, date stalks
  const W = { P: [], N: [], UV: [], I: [] },
    WC = [],
    WF = [];
  const paint = (c, mix = 0) => {
    for (let i = WC.length / 3, n = W.P.length / 3; i < n; i++) {
      WC.push(c.r, c.g, c.b);
      WF.push(mix, 0, 0, 0);
    }
  };
  const RAD = 10,
    ys = [-0.4, 0.1, 0.4, 0.8, 1.4, 2.4];
  for (let n = Math.max(1, Math.round((H - 2.4) / 2.4)), i = 1; i <= n; i++)
    ys.push(2.4 + ((H - 2.4) * i) / n);
  const nTrunk = ys.length;
  for (const k of [0.14, 0.3, 0.48, 0.7, 0.88, 1]) ys.push(H + knobH * k);
  tube(ys.map(axis), ys.map(rad), RAD, W);
  const tmp = new THREE.Color();
  ys.forEach((y, i) => {
    // colour per ring: dark damp foot, weathered grey-brown column, warm orange-brown pineapple (shaded up under the fronds)
    if (i < nTrunk)
      tmp
        .copy(bark[0])
        .lerp(bark[1], 0.35 + 0.65 * ss(y, 0, 1.6))
        .multiplyScalar(i === nTrunk - 1 ? 0.86 : 0.94 + 0.12 * r());
    else {
      const k = (y - H) / knobH;
      tmp.copy(boss[1]).lerp(boss[0], 0.7 * ss(k, 0.25, 1));
    }
    for (let j = 0; j <= RAD; j++) {
      WC.push(tmp.r, tmp.g, tmp.b);
      WF.push(1, 0, 0, 0);
    }
  });
  const face = (pts, hint, c, mix = 0) => {
    // a flat polygon facing `hint`
    const n = new V3()
      .subVectors(pts[1], pts[0])
      .cross(new V3().subVectors(pts[2], pts[0]))
      .normalize();
    if (n.dot(hint) < 0) {
      pts = pts.slice().reverse();
      n.negate();
    }
    const b = W.P.length / 3;
    for (const p of pts) {
      W.P.push(p.x, p.y, p.z);
      W.N.push(n.x, n.y, n.z);
      W.UV.push(0, 0);
    }
    for (let i = 1; i < pts.length - 1; i++) W.I.push(b, b + i, b + i + 1);
    paint(c, mix);
  };
  const up = new V3(0, 1, 0),
    stubLit = boss[1].clone().lerp(col("#d9b27a"), 0.45),
    stubDark = boss[0].clone().lerp(boss[1], 0.35);
  for (let row = 0; row < 4; row++) {
    // cut frond bases: wedges standing out and up from the pineapple
    const k = 0.14 + row * 0.2,
      y = H + knobH * k,
      n = 11,
      c = axis(y),
      R = rad(y) * 0.96,
      s = 0.85 + row * 0.1;
    for (let j = 0; j < n; j++) {
      const a = ((j + 0.5 * (row % 2) + rr(-0.06, 0.06)) / n) * 6.283,
        out = new V3(Math.cos(a), 0, Math.sin(a)),
        tan = new V3(-out.z, 0, out.x);
      const o = c.clone().addScaledVector(out, R),
        q = (u, v, w) =>
          o
            .clone()
            .addScaledVector(tan, u * s)
            .addScaledVector(up, v * s)
            .addScaledVector(out, w * s);
      const bl = q(-0.15, -0.14, 0),
        br = q(0.15, -0.14, 0),
        tl = q(-0.13, 0.12, 0),
        trr = q(0.13, 0.12, 0),
        eL = q(-0.09, 0.24, 0.15),
        eR = q(0.09, 0.24, 0.15);
      face([bl, br, eR, eL], out.clone().sub(up), stubDark, 0.6);
      face([tl, eL, eR, trr], up, stubLit);
      face([bl, eL, tl], tan.clone().negate(), boss[0]);
      face([br, trr, eR], tan, boss[0]);
    }
  }
  const head = axis(top0 - 0.1),
    core = col(P.frond[0]).multiplyScalar(0.62),
    coreTop = col(P.frond[1]).lerp(col(P.frond[2]), 0.5);
  for (let i = 0, n = Math.round(P.fruit ?? 5); i < n; i++) {
    // date stalks: an arching stem ending in a spray of hanging strands
    const a = ((i + rr(0.1, 0.9)) / n) * 6.283,
      out = new V3(Math.cos(a), 0, Math.sin(a)),
      tan = new V3(-out.z, 0, out.x),
      y = H + knobH * rr(0.72, 0.9);
    const p0 = axis(y).addScaledVector(out, rad(y) * 0.8),
      p1 = p0.clone().addScaledVector(out, 0.75).addScaledVector(up, 0.3),
      p2 = p1.clone().addScaledVector(out, 0.6).addScaledVector(up, -0.2);
    tube([p0, p1, p2], [0.06, 0.05, 0.04], 3, W);
    paint(fruitC[1]);
    for (let k = 0; k < 8; k++) {
      const s0 = p1.clone().lerp(p2, rr(0.4, 1)),
        e = p2
          .clone()
          .addScaledVector(tan, rr(-0.5, 0.5))
          .addScaledVector(out, rr(-0.1, 0.5))
          .addScaledVector(up, -rr(0.6, 1.1));
      const m = s0
        .clone()
        .lerp(e, 0.45)
        .addScaledVector(up, 0.28)
        .addScaledVector(out, 0.12);
      tube([s0, m, e], [0.026, 0.024, 0.016], 3, W);
      paint(fruitC[k % 2].clone().lerp(fruitC[1], r() * 0.4));
    }
  }
  const woodGeo = toGeo(W);
  woodGeo.setAttribute("aCol", new THREE.Float32BufferAttribute(WC, 3));
  woodGeo.setAttribute("aF", new THREE.Float32BufferAttribute(WF, 4));

  // ---- fronds
  const FP = [],
    FN = [],
    FU = [],
    FF = [],
    FI = [],
    nf = Math.round(P.fronds),
    SEG = 6;
  const p = new V3(),
    d = new V3(),
    side = new V3(),
    nrm = new V3(),
    e = new V3(),
    hn = new V3(),
    vn = new V3(),
    hz = new V3();
  let reach = 0,
    low = top0,
    top = top0;
  for (let i = 0; i < nf; i++) {
    const age = (i + 0.5) / nf,
      az = i * 2.39996 + rr(-0.2, 0.2),
      swirl = rr(-0.3, 0.3);
    hz.set(Math.cos(az), 0, Math.sin(az));
    const by = H + knobH * (1 - 0.3 * age),
      br = rad(by) * (0.2 + 0.7 * age);
    p.copy(axis(by)).addScaledVector(hz, br);
    const elev0 = lerp(P.rise ?? 1.4, -(P.spread ?? 0.3), age) + rr(-0.1, 0.1),
      arch = (P.droop ?? 1) * lerp(0.35, 1.2, age) * rr(0.85, 1.15);
    const L = P.frondLen * (0.7 + 0.3 * ss(age, 0, 0.35)) * rr(0.92, 1.08),
      roll = rr(-0.35, 0.35),
      fold = (P.fold ?? 0.45) * rr(0.8, 1.2);
    const tint = rr(-0.05, 0.05) + 0.07 - 0.15 * age,
      phase = r(),
      base = FP.length / 3;
    for (let s = 0, t0 = 0; s <= SEG; s++) {
      const t = 1 - (1 - s / SEG) ** 1.25,
        el = elev0 - arch * t ** 1.5,
        ya = az + swirl * t * t; // more steps toward the tip, where it bends
      d.set(
        Math.cos(ya) * Math.cos(el),
        Math.sin(el),
        Math.sin(ya) * Math.cos(el),
      );
      if (s) p.addScaledVector(d, L * (t - t0));
      t0 = t;
      side.set(-Math.sin(ya), 0, Math.cos(ya));
      nrm.crossVectors(side, d).normalize();
      if (nrm.dot(up) < 0 && el > -1.5) nrm.negate();
      side.crossVectors(d, nrm).normalize();
      side.applyAxisAngle(d, roll * (0.3 + 0.7 * t));
      nrm.applyAxisAngle(d, roll * (0.3 + 0.7 * t));
      const w =
          P.frondW * 0.5 * (0.45 + 0.55 * ss(t, 0, 0.3) - 0.3 * ss(t, 0.72, 1)),
        f = fold * (1 - 0.4 * t);
      for (const sgn of [-1, 1]) {
        e.copy(side)
          .multiplyScalar(sgn * Math.cos(f))
          .addScaledVector(nrm, Math.sin(f))
          .multiplyScalar(w)
          .add(p);
        hn.copy(nrm)
          .multiplyScalar(Math.cos(f))
          .addScaledVector(side, -sgn * Math.sin(f)); // this half's own face
        for (const [q, u] of [
          [p, 0.5],
          [e, 0.5 + sgn * 0.5],
        ]) {
          vn.subVectors(q, head)
            .normalize()
            .multiplyScalar(0.7)
            .addScaledVector(hn, 0.75)
            .addScaledVector(up, 0.1)
            .normalize(); // mostly the crown's sphere
          FP.push(q.x, q.y, q.z);
          FN.push(vn.x, vn.y, vn.z);
          FU.push(u, t);
          FF.push(
            tint,
            (1 - ss(t, 0.05, 0.5)) * (0.55 + 0.45 * age),
            t * t * (0.6 + 0.4 * age),
            phase,
          );
        }
        reach = Math.max(reach, Math.hypot(e.x - head.x, e.z - head.z));
        low = Math.min(low, e.y);
        top = Math.max(top, e.y);
      }
      if (s) {
        const a = base + (s - 1) * 4,
          b = a + 4;
        FI.push(
          a,
          a + 1,
          b,
          a + 1,
          b + 1,
          b,
          a + 2,
          b + 2,
          a + 3,
          a + 3,
          b + 2,
          b + 3,
        );
      }
    }
  }
  const frondGeo = new THREE.BufferGeometry();
  frondGeo.setAttribute("position", new THREE.Float32BufferAttribute(FP, 3));
  frondGeo.setAttribute("normal", new THREE.Float32BufferAttribute(FN, 3));
  frondGeo.setAttribute("uv", new THREE.Float32BufferAttribute(FU, 2));
  frondGeo.setAttribute("aF", new THREE.Float32BufferAttribute(FF, 4));
  frondGeo.setAttribute(
    "aCol",
    new THREE.Float32BufferAttribute(new Float32Array(FP.length), 3),
  );
  frondGeo.setIndex(FI);

  const g = new THREE.Group();
  g.add(
    new THREE.Mesh(
      woodGeo,
      palmWoodMat(
        P,
        new THREE.Vector2(
          Math.max(3, Math.round((2 * Math.PI * tr) / 0.5)),
          1 / 0.38,
        ),
      ),
    ),
  );
  g.add(new THREE.Mesh(frondGeo, palmFrondMat(P)));
  // Shadow: shadow-only casters (layer 1), so what a palm casts never depends on which palms the view is drawing
  // Shadow casters follow tree positions even when the view culls visible
  // foliage. The trunk casts solid into the sun's depth map; the
  // crown goes into the canopy map's palm channel as one plain disc (single fronds would blotch), so it throws a soft
  // round shade, never flecks (kit.js SHADOW).
  for (const m of g.children.slice()) m.userData.noCast = true;
  {
    const T = { P: [], N: [], UV: [], I: [] };
    tube(ys.map(axis), ys.map(rad), 6, T); // a plain column: the stubs and stalks don't show in a shadow
    const c = new THREE.Mesh(toGeo(T), styleMat("#000", "#000", 0, 1));
    c.layers.set(1);
    c.userData.shadowOnly = true;
    g.add(c);
    const f = new THREE.Mesh(
      new THREE.CircleGeometry(reach * 0.82, 18)
        .rotateX(-Math.PI / 2)
        .translate(head.x, top0, head.z),
      frondCasterMat,
    );
    f.layers.set(1);
    f.userData.shadowOnly = f.userData.canopy = true;
    g.add(f);
  }
  return {
    group: g,
    leaves: null,
    trunkR: tr * (1 + flare * 0.6),
    size: [top, reach],
    low,
  };
}

export const makeTree = (P, seed, opts) =>
  P.kind === "palm" ? palmTree(seed, P, opts) : branchTree(seed, P, opts);
