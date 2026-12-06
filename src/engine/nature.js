// Nature kit for the sunlit practice scenes: terrain, painted grass, fluffy trees,
// birds and footprints. Everything shares the kit's fog, sun and shadow uniforms.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { U, FOG, SHADOW, CAMFADE, TOON, segGeo, at, styleMat } from "./kit.js";

const V3 = THREE.Vector3;

// A scalar field written once as an expression and compiled for both JS and GLSL,
// so terrain height and grass masks agree on the CPU (walking) and GPU (blades).
// Use float literals (2.0, not 2) so the GLSL side compiles.
const GLSL_LIB =
  "float length2(float x, float z){ return length(vec2(x, z)); }\n";
// Shared value noise for patchy foliage (same function in the grass, the ground under it, and JS if needed).
export const NOISE = /* glsl */ `
float nhash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
uniform highp sampler2D uNoiseTex; // kit.js U: the lattice's random values (512 x 512)
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  ivec2 c = ivec2(i) & 511, d = (c + 1) & 511;
  return mix(mix(texelFetch(uNoiseTex, c, 0).r, texelFetch(uNoiseTex, ivec2(d.x, c.y), 0).r, f.x),
             mix(texelFetch(uNoiseTex, ivec2(c.x, d.y), 0).r, texelFetch(uNoiseTex, d, 0).r, f.x), f.y); }
// Clump cells ~0.6 m (Voronoi, off the lattice's axes): three randoms shared by every dab rooted in the cell.
vec2 turfRot(vec2 p){ return vec2(p.x * 0.8 - p.y * 0.6, p.x * 0.6 + p.y * 0.8); } // off the noise lattice's axes: no boxy outlines
vec2 gClumpTo; // (set by turfClump: metres from p to the cell's seed, the heart of the tuft)
float lhash(vec2 i, int k){ return texelFetch(uNoiseTex, (ivec2(i) + ivec2(k * 97, k * 61)) & 511, 0).r; } // a lattice cell's k-th random (the noise table)
vec3 turfClump(vec2 p){
  vec2 q = turfRot(p) / 0.62, i = floor(q), f = fract(q); float best = 9.0; vec2 id = vec2(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y), s = o + vec2(lhash(i + o, 0), lhash(i + o, 1)) * 0.7 + 0.15 - f; float d = dot(s, s);
    if (d < best) { best = d; id = i + o; } }
  vec2 s = (id + vec2(lhash(id, 0), lhash(id, 1)) * 0.7 + 0.15 - q) * 0.62; gClumpTo = vec2(s.x * 0.8 + s.y * 0.6, -s.x * 0.6 + s.y * 0.8);
  return vec3(lhash(id, 2), lhash(id, 3), lhash(id, 4));
}
vec2 gTurfGrad = vec2(0.0); // set by the host's mask field: the ground's slope at the sample
// Kept as a neutral mowing mask; campus lawns use the ordinary turf field.
vec2 ovalMow(vec2 p, float lush){ return vec2(0.0); }
// ---- turf: one description of the grass, shared by the blades (vertex shader) and the ground under and beyond them
// so a blade's root matches the ground colour and the far field matches the blades' average.
// Irrigated lawn -> dry field. The change is carried by tufts, not by a gradient: the coarse lush mask (0..1, metres
// wide) only sets what share of 0.3-2 m clumps is green, and each clump is one or the other with a defined edge, so
// green tufts stand out in the straw and straw tufts in the green. detail (1 near .. 0 far) fades the clump field out
// where it would alias; the blades pass 1.
float lushWarp(vec2 p, float l, float detail){
  float n = vnoise(p * 0.085 + 3.0) * 0.6 + vnoise(p * 0.33 + 11.0) * 0.4;
  float lw = smoothstep(0.2, 0.8, l + (n - 0.5) * 0.4);
  float thr = 0.5, w = 0.012 + 0.29 * (1.0 - detail);
  if (detail > 0.0) { vec2 q = turfRot(p); thr = 0.5 + (vnoise(q * 0.9 + 5.0) * 0.5 + vnoise(q.yx * 2.7 + 2.0) * 0.5 - 0.5) * 0.9 * detail + (vnoise(q * 6.3 + 9.0) - 0.5) * 0.16 * detail; } // (no clump field: its three noises are multiplied by 0)
  return smoothstep(-w, w, lw - thr); }
float lushWarpRef(vec2 p, float l, float detail){ // lushWarp as first written (TURF_REF checks the two agree)
  float n = vnoise(p * 0.085 + 3.0) * 0.6 + vnoise(p * 0.33 + 11.0) * 0.4;
  float lw = smoothstep(0.2, 0.8, l + (n - 0.5) * 0.4);
  vec2 q = turfRot(p); float thr = 0.5 + (vnoise(q * 0.9 + 5.0) * 0.5 + vnoise(q.yx * 2.7 + 2.0) * 0.5 - 0.5) * 0.9 * detail + (vnoise(q * 6.3 + 9.0) - 0.5) * 0.16 * detail, w = 0.012 + 0.29 * (1.0 - detail);
  return smoothstep(-w, w, lw - thr); }
// Bare dirt patches out in the dry fields: a thresholded noise, so they have a drawn, slightly irregular outline.
float turfBareN(vec2 p){ vec2 q = turfRot(p); return vnoise(p * 0.05 + 20.0) * 0.5 + vnoise(q * 0.19 + 7.0) * 0.32 + vnoise(q.yx * 0.83 + 3.0) * 0.18; }
float turfRim(vec2 p, float lush){ return smoothstep(0.6, 0.66, turfBareN(p)) * (1.0 - lush); } // 0..1 over the last ~20 cm before a patch
// Turf cover (0 bare .. 1 grass) from the presence ramp m (0.5 at the edge of whatever the grass meets). Mown lawn runs
// clean up to a walk or curb; dry grass thins out raggedly; the bare patches are cut out of the dry fields.
float turfCover(vec2 p, float m, float lush){
  float n = vnoise(p * 0.7) * 0.5 + vnoise(p * 2.3 + 5.0) * 0.32 + vnoise(p * 6.1 + 9.0) * 0.18;
  float thr = mix(0.5, 0.22, lush), bare = smoothstep(0.66, 0.68, turfBareN(p)) * (1.0 - lush);
  return smoothstep(thr - 0.05, thr + 0.05, m + (n - 0.5) * mix(0.22, 0.0, lush)) * (1.0 - bare); }
// turfCover again, for a host that already has bn = turfBareN(p) (needed only where lush < 1) and shades every pixel of the
// ground: the same value, without the noise a pixel cannot see (irrigated lawn has no ragged edge and no bare patches;
// well off the grass the ramp is 0 whatever the noise says).
float turfCoverB(vec2 p, float m, float lush, float bn){
  float thr = mix(0.5, 0.22, lush);
  if (lush >= 1.0) return smoothstep(thr - 0.05, thr + 0.05, m);
  if (m < thr - 0.17) return 0.0;
  float n = vnoise(p * 0.7) * 0.5 + vnoise(p * 2.3 + 5.0) * 0.32 + vnoise(p * 6.1 + 9.0) * 0.18, bare = smoothstep(0.66, 0.68, bn) * (1.0 - lush);
  return smoothstep(thr - 0.05, thr + 0.05, m + (n - 0.5) * mix(0.22, 0.0, lush)) * (1.0 - bare); }
// Colour drift, all of it in soft world-pinned patches (never per-blade noise): a slow warm/cool and value drift,
// broad darker and lighter patches a few metres across (the brushed fields of the references), and, where detail > 0
// (near), each ~0.6 m clump (turfClump's randoms) its own slight hue and value. Dry fields drift further (straw, greyer straw, a little
// green left in the hollows); the Oval is mown even, in stripes.
vec3 turfTint(vec2 p, float lush, vec3 clump, float detail, out vec2 mow){
  mow = ovalMow(p, lush);
  float a = vnoise(p * 0.026 + 3.0), b = vnoise(p * 0.1 + 31.0), c = vnoise(p * 0.016 + 50.0), dry = 1.0 - lush, even = 1.0 - 0.3 * mow.x;
  vec3 t = mix(vec3(1.04, 1.0, 0.93), vec3(0.955, 1.0, 1.04), a) * (0.95 + 0.1 * (a * 0.6 + b * 0.4));
  t *= mix(vec3(1.0), mix(vec3(1.05, 1.0, 0.93), vec3(0.9, 0.97, 0.92), smoothstep(0.3, 0.75, c * 0.65 + b * 0.35)), dry);
  vec2 q = turfRot(p); float pn = vnoise(q * 0.075 + 40.0) * 0.6 + vnoise(q.yx * 0.21 + 9.0) * 0.4;
  t *= mix(vec3(1.0), vec3(0.8, 0.86, 0.9), smoothstep(0.5, 0.66, pn) * mix(0.9, 0.82, lush) * even); // darker, cooler patches
  t *= 1.0 + 0.07 * smoothstep(0.46, 0.3, pn) * even;                                                // and a few lighter ones
  t *= mix(vec3(1.0), (0.93 + 0.14 * clump.z) * mix(vec3(1.045, 1.0, 0.9), vec3(0.95, 1.0, 1.07), clump.y), detail * even * mix(1.0, 0.75, lush));
  return t * mix(vec3(1.0), vec3(0.93, 0.97, 1.0) * (0.94 + 0.12 * mow.y), mow.x); }
// Wind: broad gusts drifting downwind, long across the wind; inside one the turf is laid over and lighter.
float gustAt(vec2 p, vec2 wd, float t){
  vec2 q = vec2(dot(p, wd), dot(p, vec2(-wd.y, wd.x)));
  float n = vnoise(vec2(q.x * 0.05 - t * 0.3, q.y * 0.021 + 2.0)) * 0.65 + vnoise(vec2(q.x * 0.13 - t * 0.5, q.y * 0.055 + 7.0)) * 0.35;
  return smoothstep(0.48, 0.78, n); }
// The turf's flat colour: the half-tone mix in the tint of its patch and clump, lighter inside a gust. The ground
// shader paints exactly this, and a dab's body is exactly this at its root, so dabs and ground are one paint.
float turfClumpK(float d){ return smoothstep(0.4, 0.14, d); } // a clump's own hue is strongest at its heart (d = metres from the seed) and gone at its border: soft blots, no cell outlines
float turfHeart(float lush, vec2 mow, vec3 clump){ return (1.0 - 0.6 * lush) * (1.0 - mow.x) * smoothstep(0.3, 0.9, clump.x) * smoothstep(0.26, 0.04, length(gClumpTo)); } // 0..1: the shaded heart of the fuller tufts (after turfClump)
// Brush strokes laid along the wind, pinned to the world: short touches a little lighter or darker than the wash
// (-1..1), so open turf seen from above or across a field is brushed, not a flat fill.
float turfBrush(vec2 p, vec2 wd){
  vec2 q = vec2(dot(p, wd), dot(p, vec2(-wd.y, wd.x))); q += (vec2(vnoise(p * 0.23 + 5.0), vnoise(p * 0.19 + 23.0)) - 0.5) * vec2(3.0, 3.2); // strokes wander: no rows
  float a = vnoise(q * vec2(1.3, 3.6) + 3.0), b = vnoise(turfRot(q) * vec2(0.42, 0.7) + 13.0);
  return (smoothstep(0.38, 0.62, a) - 0.5) * 1.1 + (smoothstep(0.3, 0.7, b) - 0.5) * 0.9; }
vec3 turfColor(vec3 mid, vec3 light, vec3 tint, float gust, float sheen){ return mix(mid, light, gust * sheen * 0.45) * tint; }
`;
export function field(expr) {
  const js = new Function(
    "x",
    "z",
    `const {sin,cos,exp,sqrt,min,max,abs,pow,floor}=Math;
    const clamp=(v,a,b)=>min(max(v,a),b), mix=(a,b,t)=>a+(b-a)*t, length2=(x,z)=>Math.hypot(x,z);
    const smoothstep=(a,b,v)=>{const t=clamp((v-a)/(b-a),0,1);return t*t*(3-2*t);};
    return ${expr};`,
  );
  return {
    js,
    glsl: (name) =>
      `float ${name}(vec2 p){ float x = p.x, z = p.y; return ${expr}; }\n`,
  };
}

