// Water: every fountain basin, pool and pond on the map, in three draw calls.
//   1. the surfaces: one merged mesh, one material. Clear aqua over a basin's own floor, swimming-pool blue with the
//      floor, lane lines and walls painted below the surface (parallax by depth, no refraction pass), a white contact
//      line along walls, a drifting caustic net, thin painted ripple lines, the sky's colour by Fresnel (the sky
//      function the dome draws, no reflection pass) and a few HDR glints toward the sun. World-pinned; the net melts
//      into its mip average with distance, so nothing shimmers.
//   2. the jets: instanced ribbons on real ballistic arcs (leave at v0, fall at 9.8 m/s2), streaks sliding along them
//      at the water's own speed, breaking into drops near the end, with a foam ring where each lands.
//   3. the splashes: one pooled instanced mesh of drops and foam (ballistic in the vertex shader, so a live splash
//      costs the CPU nothing), hidden while none is alive. Ripple rings from feet, wheels and strokes are eight
//      uniforms read by the surface.
// Look, after: The Wind Waker / Super Mario Sunshine (a scrolling cell-line caustic texture, foam rings round
// whatever stands in the water), Genshin Impact and Breath of the Wild (colour by depth, edge foam, thresholded sun
// sparkles), Ponyo and Shinkai's pools (flat saturated blue, crisp white shapes).
//
// Fountain presets and mapped ponds register their water and jets before
// createWater() builds the merged meshes. A body: { x, z, y (surface), rot, shape: 'rect' | 'poly', hu, hv | r, n, a0,
// depth, kind: 0 clear over a real floor | 1 painted floor, floor: colour, lanes, island, dig, decor }.
import * as THREE from "three";
import { U, FOG, SHADOW } from "./kit.js";

const BODIES = [],
  JETS = [];
const G = 9.8;
export function addWater(b) {
  const o = {
    rot: 0,
    depth: 0.3,
    kind: 0,
    floor: "#cfe2dc",
    island: 0,
    lanes: null,
    dig: false,
    decor: false,
    n: 0,
    a0: 0,
    hu: 0,
    hv: 0,
    r: 0,
    ...b,
  };
  if (o.shape === "poly") {
    o.ap = o.r * Math.cos(Math.PI / o.n);
    o.reach = o.r;
  } else {
    o.shape = "rect";
    o.reach = Math.hypot(o.hu, o.hv);
  }
  o.c = Math.cos(o.rot);
  o.s = Math.sin(o.rot);
  o.deep = o.depth >= 1;
  o.bottom = o.y - o.depth;
  BODIES.push(o);
  return o;
}
// a stream: leaves p at velocity v (m/s), falls until it meets the height `land`
export function addJet(j) {
  JETS.push({ w: 0.05, grow: 1, breakup: 0.6, ring: 0, foam: 0, ...j });
}
// a four-cornered outline (a mapped pond) as its best-fit rectangle
export function addWaterQuad(pts, o) {
  const cx = pts.reduce((s, p) => s + p[0], 0) / 4,
    cz = pts.reduce((s, p) => s + p[1], 0) / 4;
  const e = [0, 1, 2, 3].map((i) => [
      pts[(i + 1) % 4][0] - pts[i][0],
      pts[(i + 1) % 4][1] - pts[i][1],
    ]),
    L = e.map((v) => Math.hypot(...v));
  const k = L[0] + L[2] > L[1] + L[3] ? 0 : 1,
    rot = Math.atan2(e[k][1], e[k][0]);
  return addWater({
    shape: "rect",
    x: cx,
    z: cz,
    rot,
    hu: (L[k] + L[k + 2]) / 4,
    hv: (L[1 - k] + L[3 - k]) / 4,
    ...o,
  });
}
// A fountain from fountains.js (f.water, f.jets: in the preset's frame) placed by its frame matrix (landmarks-campus.js frame().M)
export function addFountain(f, M) {
  const e = M.elements,
    rot = Math.atan2(e[2], e[0]),
    c = Math.cos(rot),
    s = Math.sin(rot);
  const P = (u, y, v) => [
    e[12] + u * c - v * s,
    e[13] + y,
    e[14] + u * s + v * c,
  ];
  for (const b of f.water ?? []) {
    const [x, y, z] = P(b.u ?? 0, b.y, b.v ?? 0);
    addWater({ ...b, x, y, z, rot });
  }
  for (const j of f.jets ?? [])
    addJet({
      ...j,
      p: P(j.p[0], j.p[1], j.p[2]),
      v: [j.v[0] * c - j.v[2] * s, j.v[1], j.v[0] * s + j.v[2] * c],
      land: e[13] + j.land,
    });
}
export function clearWater() {
  BODIES.length = 0;
  JETS.length = 0;
}

const local = (b, x, z) => {
  const dx = x - b.x,
    dz = z - b.z;
  return [dx * b.c + dz * b.s, -dx * b.s + dz * b.c];
};
const edge = (b, u, v) => {
  // metres inside the outline (negative outside)
  if (b.shape === "rect")
    return Math.min(b.hu - Math.abs(u), b.hv - Math.abs(v));
  const st = (2 * Math.PI) / b.n;
  let a = Math.atan2(u, v) - b.a0;
  a = a - Math.floor(a / st) * st - st / 2;
  return b.ap - Math.hypot(u, v) * Math.cos(a);
};