export function terrain(
  h,
  colors,
  { size = 800, seg = 240, y0 = -2, y1 = 10 } = {},
) {
  const g = new THREE.PlaneGeometry(size, size, seg, seg);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, h.js(p.getX(i), p.getZ(i)));
  g.computeVertexNormals();
  return new THREE.Mesh(g, styleMat(colors[0], colors[1], y0, y1));
}

// ---------------------------------------------------------------- grass
// Painted grass: brush dabs, not hairs. Each instance is one wide, soft, opaque leaf-shaped dab (5-7 vertices, no
// texture, no discard) on a tile that wraps around the player. The colour is the turf's own (turfTint / turfColor,
// shared with the ground shader), so the ground between dabs is the same paint and only silhouettes, roots and lit
// tips read as strokes. Three mixes: colors/dry = [shaded root, half-tone (= the ground), light tip]. Dabs of one
// ~0.6 m clump (turfClump) share a lean, a height and a hue; value lives in broad soft patches (turfTint).
// Options (grasslab.html tunes them through foliage-presets.js):
//   spacing (m, jittered grid), radius (tile half-size), inner (hole for a denser ring inside), segs (2 or 3 rows),
//   bladeH (dry-field height, m), lawn (x on watered lawn; the Oval is mown shorter still), bladeW (m, on lawn),
//   dryW (x on dry grass: long thin strokes), tuft (0..1: dabs gather into tufts), heightVar,
//   lean (rad at the tip), thin (share of dabs dropped toward the rim, by rank: whole dabs go, none shrink to grain),
//   grow (width gained per metre from the camera: far things are painted with fewer, larger touches),
//   gust (wind speed), sheen (how much a gust lightens the turf), rootShade / tipLight (strength of the two other
//   mixes near the camera), backlight (translucent glow looking toward the sun), glow (HDR push for the bloom pass),
//   flowers / stalks (share of dabs that are a small flower on lawn / a seed head in dry grass, in patches),
//   push (1 = dabs part around the feet and wheels given to userData.tread and spring back).
export const TREADS = 8;
export function grass({
  height,
  mask,
  colors,
  lush = null,
  dry = null,
  spacing = 0.2,
  radius = 16,
  inner = 0,
  segs = 3,
  bladeH = 0.4,
  bladeW = 0.05,
  dryW = 0.7,
  tuft = 0.4,
  lawn = 0.3,
  heightVar = 0.6,
  lean = 0.5,
  thin = 0.6,
  grow = 0.06,
  gust = 0.8,
  sheen = 0.5,
  rootShade = 0.8,
  tipLight = 0.8,
  backlight = 0.5,
  glow = 0.2,
  flowers = 0,
  stalks = 0,
  push = 0,
}) {
  const rows =
    segs >= 3
      ? [
          [0, 0.3],
          [0.38, 0.5],
          [0.76, 0.36],
        ]
      : [
          [0, 0.36],
          [0.55, 0.5],
        ]; // [height, half-width]: a leaf-shaped dab
  const pos = [],
    idx = [];
  for (const [y, w] of rows) pos.push(-w, y, 0, w, y, 0);
  pos.push(0, 1, 0);
  for (let i = 0; i < rows.length - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  idx.push((rows.length - 1) * 2, (rows.length - 1) * 2 + 1, rows.length * 2);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  const n = Math.round((2 * radius) / spacing),
    count = n * n,
    s = (2 * radius) / n;
  const off = new Float32Array(count * 2),
    rnd = new Float32Array(count * 4);
  const cells = Array.from({ length: count }, (_, k) => k); // shuffled, so dropping the tail (lower quality) thins evenly
  for (let k = count - 1; k > 0; k--) {
    const j = Math.floor(Math.random() * (k + 1));
    [cells[k], cells[j]] = [cells[j], cells[k]];
  }
  cells.forEach((cell, i) => {
    off[i * 2] = -radius + ((cell % n) + 0.1 + Math.random() * 0.8) * s;
    off[i * 2 + 1] =
      -radius + (Math.floor(cell / n) + 0.1 + Math.random() * 0.8) * s;
    rnd.set(
      [Math.random(), Math.random(), Math.random(), Math.random()],
      i * 4,
    );
  });
  geo.setAttribute("aOffset", new THREE.InstancedBufferAttribute(off, 2));
  geo.setAttribute("aRand", new THREE.InstancedBufferAttribute(rnd, 4));
  geo.instanceCount = count;
  const C = (hex) => ({ value: new THREE.Color(hex) }),
    D = dry ?? colors;
  const tread = Array.from({ length: TREADS }, () => new V3(0, 0, 0));
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    defines: push > 0 ? { TREAD: 1 } : {},
    uniforms: {
      ...U,
      ...height.uniforms,
      ...mask.uniforms,
      ...lush?.uniforms,
      uCenter: { value: new V3() },
      uHole: { value: new V3() },
      uRadius: { value: radius },
      uInner: { value: inner },
      uBladeH: { value: bladeH },
      uBladeW: { value: bladeW },
      uLawn: { value: lawn },
      uDryW: { value: dryW },
      uTuft: { value: tuft },
      uHeightVar: { value: heightVar },
      uLean: { value: lean },
      uThin: { value: thin },
      uGrow: { value: grow },
      uGust: { value: gust },
      uSheenAmt: { value: sheen },
      uRootShade: { value: rootShade },
      uTipLight: { value: tipLight },
      uBacklight: { value: backlight },
      uGlow: { value: glow },
      uFlowers: { value: flowers },
      uStalks: { value: stalks },
      uTread: { value: tread },
      uShadeT: C(colors[0]),
      uMidT: C(colors[1]),
      uLightT: C(colors[2]),
      uDryShadeT: C(D[0]),
      uDryMidT: C(D[1]),
      uDryLightT: C(D[2]),
    },
    vertexShader: /* glsl */ `
    uniform float uTime, uRadius, uInner, uBladeH, uBladeW, uLawn, uDryW, uTuft, uHeightVar, uLean, uThin, uGrow, uGust, uSheenAmt, uRootShade, uTipLight, uBacklight, uGlow, uFlowers, uStalks, uShadowOn;
    uniform vec3 uCenter, uHole, uLightDir, uShadeT, uMidT, uLightT, uDryShadeT, uDryMidT, uDryLightT, uTread[${TREADS}]; uniform vec2 uWind;
    attribute vec2 aOffset; attribute vec4 aRand;
    varying vec3 vWorld, vBody, vRootC, vTipC; varying float vH, vNL, vBack;
    ${GLSL_LIB}${NOISE}${height.glsl("terrainH")}${mask.glsl("grassMask")}${lush ? lush.glsl("grassLush") : "float grassLush(vec2 p){ return 1.0; }\n"}
    void main(){
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // (a dropped dab: all its vertices off-screen)
      float span = 2.0 * uRadius;
      vec2 wxz = aOffset + span * floor((uCenter.xz - aOffset) / span + 0.5);
      #ifndef GRASS_REF
      // Most dabs of the tile are not in the picture, and each costs ~40 noise lookups a vertex below. Dropped here, before
      // any of it: dabs that cannot reach the view (further outside it than a dab's own reach: its height, its width, the
      // tuft's pull), and dabs the rank test below is certain to drop (within the metre a tuft can pull one).
      { vec3 r0 = vec3(wxz.x, terrainH(wxz), wxz.y); vec4 cp = projectionMatrix * viewMatrix * vec4(r0, 1.0);
        float reach = 1.5 + uBladeH * (1.0 + uHeightVar) * 2.0 + uBladeW * 1.5 * (1.0 + uGrow * distance(r0, cameraPosition)) * max(uDryW, 1.0), cm = reach * max(projectionMatrix[0][0], projectionMatrix[1][1]);
        if (cp.w < -reach || abs(cp.x) > cp.w + cm || abs(cp.y) > cp.w + cm) return;
        float keepMax = (1.0 - uThin * smoothstep(uRadius * 0.5, uRadius * 1.7, max(distance(wxz, cameraPosition.xz) - 1.0, 0.0))) * (1.0 - smoothstep(0.8, 0.98, max(length(wxz - uCenter.xz) - 1.0, 0.0) / uRadius));
        if (keepMax <= aRand.w) return; }
      #endif
      // tufts: dabs gather toward the heart of their clump, stand taller there and splay out of it
      vec3 cl = turfClump(wxz); vec2 to = gClumpTo * uTuft * (0.5 + 0.5 * cl.x) * (1.0 - ovalMow(wxz, 1.0).x); float tod = length(gClumpTo);
      wxz += to;
      float dn = length(wxz - uCenter.xz) / uRadius;
      // whole dabs drop out by rank toward the rim (and come in by rank round the inner ring's edge)
      float keep = (1.0 - uThin * smoothstep(uRadius * 0.5, uRadius * 1.7, distance(wxz, cameraPosition.xz))) * (1.0 - smoothstep(0.8, 0.98, dn));
      if (uInner > 0.) keep *= smoothstep(uInner * 0.7, uInner * 1.02, length(wxz - uHole.xz));
      float alive = smoothstep(0.0, 0.1, keep - aRand.w);
      if (alive <= 0.0) return;
      float m = grassMask(wxz);
      if (m < 0.54) return;
      float lu = lushWarp(wxz + (gClumpTo - to) * step(0.001, uTuft), grassLush(wxz), smoothstep(0.72, 0.97, m)); // at the tuft's heart: a whole tuft is lawn or straw, so the two interleave as tufts
      float cover = turfCover(wxz, m, lu) * smoothstep(0.54, 0.92, m) * (1.0 - 0.6 * turfRim(wxz, lu));
      if (cover < 0.02 || (uInner > 0. && cover < 0.8)) return; // (the far ring's large dabs keep off ragged edges: no teeth along a dirt patch)
      vec2 mow; vec3 tint = turfTint(wxz, lu, cl, turfClumpK(length(gClumpTo - to)), mow);
      vec3 root = vec3(wxz.x, terrainH(wxz), wxz.y);
      float camD = distance(root, cameraPosition), nearK = 1.0 - smoothstep(10.0, 34.0, camD);
      float shag = (1.0 - lu) + lu * (1.0 - mow.x) * 0.35; // 0 mown .. 1 dry field: how much clumps differ
      float h = mix(uBladeH, uBladeH * uLawn * (1.0 - 0.45 * mow.x), lu) * (1.0 + uHeightVar * (aRand.y - 0.5) * mix(0.5, 1.0, shag)) * mix(1.0, (0.7 + 0.55 * cl.z) * (1.15 - 0.7 * tod * uTuft), 0.25 + 0.75 * shag);
      h *= cover * alive * smoothstep(0.5, 1.8, camD + max(cameraPosition.y - root.y - 1.2, 0.0)); // no giant blades in the lens
      float w = uBladeW * (0.75 + 0.5 * aRand.z) * (1.0 + uGrow * max(camD - 5.0, 0.0)) * mix(0.55, 1.0, cover) * mix(uDryW, 1.0, lu);
      vec2 wd = normalize(uWind); float ws = length(uWind);
      float g = gustAt(wxz, wd, uTime * uGust);
      // kinds: a small flower held just above the lawn, a seed head standing out of the dry grass (both in patches)
      float fr = fract(aRand.x * 37.0), kind = 0.0, baseY = 0.0, y = position.y, px = position.x;
      if (uFlowers > 0. && lu > 0.5 && mow.x < 0.5 && fr < uFlowers * smoothstep(0.6, 0.72, vnoise(wxz * 0.31 + 9.0)) && cover > 0.9) { kind = 1.0; baseY = h * 0.85; h = 0.028 + 0.014 * aRand.y; w = 0.034 + 0.014 * aRand.z; }
      else if (uStalks > 0. && lu < 0.5 && fr < uStalks * smoothstep(0.45, 0.7, vnoise(wxz * 0.17 + 3.0)) && cover > 0.9) { kind = 2.0; h = h * 1.5 + 0.12; w = 0.05; px *= y > 0.6 ? 1.0 : 0.22; }
      // lean: a clump leans one way (mostly downwind), a gust lays it further over; slow, no flutter
      float ca = cl.x * 6.2831;
      vec2 ld = normalize(wd * 1.0 + vec2(cos(ca), sin(ca)) * 0.6 - gClumpTo / max(tod, 1e-3) * (uTuft * 2.2 * smoothstep(0.03, 0.25, tod)) + (aRand.xz - 0.5) * 0.6);
      float th = (uLean * (0.6 + 0.8 * fract(aRand.y * 5.3)) + ws * (0.1 + 0.5 * g) + sin(uTime * 1.1 + cl.y * 6.2831 + wxz.x * 0.2) * 0.06 * ws) * (kind > 0.5 ? 0.35 : 1.0);
      vec2 part = vec2(0.0);
      #ifdef TREAD
      float press = 0.0; // feet and wheels: dabs under them lie down, dabs beside them part a little; they spring back as the trail fades
      for (int i = 0; i < ${TREADS}; i++) { vec2 aw = wxz - uTread[i].xy; float dd = length(aw), s = uTread[i].z;
        press = max(press, (1.0 - smoothstep(0.1, 0.3, dd)) * s); part += aw / max(dd, 1e-3) * (1.0 - smoothstep(0.18, 0.55, dd)) * s; }
      h *= 1.0 - 0.85 * press; float pl = length(part); if (pl > 1.0) part /= pl;
      #endif
      vec3 L3 = vec3(ld.x, 0.0, ld.y), up = vec3(0.0, 1.0, 0.0);
      float a = th * (0.4 + 0.6 * y), a2 = th * (0.4 + 1.2 * y);
      vec3 wp = root + up * baseY + (L3 * sin(a) + up * cos(a)) * (h * y) + vec3(part.x, 0.0, part.y) * (h * y * y * 0.55);
      // a ribbon turned to the eye round its own spine (so a dab shows its width from the side and from above),
      // then twisted a little so neighbours differ
      vec3 T = normalize(L3 * sin(a2) + up * cos(a2)), V = normalize(cameraPosition - wp), side = cross(T, V);
      float sl = length(side); side = sl > 0.08 ? side / sl : vec3(ld.y, 0.0, -ld.x);
      float tw = (aRand.x - 0.5) * 1.2; side = side * cos(tw) + cross(side, T) * sin(tw);
      wp += side * (px * w);
      // colour: flat mixes per dab. Body = the turf's colour here (exactly the ground's); the root steps to the shade
      // mix, tips that catch the light (more of them inside a gust) step to the light mix. Both ease off with distance.
      vec3 body = turfColor(mix(uDryMidT, uMidT, lu), mix(uDryLightT, uLightT, lu), tint, g, uSheenAmt);
            float lightHere = smoothstep(0.2, 0.5, vnoise(wxz * 0.27 + 60.0) + 0.35 * g); // (in soft patches a few metres wide: calm stretches between)
      float catchL = smoothstep(0.5, 0.85, aRand.y * 0.55 + cl.y * 0.65 + 0.35 * g) * lightHere * uTipLight * mix(0.5, 1.0, nearK) * (1.0 - 0.55 * mow.x); // (a mown lawn stays one calm carpet)
      vBody = body; vRootC = mix(body, mix(uDryShadeT, uShadeT, lu) * tint, uRootShade * nearK * mix(0.6, 0.8, shag) * (1.0 - 0.6 * mow.x));
      vTipC = mix(body, mix(uDryLightT, uLightT, lu) * tint, catchL);
      if (kind > 0.5) { vec3 fc = kind > 1.5 ? mix(uDryLightT, vec3(0.93, 0.86, 0.66), 0.5) * tint : (aRand.z > 0.45 ? vec3(0.93, 0.92, 0.86) : vec3(0.95, 0.8, 0.3)) * mix(0.4, 1.0, min(uShadowOn, 1.0));
        vTipC = fc; if (kind < 1.5) { vBody = fc; vRootC = fc; } }
      float day = min(uShadowOn, 1.0), fwd = max(dot(-V, uLightDir), 0.0);
      vBack = day * (uBacklight * fwd * fwd * fwd + uGlow * (0.3 + 0.7 * fwd * fwd)); // translucency: looking toward the sun the upper blade glows
      vNL = dot(normalize(vec3(-gTurfGrad.x, 1.0, -gTurfGrad.y)), uLightDir); // lit as the ground under it is
      vWorld = wp; vH = y;
      gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
    }`,
    fragmentShader: /* glsl */ `${FOG}${SHADOW}
    uniform vec3 uShadeColor, uSunTint, uLightDir; uniform float uShade;
    ${TOON}
    varying vec3 vWorld, vBody, vRootC, vTipC; varying float vH, vNL, vBack;
    void main(){
      float lit = shadowAt(vWorld + vec3(0.0, 0.06, 0.0));
      vec3 col = mix(mix(vRootC, vBody, smoothstep(0.1, 0.3, vH)), vTipC, smoothstep(0.35, 0.9, vH));
      col = mix(vBody, col, 0.25 + 0.75 * smoothstep(0.1, 0.7, lit)); // in shade the mixes close up: dabs sit quietly, no pale teeth
      col = toonShade(col, vec3(0.0, 1.0, 0.0), vNL, lit, uShade);
      col *= 1.0 + vBack * lit * smoothstep(0.25, 0.85, vH) * vec3(1.25, 1.1, 0.55);
      gl_FragColor = vec4(applyFog(col, vWorld), 1.0);
    }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  // follow(p): centre the tile on p. `ahead` pushes it along the view so few dabs sit behind the camera;
  // `hole` is where an inner ring (a denser tile) is centred, when this tile is the coarse outer one.
  mesh.userData.follow = (p, ahead = null, hole = null) => {
    mat.uniforms.uCenter.value.copy(p);
    if (ahead) mat.uniforms.uCenter.value.add(ahead);
    mat.uniforms.uHole.value.copy(hole ?? mat.uniforms.uCenter.value);
  };
  mesh.userData.density = (k) => {
    geo.instanceCount = Math.round(count * k);
    mesh.visible = geo.instanceCount > 0;
  };
  // tread(dt, feet): feet = [[x, z], ...] pressing the grass now (shoes, wheels). Where they have been stays pressed
  // for a moment and springs back.
  const trail = [];
  let last = null;
  mesh.userData.tread = (dt, feet) => {
    if (!push) return;
    for (const t of trail) t.z = Math.max(0, t.z - dt / 1.1);
    const f0 = feet[0];
    if (f0 && (!last || Math.hypot(f0[0] - last[0], f0[1] - last[1]) > 0.3)) {
      if (last) trail.unshift(new V3(last[0], last[1], 1));
      last = [f0[0], f0[1]];
    }
    trail.length = Math.min(
      trail.length,
      TREADS - Math.min(feet.length, TREADS),
    );
    let i = 0;
    for (const f of feet) if (i < TREADS) tread[i++].set(f[0], f[1], 1);
    for (const t of trail) if (i < TREADS) tread[i++].copy(t);
    for (; i < TREADS; i++) tread[i].set(0, 0, 0);
  };
  return mesh;
}

// ---------------------------------------------------------------- fluffy trees
let leafTex = null;
// Leaf-clump card, painted the Genshin way: a rounded clump outline built from many small pointed
// leaves (almond shapes fanned outward), each lit on its upper-outer edge and darker toward the clump's
// heart. Red = shading term the canopy shader reads; alpha = silhouette (scalloped leaf tips).
export function leafTexture() {
  if (leafTex) return leafTex;
  const S = 256,
    c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d"),
    rnd = (() => {
      let s = 7;
      return () => (s = (s * 16807) % 2147483647) / 2147483647;
    })();
  const leaf = (px, py, ang, len, wid, v) => {
    x.save();
    x.translate(px, py);
    x.rotate(ang);
    x.fillStyle = `rgb(${v},${v},${v})`;
    x.beginPath();
    x.moveTo(0, 0);
    x.quadraticCurveTo(len * 0.5, -wid, len, 0);
    x.quadraticCurveTo(len * 0.5, wid, 0, 0);
    x.fill();
    x.fillStyle = `rgb(${Math.min(255, v + 40)},${Math.min(255, v + 40)},${Math.min(255, v + 40)})`; // lit upper edge
    x.beginPath();
    x.moveTo(len * 0.15, -wid * 0.15);
    x.quadraticCurveTo(len * 0.5, -wid * 0.95, len * 0.95, -wid * 0.05);
    x.quadraticCurveTo(len * 0.5, -wid * 0.45, len * 0.15, -wid * 0.15);
    x.fill();
    x.restore();
  };
  // inner fill so the clump never shows holes at its heart
  x.fillStyle = "rgb(140,140,140)";
  x.beginPath();
  x.arc(S / 2, S / 2, S * 0.3, 0, 7);
  x.fill();
  for (let i = 0; i < 150; i++) {
    // back to front: inner, darker leaves first; rim leaves last and brightest
    const t = i / 150,
      a = rnd() * Math.PI * 2,
      d = S * (0.06 + 0.3 * Math.sqrt(t) * (0.75 + 0.25 * rnd()));
    const px = S / 2 + Math.cos(a) * d,
      py = S / 2 + Math.sin(a) * d * 0.92;
    const up = Math.max(0, -Math.sin(a)) * 30; // top of the clump catches more light
    leaf(
      px,
      py,
      a + (rnd() - 0.5) * (1.8 - t),
      S * (0.08 + 0.05 * rnd()),
      S * (0.032 + 0.016 * rnd()),
      (150 + 60 * t + up + rnd() * 25) | 0,
    ); // gentle core-to-rim ramp
  }
  leafTex = new THREE.CanvasTexture(c);
  leafTex.generateMipmaps = true;
  leafTex.minFilter = THREE.LinearMipmapLinearFilter;
  leafTex.anisotropy = 4;
  return leafTex;
}

// Leaf-cluster card (the fluffy anime-tree look, after github.com/leoawen/fluffytree-threejs): a loose spray of
// small pointed leaves with gaps between them, so a canopy built from many small cards gets a crisp, leafy fringe
// instead of round puffs. Red = per-leaf shading term (lit tips, darker bases); alpha = silhouette.
let clusterTex = null;
export function clusterTexture() {
  if (clusterTex) return clusterTex;
  const S = 256,
    c = document.createElement("canvas");
  c.width = c.height = S;
  const x = c.getContext("2d"),
    rnd = (() => {
      let s = 11;
      return () => (s = (s * 16807) % 2147483647) / 2147483647;
    })();
  const leaf = (px, py, ang, len, wid, v) => {
    x.save();
    x.translate(px, py);
    x.rotate(ang);
    const g = x.createLinearGradient(0, 0, len, 0);
    g.addColorStop(0, `rgb(${v - 50},${v - 50},${v - 50})`);
    g.addColorStop(1, `rgb(${v + 25},${v + 25},${v + 25})`);
    x.fillStyle = g;
    x.beginPath();
    x.moveTo(0, 0);
    x.quadraticCurveTo(len * 0.45, -wid, len, 0);
    x.quadraticCurveTo(len * 0.45, wid, 0, 0);
    x.fill();
    x.restore();
  };
  for (let i = 0; i < 26; i++) {
    // leaves fanned around the spray's centre, upper ones lighter
    const a = rnd() * Math.PI * 2,
      d = S * (0.04 + 0.16 * rnd());
    const px = S / 2 + Math.cos(a) * d,
      py = S / 2 + Math.sin(a) * d,
      up = Math.max(0, -Math.sin(a)) * 40;
    leaf(
      px,
      py,
      a + (rnd() - 0.5) * 0.9,
      S * (0.2 + 0.1 * rnd()),
      S * (0.045 + 0.02 * rnd()),
      (165 + up + rnd() * 30) | 0,
    );
  }
  clusterTex = new THREE.CanvasTexture(c);
  clusterTex.generateMipmaps = true;
  clusterTex.minFilter = THREE.LinearMipmapLinearFilter;
  clusterTex.anisotropy = 4;
  return clusterTex;
}

// Genshin/BotW-style canopy: camera-facing leaf cards scattered on cluster
// surfaces with normals borrowed from the cluster spheres, so the canopy
// shades like a few big soft volumes (shadow / mid / lit) instead of noise.
// Dark inner spheres fill the gaps and cast the canopy's shadow.
export function fluffyTree(
  r,
  {
    trunkH = 5,
    R = 4,
    clusters = 6,
    leaf,
    trunk = ["#3b3328", "#6a5a48"],
    leafSize = 1,
    density = 1,
    sphereSeg = [14, 10],
    fadeFar = 0,
  } = {},
) {
  const g = new THREE.Group();
  const centers = [{ c: new V3(0, trunkH + R * 0.35, 0), r: R * 0.75 }];
  for (let i = 0; i < clusters; i++) {
    const a = r() * Math.PI * 2,
      el = r() * 0.9;
    centers.push({
      c: new V3(
        Math.cos(a) * R * 0.75 * Math.cos(el),
        trunkH + R * 0.2 + Math.sin(el) * R * 0.6,
        Math.sin(a) * R * 0.75 * Math.cos(el),
      ),
      r: R * (0.42 + r() * 0.25),
    });
  }
  if (trunkH > 0) {
    const top = new V3(0, trunkH, 0),
      mid = new V3(
        (r() - 0.5) * R * 0.15,
        trunkH * 0.55,
        (r() - 0.5) * R * 0.15,
      );
    const wood = [
      segGeo(new V3(), mid, R * 0.11, R * 0.09),
      segGeo(mid, top, R * 0.09, R * 0.07),
      at(new THREE.SphereGeometry(R * 0.09, 8, 6), mid.x, mid.y, mid.z),
    ];
    for (const { c } of centers.slice(1))
      wood.push(
        segGeo(
          top.clone().lerp(mid, r() * 0.5),
          c.clone().lerp(top, 0.3),
          R * 0.06,
          R * 0.025,
          5,
        ),
      );
    g.add(
      new THREE.Mesh(
        mergeGeometries(wood),
        styleMat(trunk[0], trunk[1], 0, trunkH + R, {
          local: true,
          camFade: true,
        }),
      ),
    );
  }
  const inner = centers.map(({ c, r: cr }) =>
    at(
      new THREE.SphereGeometry(1, ...sphereSeg),
      c.x,
      c.y,
      c.z,
      cr * 0.82,
      cr * 0.72,
      cr * 0.82,
    ),
  );
  g.add(
    new THREE.Mesh(
      mergeGeometries(inner),
      styleMat(leaf[0], leaf[1], trunkH - R * 0.3, trunkH + R * 1.4, {
        shadeScale: 0.7,
        local: true,
        camFade: true,
        tintVar: 1,
      }),
    ),
  );

  const P = [],
    N = [],
    C = [],
    UV = [],
    RA = [],
    I = [];
  const tc = new V3(0, trunkH + R * 0.3, 0),
    d = new V3();
  let q = 0;
  for (const { c, r: cr } of centers) {
    const n = Math.round(44 * density * (cr / 2) ** 2 + 14);
    for (let k = 0; k < n; k++) {
      do d.set(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1);
      while (d.lengthSq() > 1 || d.lengthSq() < 0.02);
      d.normalize();
      const p = c.clone().addScaledVector(d, cr * (0.72 + r() * 0.3));
      const nrm = p.clone().sub(tc).normalize().lerp(d, 0.55).normalize();
      const rr = r();
      for (const [cx, cy] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        P.push(p.x, p.y, p.z);
        N.push(nrm.x, nrm.y, nrm.z);
        C.push(cx, cy);
        UV.push((cx + 1) / 2, (cy + 1) / 2);
        RA.push(rr);
      }
      I.push(q, q + 1, q + 2, q, q + 2, q + 3);
      q += 4;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
  geo.setAttribute("aCorner", new THREE.Float32BufferAttribute(C, 2));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(UV, 2));
  geo.setAttribute("aRand", new THREE.Float32BufferAttribute(RA, 1));
  geo.setIndex(I);
  const leaves = new THREE.Mesh(
    geo,
    leafMaterial({
      size: R * 0.26 * leafSize,
      leaf,
      baseY: trunkH - R * 0.3,
      topY: trunkH + R * 1.4,
      fadeFar,
    }),
  );
  leaves.frustumCulled = false;
  g.add(leaves);
  return { group: g, leaves, trunkR: trunkH > 0 ? R * 0.14 : R * 0.6 };
}

// Camera-facing leaf cards (geometry: position = card centre, normal = shading normal, aCorner, uv, aRand).
// size = card half-width (m). sway > 0 moves cards exactly like styleMat({ sway }) moves wood, so leaves stay on
// their branches; 0 keeps the older canopy wobble.
// aspect > 1 makes each card an ellipse wider than tall; spin < 1 keeps cards near level (1 = any rotation).
// tex: 'puff' (round painted clumps) or 'cluster' (sprays of small leaves). ramp: 0 = three hard toon bands,
// 1 = one smooth shadow -> mid -> lit gradient across the crown, darkened in cast shadow (fluffytree-threejs).
export function leafMaterial({
  size,
  leaf,
  baseY,
  topY,
  fadeFar = 0,
  sway = 0,
  aspect = 1,
  spin = 1,
  tex = "puff",
  ramp = 0,
  glow = 0,
}) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      ...U,
      uMap: { value: tex === "cluster" ? clusterTexture() : leafTexture() },
      uLeaf: { value: size },
      uRamp: { value: ramp },
      uLeafShade: { value: new THREE.Color(leaf[0]) },
      uLeafMid: { value: new THREE.Color(leaf[1]) },
      uLeafLit: { value: new THREE.Color(leaf[2]) },
      uBaseY: { value: baseY },
      uTopY: { value: topY },
      uFadeFar: { value: fadeFar },
      uLodFade: { value: new THREE.Vector3() },
      uTint: { value: 1 },
      uSway: { value: sway },
      uAspect: { value: aspect },
      uSpin: { value: spin },
      uGlow: { value: glow },
    },
    vertexShader: /* glsl */ `
    uniform float uTime, uLeaf, uFadeFar, uSway, uAspect, uSpin; uniform vec3 uFocus; attribute vec2 aCorner; attribute float aRand;
    varying vec3 vWorld, vN, vOrigin; varying vec2 vUv; varying float vRand, vLY;
    void main(){
      vLY = position.y;
      mat4 M = modelMatrix;
      #ifdef USE_INSTANCING
      M = modelMatrix * instanceMatrix;
      #endif
      vec4 wc = M * vec4(position, 1.0);
      if (uSway > 0.) { float k = uSway * max(wc.y - M[3].y, 0.) * 0.02; // kit.js VS
        wc.x += sin(uTime * 1.4 + M[3].x * 0.3 + wc.y * 0.15) * k; wc.z += cos(uTime * 1.1 + M[3].z * 0.3) * k * 0.7; }
      else { float k = max(wc.y - M[3].y, 0.) * 0.012;
        wc.x += sin(uTime * 1.3 + M[3].x + wc.y * 0.2) * k; wc.z += cos(uTime * 1.0 + M[3].z) * k * 0.6; }
      vWorld = wc.xyz; vOrigin = M[3].xyz; vN = normalize(mat3(M) * normal); vUv = uv; vRand = aRand;
      vec4 mv = viewMatrix * wc;
      float a = (aRand - 0.5) * 6.2831 * uSpin + sin(uTime * 2.0 + aRand * 20.0) * 0.08;
      float fade = uFadeFar > 0. ? 1.0 - smoothstep(uFadeFar * 0.7, uFadeFar, -mv.z) : 1.0; // far canopies fall back to their fill spheres
      // whole cards shrink away near the lens and around the camera-to-character sightline (never a slab in view)
      vec3 ab = uFocus - cameraPosition; float t = dot(wc.xyz - cameraPosition, ab) / max(dot(ab, ab), 1e-4);
      fade *= smoothstep(1.2, 3.8, distance(wc.xyz, cameraPosition));
      if (t > 0.0 && t < 1.0) { float r = mix(4.2, 1.8, t); fade *= smoothstep(r * 0.55, r, distance(wc.xyz, cameraPosition + ab * t)); }
      fade *= max(smoothstep(2.2, 3.4, distance(wc.xz, uFocus.xz)), smoothstep(uFocus.y + 1.6, uFocus.y + 2.8, wc.y)); // head-room pocket
      mv.xy += mat2(cos(a), -sin(a), sin(a), cos(a)) * (aCorner * vec2(sqrt(uAspect), 1.0 / sqrt(uAspect))) * uLeaf * length(M[0].xyz) * fade * (0.8 + 0.4 * fract(aRand * 7.0));
      gl_Position = projectionMatrix * mv;
    }`,
    fragmentShader: /* glsl */ `${FOG}${SHADOW}${CAMFADE}
    uniform sampler2D uMap; uniform vec3 uLeafShade, uLeafMid, uLeafLit, uLightDir, uSunTint; uniform float uBaseY, uTopY, uTint, uRamp, uGlow;
    varying vec3 vWorld, vN, vOrigin; varying vec2 vUv; varying float vRand, vLY;
    void main(){
      vec4 tx = texture2D(uMap, vUv); if (tx.a < 0.5) discard;
      camFade(vWorld); lodFade(vOrigin);
      vec3 n = normalize(vN);
      float sh = shadowAt(vWorld + n * 0.6);
      float l = (dot(n, uLightDir) * 0.5 + 0.5) * mix(0.72, 1.0, sh) + (vRand - 0.5) * 0.16 + (tx.r - 0.7) * 0.3;
      vec3 col = mix(uLeafShade, uLeafMid, smoothstep(0.2, 0.34, l));
      col = mix(col, uLeafLit * uSunTint, smoothstep(0.52, 0.64, l));
      if (uRamp > 0.) {
        float d = dot(n, uLightDir) + (tx.r - 0.7) * 0.55 + (vRand - 0.5) * 0.14;
        vec3 soft = mix(uLeafShade, uLeafMid, smoothstep(-0.75, 0.3, d));
        soft = mix(soft, uLeafLit * uSunTint, smoothstep(0.2, 1.0, d));
        soft = mix(soft * mix(vec3(0.62, 0.7, 0.86), vec3(1.0), 0.25), soft, sh); // cast shadow: darker and cooler
        col = mix(col, soft, uRamp);
      }
      col *= mix(0.82, 1.04, clamp((vLY - uBaseY) / (uTopY - uBaseY), 0., 1.));
      float th = fract(sin(dot(vOrigin.xz, vec2(12.9898, 78.233))) * 43758.5453); // each tree its own hue
      col *= mix(vec3(1.0), mix(vec3(1.06, 1.03, 0.86), vec3(0.88, 0.98, 1.05), th) * (0.92 + 0.14 * fract(th * 7.3)), uTint);
      float back = pow(max(dot(normalize(vWorld - cameraPosition), uLightDir), 0.0), 6.0);
      float day = min(uShadowOn, 1.0); // the glow is sunlight's: none by moonlight
      col += uLeafLit * (0.5 + uGlow * day) * back * sh; // backlit glow
      // sunlit leaves pushed past 1.0, so the bloom pass haloes the bright side of the crown
      if (uGlow > 0.) col *= 1.0 + uGlow * day * sh * smoothstep(0.35, 0.9, dot(n, uLightDir) + (tx.r - 0.7) * 0.5);
      gl_FragColor = vec4(applyFog(col, vWorld), 1.0);
    }`,
  });
}

// ---------------------------------------------------------------- birds
export function birds({
  count = 40,
  center = [0, 0],
  spread = 40,
  y = [12, 40],
  radius = [12, 45],
  color = "#ffffff",
} = {}) {
  const pos = [
    -0.05, 0, 0.22, 0.05, 0, 0.22, 0, 0, -0.25, 0.03, 0, 0.12, 0.03, 0, -0.12,
    0.62, 0, -0.1, -0.03, 0, 0.12, -0.62, 0, -0.1, -0.03, 0, -0.12,
  ];
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const path = new Float32Array(count * 4),
    move = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    path.set(
      [
        center[0] + (Math.random() - 0.5) * spread,
        center[1] + (Math.random() - 0.5) * spread,
        radius[0] + Math.random() * (radius[1] - radius[0]),
        y[0] + Math.random() * (y[1] - y[0]),
      ],
      i * 4,
    );
    move.set(
      [
        Math.random() * 6.28,
        (Math.random() < 0.5 ? -1 : 1) * (6 + Math.random() * 5),
        1 + Math.random() * 3,
        1.2 + Math.random() * 0.6,
      ],
      i * 4,
    );
  }
  geo.setAttribute("aPath", new THREE.InstancedBufferAttribute(path, 4));
  geo.setAttribute("aMove", new THREE.InstancedBufferAttribute(move, 4));
  geo.instanceCount = count;
  const mesh = new THREE.Mesh(
    geo,
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { ...U, uCol: { value: new THREE.Color(color) } },
      vertexShader: /* glsl */ `
    uniform float uTime; attribute vec4 aPath, aMove; varying vec3 vWorld; varying float vShade;
    void main(){
      float a = aMove.x + uTime * aMove.y / aPath.z;
      vec3 c = vec3(aPath.x + cos(a) * aPath.z, aPath.w + sin(uTime * 0.4 + aMove.x) * aMove.z, aPath.y + sin(a) * aPath.z);
      vec3 fwd = vec3(-sin(a), 0.0, cos(a)) * sign(aMove.y);
      vec3 right = normalize(cross(fwd, vec3(0.0, 1.0, 0.0)));
      float flap = sin(uTime * 9.0 + aMove.x * 5.0);
      vec3 p = position * aMove.w;
      p.y += abs(position.x) * flap * 0.9 * aMove.w;
      vec3 wp = c + right * p.x + vec3(0.0, p.y, 0.0) + fwd * p.z;
      vWorld = wp; vShade = 0.86 + 0.14 * flap;
      gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
    }`,
      fragmentShader: /* glsl */ `${FOG}
    uniform vec3 uCol; varying vec3 vWorld; varying float vShade;
    void main(){ gl_FragColor = vec4(applyFog(uCol * vShade, vWorld), 1.0); }`,
    }),
  );
  mesh.frustumCulled = false;
  return mesh;
}

// ---------------------------------------------------------------- footprints
// Ring buffer of oval prints dropped every stride; they fade out over `life` seconds.
export function footprints(
  height,
  { max = 500, life = 60, color = "#6f8fd0", stride = 0.72 } = {},
) {
  const geo = new THREE.PlaneGeometry(0.2, 0.34);
  geo.rotateX(-Math.PI / 2);
  const birth = new THREE.InstancedBufferAttribute(
    new Float32Array(max).fill(-1e5),
    1,
  );
  geo.setAttribute("aBirth", birth);
  const mesh = new THREE.InstancedMesh(
    geo,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      uniforms: {
        ...U,
        uLife: { value: life },
        uPrint: { value: new THREE.Color(color) },
      },
      vertexShader: /* glsl */ `
    uniform float uTime; attribute float aBirth; varying vec2 vUv; varying float vAge; varying vec3 vWorld;
    void main(){ vUv = uv; vAge = uTime - aBirth; vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
      vWorld = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
      fragmentShader: /* glsl */ `${FOG}
    uniform vec3 uPrint; uniform float uLife; varying vec2 vUv; varying float vAge; varying vec3 vWorld;
    void main(){
      vec2 q = (vUv - 0.5) * vec2(2.0, 2.0);
      float a = 1.0 - smoothstep(0.75, 1.0, length(q));
      float fade = 1.0 - clamp(vAge / uLife, 0.0, 1.0);
      vec3 col = mix(uPrint, uPrint * 0.8, smoothstep(-0.6, 0.6, q.y));
      gl_FragColor = vec4(applyFog(col, vWorld), a * fade * 0.8);
    }`,
    }),
    max,
  );
  mesh.frustumCulled = false;
  const m = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    e = new THREE.Euler(),
    one = new V3(1, 1, 1),
    p = new V3();
  let i = 0,
    acc = 0,
    foot = 1;
  mesh.userData.update = (dt, t, st) => {
    if (st.speed < 0.5) return;
    acc += st.speed * dt;
    if (acc < stride) return;
    acc = 0;
    foot = -foot;
    const f = st.facing,
      side = 0.13 * foot;
    p.set(st.pos.x + Math.cos(f) * side, 0, st.pos.z - Math.sin(f) * side);
    p.y = height.js(p.x, p.z) + 0.05;
    m.compose(p, q.setFromEuler(e.set(0, f, 0)), one);
    mesh.setMatrixAt(i, m);
    birth.setX(i, t);
    i = (i + 1) % max;
    mesh.instanceMatrix.needsUpdate = true;
    birth.needsUpdate = true;
  };
  return mesh;
}

// One layer ('near' | 'far') of a grass preset (foliage-presets.js) on a turf ({ height, mask, lush? }).
export function grassLayer(G, turf, layer) {
  return grass({
    colors: G.lush,
    dry: G.dry,
    height: turf.height,
    mask: turf.mask,
    lush: turf.lush,
    ...G.shared,
    ...G[layer],
  });
}