// ---- the one small texture everything reads (256, tiling): r = distance to the nearest cell wall (the caustic net,
// thresholded in the shader so its lines stay crisp at any size), g = distance to the cell's centre (glints), b, a =
// two slow noises (the drift that bends the net, ragged foam, streaks in the jets).
function waterTexture(N = 256) {
  let sd = 4711;
  const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  const K = 6,
    pts = Float32Array.from({ length: K * K * 2 }, rnd);
  const lat = (P) => Float32Array.from({ length: P * P }, rnd),
    LB = [lat(5), lat(11)],
    LA = [lat(7), lat(16)];
  const vn = (L, P, x, y) => {
    const xi = Math.floor(x),
      yi = Math.floor(y),
      fx = x - xi,
      fy = y - yi,
      u = fx * fx * (3 - 2 * fx),
      v = fy * fy * (3 - 2 * fy);
    const g = (i, j) => L[(((j % P) + P) % P) * P + (((i % P) + P) % P)];
    return (
      (g(xi, yi) * (1 - u) + g(xi + 1, yi) * u) * (1 - v) +
      (g(xi, yi + 1) * (1 - u) + g(xi + 1, yi + 1) * u) * v
    );
  };
  const WX = [lat(9), lat(19)],
    WY = [lat(9), lat(19)],
    d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const U0 = (x + 0.5) / N,
        V0 = (y + 0.5) / N; // the cells are laid in a bent domain, so their walls curve like light on a pool floor, not like tiles
      const u =
          U0 * K +
          0.55 * (vn(WX[0], 9, U0 * 9, V0 * 9) - 0.5) +
          0.3 * (vn(WX[1], 19, U0 * 19, V0 * 19) - 0.5),
        v =
          V0 * K +
          0.55 * (vn(WY[0], 9, U0 * 9, V0 * 9) - 0.5) +
          0.3 * (vn(WY[1], 19, U0 * 19, V0 * 19) - 0.5);
      const ix = Math.floor(u),
        iy = Math.floor(v);
      let f1 = 9,
        f2 = 9;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const cx = ix + i,
            cy = iy + j,
            k = ((((cy % K) + K) % K) * K + (((cx % K) + K) % K)) * 2,
            dd = Math.hypot(
              cx + 0.15 + 0.7 * pts[k] - u,
              cy + 0.15 + 0.7 * pts[k + 1] - v,
            );
          if (dd < f1) {
            f2 = f1;
            f1 = dd;
          } else if (dd < f2) f2 = dd;
        }
      const o = (y * N + x) * 4,
        U01 = (x + 0.5) / N,
        V01 = (y + 0.5) / N;
      d[o] = Math.min(255, (f2 - f1) * 255);
      d[o + 1] = Math.min(255, f1 * 255);
      d[o + 2] =
        255 *
        (0.62 * vn(LB[0], 5, U01 * 5, V01 * 5) +
          0.38 * vn(LB[1], 11, U01 * 11, V01 * 11));
      d[o + 3] =
        255 *
        (0.6 * vn(LA[0], 7, U01 * 7, V01 * 7) +
          0.4 * vn(LA[1], 16, U01 * 16, V01 * 16));
    }
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------- the surface
const SURF_VS = /* glsl */ `
attribute vec4 aL, aShape, aP, aLane; attribute vec3 aCol;
varying vec3 vWorld, vCol; varying vec4 vL, vShape, vP, vLane;
void main(){ vL = aL; vShape = aShape; vP = aP; vLane = aLane; vCol = aCol; vWorld = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;
const SURF_FS = (low) => /* glsl */ `${FOG}${low ? "" : SHADOW}
uniform vec3 uLightDir, uSunTint, uDeep; uniform float uWT, uNight, uRingOn;
uniform sampler2D uWaterTex; uniform vec4 uRings[8];
varying vec3 vWorld, vCol; varying vec4 vL, vShape, vP, vLane;
float edgeDist(vec2 l){
  if (vShape.z < 0.5) return min(vShape.x - abs(l.x), vShape.y - abs(l.y));
  float st = 6.2831853 / vShape.z, a = mod(atan(l.x, l.y) - vShape.w, st) - 0.5 * st;
  return vShape.x - length(l) * cos(a); }
float ringFoam(float t, float aaD){ // ripple rings from feet, wheels and strokes: each opens at about 1 m/s and fades in 2.2 s
  float foam = 0.0;
  if (uRingOn > 0.5) for (int i = 0; i < 8; i++) { vec4 r = uRings[i]; float age = t - r.z;
    if (age <= 0.0 || age > 2.2 || r.w <= 0.0) continue;
    float x = distance(vWorld.xz, r.xy) - (0.12 + age * (0.75 + 0.35 * r.w)), k = 1.0 - age / 2.2, w = 0.02 + 0.03 * r.w * k;
    foam = max(foam, max(1.0 - smoothstep(w, w + aaD * 1.5 + 0.01, abs(x)), (1.0 - smoothstep(w * 0.6, w * 0.6 + aaD * 1.5 + 0.01, abs(x + 0.22 + age * 0.25))) * 0.7) * k * k * min(r.w, 1.0) * 0.8); }
  return foam; }
void main(){
  vec3 toCam = cameraPosition - vWorld; float dist = length(toCam); vec3 V = toCam / dist;
  float depth = vP.x, t = uWT, near = 1.0 - smoothstep(60.0, 170.0, dist);
  float d = edgeDist(vL.xy), aaD = max(fwidth(d), 0.004);
  float vy = max(V.y, 0.22), path = depth / vy;
  vec2 off = -V.xz / vy * depth * 0.7, pf = vWorld.xz + off; // where the eye's ray meets the floor (bent as water bends it)
  const vec3 WHITE = vec3(0.94, 0.975, 1.0);
#ifdef LOW_WATER
  vec3 col = vP.y > 0.5 ? mix(vec3(0.07, 0.42, 0.78), vCol * vec3(0.55, 0.9, 0.97), exp(-path * 0.33)) : mix(vCol * vec3(0.62, 0.93, 0.96), vec3(0.16, 0.55, 0.72), 1.0 - exp(-path * 0.9));
  float alpha = vP.y > 0.5 ? 1.0 : 1.0 - 0.6 * exp(-path * 1.1);
  float foam = 1.0 - smoothstep(0.05, 0.05 + aaD * 1.5, d);
  if (vP.z > 0.0) foam = max(foam, 1.0 - smoothstep(0.05, 0.05 + aaD * 1.5, length(vL.xy) - vP.z));
  foam = clamp(max(foam, ringFoam(t, aaD)), 0.0, 1.0);
  col = mix(col, WHITE, foam) * mix(uDeep, uSunTint, 0.8);
  float F = 0.03 + 0.6 * pow(1.0 - max(V.y, 0.0), 4.0);
  col = mix(col, airColor(reflect(-V, vec3(0.0, 1.0, 0.0)), max(V.y, 0.0)), F * (1.0 - foam));
  gl_FragColor = vec4(applyFog(col, vWorld), max(alpha, max(foam, F)));
#else
  vec4 wz = texture2D(uWaterTex, pf * 0.097 + vec2(t * 0.019, -t * 0.014)); // the slow drift
  vec2 warp = wz.ba - 0.5;
  float cs = mix(0.3, 0.15, smoothstep(0.4, 2.0, depth));
  vec4 net = texture2D(uWaterTex, pf * cs + warp * 0.17 + vec2(-t * 0.013, t * 0.017));
  float sh = shadowAt(vWorld + vec3(0.0, 0.06, 0.0)), sun = clamp(sh, 0.0, 1.0) * (1.0 - uNight);
  float cw = 0.025 + 0.05 * wz.a; // the net's lines swell and thin as the drift passes, and whole stretches go dark
  float caus = (1.0 - smoothstep(cw, cw + 0.045, net.r)) * smoothstep(0.3, 0.55, wz.b + 0.25 * wz.a) * near * sun; // light gathered along the cell walls, on the floor
  vec3 col; float alpha;
  if (vP.y > 0.5) { // painted floor: tile, lane lines, the walls where the bent ray runs out of floor
    vec2 lf = vL.xy + vec2(off.x * vL.z + off.y * vL.w, off.y * vL.z - off.x * vL.w);
    float df = edgeDist(lf); vec3 fl = vCol;
    if (vLane.x > 0.0) {
      float ac = vLane.y > 0.5 ? lf.x : lf.y, al = vLane.y > 0.5 ? lf.y : lf.x, hc = vLane.y > 0.5 ? vShape.x : vShape.y, ha = vLane.y > 0.5 ? vShape.y : vShape.x;
      float c = abs(fract((ac + hc) / vLane.x) - 0.5) * vLane.x, aw = 0.03 + dist * 0.0025;
      float ln = (1.0 - smoothstep(vLane.z, vLane.z + aw, c)) * (1.0 - smoothstep(ha - 2.1, ha - 2.0, abs(al)));
      ln = max(ln, (1.0 - smoothstep(0.5, 0.5 + aw, c)) * (1.0 - smoothstep(vLane.z, vLane.z + aw, abs(abs(al) - (ha - 2.0) + vLane.z)))); // the T at each end
      fl = mix(fl, vec3(0.03, 0.11, 0.33), ln * 0.92 * mix(0.55, 1.0, near));
    }
    float wall = smoothstep(0.0, -0.05, df);
    fl = mix(fl * (1.0 + caus * 0.55), vCol * vec3(0.74, 0.86, 0.93), wall);
    col = mix(vec3(0.045, 0.36, 0.72), fl * vec3(0.55, 0.9, 0.97), exp(-path * 0.33));
    alpha = 1.0;
  } else { // clear water over the basin's own floor
    col = mix(vCol * vec3(0.62, 0.93, 0.96), vec3(0.16, 0.55, 0.72), 1.0 - exp(-path * 0.9)) * (1.0 + caus * 0.5);
    alpha = max(1.0 - 0.66 * exp(-path * 1.1), caus * 0.6);
  }
  // foam: the contact line along the walls (and round what stands in the middle), one thin loose line off it, rings
  float foam = 1.0 - smoothstep(0.05, 0.05 + aaD * 1.5, d + warp.x * 0.07);
  float l2 = abs(d + warp.y * 0.16 - 0.24 - 0.04 * sin(t * 0.9 + vP.w));
  foam = max(foam, (1.0 - smoothstep(0.012, 0.012 + aaD * 1.5, l2)) * smoothstep(0.42, 0.56, wz.a) * near * 0.85);
  if (vP.z > 0.0) { float di = length(vL.xy) - vP.z;
    foam = max(foam, 1.0 - smoothstep(0.06, 0.06 + aaD * 1.5, di + warp.x * 0.1));
    foam = max(foam, (1.0 - smoothstep(0.014, 0.014 + aaD * 1.5, abs(di + warp.y * 0.2 - 0.3 - 0.05 * sin(t * 1.1)))) * smoothstep(0.4, 0.55, wz.a) * near * 0.85); }
  foam = max(foam, ringFoam(t, aaD));
  foam = clamp(foam, 0.0, 1.0);
  col = mix(col, WHITE, foam);
  col *= mix(uDeep, uSunTint, smoothstep(0.25, 0.75, sh)) * max(sh, 1.0); // sun or open shade (kit.js TOON's two tones, without the brush), a komorebi fleck burning a little over
  // the sky, by Fresnel, and thin painted ripple lines of it (contours of the drift, so they wander and never repeat in time)
  vec3 R = reflect(-V, normalize(vec3(warp.x * 0.3, 1.0, warp.y * 0.3))); R.y = abs(R.y);
  vec3 sky = airColor(R, R.y);
  float F = 0.03 + 0.7 * pow(1.0 - max(V.y, 0.0), 4.0);
  float band = (1.0 - smoothstep(0.012, 0.03, abs(wz.b - 0.47))) * smoothstep(0.3, 0.5, wz.a) * near;
  col = mix(col, sky, F * (1.0 - foam));
  col += (sky * 0.45 + 0.1 * uSunTint * sun) * band * (1.0 - foam);
  // glints: dots at the net's cell centres, lit where the surface mirrors the sun (or the moon), twinkling
  vec3 Rg = reflect(-V, normalize(vec3(warp.x * 0.9, 1.0, warp.y * 0.9)));
  float glitter = smoothstep(0.86, 0.98, dot(Rg, uLightDir)) * clamp(sh, 0.0, 1.0) + uLampAmt * 0.35, gl = 0.0;
  if (glitter > 0.01 && near > 0.0) { // one more read, only inside the glitter path: small sharp dots, each on its own beat
    float g = texture2D(uWaterTex, vWorld.xz * 0.83 + warp * 0.05 + vec2(t * 0.02, t * 0.013)).g;
    gl = (1.0 - smoothstep(0.05, 0.085, g)) * near * (0.5 + 0.5 * sin(t * 3.1 + wz.b * 37.0 + wz.a * 19.0));
  }
  col += uSunTint * gl * 2.4 * smoothstep(0.86, 0.98, dot(Rg, uLightDir)) * clamp(sh, 0.0, 1.0) + lampLight(vec3(1.0), vWorld) * gl * 0.6;
  gl *= glitter;
  gl_FragColor = vec4(applyFog(col, vWorld), clamp(max(alpha, foam) + F * 0.6 + band * 0.4 + gl, 0.0, 1.0));
#endif
}`;

// ---------------------------------------------------------------- jets
const JET_VS = /* glsl */ `
attribute vec4 aA, aB, aC; uniform float uWT;
varying vec3 vWorld; varying vec4 vK; varying vec2 vUv;
void main(){
  float s = position.y, side = position.x, tt = s * aB.w; vec3 p;
  if (aC.x < 0.5) { // a stream: p0 + v t + g t^2 / 2, as wide as the stream, turned to the eye
    p = aA.xyz + aB.xyz * tt + vec3(0.0, -4.9 * tt * tt, 0.0);
    vec3 tg = aB.xyz + vec3(0.0, -9.8 * tt, 0.0), sd = cross(tg, cameraPosition - p); float sl = length(sd);
    p += sd / max(sl, 1e-4) * side * aA.w * (1.0 + aC.w * s);
  } else p = aA.xyz + vec3(side, 0.0, s * 2.0 - 1.0) * aA.w; // foam where it lands, flat on the water
  vUv = vec2(side, s); vK = vec4(aC.x, aC.y, aC.z, tt); vWorld = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`;
const JET_FS = /* glsl */ `${FOG}
uniform vec3 uSunTint, uDeep; uniform float uWT; uniform sampler2D uWaterTex;
varying vec3 vWorld; varying vec4 vK; varying vec2 vUv;
void main(){
  float u = vUv.x, s = vUv.y, seed = vK.y, a, tone;
  if (vK.x < 0.5) {
    float flow = vK.w - uWT; // slides along the stream exactly as fast as the water does
    vec4 n1 = texture2D(uWaterTex, vec2(u * 0.07 + seed, flow * 0.13 + seed * 1.7));
    vec4 n2 = texture2D(uWaterTex, vec2(u * 0.19 + seed * 2.3, flow * 0.5 + seed));
    float m = (1.0 - abs(u)) * 1.15 + (n1.b - 0.5) * 0.9 + (n2.a - 0.5) * 0.55; // a core, long streaks, fine breaks
    float thr = mix(0.4, 0.62 + 0.36 * vK.z, smoothstep(0.04, 1.0, s));
    a = smoothstep(thr, thr + 0.07, m) * smoothstep(0.0, 0.03, s);
    tone = smoothstep(thr + 0.22, thr + 0.3, m);
  } else {
    vec2 q = vec2(u, s * 2.0 - 1.0); float r = length(q);
    vec4 n = texture2D(uWaterTex, q * 0.11 + seed + vec2(uWT * 0.05, uWT * 0.035));
    float ph = fract(r * 1.4 - uWT * 0.75 + seed);
    float ring = (1.0 - smoothstep(0.03, 0.08, abs(ph - 0.5))) * (1.0 - smoothstep(0.5, 0.95, r)) * smoothstep(0.3, 0.42, r) * smoothstep(0.45, 0.6, n.a); // broken arcs, not a bullseye
    float blob = 1.0 - smoothstep(0.24, 0.36, r + (n.b - 0.5) * 0.6);
    a = max(ring * 0.6, blob); tone = max(blob, 0.5);
  }
  if (a < 0.02) discard;
  vec3 col = mix(vec3(0.6, 0.85, 0.97), vec3(0.97, 0.99, 1.0), tone) * (uSunTint * 0.8 + uDeep * 0.22);
  gl_FragColor = vec4(applyFog(col, vWorld), a * 0.94); }`;

// ---------------------------------------------------------------- splashes (drops, foam rings and patches)
const SPL_VS = /* glsl */ `
attribute vec4 aA, aB, aC; uniform float uWT;
varying vec3 vWorld; varying vec4 vK; varying vec2 vUv;
void main(){
  float age = uWT - aA.w, k = age / aB.w;
  if (age < 0.0 || k >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vUv = position.xy; vK = vec4(aC.y, k, aC.w, 0.0);
  if (aC.y < 0.5) { // a drop: thrown, then gravity; a little streak along its way
    vec3 p = aA.xyz + aB.xyz * age + vec3(0.0, -4.9 * age * age, 0.0), vel = aB.xyz + vec3(0.0, -9.8 * age, 0.0);
    vec4 mv = viewMatrix * vec4(p, 1.0); vec2 dir = (viewMatrix * vec4(vel, 0.0)).xy; float sp = length(dir); dir = sp > 1e-3 ? dir / sp : vec2(0.0, 1.0);
    float sz = aC.x * (1.0 - 0.45 * k), st = 1.0 + min(sp * 0.12, 1.3);
    mv.xy += (dir * position.y * st + vec2(dir.y, -dir.x) * position.x) * sz;
    vWorld = p; gl_Position = projectionMatrix * mv;
  } else { // flat on the water: a ring that opens (1) or a patch of foam that wears away (2)
    vec3 p = aA.xyz + vec3(position.x, 0.0, position.y) * aC.x * (aC.y < 1.5 ? 0.25 + 0.75 * sqrt(k) : 0.7 + 0.3 * k);
    vWorld = p; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  } }`;
const SPL_FS = /* glsl */ `${FOG}
uniform vec3 uSunTint, uDeep; uniform sampler2D uWaterTex;
varying vec3 vWorld; varying vec4 vK; varying vec2 vUv;
void main(){
  float r = length(vUv), k = vK.y, a, tone = 1.0;
  if (vK.x < 0.5) { a = 1.0 - smoothstep(0.8, 1.0, r); tone = 1.0 - smoothstep(0.35, 0.8, r) * 0.5; }
  else if (vK.x < 1.5) { float w = 0.11 * (1.0 - k) + 0.02; a = (1.0 - smoothstep(w, w + 0.04, abs(r - 0.86))) * (1.0 - k) * (1.0 - k); }
  else { vec4 n = texture2D(uWaterTex, vUv * 0.21 + vK.z); a = (1.0 - smoothstep(0.0, 0.08, r + (n.b - 0.5) * 1.1 - (0.8 - 0.7 * k))) * smoothstep(0.3 + 0.45 * k, 0.38 + 0.45 * k, n.r * 2.0 + n.a * 0.5); }
  if (a < 0.02) discard;
  vec3 col = mix(vec3(0.62, 0.86, 0.97), vec3(0.97, 0.99, 1.0), tone) * (uSunTint * 0.8 + uDeep * 0.22);
  gl_FragColor = vec4(applyFog(col, vWorld), a * 0.95); }`;

export function createWater({ scene, noCast = null }) {
  const uWT = { value: 0 },
    tex = waterTexture(),
    uTex = { value: tex };
  const rings = Array.from(
    { length: 8 },
    () => new THREE.Vector4(0, 0, -99, 0),
  );
  let ringI = 0;
  const uRingOn = { value: 0 },
    shared = { ...U, uWaterTex: uTex, uWT, uRings: { value: rings }, uRingOn };
  let ringEnd = -1;
  const group = new THREE.Group();
  group.name = "water";
  const keep = (m) => {
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    group.add(m);
    noCast?.push(m);
    return m;
  };

  // ---- surfaces: one fan per body, everything a fragment needs carried flat on its vertices
  const pos = [],
    aL = [],
    aShape = [],
    aP = [],
    aLane = [],
    aCol = [],
    col = new THREE.Color();
  BODIES.forEach((b, bi) => {
    const out =
      b.shape === "rect"
        ? [
            [-b.hu, -b.hv],
            [-b.hu, b.hv],
            [b.hu, b.hv],
            [b.hu, -b.hv],
          ]
        : Array.from({ length: b.n }, (_, i) => {
            const a = b.a0 + (i / b.n) * 2 * Math.PI;
            return [b.r * Math.sin(a), b.r * Math.cos(a)];
          });
    col.set(b.floor);
    const put = (u, v) => {
      pos.push(b.x + u * b.c - v * b.s, b.y, b.z + u * b.s + v * b.c);
      aL.push(u, v, b.c, b.s);
      aShape.push(
        b.shape === "rect" ? b.hu : b.ap,
        b.hv,
        b.shape === "rect" ? 0 : b.n,
        b.a0,
      );
      aP.push(b.depth, b.kind, b.island, (bi * 2.399) % 6.283);
      aLane.push(
        b.lanes?.w ?? 0,
        b.lanes?.along === "v" ? 1 : 0,
        b.lanes?.half ?? 0.13,
        0,
      );
      aCol.push(col.r, col.g, col.b);
    };
    for (let i = 1; i + 1 < out.length; i++) {
      put(...out[0]);
      put(...out[i]);
      put(...out[i + 1]);
    }
  });
  const surfGeo = new THREE.BufferGeometry();
  const F32 = (a, n) => new THREE.Float32BufferAttribute(a, n);
  surfGeo.setAttribute("position", F32(pos, 3));
  surfGeo.setAttribute("aL", F32(aL, 4));
  surfGeo.setAttribute("aShape", F32(aShape, 4));
  surfGeo.setAttribute("aP", F32(aP, 4));
  surfGeo.setAttribute("aLane", F32(aLane, 4));
  surfGeo.setAttribute("aCol", F32(aCol, 3));
  const surfMat = (low) =>
    new THREE.ShaderMaterial({
      vertexShader: SURF_VS,
      fragmentShader: SURF_FS(low),
      uniforms: shared,
      defines: low ? { LOW_WATER: 1 } : {},
      transparent: true,
      side: THREE.DoubleSide,
    });
  const mats = [surfMat(false), surfMat(true)];
  const surface = keep(new THREE.Mesh(surfGeo, mats[0]));
  surface.renderOrder = 1;
  surface.name = "water surfaces";

  // ---- jets
  const strip = (segs) => {
    const p = [],
      ix = [];
    for (let i = 0; i <= segs; i++) p.push(-1, i / segs, 0, 1, i / segs, 0);
    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      ix.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
    return { p, ix };
  };
  const inst = (base, n) => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", F32(base.p, 3));
    g.setIndex(base.ix);
    g.instanceCount = n;
    const A = new Float32Array(n * 4),
      B = new Float32Array(n * 4),
      C = new Float32Array(n * 4);
    for (const [k, a] of [
      ["aA", A],
      ["aB", B],
      ["aC", C],
    ])
      g.setAttribute(k, new THREE.InstancedBufferAttribute(a, 4));
    return { g, A, B, C };
  };
  const jets = [];
  JETS.forEach((j, i) => {
    const [x, y, z] = j.p,
      [vx, vy, vz] = j.v,
      T = (vy + Math.sqrt(Math.max(0, vy * vy + 2 * G * (y - j.land)))) / G,
      seed = (i * 0.618) % 1;
    jets.push([x, y, z, j.w, vx, vy, vz, T, 0, seed, j.breakup, j.grow]);
    if (j.ring > 0)
      jets.push([
        x + vx * T,
        j.land + 0.015,
        z + vz * T,
        j.ring,
        0,
        0,
        0,
        1,
        1,
        seed * 7.3,
        0,
        0,
      ]);
  });
  let jetMesh = null;
  if (jets.length) {
    const J = inst(strip(12), jets.length);
    jets.forEach((j, i) => {
      J.A.set(j.slice(0, 4), i * 4);
      J.B.set(j.slice(4, 8), i * 4);
      J.C.set(j.slice(8, 12), i * 4);
    });
    jetMesh = keep(
      new THREE.Mesh(
        J.g,
        new THREE.ShaderMaterial({
          vertexShader: JET_VS,
          fragmentShader: JET_FS,
          uniforms: shared,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      ),
    );
    jetMesh.renderOrder = 2;
    jetMesh.name = "water jets";
  }

  // ---- splashes: a ring buffer of instances, each alive from its own start time for its own life
  const CAP = 224,
    S = inst(
      { p: [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], ix: [0, 1, 2, 0, 2, 3] },
      CAP,
    );
  S.A.fill(-1e6); // (never alive)
  const splMesh = keep(
    new THREE.Mesh(
      S.g,
      new THREE.ShaderMaterial({
        vertexShader: SPL_VS,
        fragmentShader: SPL_FS,
        uniforms: shared,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    ),
  );
  splMesh.renderOrder = 3;
  splMesh.visible = false;
  splMesh.name = "water splashes";
  let splI = 0,
    splEnd = -1,
    rs = 1234567;
  const rnd = () => (rs = (rs * 16807) % 2147483647) / 2147483647;
  const emit = (x, y, z, vx, vy, vz, life, size, type) => {
    const i = splI++ % CAP;
    S.A.set([x, y, z, uWT.value], i * 4);
    S.B.set([vx, vy, vz, life], i * 4);
    S.C.set([size, type, 0, rnd() * 7], i * 4);
    for (const k of ["aA", "aB", "aC"]) S.g.attributes[k].needsUpdate = true;
    splEnd = Math.max(splEnd, uWT.value + life);
    splMesh.visible = true;
  };
  const fx = {
    ring(x, z, amp = 1) {
      rings[ringI++ % 8].set(x, z, uWT.value, amp);
      ringEnd = uWT.value + 2.3;
      uRingOn.value = 1;
    },
    // n drops thrown from (x, y, z): up at `up` m/s, out at `out` (round, or in a fan about (dx, dz)), each falling back to the surface y
    drops(x, y, z, n, up, out, size = 0.045, dx = 0, dz = 0) {
      for (let i = 0; i < n; i++) {
        const a = rnd() * 6.283,
          o = out * (0.35 + 0.65 * rnd()),
          vy = up * (0.45 + 0.55 * rnd());
        const vx = Math.cos(a) * o + dx * out * 0.8,
          vz = Math.sin(a) * o + dz * out * 0.8;
        emit(
          x + vx * 0.03,
          y + 0.02,
          z + vz * 0.03,
          vx,
          vy,
          vz,
          Math.max(0.12, (2 * vy) / G),
          size * (0.6 + 0.8 * rnd()),
          0,
        );
      }
    },
    patch(x, y, z, size, life = 1.1) {
      emit(x, y + 0.012, z, 0, 0, 0, life, size, 2);
    },
    crown(x, y, z, size, life = 0.7) {
      emit(x, y + 0.014, z, 0, 0, 0, life, size, 1);
    },
  };

  // ---- where is water (the mover, the splashes, the camera)
  let last = null;
  const at = (x, z) => {
    if (last && !inside(last, x, z)) last = null;
    if (!last)
      for (const b of BODIES)
        if (!b.decor && inside(b, x, z)) {
          last = b;
          break;
        }
    return last;
  };
  const inside = (b, x, z) => {
    if (Math.abs(x - b.x) > b.reach || Math.abs(z - b.z) > b.reach)
      return false;
    const [u, v] = local(b, x, z);
    return edge(b, u, v) > 0;
  };

  // ---- the player in the water: splashes on the way in and out, on each step, off the wheels, with each stroke
  const st = {
    in: false,
    y: 0,
    x: 0,
    z: 0,
    lock: [false, false],
    acc: 0,
    wheel: 0,
    idle: 0,
    stroke: -1,
    kick: 0,
  };
  const update = (dt, triton, cam) => {
    uWT.value += dt;
    if (splMesh.visible && uWT.value > splEnd) splMesh.visible = false;
    if (uRingOn.value && uWT.value > ringEnd) uRingOn.value = 0;
    const pl = triton?.player;
    if (!pl?.pos || dt <= 0) return;
    const p = pl.pos,
      b = at(p.x, p.z),
      riding = !!pl.riding,
      mode = pl.mv.mode;
    const vyNow = (p.y - st.y) / dt,
      hs = Math.hypot(p.x - st.x, p.z - st.z) / dt,
      moved = hs * dt > 3;
    const inW = !!b && p.y < b.y - 0.03 && mode !== "climb";
    if (inW && !moved) {
      const dirx = hs > 0.2 ? (p.x - st.x) / (hs * dt) : 0,
        dirz = hs > 0.2 ? (p.z - st.z) / (hs * dt) : 0;
      if (!st.in) {
        // in: a hop into a basin, or a cannonball into a pool
        const k = Math.min(1, Math.max(0, -vyNow) / 7);
        if (b.deep && k > 0.3) {
          fx.drops(p.x, b.y, p.z, 36, 3 + 4.5 * k, 2.6, 0.04);
          fx.drops(p.x, b.y, p.z, 18, 5.5 + 2.5 * k, 0.7, 0.045);
          fx.crown(p.x, b.y, p.z, 1.9, 0.8);
          fx.patch(p.x, b.y, p.z, 1.3, 2.0);
          fx.ring(p.x, p.z, 2.4);
          st.late = 0.22;
        } else {
          fx.drops(
            p.x,
            b.y,
            p.z,
            Math.round(6 + 14 * k + hs * 0.6),
            1.3 + 3 * k + hs * 0.12,
            1.1 + hs * 0.12,
            0.034,
            dirx,
            dirz,
          );
          fx.crown(p.x, b.y, p.z, 0.5 + 0.7 * k, 0.5);
          fx.ring(p.x, p.z, 0.8 + 1.2 * k);
          if (k > 0.35) fx.patch(p.x, b.y, p.z, 0.7 + 0.5 * k, 1.2);
        }
      }
      if (st.late > 0 && (st.late -= dt) <= 0) fx.ring(p.x, p.z, 2); // the cannonball's second ring
      if (riding) {
        // wheels: spray thrown back and aside, more the faster
        const bk = pl.bike,
          sp = Math.abs(pl.avatar.speed ?? hs);
        if (bk && (st.wheel += sp * dt) > 0.45) {
          st.wheel = 0;
          const fwx = Math.sin(bk.yaw),
            fwz = Math.cos(bk.yaw);
          for (const s of [0.53, -0.53]) {
            const wx = bk.x + fwx * s,
              wz = bk.z + fwz * s;
            fx.drops(
              wx,
              b.y,
              wz,
              Math.round(2 + sp * 0.7),
              0.8 + sp * 0.28,
              0.5 + sp * 0.12,
              0.03,
              -fwx,
              -fwz,
            );
            if (s > 0 && (st.wr = !st.wr)) fx.ring(wx, wz, 0.45 + sp * 0.08);
          }
        }
      } else if (mode === "swim") {
        const sw = pl.swim; // swim.js: the stroke's phase and where the hands are
        if (sw && hs > 0.5) {
          const half = Math.floor(sw.phase * 2); // a hand goes in twice a cycle
          if (half !== st.stroke) {
            st.stroke = half;
            const h = sw.hand[half & 1];
            fx.drops(h.x, b.y, h.z, 5, 1.0 + hs * 0.3, 0.7, 0.026, dirx, dirz);
            if (half & 1) fx.ring(h.x, h.z, 0.5);
          }
          if ((st.kick += dt) > 0.22) {
            st.kick = 0;
            const kx = p.x - dirx * 1.0,
              kz = p.z - dirz * 1.0;
            fx.patch(kx, b.y, kz, 0.2 + hs * 0.05, 0.6);
            fx.drops(kx, b.y, kz, 3, 0.8 + hs * 0.2, 0.5, 0.024);
          }
        } else if ((st.idle += dt) > 1.3) {
          st.idle = 0;
          fx.ring(p.x, p.z, 0.6);
        }
      } else if (hs > 0.4) {
        // wading: every step makes a ring and a little splash; running through throws it ahead
        const feet = pl.avatar?.legs?.feet,
          live = pl.avatar?.legs?.live;
        let stepAt = null;
        if (live && feet)
          for (let k = 0; k < 2; k++) {
            if (feet[k].lock && !st.lock[k]) stepAt = feet[k].w;
            st.lock[k] = feet[k].lock;
          }
        else if ((st.acc += hs * dt) > 0.8) {
          st.acc = 0;
          stepAt = p;
        }
        if (stepAt) {
          const q = Math.min(1, hs / 9);
          fx.ring(stepAt.x, stepAt.z, 0.55 + q);
          fx.drops(
            stepAt.x,
            b.y,
            stepAt.z,
            Math.round(3 + 11 * q),
            0.9 + 2.6 * q,
            0.6 + 1.6 * q,
            0.026 + 0.012 * q,
            dirx,
            dirz,
          );
          if (q > 0.45) fx.patch(stepAt.x, b.y, stepAt.z, 0.35 + 0.4 * q, 0.8);
        }
      } else if ((st.idle += dt) > 2.4) {
        st.idle = 0;
        fx.ring(p.x, p.z, 0.35);
      }
    } else if (st.in && !moved && st.body) {
      // out: water runs off
      fx.drops(
        st.x,
        st.body.y,
        st.z,
        6,
        1.0 + Math.max(0, vyNow) * 0.2,
        0.6,
        0.026,
      );
      fx.ring(st.x, st.z, 0.7);
    }
    st.in = inW;
    st.body = inW ? b : null;
    st.y = p.y;
    st.x = p.x;
    st.z = p.z;
    // the camera stays above the surface
    if (cam) {
      const cb = at(cam.position.x, cam.position.z);
      if (cb && cam.position.y < cb.y + 0.3) {
        cam.position.y = cb.y + 0.3;
        cam.updateMatrixWorld();
      }
      at(p.x, p.z);
    }
  };
  scene.add(group);
  return {
    group,
    surface,
    jets: jetMesh,
    splashes: splMesh,
    bodies: BODIES,
    jetList: JETS,
    at,
    fx,
    update,
    uWT,
    setLow(low) {
      surface.material = mats[low ? 1 : 0];
    },
    dispose() {
      scene.remove(group);
      surfGeo.dispose();
      mats.forEach((m) => m.dispose());
      jetMesh?.geometry.dispose();
      jetMesh?.material.dispose();
      S.g.dispose();
      splMesh.material.dispose();
      tex.dispose();
    },
  };
}
