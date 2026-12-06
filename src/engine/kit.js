// Shared kit for the "flat shapes + gradients" explorations.
// Core idea: no textures, no physical lighting. Every color is a function of
// world height (gradient), distance (atmospheric fog to the horizon color),
// and optionally a single designed two-tone light.
import * as THREE from "three";
import { Reflector } from "three/addons/objects/Reflector.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { Pass, FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { createSky, timeOfDay } from "./sky.js";
import { createLive } from "./live.js";
import { WEATHER } from "./clouds.js";
import { createAvatar } from "./player.js";
import { createSettings } from "./settings.js";
import { createTouch, guardContext, isMobile } from "./touch.js";

const V3 = THREE.Vector3;

// ---------------------------------------------------------------- palettes
export const PALETTES = {
  dawn: {
    skyTop: "#5b7cd2",
    skyMid: "#a9b6e8",
    horizon: "#f7d8c6",
    floor: "#4a5bab",
    shade: "#5360ab",
    poolCol: "#ffb48a",
    screenCenter: "#ffe8cc",
    screenEdge: "#f0603a",
    glow: 1.0,
  },
  dusk: {
    skyTop: "#16279a",
    skyMid: "#4753c2",
    horizon: "#dcb3c8",
    floor: "#151d66",
    shade: "#1b2168",
    poolCol: "#ff7a45",
    screenCenter: "#ffd6a2",
    screenEdge: "#ff4320",
    glow: 1.35,
  },
  night: {
    skyTop: "#05082e",
    skyMid: "#111a66",
    horizon: "#3b3b8c",
    floor: "#060930",
    shade: "#070a33",
    poolCol: "#ff6a2a",
    screenCenter: "#ffe4b0",
    screenEdge: "#ff561c",
    glow: 1.9,
  },
};

// Uniforms shared by every material, so palette / fog / light changes are global.
// The value-noise lattice (nature.js NOISE vnoise): 512 x 512 random values, read four at a time with texelFetch and
// blended exactly as before. It replaced a sin() hash per corner (four per vnoise, ~90 per turf pixel), which was the
// ground's largest cost: same noise, same smooth shape, a different random draw. Periodic every 512 cells.
const NOISE_N = 512;
const noiseTex = (() => {
  const a = new Float32Array(NOISE_N * NOISE_N);
  let s = 0x9e3779b9;
  for (let i = 0; i < a.length; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    a[i] = (s >>> 0) / 4294967296;
  } // xorshift32
  const t = new THREE.DataTexture(
    a,
    NOISE_N,
    NOISE_N,
    THREE.RedFormat,
    THREE.FloatType,
  );
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
})();
export const U = {
  uNoiseTex: { value: noiseTex },
  uSkyTop: { value: new THREE.Color() },
  uSkyMid: { value: new THREE.Color() },
  uHorizon: { value: new THREE.Color() },
  uFloor: { value: new THREE.Color() },
  uShadeColor: { value: new THREE.Color() },
  uPoolCol: { value: new THREE.Color() },
  uCenter: { value: new THREE.Color() },
  uEdge: { value: new THREE.Color() },
  uGlowMul: { value: 1 },
  uFogNear: { value: 25 },
  uFogFar: { value: 520 },
  uFogPow: { value: 1 },
  uShade: { value: 0 },
  uLightDir: { value: new V3(0.65, 0.55, 0.5).normalize() },
  uSunTint: { value: new THREE.Color(1, 1, 1) },
  uTime: { value: 0 },
  uWind: { value: new THREE.Vector2(1, 0.35) },
  uShadowOn: { value: 0 },
  uShadowMap: {
    value: Object.assign(new THREE.DepthTexture(1, 1), {
      compareFunction: THREE.LessEqualCompare,
      needsUpdate: true,
    }),
  }, // a sampler2DShadow needs a compare-mode depth texture bound, even unused
  uShadowMatrix: { value: new THREE.Matrix4() },
  uShadowTexel: { value: new THREE.Vector2(1 / 2048, 1 / 2048) },
  uCharMap: {
    value: Object.assign(new THREE.DepthTexture(1, 1), {
      compareFunction: THREE.LessEqualCompare,
      needsUpdate: true,
    }),
  },
  uCharMatrix: { value: new THREE.Matrix4() },
  uCharOn: { value: 0 }, // the player's own small shadow map (sun shadow map, below)
  uShadowBias: { value: 0.0008 },
  uShadowSlope: { value: 0 }, // depth bias in the sun map's own units: set each frame from the sun's height and the texel size (sun shadow map, below)
  uFocus: { value: new THREE.Vector3() }, // the character's chest: foliage between it and the camera dissolves
  // Shading model. 0 = the paper-theatre look (shade lerps toward uShadeColor). 1 = Genshin/BotW: shade multiplies
  // the surface by a cool sky fill (hue preserved), faces turned from the sun get a lighter fill than cast
  // shadow, and down-facing surfaces catch a warm ground bounce.
  uShadeModel: { value: 0 },
  uFill: { value: new THREE.Color(0.42, 0.5, 0.58) },
  uBounce: { value: new THREE.Color(0.3, 0.22, 0.12) },
  // HDR sun (TOON, the film post): how far a sun fleck may burn past the plain sunlit colour (0 at night). A shader
  // that paints flecks emits albedo * uSunTint * (1.0 + uSunBurn * fleck), or just hands toonShade sh = 1.0 + uSunBurn * fleck.
  uSunBurn: { value: 0 },
  uDeep: { value: new THREE.Color(0.65, 0.7, 0.78) }, // what open shade multiplies a surface by (sky.js "deep"); uFill is the older, lighter fill foliage normalises against
  uBrush: { value: 1 }, // 0..1 the painted break-up of terminators and shadow edges, and the warm/cool drift between dabs (TOON)
  // time of day (sky.js): all default to "off", so materials that don't spread U behave as before
  uNight: { value: 0 }, // 0 day .. 1 night: lit windows, lanterns, stars
  uSunDir: { value: new V3(0, 1, 0) }, // the real sun (uLightDir may be the moon, or a lifted sun)
  uFogGlow: { value: new THREE.Color(0, 0, 0) }, // sun-side glow added to the fog/horizon colour
  uGradeAmt: { value: 0 },
  uGradeMul: { value: new THREE.Color(1, 1, 1) },
  uGradeDesat: { value: 0 },
  uGradeLeaf: { value: 1 }, // low-light exposure grade
  // lamps and floodlights (sky.js bakeNightLights): a map of warm pools, read only while uLampAmt > 0
  uLampTex: { value: null },
  uLampRect: { value: new THREE.Vector4() },
  uLampY: { value: new THREE.Vector2(0, 1) },
  uLampAmt: { value: 0 },
  uLampWarm: { value: 0 },
  uGold: { value: 0 }, // 0 .. 1 golden hour on buildings (toonShade, window glints)
  // aerial perspective (FOG): x distance density 1/m (0 = the legacy linear uFogNear..uFogFar fog), y height-fog density,
  // z height-fog falloff 1/m, w height-fog base y; uFogMisc: x max fog, y aerial desaturation
  uFogExp: { value: new THREE.Vector4(0, 0, 0.03, 0) },
  uFogMisc: { value: new THREE.Vector2(1, 0) },
  // cloud shadows (SHADOW): the sky's cloud deck projected along uCloudSun onto the world; uCloudShadow = darkening
  uCloudTex: { value: null },
  uCloudShadow: { value: 0 },
  uCloudCover: { value: 0.5 },
  uCloudH: { value: 2300 },
  uCloudSun: { value: new V3(0, 1, 0) },
  uCloudDrift: { value: new THREE.Vector2(1, 0) }, // drift: (cos, sin) of the cloud field's turn
};
// the fog's view of the sky gradient (FOG airColor): the same colours as uSkyTop / uSkyMid under names no host shader declares
U.uAirTop = { value: U.uSkyTop.value };
U.uAirMid = { value: U.uSkyMid.value };

function applyPalette(p) {
  U.uSkyTop.value.set(p.skyTop);
  U.uSkyMid.value.set(p.skyMid);
  U.uHorizon.value.set(p.horizon);
  U.uFloor.value.set(p.floor);
  U.uShadeColor.value.set(p.shade);
  U.uPoolCol.value.set(p.poolCol);
  U.uCenter.value.set(p.screenCenter);
  U.uEdge.value.set(p.screenEdge);
  U.uGlowMul.value = p.glow;
  U.uSunTint.value.set(p.sun ?? "#ffffff");
}

function mixPalette(a, b, t) {
  const out = {};
  for (const k in a) {
    out[k] =
      typeof a[k] === "number"
        ? a[k] + (b[k] - a[k]) * t
        : new THREE.Color(a[k]).lerp(new THREE.Color(b[k]), t);
  }
  return out;
}

// ---------------------------------------------------------------- shaders
// Sun shadows. One orthographic depth map for solid things (buildings, trunks, props, the character), redrawn whole
// every frame, its box laid where the view looks and faded out toward its rim (uKomoR), so nothing is cached, nothing
// goes stale and no shadow ends in a line. Filtered with a smooth 3x3 tent up close, one hardware tap further off.
// Cloud shadows: the clouds' weather map (clouds.js) traced along the light onto the world. Off (uCloudShadow 0) at night.
// Tree crowns are not in the depth map: they are drawn into uCanopyMap with the same sun camera (trees.js
// canopyCasterMat): r = broadleaf leaf masses on the ray to the sun, b = palm fronds, g = their summed height, blurred
// by the map's mips. That gives soft, clean crown shade, only on what lies below the foliage (a wall or roof above or
// beside a tree gets none), and none inside a solid shadow.
// Komorebi, kept small: on High, near the camera (fading out by 40 m), with the sun well up (none below ~25 degrees)
// and the camera near the ground (none from the air), broadleaf shade carries a few sun flecks: one read of a tiling
// gap field (uKomoTex) laid on the world along the light, so they are world-pinned; they lie in drifts covering about
// a tenth of the shade, with calm shade between, and the shadow's outline is cut leafy from the same read. Palms cast
// plain soft shade.
//   shadowAt(wp)      0 shade .. 1 sun, up to 1 + uKomoT.y inside a sun fleck. Sets komoFleck / komoShade (0 .. 1).
//   shadowAtN(wp, n)  the same for a surface with normal n: the lookup steps off surfaces the sun only grazes (so the
//                     relief of a wall doesn't streak it with aliased slivers), and walls take few flecks.
//   shadowSoft(wp)    never any flecks (crowns shading themselves, palm trunks).
//   komoGlow(col)     col warmed a little by komoFleck.
// Texture reads per fragment (plus the cloud map's): beyond range or at night 0; in solid shade 4 (1 past 70 m); in
// the open 4 + 1 (canopy); in broadleaf shade near the camera on High 4 + 1 + 1.
// uKomoA: xy = horizontal run of the light per metre of height, z = the canopy map's height datum, w = path length per
// metre of height. uKomoB: xy = the sun's azimuth, z = squash along it, w = 1 where the gap field is read at all.
// uKomoR: xy = the box's centre in shadow-map uv, z..w = the fade band (uv radius, doubled). uKomoT: x = shade per
// leaf mass, y = fleck burn, z = canopy map lod, w = fleck amount (0 .. 1).
// The gap field, 512^2, tiling. r, g, b: three octaves (64, 24 and 8 cells a side), one gap per cell. Each gap is an
// irregular lobed shape with its own size (most small), stretch and turn, in a domain bent by slow noise; the value is
// the distance from its centre in units of its own radius, halved (so "inside a gap opened to t" is value * 2 < t and
// every gap grows in proportion). a: slow noise (the drifts). cover: the part of the tile each octave lights at t = 1.
function komoTexture(N = 512) {
  let s = 90210;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const lat = (P) => Float32Array.from({ length: P * P }, rnd);
  const vnoise = (L, P, x, y) => {
    const xi = Math.floor(x),
      yi = Math.floor(y),
      fx = x - xi,
      fy = y - yi,
      u = fx * fx * (3 - 2 * fx),
      v = fy * fy * (3 - 2 * fy);
    const g = (i, j) => L[(((j % P) + P) % P) * P + (((i % P) + P) % P)],
      a = g(xi, yi),
      b = g(xi + 1, yi),
      c = g(xi, yi + 1),
      d = g(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const octave = (C) => {
    // per cell: centre x, y, radius, stretch, turn, two lobe phases
    const c = new Float32Array(C * C * 7);
    for (let i = 0; i < C * C; i++) {
      const h = rnd();
      c.set(
        [
          0.5 + (rnd() - 0.5) * 0.8,
          0.5 + (rnd() - 0.5) * 0.8,
          0.07 + 0.36 * h * h * Math.sqrt(h),
          1 + 1.3 * rnd() * rnd(),
          rnd() * Math.PI,
          rnd() * 6.283,
          rnd() * 6.283,
        ],
        i * 7,
      );
    }
    return { C, c, wx: lat(C / 4), wy: lat(C / 4) };
  };
  const field = (o, u, v) => {
    const { C, c } = o,
      W = C / 4;
    const x = u * C + (vnoise(o.wx, W, u * W, v * W) - 0.5) * 1.1,
      y = v * C + (vnoise(o.wy, W, u * W, v * W) - 0.5) * 1.1,
      ix = Math.floor(x),
      iy = Math.floor(y);
    let best = 2;
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const cx = ix + i,
          cy = iy + j,
          k = ((((cy % C) + C) % C) * C + (((cx % C) + C) % C)) * 7,
          dx = cx + c[k] - x,
          dy = cy + c[k + 1] - y,
          r = c[k + 2];
        if (dx * dx + dy * dy > r * r * 22) continue; // too far to matter (2 radii at the longest stretch)
        const ca = Math.cos(c[k + 4]),
          sa = Math.sin(c[k + 4]),
          ex = (dx * ca + dy * sa) / c[k + 3],
          ey = dy * ca - dx * sa,
          th = Math.atan2(ey, ex);
        best = Math.min(
          best,
          Math.hypot(ex, ey) /
            (r *
              (1 +
                0.24 * Math.sin(3 * th + c[k + 5]) +
                0.14 * Math.sin(5 * th + c[k + 6]))),
        );
      }
    return best;
  };
  const O = [octave(64), octave(24), octave(8)],
    L3 = lat(3),
    L7 = lat(7),
    data = new Uint8Array(N * N * 4),
    cover = [0, 0, 0];
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u = (x + 0.5) / N,
        v = (y + 0.5) / N,
        k = (y * N + x) * 4;
      for (let q = 0; q < 3; q++) {
        const f = field(O[q], u, v);
        data[k + q] = Math.round(f * 127.5);
        if (f < 1) cover[q] += 1 / (N * N);
      }
      data[k + 3] =
        255 *
        (0.65 * vnoise(L3, 3, u * 3, v * 3) +
          0.35 * vnoise(L7, 7, u * 7, v * 7));
    }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  t.userData.cover = cover;
  return t;
}
Object.assign(U, {
  uKomoTex: { value: komoTexture() },
  uKomoR: { value: new THREE.Vector4(0.5, 0.5, 0.74, 0.92) },
  uKomoL: U.uLightDir,
  uCanopyMap: { value: null },
  uKomoA: { value: new THREE.Vector4(0, 0, 9, 1) },
  uKomoB: { value: new THREE.Vector4(1, 0, 1, 0) },
  uKomoT: { value: new THREE.Vector4(1.6, 0.3, 1.5, 1) },
  uKomoTime: U.uTime,
  uKomoWind: U.uWind,
  uKomoNight: U.uNight, // the same values under names no host shader declares
  uBrushTex: U.uCloudTex, // TOON's brush noise: the same texture object, so sky.js filling uCloudTex fills this too
});
export const SHADOW = /* glsl */ `
uniform highp sampler2DShadow uShadowMap; uniform float uShadowBias; uniform float uShadowSlope; uniform highp sampler2DShadow uCharMap; uniform mat4 uCharMatrix; uniform float uCharOn; uniform sampler2D uCloudTex, uCanopyMap, uKomoTex; uniform mat4 uShadowMatrix; uniform vec4 uKomoR; uniform vec3 uKomoL; uniform float uShadowOn, uCloudShadow, uCloudCover, uCloudH, uKomoTime, uKomoNight; uniform vec2 uShadowTexel, uCloudDrift, uKomoWind; uniform vec3 uCloudSun; uniform vec4 uKomoA, uKomoB, uKomoT;
${WEATHER}
float komoFleck = 0.0, komoShade = 0.0; float komoSlope = 0.0; // extra depth bias for this lookup (shadowAtN: a wall the sun grazes)
float cloudShadow(vec3 wp){
  if (uCloudShadow <= 0.0) return 1.0;
  return 1.0 - uCloudShadow * smoothstep(0.3, 0.8, cloudWeather(wp.xz + uCloudSun.xz / max(uCloudSun.y, 0.15) * (uCloudH - wp.y), 2.0).x); // the part of the cover thick enough to be a visible cloud
}
vec3 komoHash(vec2 p){ vec3 a = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973)); a += dot(a, a.yzx + 33.33); return fract((a.xxy + a.yzz) * a.zyx); }
// The light the tree crowns over wp let through (0 .. 1, and a little over 1 inside a sun fleck). uv: wp in the canopy map.
float komoCanopy(vec3 wp, vec2 uv, float fine){
  vec4 cm = textureLod(uCanopyMap, uv, uKomoT.z);
  float tot = cm.r + cm.b; if (tot < 0.03) return 1.0;
  float up = cm.g / tot + uKomoA.z - wp.y, above = smoothstep(0.5, 2.5, up); // only foliage above wp shades it (the ray to the sun climbs)
  float T = cm.r * above, shade = smoothstep(0.12, 0.26, T), lit = 0.0; // a firm edge: the painted light (TOON's brush) turns a wide penumbra into blotches
  float palm = 1.0 - smoothstep(0.4, 0.6, cm.b * above); // a palm's crown: one plain round shade (full shade: TOON's brush hatches any in-between value into blotches)
  if (uKomoB.w > 0.5 && T > 0.03) {
    float dist = distance(wp, cameraPosition), near = 1.0 - smoothstep(22.0, 40.0, dist);
    if (near > 0.0) {
      float hr = min(up * uKomoA.w, 30.0); // how far the light falls from the leaves to here: gaps throw larger, softer images the further
      vec2 q = wp.xz + uKomoA.xy * (uKomoA.z - wp.y); // where the ray to the sun crosses the datum plane
      q += uKomoWind * (sin(uKomoTime * 0.9 + dot(q, vec2(0.8, 1.1))) * 0.012); // the boughs sway
      q = vec2(dot(q, uKomoB.xy) * uKomoB.z, q.x * uKomoB.y - q.y * uKomoB.x);
      vec4 k = textureLod(uKomoTex, q * 0.125, log2(max(dist * 0.055, 1.0)));
      // the outline: thin canopy keeps its shade only inside leaf-cluster shapes
      shade = mix(shade, smoothstep(-0.03, 0.03, T - 0.07 - 0.25 * min(k.b * 2.0, 1.0)), near);
      float amt = fine * uKomoT.w * near;
      if (amt > 0.01) { // a few flecks, in drifts (k.a), breathing
        vec2 tt = smoothstep(0.44, 0.68, k.a) * (1.0 + 0.06 * sin(uKomoTime * 0.6 + k.a * 25.0)) * vec2(0.9 - 0.55 * smoothstep(4.0, 12.0, hr), 0.8 * smoothstep(2.5, 9.0, hr));
        vec2 soft = (0.003 + 0.0014 * hr + dist * 0.0005) * vec2(15.0, 5.0);
        vec2 fl = 1.0 - smoothstep(tt - soft, tt + soft, k.gb * 2.0);
        lit = max(fl.x, fl.y) * amt * step(0.02, max(tt.x, tt.y));
      }
    }
  }
  komoShade = shade; komoFleck = shade * lit;
  return (1.0 - shade * (1.0 - lit)) * palm * (1.0 + uKomoT.y * komoFleck * (1.0 - uKomoNight)); // a fleck in deep shade burns past the open ground beside the tree
}
// The depth map, bilinear-weighted 4x4 PCF (a smooth 3x3 tent): shadow edges slide continuously instead of stepping
// a texel at a time, so eave shadows leave no dotted streaks on walls and lawns. The same filter as 16 depth compares,
// done as 4 hardware-filtered ones: each pair of texel columns (weights 1-f,1 and 1,f) is one bilinear compare placed
// between them by its weight ratio.
float komoSolid(vec3 p){
  vec2 t = p.xy / uShadowTexel - 0.5, f = fract(t), base = (floor(t) + 0.5) * uShadowTexel;
  vec2 wa = 2.0 - f, wb = 1.0 + f, oa = (1.0 / wa - 1.0) * uShadowTexel, ob = (1.0 + f / wb) * uShadowTexel;
  float z = p.z - uShadowBias - komoSlope;
  return (wa.x * wa.y * texture(uShadowMap, vec3(base + oa, z)) + wb.x * wa.y * texture(uShadowMap, vec3(base + vec2(ob.x, oa.y), z))
        + wa.x * wb.y * texture(uShadowMap, vec3(base + vec2(oa.x, ob.y), z)) + wb.x * wb.y * texture(uShadowMap, vec3(base + ob, z))) / 9.0;
}
float komoAt(vec3 wp, float fine){
  komoFleck = 0.0; komoShade = 0.0;
  float cs = cloudShadow(wp);
  if (uShadowOn < 0.01) return cs; // uShadowOn doubles as strength (time of day fades shadows out at night)
  vec4 sc = uShadowMatrix * vec4(wp, 1.0); vec3 p = sc.xyz / sc.w;
  float r = length(p.xy - uKomoR.xy) * 2.0; // from the middle of what the view looks at: shadows fade out toward the rim of the map
  if (r > uKomoR.w || p.z > 1.0) return cs;
  float s = distance(wp, cameraPosition) > 70.0 ? texture(uShadowMap, vec3(p.xy, p.z - uShadowBias - komoSlope)) : komoSolid(p);
  if (s > 0.004) s *= komoCanopy(wp, p.xy, fine);
  if (uCharOn > 0.5) { // the student and the bike: the wide map's texels are wider than a leg, so they cast through a small map of their own
    vec4 pc = uCharMatrix * vec4(wp, 1.0);
    if (all(lessThan(abs(pc.xy - 0.5), vec2(0.49))) && pc.z < 1.0) s = min(s, texture(uCharMap, vec3(pc.xy, pc.z - 0.0009)));
  }
  return mix(1.0, s, min(uShadowOn, 1.0) * (1.0 - smoothstep(uKomoR.z, uKomoR.w, r))) * cs;
}
float shadowAt(vec3 wp){ return komoAt(wp, 1.0); }
float shadowSoft(vec3 wp){ return komoAt(wp, 0.0); }
float shadowAtN(vec3 wp, vec3 n){ float g = 1.0 - smoothstep(0.0, 0.4, dot(n, uKomoL)), wall = 1.0 - smoothstep(0.3, 0.8, abs(n.y)); // walls look up the shadow half a metre out: their own ribs and mouldings don't hatch them
  // A surface the sun grazes spans a lot of depth across the filter's footprint: bias by that much (cot of the
  // incidence x the footprint), or the wall speckles its own lit face.
  float d = clamp(dot(n, uKomoL), 0.0, 1.0); komoSlope = uShadowSlope * min(sqrt(1.0 - d * d) / max(d, 0.12), 8.0) * wall;
  float sh = komoAt(wp + n * (0.12 + 0.5 * wall + 1.5 * g * g), 1.0 - 0.7 * wall); komoSlope = 0.0; return sh; }
vec3 komoGlow(vec3 col){ return col * (1.0 + komoFleck * (1.0 - uKomoNight) * vec3(0.16, 0.1, 0.0)); }`;

// Foliage never blocks the view (as in Genshin / BotW the camera passes through it): fragments close to the
// lens, or inside a soft cone around the camera-to-character sightline, are dithered away (screen-door,
// so it stays opaque, sorts correctly and still casts shadows).
export const CAMFADE = /* glsl */ `
uniform vec3 uFocus;
float bayer4(vec2 p){ ivec2 q = ivec2(mod(p, 4.0)); int i = q.x + q.y * 4;
  int b[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5); return (float(b[i]) + 0.5) / 16.0; }
void camFade(vec3 wp){
  float a = smoothstep(1.5, 6.0, distance(wp, cameraPosition));
  vec3 ab = uFocus - cameraPosition; float t = dot(wp - cameraPosition, ab) / max(dot(ab, ab), 1e-4);
  if (t > 0.0 && t < 1.0) { float r = mix(5.5, 1.8, t); a = min(a, smoothstep(r * 0.55, r, distance(wp, cameraPosition + ab * t))); } // a cone, wide at the lens
  // head-room pocket: low foliage around the character dissolves, so you can always stand under a canopy
  a = min(a, max(smoothstep(2.2, 3.4, distance(wp.xz, uFocus.xz)), smoothstep(uFocus.y + 1.6, uFocus.y + 2.8, wp.y)));
  if (a < 0.999 && a < bayer4(gl_FragCoord.xy)) discard;
}
// Distance LOD crossfade: x..y is the band (from the character), z = +1 dissolve out beyond it, -1 dissolve in.
// Uses the instance's origin so a whole tree fades together; the two directions use complementary dither.
uniform vec3 uLodFade;
void lodFade(vec3 origin){
  if (uLodFade.z == 0.0) return;
  float k = smoothstep(uLodFade.x, uLodFade.y, distance(origin.xz, uFocus.xz)), b = bayer4(gl_FragCoord.xy);
  if (uLodFade.z > 0.0 ? k > b : 1.0 - k >= b) discard;
}`;

// Fog colour = the sky's horizon colour in that direction (uHorizon plus a sun-side glow that depends only on the
// horizontal view direction), so the sky dome (sky.js) and fogged terrain meet seamlessly all round.
// todGrade: the night exposure grade on lit surfaces; applyFogE adds emission (windows, lanterns) after the grade.
// toonShade(col, n, d, sh, s): d = dot(n, light), sh = shadow-map visibility (0..1), s = shade strength.
// Hosts declare uShadeColor and uSunTint themselves.
export const TOON = /* glsl */ `
uniform vec3 uFill, uBounce, uDeep; uniform float uShadeModel, uGold, uSunBurn, uBrush; uniform sampler2D uBrushTex; // the shared noise (uCloudTex) under a name of its own: not every host includes SHADOW, which declares that one
// ---- The light, as the film post expects it (scene-referred, linear):
//   sunlit       = albedo * uSunTint                      (the exposure anchor: the tone curve leaves it where it is)
//   open shade   = albedo * uDeep                         (the sky's blue fill: about 2 to 2.5 stops under the sun by day)
//   a sun fleck  = albedo * uSunTint * (1.0 + uSunBurn)   (HDR, above 1.0: the film shoulder rolls it off and the
//                                                          halation pass makes it glow. uSunBurn is ~1.6 by day, 0 at night)
// toonShade takes sh (shadow visibility) above 1.0: sh = 1.0 + uSunBurn * fleck burns the lit colour by that much, so
// komorebi flecks only need to come out of shadowAt() brighter than 1. Shaders that light themselves multiply by the
// same factor. Nothing clamps before the post; keep emission and flecks under ~6.
// Shadow is never lighter than the sunlit surface it falls on (matters at dusk and by moonlight, when the fill
// and the key are close): held to at most 60% of the lit luminance while the sun dominates.
vec3 shadeCap(vec3 shade, vec3 lit){
  const vec3 Y = vec3(0.2126, 0.7152, 0.0722);
  float k = mix(1.0, 0.6, smoothstep(0.15, 0.45, dot(uSunTint, Y)));
  return shade * min(1.0, k * dot(lit, Y) / max(dot(shade, Y), 1e-4)); }
// The brush: one read of the shared tileable noise, pinned to the world (a sheared plan projection, so walls get it
// too) and stretched into strokes. b: dab-sized cells, a: the slow drift between dabs. Mip-mapped, so it melts into
// its average with distance: far things are painted in fewer, plainer touches and nothing shimmers.
vec4 brushAt(vec3 wp){ vec2 q = wp.xz + wp.y * vec2(0.37, 0.53); return texture2D(uBrushTex, vec2(q.x * 0.131 + q.y * 0.036, q.y * 0.087 - q.x * 0.024)); }
vec3 toonShadeW(vec3 col, vec3 n, float d, float sh, float s, vec3 wp){
  float burn = max(sh - 1.0, 0.0); sh = min(sh, 1.0);
  vec3 lit = col * uSunTint;
  if (uShadeModel < 0.5) return mix(shadeCap(mix(col, uShadeColor, s), lit), lit, smoothstep(-0.02, 0.06, d) * sh);
  float ground = smoothstep(0.5, 0.9, abs(n.y)), wall = 1.0 - ground;
  vec4 bn = brushAt(wp);
  float amp = uBrush * mix(0.45, 1.0, ground), dab = (bn.b - 0.42) * amp, drift = (bn.a - 0.5) * amp; // quiet on architecture, stronger on ground and foliage
  float nl = smoothstep(-0.05, 0.12, d);                              // a plain terminator: only tree shade is broken up (SHADOW's komorebi)
  float k = min(s * 1.72, 1.0);                                       // the usual shade strength (0.58) is the whole fill
  // Faces turned from the sun see the whole sky and the sunlit ground in front of them: a lighter, warmer shade than
  // a cast shadow's (a shaded sandstone front stays buff, not grey-blue).
  vec3 full = col * mix(vec3(1.0), uDeep, k), away = col * mix(vec3(1.0), mix(uDeep, uFill, 0.8), k);
  vec3 shade = shadeCap(mix(full, away, 1.0 - nl) + col * uBounce * (max(-n.y, 0.0) * 0.35 + wall * mix(0.1, 0.8, 1.0 - nl)), lit);
  // Sunlit walls step down as they turn from the sun, so two lit faces of a box differ. Ground and roofs stay at full lit.
  float ramp = mix(1.0, mix(0.8, 1.0, smoothstep(0.1, 0.6, d)), wall);
  // Same for walls turned away: darker as they face further from the sun. After shadeCap, which would flatten it, and it never touches cast shadow (d > -0.05).
  shade *= mix(1.0, mix(1.0, 0.78, smoothstep(0.05, 0.5, -d)), wall);
  // Golden hour: what faces the low sun glows, walls and roof slopes but not the ground, against the cool shade side.
  lit *= mix(vec3(1.0), vec3(1.26, 1.06, 0.82), uGold * smoothstep(0.0, 0.5, d) * (1.0 - smoothstep(0.9, 1.0, n.y))) * ramp;
  // Three mixes, as a painter lays them: light, half-tone, shade. The edge of a shadow is where the dabs change
  // mix, so it runs ragged along the brush instead of fading through a gradient; each mix drifts a little warm or
  // cool from dab to dab (light and shade drift opposite ways).
  float L = nl * sh, Lp = L; // cast shadows keep a regular clean edge everywhere: the brush no longer hatches or feathers them
  float t1 = smoothstep(0.10, 0.24, Lp), t2 = smoothstep(0.50, 0.72, Lp);
  lit *= 1.0 + drift * vec3(0.14, 0.03, -0.16) + dab * 0.06;
  shade *= 1.0 + drift * vec3(-0.20, 0.0, 0.18) - dab * 0.12;
  // The half-tone is the light's own penumbra: most of the way to lit and warm (light bleeding out of a sun patch),
  // so the rim of a fleck glows instead of reading as a dark contour between the shade and the burn.
  // What burns pales toward the sun's own colour, as film does: a fleck on grass is a light warm sage, not neon.
  vec3 pale = uSunTint * dot(lit, vec3(0.2126, 0.7152, 0.0722)) * 1.15;
  // A regular shadow edge: shade straight to light, no rim and no half-tone band (the pale rim read as a halo round
  // every cast shadow). Only a komorebi fleck (burn > 0) keeps its glow, added below.
  vec3 c = mix(shade, lit, smoothstep(0.25, 0.75, L));
  return mix(c, pale, 0.42 * (1.0 - exp(-burn * 8.0))) * (1.0 + burn);
}
// (a macro, so every host's call picks up its own world position: all of them carry vWorld)
#define toonShade(col, n, d, sh, s) toonShadeW(col, n, d, sh, s, vWorld)
`;

// Aerial perspective (look-research #2): exponential distance fog plus analytic height fog (iq), capped at
// uFogMisc.x so far silhouettes survive, with slight desaturation. uFogExp.x == 0 keeps the legacy linear fog.
export const FOG = /* glsl */ `
uniform vec3 uHorizon, uSunDir, uFogGlow, uGradeMul, uAirTop, uAirMid; uniform float uFogNear, uFogFar, uFogPow, uGradeAmt, uGradeDesat, uGradeLeaf, uLampAmt, uLampWarm;
uniform sampler2D uLampTex; uniform vec4 uLampRect; uniform vec2 uLampY;
uniform vec4 uFogExp; uniform vec2 uFogMisc;
float fogF(vec3 wp){ vec3 rd = wp - cameraPosition; float d = length(rd);
  if (uFogExp.x <= 0.0) return pow(clamp((d - uFogNear) / (uFogFar - uFogNear), 0., 1.), uFogPow);
  float ry = rd.y / max(d, 1e-3), b = uFogExp.z; ry = abs(ry) < 1e-3 ? 1e-3 : ry;
  float fh = uFogExp.y * exp(-b * (cameraPosition.y - uFogExp.w)) * (1.0 - exp(-d * ry * b)) / (ry * b);
  float f = 1.0 - exp(-d * uFogExp.x - d * d * 1.45e-7 - max(fh, 0.0));            // + d^2: thin up close, building in layers past ~1 km
  // The haze gathers into planes, as a painter steps a distance back: each row of trees and roofs sits in its own
  // slightly bluer, lighter layer instead of sliding down one gradient (the steps are soft, and none falls close by).
  float s = f * 7.0, k = fract(s); f = mix(f, (floor(s) + k * k * (3.0 - 2.0 * k)) / 7.0, 0.55 * uFogMisc.x);
  return min(f, uFogMisc.x); }
vec3 aerial(vec3 c, float f){ return mix(c, vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), f * uFogMisc.y); }
// The clear sky in unit direction v at height y = max(v.y, 0): deep zenith -> mid -> a luminous horizon (the thick air,
// (1-y)^10: held low, so the sky is already its full blue ten degrees up), the sun-side glow low down, a little darker
// opposite the sun. The sky dome draws exactly this.
vec3 airColor(vec3 v, float y){
  float q = 1.0 - y, q2 = q * q, q4 = q2 * q2, hz = q4 * q4 * q2;
  vec3 c = mix(mix(uAirMid, uAirTop, pow(y, 0.62)), uHorizon, hz);
  float g = max(dot(normalize(vec3(v.x, 0.0, v.z) + 1e-6), uSunDir), 0.0); g *= g;
  c += uFogGlow * g * g * (0.4 + 0.6 * g) * (1.0 - smoothstep(0.0, 0.6, y));
  float o = max(-dot(v, uSunDir), 0.0);
  return c * (1.0 - 0.14 * o * o * (1.0 - hz)); }
// Fog in-scatter colour: the sky looking along the ground in that direction, so haze and horizon agree all round
// (and far terrain sits a shade bluer than the horizon line behind it).
vec3 fogColor(vec3 v){ v = normalize(v); return airColor(v, max(v.y, 0.0) * 0.5 + 0.065); }
// Blue-biased extinction: the same fog amount, spent sooner in blue than in red, so distance goes blue before it goes pale.
vec3 fog3(float f){ return 1.0 - pow(vec3(1.0 - f), vec3(0.88, 1.0, 1.4)); }
// Low light takes colour before it takes brightness: stone keeps some value while foliage, dry grass and tile, whose
// colour is most of what they have, drop away (and come back under a lamp).
vec3 todGrade(vec3 c){ if (uGradeAmt <= 0.0) return c;
  float Y = dot(c, vec3(0.2126, 0.7152, 0.0722)), hi = max(c.r, max(c.g, c.b)), sat = (hi - min(c.r, min(c.g, c.b))) / max(hi, 1e-3);
  float leaf = max(smoothstep(0.0, 0.3, (c.g - max(c.r, c.b)) / max(Y, 1e-3)), smoothstep(0.66, 0.88, sat));
  return mix(c, mix(c, vec3(Y), uGradeDesat) * uGradeMul * mix(1.0, uGradeLeaf, leaf), uGradeAmt); }
// Warm light from the lamp map, falling off above each light's reach.
vec3 lampLight(vec3 c, vec3 wp){ if (uLampAmt <= 0.0) return vec3(0.0);
  vec2 uv = (wp.xz - uLampRect.xy) * uLampRect.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec3(0.0);
  vec4 l = texture2D(uLampTex, uv); if (l.r < 0.004) return vec3(0.0);
  float up = wp.y - (uLampY.x + l.g * uLampY.y), reach = l.b * 96.0 + 0.5;
  float Y = dot(c, vec3(0.2126, 0.7152, 0.0722)), hi = max(c.r, max(c.g, c.b)), sat = (hi - min(c.r, min(c.g, c.b))) / max(hi, 1e-3);
  float leaf = max(smoothstep(0.0, 0.3, (c.g - max(c.r, c.b)) / max(Y, 1e-3)), smoothstep(0.66, 0.88, sat));
  return c * mix(vec3(2.6, 1.56, 0.7), vec3(3.4, 1.7, 0.58), uLampWarm) * mix(1.0, 0.4, leaf) * l.r * uLampAmt * (1.0 - smoothstep(reach * 0.55, reach, up)); } // lawns and leaves take the light less than stone
// (the near field, under half a percent of haze, skips the sky lookup: most of the grass and everything at your feet)
vec3 applyFogE(vec3 c, vec3 e, vec3 wp){ float f = fogF(wp); c = todGrade(c) + lampLight(c, wp);
  if (f < 0.005) return c + e;
  return mix(aerial(c, f) + e, fogColor(wp - cameraPosition), fog3(f)); }
vec3 applyFog(vec3 c, vec3 wp){ return applyFogE(c, vec3(0.0), wp); }`;

const VS = /* glsl */ `
uniform float uTime, uSway;
varying vec3 vWorld; varying vec3 vN; varying vec2 vUv; varying float vLY; varying vec3 vOrigin;
void main(){ vUv = uv; vLY = position.y;
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
  m = modelMatrix * instanceMatrix;
  #endif
  vec4 wp = m * vec4(position, 1.0);
  if (uSway > 0.) { float k = uSway * max(wp.y - m[3].y, 0.) * 0.02;
    wp.x += sin(uTime * 1.4 + m[3].x * 0.3 + wp.y * 0.15) * k; wp.z += cos(uTime * 1.1 + m[3].z * 0.3) * k * 0.7; }
  vOrigin = m[3].xyz; vWorld = wp.xyz; vN = normalize(mat3(m) * normal); gl_Position = projectionMatrix * viewMatrix * wp; }`;

const STYLE_FS = /* glsl */ `${FOG}${SHADOW}${CAMFADE}
uniform vec3 uBottom, uTop; uniform vec2 uYRange; uniform float uStripes;
uniform vec3 uLightDir, uShadeColor, uSunTint, uPaintCol; uniform float uShade, uShadeScale, uPaint;
${TOON}
uniform sampler2D uMap; uniform float uUseMap, uLocalY, uCamFade, uTintVar, uNight; uniform vec3 uNightGlow;
varying vec3 vWorld; varying vec3 vN; varying vec2 vUv; varying float vLY; varying vec3 vOrigin;
void main(){
  if (uUseMap > 0.5 && texture2D(uMap, vUv).a < 0.5) discard;
  if (uCamFade > 0.5) camFade(vWorld);
  lodFade(vOrigin);
  float t = clamp((mix(vWorld.y, vLY, uLocalY) - uYRange.x) / (uYRange.y - uYRange.x), 0., 1.);
  vec3 col = mix(uBottom, uTop, t);
  if (uTintVar > 0.) { float h = fract(sin(dot(vOrigin.xz, vec2(12.9898, 78.233))) * 43758.5453); // per-instance hue drift
    col *= mix(vec3(1.0), mix(vec3(1.06, 1.03, 0.86), vec3(0.88, 0.98, 1.05), h) * (0.92 + 0.14 * fract(h * 7.3)), uTintVar); }
  if (uStripes > 0.) col *= 1.0 - 0.16 * smoothstep(0.3, 0.5, abs(fract(vUv.x * uStripes) - 0.5));
  if (uPaint > 0.) { // weathered diagonal paint marks
    float band = smoothstep(0.86, 0.9, fract(dot(vWorld, vec3(0.06, 0.09, 0.045))));
    float rough = fract(sin(dot(floor(vWorld * 2.5), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    col = mix(col, uPaintCol, band * step(0.3, rough) * uPaint);
  }
  float s = uShade * uShadeScale;
  if (s > 0.) {
    vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
    col = toonShade(col, n, dot(n, uLightDir), shadowAt(vWorld + n * 0.08), s);
  }
  // nightGlow: warm light at night (lantern-lit arcades, lit glass), brightest toward the top of the y-range
  gl_FragColor = vec4(applyFogE(col, uNightGlow * uNight * (0.35 + 0.65 * t), vWorld), 1.0);
}`;

export function styleMat(
  bottom,
  top,
  y0,
  y1,
  {
    stripes = 0,
    map = null,
    shadeScale = 1,
    side = THREE.FrontSide,
    sway = 0,
    paint = null,
    local = false,
    camFade = false,
    tintVar = 0,
    nightGlow = null,
  } = {},
) {
  return new THREE.ShaderMaterial({
    vertexShader: VS,
    fragmentShader: STYLE_FS,
    side,
    uniforms: {
      ...U,
      uBottom: { value: new THREE.Color(bottom) },
      uTop: { value: new THREE.Color(top) },
      uYRange: { value: new THREE.Vector2(y0, y1) },
      uStripes: { value: stripes },
      uMap: { value: map },
      uUseMap: { value: map ? 1 : 0 },
      uShadeScale: { value: shadeScale },
      uSway: { value: sway },
      uPaintCol: { value: new THREE.Color(paint ?? "#000") },
      uPaint: { value: paint ? 1 : 0 },
      uLocalY: { value: local ? 1 : 0 },
      uCamFade: { value: camFade ? 1 : 0 },
      uLodFade: { value: new THREE.Vector3() },
      uTintVar: { value: tintVar },
      uNightGlow: { value: new THREE.Color(nightGlow ?? "#000") },
    },
  });
}

// Glowing paper screen: warm core near the floor, saturated vermilion toward the top.
function screenMat() {
  return new THREE.ShaderMaterial({
    vertexShader: VS,
    side: THREE.DoubleSide,
    uniforms: { ...U },
    fragmentShader: /* glsl */ `${FOG}
    uniform vec3 uCenter, uEdge; uniform float uGlowMul;
    varying vec3 vWorld; varying vec3 vN; varying vec2 vUv;
    void main(){
      float hx = abs(vUv.x - 0.5) * 2.0;
      float k = (1.0 - smoothstep(0.0, 1.05, vUv.y)) * (1.0 - 0.5 * pow(hx, 4.0));
      vec3 col = mix(uEdge, uCenter, k) * uGlowMul;
      gl_FragColor = vec4(applyFog(col, vWorld), 1.0);
    }`,
  });
}

function skyDome() {
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(1200, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { ...U },
      vertexShader: VS,
      fragmentShader: /* glsl */ `
    uniform vec3 uSkyTop, uSkyMid, uHorizon; varying vec3 vWorld;
    void main(){ float h = normalize(vWorld - cameraPosition).y;
      vec3 c = mix(uHorizon, uSkyMid, smoothstep(0.0, 0.22, h));
      c = mix(c, uSkyTop, smoothstep(0.12, 0.65, h));
      gl_FragColor = vec4(c, 1.0); }`,
    }),
  );
  m.renderOrder = -1;
  m.frustumCulled = false;
  return m;
}

// Mirror floor: projected reflection, slight vertical smear, tinted toward
// the floor color nearby and the horizon color far away.
const MirrorShader = {
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: null },
    uReflect: { value: 0.75 },
    uBlur: { value: 0.003 },
    uRipple: { value: 0 },
    uTime: { value: 0 },
  },
  vertexShader: /* glsl */ `
  uniform mat4 textureMatrix; varying vec4 vUvP; varying vec3 vWorld;
  void main(){ vUvP = textureMatrix * vec4(position, 1.0); vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
  fragmentShader: /* glsl */ `${FOG}
  uniform sampler2D tDiffuse; uniform vec3 uFloor; uniform float uReflect, uBlur, uRipple, uTime;
  varying vec4 vUvP; varying vec3 vWorld;
  void main(){
    vec2 uv = vUvP.xy / vUvP.w; vec3 r = vec3(0.);
    uv += vec2(sin(vWorld.x * 2.3 + uTime * 1.3) + sin(vWorld.z * 3.1 - uTime * 1.7),
               cos(vWorld.z * 2.0 + uTime * 1.1) + sin(vWorld.x * 2.9 - uTime * 0.9)) * 0.0022 * uRipple;
    for (int i = -3; i <= 3; i++) r += texture2D(tDiffuse, uv + vec2(0., float(i) * uBlur)).rgb;
    r /= 7.0;
    float f = fogF(vWorld);
    vec3 base = mix(uFloor, uHorizon, f);
    gl_FragColor = vec4(mix(base, r, uReflect * (0.6 + 0.4 * f)), 1.0);
  }`,
};

export function makeMirror(
  geometry,
  { blur = 0.003, ripple = 0, reflect = 0.75 } = {},
) {
  const dpr = Math.min(devicePixelRatio, 2);
  const m = new Reflector(geometry, {
    textureWidth: innerWidth * dpr * 0.5,
    textureHeight: innerHeight * dpr * 0.5,
    clipBias: 0.003,
    shader: MirrorShader,
  });
  Object.assign(m.material.uniforms, {
    uHorizon: U.uHorizon,
    uFogNear: U.uFogNear,
    uFogFar: U.uFogFar,
    uFogPow: U.uFogPow,
    uFloor: U.uFloor,
    uTime: U.uTime,
  });
  m.material.uniforms.uBlur.value = blur;
  m.material.uniforms.uRipple.value = ripple;
  m.material.uniforms.uReflect.value = reflect;
  m.rotateX(-Math.PI / 2);
  addEventListener("resize", () =>
    m
      .getRenderTarget()
      .setSize(innerWidth * dpr * 0.5, innerHeight * dpr * 0.5),
  );
  return m;
}

// Matte floor with painted light pools (from screens) and soft contact shadows.
function matteFloorMat(pools, shadows) {
  return new THREE.ShaderMaterial({
    vertexShader: VS,
    uniforms: { ...U, uPools: { value: pools }, uShadows: { value: shadows } },
    fragmentShader: /* glsl */ `${FOG}
    uniform vec3 uFloor, uPoolCol; uniform float uGlowMul;
    uniform vec3 uPools[8]; uniform vec3 uShadows[16];
    varying vec3 vWorld; varying vec3 vN; varying vec2 vUv;
    void main(){
      vec3 col = uFloor;
      for (int i = 0; i < 8; i++) { if (uPools[i].y <= 0.) continue;
        float d = length(vWorld.xz - uPools[i].xz) / uPools[i].y;
        col += uPoolCol * uGlowMul * 0.32 * exp(-d * d); }
      for (int i = 0; i < 16; i++) { if (uShadows[i].y <= 0.) continue;
        float d = length(vWorld.xz - uShadows[i].xz) / uShadows[i].y;
        col *= 1.0 - 0.45 * exp(-d * d * 2.5); }
      gl_FragColor = vec4(applyFog(col, vWorld), 1.0);
    }`,
  });
}

const PostShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uGrain: { value: 0.03 },
    uVignette: { value: 0.35 },
    uPoster: { value: 0 },
    uShoulder: { value: 0 },
    uLift: { value: new THREE.Vector3() },
    uGain: { value: new THREE.Vector3() },
    uSat: { value: 1 },
    uSpeed: { value: 0 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
  uniform sampler2D tDiffuse; uniform float uTime, uGrain, uVignette, uPoster, uShoulder, uSat, uSpeed; uniform vec3 uLift, uGain; varying vec2 vUv;
  float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main(){
    vec3 c = texture2D(tDiffuse, vUv).rgb;
    if (uSpeed > 0.001) { // speed blur: the edges streak in toward the middle, the centre stays sharp (whatever was
      vec2 d = vUv - 0.5;   // already added to c, like bloom, is kept: only the scene's own detail is smeared)
      float m = uSpeed * smoothstep(0.234, 0.535, length(d)); // reaches 70% of the way in from the edges it used to
      if (m > 0.002) {
        vec3 base = texture2D(tDiffuse, vUv).rgb, sum = vec3(0.);
        float j = hash(gl_FragCoord.xy); // per-pixel jitter: one smooth smear instead of stepped copies
        for (int i = 1; i <= 8; i++) sum += texture2D(tDiffuse, vUv - d * ((float(i) - j) * 0.016 * m)).rgb;
        c += (sum / 8.0 - base) * min(1.0, m * 1.4);
      }
    }
    if (uShoulder > 0.5) { // highlight-only shoulder: palette colours below 0.8 stay exact, the sun/lamps roll off
      c = mix(c, 0.8 + 0.2 * (1.0 - exp(-(c - 0.8) / 0.2)), step(0.8, c));
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));                // tiny 3-way grade: cool lift, warm gain, mid saturation
      c = c + uLift * (1.0 - l) * (1.0 - l) + uGain * l * l;
      c = mix(vec3(l), c, mix(1.0, uSat, 4.0 * l * (1.0 - l)));
    }
    float n = hash(gl_FragCoord.xy + fract(uTime) * 91.7) - 0.5;
    if (uPoster > 0.) { // screen-print banding with dithered steps
      vec3 s = pow(max(c, 0.), vec3(1.0 / 2.2));
      s = floor(s * uPoster + 0.5 + n * 0.85) / uPoster;
      c = pow(max(s, 0.), vec3(2.2));
    }
    c += n * uGrain;
    c *= 1.0 - uVignette * smoothstep(0.35, 0.95, length(vUv - 0.5));
    gl_FragColor = vec4(c, 1.0);
  }`,
};

// ---------------------------------------------------------------- geometry helpers
export function rng(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const UP = new V3(0, 1, 0);
export function segGeo(a, b, r1, r2, radial = 7) {
  const dir = b.clone().sub(a);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(r2, r1, len, radial, 1);
  const m = new THREE.Matrix4().compose(
    a.clone().add(b).multiplyScalar(0.5),
    new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize()),
    new V3(1, 1, 1),
  );
  return g.applyMatrix4(m);
}
export const at = (g, x, y, z, sx = 1, sy = 1, sz = 1, ry = 0) =>
  g.applyMatrix4(
    new THREE.Matrix4().compose(
      new V3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)),
      new V3(sx, sy, sz),
    ),
  );

function roofGeo(W, D, H, p, up, stripes) {
  const g = new THREE.PlaneGeometry(W, D, 72, 36);
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position;
  const ss = (a, b, x) => {
    const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
    return t * t * (3 - 2 * t);
  };
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i),
      z = pos.getZ(i);
    const ax = Math.abs(x) / (W / 2),
      az = Math.abs(z) / (D / 2);
    const e =
      Math.min(W / 2 - Math.abs(x), D / 2 - Math.abs(z)) / (Math.min(W, D) / 2);
    const corner = ss(0.55, 1, ax) * ss(0.55, 1, az);
    let y =
      H * Math.pow(Math.min(e, 1), p) +
      up * corner * corner +
      up * 0.15 * Math.pow(1 - e, 6);
    pos.setXYZ(i, x * (1 + 0.035 * corner), y, z * (1 + 0.07 * corner));
  }
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------- props
const COL = {
  platform: ["#3a1a46", "#7a2e4a"],
  pillar: ["#9a1622", "#ef3a2c"],
  beam: ["#b81e24", "#f0442e"],
  roof: ["#18215e", "#4656a8"],
  trunk: ["#140f38", "#3a2c66"],
  leaf: ["#10164a", "#2f3a8c"],
  wall: ["#1f2d92", "#3346b6"],
  stone: ["#3b3f8f", "#4c51a0"],
  mountain: ["#c2a8d4", "#3a44a4"],
};

function pavilion({ w, d, h, curved }, screens) {
  const g = new THREE.Group();
  const P = 0.35;
  const inset = curved ? 1.1 : 0.06;
  const mPlat = styleMat(...COL.platform, 0, P),
    mPil = styleMat(...COL.pillar, 0, h);
  const mBeam = styleMat(...COL.beam, h, h + 0.5);
  const plat = [
    at(new THREE.BoxGeometry(w + 2.4, P, d + 2.4), 0, P / 2, 0),
    at(new THREE.BoxGeometry(3.4, P / 2, 1), 0, P / 4, d / 2 + 1.7),
  ];
  g.add(new THREE.Mesh(mergeGeometries(plat), mPlat));

  const pil = [];
  const nx = Math.max(2, Math.round(w / 3.4) + 1),
    nz = Math.max(2, Math.round(d / 3.4) + 1);
  for (let i = 0; i < nx; i++)
    for (const s of [-1, 1])
      pil.push(
        at(
          new THREE.BoxGeometry(0.3, h - P, 0.3),
          -w / 2 + (w * i) / (nx - 1),
          P + (h - P) / 2,
          (s * d) / 2,
        ),
      );
  for (let i = 1; i < nz - 1; i++)
    for (const s of [-1, 1])
      pil.push(
        at(
          new THREE.BoxGeometry(0.3, h - P, 0.3),
          (s * w) / 2,
          P + (h - P) / 2,
          -d / 2 + (d * i) / (nz - 1),
        ),
      );
  g.add(new THREE.Mesh(mergeGeometries(pil), mPil));
  g.add(
    new THREE.Mesh(
      at(new THREE.BoxGeometry(w + 0.5, 0.45, d + 0.5), 0, h + 0.22, 0),
      mBeam,
    ),
  );

  const sw = w - 2 * inset,
    sd = d - 2 * inset,
    sh = h - P;
  for (const [W, x, z, ry] of [
    [sw, 0, sd / 2, 0],
    [sw, 0, -sd / 2, Math.PI],
    [sd, sw / 2, 0, Math.PI / 2],
    [sd, -sw / 2, 0, -Math.PI / 2],
  ]) {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(W, sh), screens);
    s.position.set(x, P + sh / 2, z);
    s.rotation.y = ry;
    g.add(s);
  }

  const H = curved ? 3.2 : 1.15;
  const roof = new THREE.Mesh(
    roofGeo(
      w + (curved ? 3.8 : 3),
      d + (curved ? 3.8 : 3),
      H,
      curved ? 2.0 : 1.25,
      curved ? 1.0 : 0.15,
    ),
    styleMat(...COL.roof, h + 0.45, h + 0.45 + H, {
      stripes: curved ? 70 : 0,
      side: THREE.DoubleSide,
    }),
  );
  roof.position.y = h + 0.45;
  g.add(roof);
  if (curved) {
    const rl = w - d + 0.6;
    const ridge = [
      at(new THREE.BoxGeometry(rl, 0.4, 0.4), 0, H + 0.1, 0),
      at(new THREE.BoxGeometry(0.35, 1.0, 0.3), rl / 2, H + 0.5, 0),
      at(new THREE.BoxGeometry(0.35, 1.0, 0.3), -rl / 2, H + 0.5, 0),
    ];
    const r = new THREE.Mesh(
      mergeGeometries(ridge),
      styleMat("#1a2260", "#2b3884", h + H, h + H + 2),
    );
    r.position.y = h + 0.45;
    g.add(r);
  }
  return {
    group: g,
    hw: sw / 2 + 0.15,
    hd: sd / 2 + 0.15,
    phw: w / 2 + 1.2,
    phd: d / 2 + 1.2,
    ph: P,
  };
}

function pineMesh(r, s = 1) {
  const trunk = [],
    pads = [];
  const lean = r() * 2 - 1;
  const pts = [];
  let p = new V3();
  const dir = new V3(lean * 0.4, 1, (r() - 0.5) * 0.3).normalize();
  for (let i = 0; i <= 6; i++) {
    pts.push(p.clone());
    dir.x += (r() - 0.5) * 0.7 + lean * 0.18;
    dir.z += (r() - 0.5) * 0.5;
    dir.y = 1;
    dir.normalize();
    p = p.clone().addScaledVector(dir, 1.25 * s);
  }
  for (let i = 0; i < 6; i++) {
    trunk.push(
      segGeo(
        pts[i],
        pts[i + 1],
        0.55 * s * (1 - i / 7.5),
        0.55 * s * (1 - (i + 1) / 7.5),
      ),
    );
    trunk.push(
      at(
        new THREE.SphereGeometry(0.55 * s * (1 - i / 7.5), 8, 6),
        pts[i].x,
        pts[i].y,
        pts[i].z,
      ),
    );
  }
  trunk.push(at(new THREE.ConeGeometry(1.0 * s, 0.9 * s, 8), 0, 0.45 * s, 0)); // root flare
  const pad = (c, R) => {
    for (let k = 0; k < 7; k++) {
      const a = r() * Math.PI * 2,
        d = r() * R * 0.75;
      pads.push(
        at(
          new THREE.SphereGeometry(1, 14, 7),
          c.x + Math.cos(a) * d,
          c.y + (r() - 0.5) * R * 0.25,
          c.z + Math.sin(a) * d,
          R * (0.55 + r() * 0.45),
          R * (0.2 + r() * 0.1),
          R * (0.55 + r() * 0.45),
        ),
      );
    }
  };
  for (let i = 2; i <= 6; i++) {
    const branches = i === 6 ? 2 : 1 + (r() < 0.5 ? 1 : 0);
    for (let b = 0; b < branches; b++) {
      const a = r() * Math.PI * 2,
        len = (1.8 + r() * 2.6) * s;
      const end = pts[i]
        .clone()
        .add(
          new V3(Math.cos(a) * len, (0.1 + r() * 0.7) * s, Math.sin(a) * len),
        );
      trunk.push(segGeo(pts[i], end, 0.2 * s, 0.08 * s, 5));
      pad(end, (1.3 + r() * 1.1) * s);
    }
  }
  pad(pts[6].clone().add(new V3(0, 0.3 * s, 0)), 2.0 * s);
  const g = new THREE.Group();
  const top = 9 * s;
  g.add(new THREE.Mesh(mergeGeometries(trunk), styleMat(...COL.trunk, 0, top)));
  g.add(
    new THREE.Mesh(
      mergeGeometries(pads),
      styleMat(...COL.leaf, 0, top, { side: THREE.DoubleSide }),
    ),
  );
  return g;
}

// 2D silhouette drawn on a canvas, used as a camera-facing card.
function pineCard(r, s = 1) {
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const x = c.getContext("2d");
  x.fillStyle = x.strokeStyle = "#fff";
  x.lineCap = "round";
  const lean = (r() - 0.5) * 2;
  let px = 256,
    py = 512;
  const pts = [[px, py]];
  for (let i = 0; i < 6; i++) {
    px += (r() - 0.5) * 46 + lean * 26;
    py -= 48;
    pts.push([px, py]);
  }
  for (let i = 0; i < 6; i++) {
    x.lineWidth = 34 * (1 - (i / 6) * 0.7);
    x.beginPath();
    x.moveTo(...pts[i]);
    x.lineTo(...pts[i + 1]);
    x.stroke();
  }
  x.beginPath();
  x.moveTo(200, 512);
  x.quadraticCurveTo(256, 470, 312, 512);
  x.fill();
  const pad = (cx, cy, R) => {
    for (let k = 0; k < 8; k++) {
      x.beginPath();
      x.ellipse(
        cx + (r() - 0.5) * R * 1.3,
        cy + (r() - 0.5) * R * 0.3,
        R * (0.45 + r() * 0.35),
        R * (0.13 + r() * 0.08),
        0,
        0,
        7,
      );
      x.fill();
    }
    for (let k = 0; k < 60; k++) {
      const a = r() * 7,
        d = R * (0.5 + r() * 0.5);
      x.beginPath();
      x.arc(
        cx + Math.cos(a) * d,
        cy + Math.sin(a) * d * 0.3,
        2 + r() * 4,
        0,
        7,
      );
      x.fill();
    }
  };
  for (let i = 2; i <= 6; i++) {
    const side = r() < 0.5 ? -1 : 1,
      len = 60 + r() * 120,
      [bx, by] = pts[i];
    const ex = bx + side * len,
      ey = by - 10 - r() * 40;
    x.lineWidth = 8;
    x.beginPath();
    x.moveTo(bx, by);
    x.quadraticCurveTo((bx + ex) / 2, by + 10, ex, ey);
    x.stroke();
    pad(ex, ey, 45 + r() * 40);
  }
  pad(pts[6][0], pts[6][1] - 10, 85);
  const tex = new THREE.CanvasTexture(c);
  const size = 15 * s;
  const geo = new THREE.PlaneGeometry(size, size);
  geo.translate(0, size / 2, 0);
  const m = new THREE.Mesh(
    geo,
    styleMat(COL.trunk[0], COL.leaf[1], 0, size, {
      map: tex,
      side: THREE.DoubleSide,
      shadeScale: 0,
    }),
  );
  m.userData.billboard = true;
  return m;
}

function bareTree(r, s = 1) {
  const geos = [];
  const grow = (a, dir, len, rad, depth) => {
    const b = a.clone().addScaledVector(dir, len);
    geos.push(segGeo(a, b, rad, rad * 0.7, 5));
    if (depth === 0) return;
    for (let k = 0; k < 2 + (r() < 0.4 ? 1 : 0); k++) {
      const nd = dir
        .clone()
        .add(new V3((r() - 0.5) * 1.3, 0.3, (r() - 0.5) * 1.3))
        .normalize();
      grow(b, nd, len * (0.6 + r() * 0.2), rad * 0.65, depth - 1);
    }
  };
  grow(new V3(), new V3(0, 1, 0), 2.6 * s, 0.18 * s, 4);
  return new THREE.Mesh(
    mergeGeometries(geos),
    styleMat(...COL.trunk, 0, 7 * s),
  );
}

export function figure(robe, { hat = false } = {}) {
  const g = new THREE.Group();
  const body = [
    at(new THREE.CylinderGeometry(0.19, 0.46, 1.35, 16), 0, 0.68, 0),
    segGeo(new V3(0.18, 1.3, 0), new V3(0.34, 0.75, 0.08), 0.1, 0.2, 8),
    segGeo(new V3(-0.18, 1.3, 0), new V3(-0.34, 0.75, 0.08), 0.1, 0.2, 8),
  ];
  g.add(
    new THREE.Mesh(
      mergeGeometries(body),
      styleMat(robe[0], robe[1], 0, 1.4, { shadeScale: 0.6 }),
    ),
  );
  const head = [
    at(new THREE.SphereGeometry(0.16, 12, 8), 0, 1.53, 0),
    at(new THREE.CylinderGeometry(0.29, 0.31, 0.07, 14), 0, 1.0, 0),
  ];
  if (!hat) head.push(at(new THREE.SphereGeometry(0.1, 10, 6), 0, 1.72, -0.04));
  g.add(
    new THREE.Mesh(
      mergeGeometries(head),
      styleMat("#141436", "#2a1e48", 0.9, 1.8),
    ),
  );
  if (hat) {
    // wide, shallow straw cone (kasa) pulled down to the head's equator
    const kasa = new THREE.Mesh(
      at(new THREE.ConeGeometry(0.66, 0.3, 32), 0, 1.68, 0),
      styleMat("#07071a", "#1c1a33", 1.53, 1.83, { shadeScale: 0.6 }),
    );
    g.add(kasa);
  }
  return g;
}

function mountainRange(r, R, a0, a1, hMax, cols) {
  const group = new THREE.Group();
  const mat = styleMat(cols[0], cols[1], 0, hMax, {
    side: THREE.DoubleSide,
    shadeScale: 0,
  });
  const n = 8;
  for (let i = 0; i < n; i++) {
    const a = a0 + ((a1 - a0) * (i + r() * 0.5)) / n,
      W = R * 0.75;
    const peaks = Array.from({ length: 5 }, () => [
      (r() - 0.5) * W,
      hMax * (0.35 + r() * 0.65),
      W * (0.06 + r() * 0.12),
    ]);
    const sh = new THREE.Shape();
    sh.moveTo(-W / 2, 0);
    for (let k = 0; k <= 80; k++) {
      const x = -W / 2 + (W * k) / 80;
      let y = 0;
      for (const [px, ph, pw] of peaks)
        y = Math.max(y, ph * Math.exp(-(((x - px) / pw) ** 2)));
      sh.lineTo(x, y * Math.min(1, (W / 2 - Math.abs(x)) / (W * 0.1)));
    }
    sh.lineTo(W / 2, 0);
    const m = new THREE.Mesh(new THREE.ShapeGeometry(sh), mat);
    m.position.set(Math.sin(a) * R, 0, Math.cos(a) * R);
    m.lookAt(0, 0, 0);
    group.add(m);
  }
  return group;
}

// ---------------------------------------------------------------- world
function buildWorld(scene, cfg) {
  const r = rng(7);
  const colliders = [],
    platforms = [],
    billboards = [],
    pools = [],
    shadows = [],
    solids = [];
  const screens = screenMat();

  const pavs = [
    { w: 16, d: 6, h: 4.2, curved: false, x: 0, z: -6, rot: 0 },
    { w: 18, d: 8, h: 4.6, curved: true, x: -32, z: 22, rot: 0.5 },
    { w: 7, d: 7, h: 3.6, curved: true, x: 34, z: 30, rot: -0.4 },
    { w: 11, d: 5, h: 3.6, curved: false, x: 20, z: -42, rot: 0.25 },
    { w: 14, d: 7, h: 4.2, curved: true, x: -36, z: -38, rot: -0.3 },
  ];
  for (const p of pavs) {
    const pv = pavilion(p, screens);
    pv.group.position.set(p.x, 0, p.z);
    pv.group.rotation.y = p.rot;
    scene.add(pv.group);
    solids.push(pv.group);
    colliders.push({ x: p.x, z: p.z, rot: p.rot, hw: pv.hw, hd: pv.hd });
    platforms.push({
      x: p.x,
      z: p.z,
      rot: p.rot,
      hw: pv.phw,
      hd: pv.phd,
      h: pv.ph,
    });
    pools.push(new V3(p.x, Math.max(p.w, p.d) * 0.75, p.z));
  }

  const pines = [
    [4, -1, 1.15],
    [-15, -16, 1.0],
    [42, 8, 1.1],
    [-48, -6, 0.95],
    [8, 46, 1.3],
    [-12, 58, 1.0],
    [56, -26, 1.2],
    [-20, 30, 0.9],
    [26, 12, 0.85],
  ];
  for (const [x, z, s] of pines) {
    const t = cfg.cards ? pineCard(r, s) : pineMesh(r, s);
    t.position.set(x, 0, z);
    if (!cfg.cards) t.rotation.y = r() * 6.28;
    scene.add(t);
    if (t.userData.billboard) billboards.push(t);
    else solids.push(t.children[0]);
    colliders.push({ x, z, r: 0.7 * s });
    shadows.push(new V3(x, 3.5 * s, z));
  }
  for (const [x, z] of [
    [-42, 14],
    [-24, 34],
    [40, 22],
  ]) {
    const t = bareTree(r, 0.9 + r() * 0.3);
    t.position.set(x, 0, z);
    scene.add(t);
    colliders.push({ x, z, r: 0.3 });
    shadows.push(new V3(x, 1.5, z));
  }

  const wallMat = styleMat(...COL.wall, 0, 3.4);
  for (const [x, z, len, rot] of [
    [-52, 34, 34, 0.5],
    [50, -6, 26, 1.45],
    [-6, -60, 40, 0.05],
  ]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, 3.4, 0.7), wallMat);
    const cap = new THREE.Mesh(
      new THREE.BoxGeometry(len + 0.6, 0.35, 1.3),
      styleMat(...COL.roof, 3.4, 3.8),
    );
    cap.position.y = 1.85;
    m.add(cap);
    m.position.set(x, 1.7, z);
    m.rotation.y = rot;
    scene.add(m);
    solids.push(m);
    colliders.push({ x, z, rot, hw: len / 2, hd: 0.5 });
  }

  const stoneMat = styleMat(...COL.stone, 0, 0.12);
  for (let i = 0; i < 7; i++) {
    const x = -6 + i * 2.2 + (r() - 0.5),
      z = 16 - i * 2.4,
      rot = r() * 0.4;
    const m = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.12, 1.1), stoneMat);
    m.position.set(x, 0.06, z);
    m.rotation.y = rot;
    scene.add(m);
  }

  const npcRobes = [
    ["#c9c0e2", "#f5eff9"],
    ["#e2d8c8", "#fbf4ea"],
    ["#b23434", "#f4e3dc"],
  ];
  for (const [x, z, ry, k] of [
    [11, -1.2, -1.4, 0],
    [-29, 24.5, 2.2, 1],
    [-33.5, 21.6, 0.8, 2],
    [33, 34.5, -0.3, 1],
    [-34, -34, 0.6, 0],
  ]) {
    const f = figure(npcRobes[k]);
    f.position.set(x, 0, z);
    f.rotation.y = ry;
    scene.add(f);
    f.position.y = groundAt(platforms, x, z);
    colliders.push({ x, z, r: 0.5 });
  }

  const mr = rng(3);
  scene.add(mountainRange(mr, 260, -Math.PI, Math.PI, 70, COL.mountain));
  scene.add(
    mountainRange(mr, 360, -Math.PI + 0.3, Math.PI + 0.3, 110, COL.mountain),
  );
  scene.add(
    mountainRange(mr, 470, -Math.PI + 0.6, Math.PI + 0.6, 150, COL.mountain),
  );

  while (pools.length < 8) pools.push(new V3());
  while (shadows.length < 16) shadows.push(new V3());
  return { colliders, platforms, billboards, pools, shadows, solids };
}

// ---------------------------------------------------------------- collision
function toLocal(o, px, pz) {
  const dx = px - o.x,
    dz = pz - o.z,
    c = Math.cos(o.rot),
    s = Math.sin(o.rot);
  return [dx * c - dz * s, dx * s + dz * c];
}
function groundAt(platforms, px, pz) {
  let y = -Infinity; // no platform here: terrain height (or the flat floor) decides
  for (const p of platforms) {
    const [lx, lz] = toLocal(p, px, pz);
    if (Math.abs(lx) < p.hw && Math.abs(lz) < p.hd) y = Math.max(y, p.h);
  }
  return y;
}
function resolve(colliders, pos, rad) {
  for (const o of colliders) {
    if (o.r) {
      const dx = pos.x - o.x,
        dz = pos.z - o.z,
        d = Math.hypot(dx, dz),
        m = o.r + rad;
      if (d < m && d > 1e-4) {
        pos.x = o.x + (dx / d) * m;
        pos.z = o.z + (dz / d) * m;
      }
      continue;
    }
    let [lx, lz] = toLocal(o, pos.x, pos.z);
    const px = o.hw + rad - Math.abs(lx),
      pz = o.hd + rad - Math.abs(lz);
    if (px > 0 && pz > 0) {
      if (px < pz) lx = Math.sign(lx) * (o.hw + rad);
      else lz = Math.sign(lz) * (o.hd + rad);
      const c = Math.cos(o.rot),
        s = Math.sin(o.rot);
      pos.x = o.x + lx * c + lz * s;
      pos.z = o.z - lx * s + lz * c;
    }
  }
}

// ---------------------------------------------------------------- app
// Cinema diffusion (Pro-Mist style) for the EffectComposer scenes: a wide soft glow screened over the frame, built at
// 1/8 resolution (downsample, separable Gaussian). The map does not run it: its film chain (LitePipeline, below) has
// its own glow, and only borrows this pass's uAmount as the mist amount.
const QUAD_VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
// HDR targets are half-float where the GPU can render to them (createApp checks); otherwise 8-bit: highlights clip
// before the bloom and the shoulder instead of rolling off, everything else looks the same.
let RT_TYPE = THREE.HalfFloatType;
class DiffusionPass extends Pass {
  constructor(amount = 0.3) {
    super();
    this.uniforms = { uAmount: { value: amount } };
    const rt = () => new THREE.WebGLRenderTarget(1, 1, { type: RT_TYPE });
    this.a = rt();
    this.b = rt();
    const mat = (fs, u) =>
      new THREE.ShaderMaterial({
        uniforms: u,
        vertexShader: QUAD_VS,
        fragmentShader: fs,
        depthTest: false,
        depthWrite: false,
      });
    this.down = mat(
      `uniform sampler2D tSrc; uniform vec2 uPx; varying vec2 vUv;
      void main(){ vec3 s = vec3(0.);
        for (int i = -1; i <= 2; i++) for (int j = -1; j <= 2; j++) s += min(texture2D(tSrc, vUv + (vec2(i, j) - 0.5) * uPx).rgb, vec3(1.5));
        gl_FragColor = vec4(s / 16.0, 1.0); }`,
      { tSrc: { value: null }, uPx: { value: new THREE.Vector2() } },
    );
    this.blur = mat(
      `uniform sampler2D tSrc; uniform vec2 uDir; varying vec2 vUv;
      void main(){ vec3 s = vec3(0.); float w = 0.;
        for (int i = -7; i <= 7; i++) { float k = exp(-float(i * i) / 18.0); s += texture2D(tSrc, vUv + uDir * float(i) * 2.2).rgb * k; w += k; }
        gl_FragColor = vec4(s / w, 1.0); }`,
      { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } },
    );
    this.mix = mat(
      `uniform sampler2D tDiffuse, tGlow; uniform float uAmount; varying vec2 vUv;
      void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb, b = texture2D(tGlow, vUv).rgb;
        vec3 screen = 1.0 - (1.0 - clamp(c, 0., 1.)) * (1.0 - clamp(b, 0., 1.) * 0.85);
        gl_FragColor = vec4(mix(c, max(c, screen), uAmount), 1.0); }`,
      {
        tDiffuse: { value: null },
        tGlow: { value: null },
        uAmount: this.uniforms.uAmount,
      },
    );
    this.quad = new FullScreenQuad();
  }
  setSize(w, h) {
    const sw = Math.max(1, Math.round(w / 8)),
      sh = Math.max(1, Math.round(h / 8));
    this.a.setSize(sw, sh);
    this.b.setSize(sw, sh);
    this.res = [sw, sh];
  }
  run(renderer, mat, target) {
    this.quad.material = mat;
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
  }
  glow(renderer, src) {
    // the 1/8-res glow (this.a)
    const [sw, sh] = this.res,
      d = this.down.uniforms;
    d.tSrc.value = src.texture;
    d.uPx.value.set(1 / src.width, 1 / src.height);
    this.run(renderer, this.down, this.a);
    this.blur.uniforms.tSrc.value = this.a.texture;
    this.blur.uniforms.uDir.value.set(1 / sw, 0);
    this.run(renderer, this.blur, this.b);
    this.blur.uniforms.tSrc.value = this.b.texture;
    this.blur.uniforms.uDir.value.set(0, 1 / sh);
    this.run(renderer, this.blur, this.a);
  }
  render(renderer, writeBuffer, readBuffer) {
    this.glow(renderer, readBuffer);
    this.mix.uniforms.tDiffuse.value = readBuffer.texture;
    this.mix.uniforms.tGlow.value = this.a.texture;
    this.run(renderer, this.mix, this.renderToScreen ? null : writeBuffer);
  }
}

// God rays at low sun: the bright sky around the sun, smeared away from it at quarter resolution (one 20-tap pass
// over 1/16 of the pixels), so light streams between palms and towers. Sky-only: the sky dome writes alpha 0, the
// world alpha 1, so the scene target's alpha is the mask and nothing else is needed. Off when the sun is high,
// down, or behind the camera.
class GodRayPass {
  constructor() {
    this.rt = new THREE.WebGLRenderTarget(1, 1, {
      type: RT_TYPE,
      depthBuffer: false,
    });
    this.amount = 0;
    this.sun = new THREE.Vector3();
    this.mat = new THREE.ShaderMaterial({
      vertexShader: QUAD_VS,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tSrc: { value: null },
        uSun: { value: new THREE.Vector2() },
        uAspect: { value: 1 },
      },
      fragmentShader: `uniform sampler2D tSrc; uniform vec2 uSun; uniform float uAspect; varying vec2 vUv;
      void main(){ vec2 d = uSun - vUv; float far = length(d * vec2(uAspect, 1.0));
        vec2 st = d * (min(far, 0.55) / max(far, 1e-4)) / 20.0;           // march toward the sun, at most ~half a screen
        float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), w = 1.0; vec3 s = vec3(0.);
        for (int i = 0; i < 20; i++) { vec4 t = texture2D(tSrc, vUv + st * (float(i) + j));
          s += max(min(t.rgb, vec3(2.5)) - 0.55, 0.0) * (1.0 - t.a) * w; w *= 0.93; }
        gl_FragColor = vec4(s / 20.0 * (1.0 - smoothstep(0.25, 1.1, far)), 1.0); }`,
    });
    this.quad = new FullScreenQuad(this.mat);
  }
  setSize(w, h) {
    this.rt.setSize(
      Math.max(1, Math.round(w / 4)),
      Math.max(1, Math.round(h / 4)),
    );
  }
  // sunDir: unit vector to the sun. Returns the strength to add (0: skipped).
  render(renderer, src, camera, sunDir) {
    this.amount = 0;
    if (!sunDir) return 0;
    const alt =
        (Math.asin(THREE.MathUtils.clamp(sunDir.y, -1, 1)) * 180) / Math.PI,
      S = THREE.MathUtils.smoothstep;
    let k = S(alt, -5, 1) * (1 - S(alt, 14, 32));
    if (k < 0.01) return 0;
    const p = this.sun
      .copy(camera.position)
      .addScaledVector(sunDir, 1000)
      .applyMatrix4(camera.matrixWorldInverse);
    if (p.z > -1) return 0; // behind the lens
    p.applyMatrix4(camera.projectionMatrix);
    k *= 1 - S(Math.max(Math.abs(p.x), Math.abs(p.y)), 1.0, 1.7);
    if (k < 0.01) return 0; // fades as the sun leaves the frame
    const u = this.mat.uniforms;
    u.tSrc.value = src.texture;
    u.uSun.value.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5);
    u.uAspect.value = src.width / src.height;
    renderer.setRenderTarget(this.rt);
    this.quad.render(renderer);
    return (this.amount = k);
  }
}

// ---- The film chain (the bloomLite scenes): what a film camera and a print would do to the frame, in two
// full-resolution passes (the scene into one half-float target; one pass that composites, grades and writes sRGB)
// and six tiny ones (FilmGlow).
//
// The scene is scene-referred linear light: sunlit = albedo * uSunTint sits where the palette puts it, open shade is
// 2 to 2.5 stops under it (TOON), and sun flecks, cloud tops, the sun and lamps run above 1.0. The chain:
//   1. glow    one soft-kneed highlight pyramid at 1/8 and 1/16 resolution. It is spent twice: as diffusion (the
//              wide level traded against the pixel's own share, so flat areas keep their exposure and only edges
//              bleed) and as halation (what spills past a bright edge, tinted red-orange like light bouncing off
//              the film base).
//   2. curve   exposure (1.07 on the map: what the old screen-blend diffusion used to add to the mid-tones, so sunlit
//              colours land where they did), then a print shoulder per channel from 0.62 (so colour pales toward
//              white as it burns), a slightly lifted cool toe, warm gain, a touch of mid saturation.
//   3. lens    a gentle vignette; fine grain, strongest in the mid-tones, stepping at 24 fps.
// Nothing here is a screen-space pattern laid over the picture: the painterly break-up lives in the materials (TOON).
const GLOW_SRC = /* glsl */ `
uniform vec3 uKnee; // x: where highlights start to glow, y: where they glow fully, z: the share everything gives (mist)
// rgb: the diffusion source; a: the halation source, the light above uHalT (only what truly burns leaves a red fringe)
uniform float uHalT;
vec4 glowSrc(vec3 c){ c = min(c, vec3(6.0)); float l = max(max(c.r, c.g), c.b), k = clamp((l - uKnee.x) / (uKnee.y - uKnee.x), 0.0, 1.0);
  return vec4(c * (uKnee.z + (1.0 - uKnee.z) * k * k), max(dot(c, vec3(0.2126, 0.7152, 0.0722)) - uHalT, 0.0)); }`;
class FilmGlow {
  constructor(strength = 1, knee = [0.35, 1.1, 0.04]) {
    this.strength = strength;
    this.enabled = true; // strength: halation (time of day adds a little at night)
    this.knee = { value: new THREE.Vector3(...knee) };
    this.halT = { value: 0.5 };
    const rt = () =>
      new THREE.WebGLRenderTarget(1, 1, { type: RT_TYPE, depthBuffer: false });
    this.a = rt();
    this.b = rt();
    this.c = rt();
    this.d = rt();
    const mat = (fs, u) =>
      new THREE.ShaderMaterial({
        uniforms: u,
        vertexShader: QUAD_VS,
        fragmentShader: fs,
        depthTest: false,
        depthWrite: false,
      });
    // 16 bilinear taps on texel corners: an exact 8x8 box, so small flecks neither flicker nor drop out
    this.pre = mat(
      `uniform sampler2D tSrc; uniform vec2 uPx; varying vec2 vUv; ${GLOW_SRC}
      void main(){ vec4 s = vec4(0.); for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++)
          s += glowSrc(texture2D(tSrc, vUv + (vec2(i, j) * 2.0 - 3.0) * uPx).rgb);
        gl_FragColor = s / 16.0; }`,
      {
        tSrc: { value: null },
        uPx: { value: new THREE.Vector2() },
        uKnee: this.knee,
        uHalT: this.halT,
      },
    );
    this.down = mat(
      `uniform sampler2D tSrc; uniform vec2 uPx; varying vec2 vUv;
      void main(){ gl_FragColor = (texture2D(tSrc, vUv + uPx * vec2(-0.5, -0.5)) + texture2D(tSrc, vUv + uPx * vec2(0.5, -0.5))
        + texture2D(tSrc, vUv + uPx * vec2(-0.5, 0.5)) + texture2D(tSrc, vUv + uPx * vec2(0.5, 0.5))) * 0.25; }`,
      { tSrc: { value: null }, uPx: { value: new THREE.Vector2() } },
    );
    // 9-tap Gaussian as 5 bilinear reads
    this.blur = mat(
      `uniform sampler2D tSrc; uniform vec2 uDir; varying vec2 vUv;
      void main(){ vec4 s = texture2D(tSrc, vUv) * 0.2270270;
        s += (texture2D(tSrc, vUv + uDir * 1.3846154) + texture2D(tSrc, vUv - uDir * 1.3846154)) * 0.3162162;
        s += (texture2D(tSrc, vUv + uDir * 3.2307692) + texture2D(tSrc, vUv - uDir * 3.2307692)) * 0.0702703;
        gl_FragColor = s; }`,
      { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } },
    );
    this.quad = new FullScreenQuad();
  }
  setSize(w, h) {
    const s8 = [Math.max(1, Math.round(w / 8)), Math.max(1, Math.round(h / 8))],
      s16 = [Math.max(1, Math.round(w / 16)), Math.max(1, Math.round(h / 16))];
    this.a.setSize(...s8);
    this.b.setSize(...s8);
    this.c.setSize(...s16);
    this.d.setSize(...s16);
    this.s8 = s8;
    this.s16 = s16;
  }
  run(renderer, mat, target) {
    this.quad.material = mat;
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
  }
  glow(renderer, src) {
    // the 1/8 (this.a) and 1/16 (this.c) levels
    const [w8, h8] = this.s8,
      [w16, h16] = this.s16,
      bl = this.blur.uniforms;
    this.pre.uniforms.tSrc.value = src.texture;
    this.pre.uniforms.uPx.value.set(1 / src.width, 1 / src.height);
    this.run(renderer, this.pre, this.a);
    bl.tSrc.value = this.a.texture;
    bl.uDir.value.set(1 / w8, 0);
    this.run(renderer, this.blur, this.b);
    bl.tSrc.value = this.b.texture;
    bl.uDir.value.set(0, 1 / h8);
    this.run(renderer, this.blur, this.a);
    this.down.uniforms.tSrc.value = this.a.texture;
    this.down.uniforms.uPx.value.set(1 / w8, 1 / h8);
    this.run(renderer, this.down, this.c);
    bl.tSrc.value = this.c.texture;
    bl.uDir.value.set(1.6 / w16, 0);
    this.run(renderer, this.blur, this.d);
    bl.tSrc.value = this.d.texture;
    bl.uDir.value.set(0, 1.6 / h16);
    this.run(renderer, this.blur, this.c);
  }
}

const FilmShader = /* glsl */ `
uniform sampler2D tDiffuse, t8, t16, tRays; uniform float uTime, uGrain, uVignette, uSat, uSpeed, uHal, uMist, uExposure; uniform vec3 uLift, uGain, uRays, uUp; varying vec2 vUv;
${GLOW_SRC}
float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main(){
  vec3 c = texture2D(tDiffuse, vUv).rgb;
  if (uUp.z > 0.0) { // The scene is drawn at fewer pixels than the screen (LitePipeline): the bilinear read, plus the local contrast a
    // soft upscale loses, never past what the four neighbours span (so no halo, and a sun fleck stays a fleck).
    vec3 n = texture2D(tDiffuse, vUv + vec2(0.0, uUp.y)).rgb, s = texture2D(tDiffuse, vUv - vec2(0.0, uUp.y)).rgb, e = texture2D(tDiffuse, vUv + vec2(uUp.x, 0.0)).rgb, w = texture2D(tDiffuse, vUv - vec2(uUp.x, 0.0)).rgb;
    c = clamp(c + (4.0 * c - n - s - e - w) * uUp.z, min(c, min(min(n, s), min(e, w))), max(c, max(max(n, s), max(e, w))));
  }
  if (uSpeed > 0.001) { // speed blur: only the far corners streak a little toward the middle (4 taps there, none elsewhere)
    vec2 d = vUv - 0.5; float m = uSpeed * smoothstep(0.38, 0.7, length(d));
    if (m > 0.004) { vec3 sum = vec3(0.); float j = hash(gl_FragCoord.xy);
      for (int i = 1; i <= 4; i++) sum += texture2D(tDiffuse, vUv - d * ((float(i) - j) * 0.012 * m)).rgb;
      c += (sum / 4.0 - c) * min(0.6, m); }
  }
  if (uMist > 0.0) { // 1. glow
    vec4 own = glowSrc(c), g8 = texture2D(t8, vUv), g16 = texture2D(t16, vUv);
    c += uMist * (g16.rgb * 0.7 + g8.rgb * 0.3 - own.rgb);                       // diffusion: bright bleeds into dark, flat areas hold
    c += uHal * max(g8.a * 0.6 + g16.a * 0.4 - own.a, 0.0) * vec3(1.0, 0.42, 0.16); // halation: the spill past a burning edge, red-orange
    c = max(c, 0.0);
  }
  if (uRays.r > 0.0) c += texture2D(tRays, vUv).rgb * uRays;                     // GodRayPass
  c *= uExposure;                                                                // 2. curve
  const float A = 0.62;
  c = mix(c, A + (1.0 - A) * (1.0 - exp(-(c - A) / (1.0 - A))), step(A, c));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722)), il = 1.0 - l;
  c += uLift * il * il + uGain * l * l;
  c = mix(vec3(l), c, mix(1.0, uSat, 4.0 * l * il));
  c *= 1.0 - uVignette * smoothstep(0.35, 0.95, length(vUv - 0.5));              // 3. lens
  float n = hash(gl_FragCoord.xy + floor(uTime * 24.0) * vec2(37.0, 17.0)) + hash(gl_FragCoord.yx * 1.31 + floor(uTime * 24.0) * 11.0) - 1.0;
  c += n * uGrain * (0.25 + 3.0 * l * il) * (0.3 + c);
  gl_FragColor = linearToOutputTexel(vec4(max(c, 0.0), 1.0));
}`;

// Speaks just enough of EffectComposer's API (setPixelRatio, setSize, render) for createApp.
// glow: a FilmGlow; mist: { value } the diffusion amount; post: the PostShader pass whose uniforms (uTime, uSpeed,
// uGrain, uVignette, uLift, uGain, uSat) the rest of the app already drives.
class LitePipeline {
  constructor(renderer, scene, camera, glow, mist, post) {
    Object.assign(this, {
      renderer,
      scene,
      camera,
      glow,
      mist,
      pr: renderer.getPixelRatio(),
      w: 1,
      h: 1,
      maxPx: Infinity,
    });
    this.rt = new THREE.WebGLRenderTarget(1, 1, { type: RT_TYPE });
    this.rays = new GodRayPass();
    this.sunDir = null; // sunDir: () => the sun's direction (set by createApp when there is a time of day)
    const P = post.uniforms;
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: P.uTime,
        uGrain: P.uGrain,
        uVignette: P.uVignette,
        uSat: P.uSat,
        uSpeed: P.uSpeed,
        uLift: P.uLift,
        uGain: P.uGain,
        tDiffuse: { value: this.rt.texture },
        t8: { value: glow.a.texture },
        t16: { value: glow.c.texture },
        uKnee: glow.knee,
        uHalT: glow.halT,
        uHal: { value: 0 },
        uMist: { value: 0 },
        uExposure: { value: 1 },
        tRays: { value: this.rays.rt.texture },
        uRays: { value: new THREE.Vector3() },
        uUp: { value: new THREE.Vector3() },
      },
      vertexShader: QUAD_VS,
      depthTest: false,
      depthWrite: false,
      fragmentShader: FilmShader,
    });
    this.exposure = this.mat.uniforms.uExposure;
    this.quad = new FullScreenQuad(this.mat);
  }
  setPixelRatio(pr) {
    this.pr = pr;
    this.setSize(this.w, this.h);
  }
  // The scene target holds at most maxPx pixels, whatever the screen: a full-screen retina window is 8-9 million pixels
  // of the dearest shaders in the frame, and a painted picture does not need them. The film pass draws it up to the
  // canvas (which stays at the screen's own resolution, so grain and the DOM over it are native).
  setScenePixels(n) {
    if (n !== this.maxPx) {
      this.maxPx = n;
      this.setSize(this.w, this.h);
    }
  }
  setSize(w, h) {
    this.w = w;
    this.h = h;
    const cw = Math.floor(w * this.pr),
      ch = Math.floor(h * this.pr),
      k = Math.min(1, Math.sqrt(this.maxPx / Math.max(1, cw * ch)));
    const W = Math.max(1, Math.round(cw * k)),
      H = Math.max(1, Math.round(ch * k));
    if (W !== this.rt.width || H !== this.rt.height) {
      this.rt.setSize(W, H);
      this.glow.setSize(W, H);
      this.rays.setSize(W, H);
    }
    this.mat.uniforms.uUp.value.set(
      1 / W,
      1 / H,
      k < 0.985 ? Math.min(0.3, 0.75 * (1 / k - 1)) : 0,
    );
  }
  render() {
    const { renderer, rt, glow, mat } = this,
      u = mat.uniforms,
      on = glow.enabled;
    renderer.setRenderTarget(rt);
    renderer.render(this.scene, this.camera);
    if (on) glow.glow(renderer, rt);
    u.uHal.value = on ? glow.strength : 0;
    u.uMist.value = on ? this.mist.value : 0;
    const r =
      on && this.sunDir
        ? this.rays.render(renderer, rt, this.camera, this.sunDir())
        : 0; // with the glow (off on Low)
    u.uRays.value.set(1.0, 0.86, 0.66).multiplyScalar(r * 0.9);
    renderer.setRenderTarget(null);
    this.quad.render(renderer);
  }
}

// ---------------------------------------------------------------- quality
// Presets trade resolution, shadow resolution/refresh, post passes and scene detail (grass density, tree and
// prop draw distance, via world.setDetail). Auto starts on High and steers the pixel ratio to hold ~60 fps,
// stepping the preset down/up only when resolution alone can't.
export const QUALITY = {
  low: {
    name: "Low",
    dpr: 1,
    px: 1.0e6,
    shadow: 1024,
    shadowEvery: 3,
    post: false,
    detail: 0.45,
  },
  medium: {
    name: "Medium",
    dpr: 2,
    px: 2.3e6,
    shadow: 2048,
    shadowEvery: 2,
    post: true,
    detail: 0.7,
  },
  high: {
    name: "High",
    dpr: 2,
    px: 3.7e6,
    shadow: 4096,
    shadowEvery: 1,
    post: true,
    detail: 1,
  }, // px: the most pixels the scene is drawn at (about 1440p); the canvas keeps the screen's
};
const TIERS = ["low", "medium", "high"];
const store = {
  get: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
};

// ---------------------------------------------------------------- app
// Third-person camera in the style of Ghost of Tsushima / Skyrim:
// mouse directly drives the camera (pointer lock, no smoothing on rotation),
// the character turns toward where it walks, the rig sits over one shoulder,
// pulls in when geometry is in the way, and widens the lens while sprinting.
const RIGS = [
  { name: "Explore", fov: 55, dist: 4.6 },
  { name: "Cinematic", fov: 30, dist: 9 },
  { name: "Poster", fov: 13, dist: 21 },
  { name: "Ultrawide", hfov: 100, dist: 5.2 }, // a wide lens, measured across the screen, so it frames the same on any monitor
];
// vertical fov for a rig: fixed, or derived from its horizontal fov and the window shape (clamped, so a portrait
// window doesn't balloon and a 32:9 monitor doesn't letterbox the world into a slit)
// A fixed-fov rig on an upright screen (a phone held in portrait) opens up by the square root of the shape, so the view
// across stays wide enough to see where you are going (55 -> 75 on a phone, 62 on an upright tablet); landscape: as it was.
const rigFov = (R) =>
  R.hfov
    ? Math.min(
        75,
        Math.max(
          44,
          (2 *
            Math.atan(
              (Math.tan((R.hfov * Math.PI) / 360) * innerHeight) / innerWidth,
            ) *
            180) /
            Math.PI,
        ),
      )
    : innerWidth < innerHeight
      ? Math.min(
          78,
          (2 *
            Math.atan(
              Math.tan((R.fov * Math.PI) / 360) *
                Math.sqrt(innerHeight / innerWidth),
            ) *
            180) /
            Math.PI,
        )
      : R.fov;
const IS_LOCAL = ["localhost", "127.0.0.1", "[::1]"].includes(
  location.hostname,
);
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
const dampAngle = (a, b, rate, dt) => {
  const d = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + d * (1 - Math.exp(-rate * dt));
};

export function createApp(cfg) {
  let dpr = Math.min(devicePixelRatio, 2);
  // Phones and tablets: the same three presets with phone-sized budgets (a 4096 shadow map and 3.7 M HDR pixels are what
  // gets a tab killed for memory on iOS). Low keeps the screen's sharpness (dpr 2) and saves on scene pixels instead.
  const MOBILE = isMobile();
  if (MOBILE) {
    Object.assign(QUALITY.low, { dpr: 2, px: 0.75e6 });
    QUALITY.medium.px = 1.3e6;
    Object.assign(QUALITY.high, { px: 2.1e6, shadow: 2048 });
  }
  // no canvas MSAA: every scene draws into a post target first, so the canvas only ever gets one full-screen quad
  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(dpr);
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.NoToneMapping;
  document.body.prepend(renderer.domElement);
  const canvas = renderer.domElement;

  const scene = new THREE.Scene();
  const savedView = cfg.pauseMenu
    ? RIGS.findIndex((r) => r.name === store.get("triton.view"))
    : -1;
  let rig = savedView >= 0 ? savedView : (cfg.rig ?? 0);
  // near 0.3 (the rig keeps >= 0.35 m off walls): 3x the depth precision of 0.1, so bands a few cm proud of a
  // wall (plinths, cornices) stop z-fighting with it from a few hundred metres away
  const camera = new THREE.PerspectiveCamera(
    rigFov(RIGS[rig]),
    innerWidth / innerHeight,
    0.3,
    4000,
  );

  U.uFogNear.value = cfg.fogNear ?? 25;
  U.uFogFar.value = cfg.fogFar ?? 520;
  U.uShade.value = cfg.shade ?? 0;
  U.uShadeModel.value = cfg.shadeModel ?? 0;
  U.uFogPow.value = cfg.fogPow ?? 1;
  if (cfg.sun) U.uLightDir.value.fromArray(cfg.sun.dir).normalize();
  if (cfg.wind) U.uWind.value.set(...cfg.wind);
  applyPalette({ ...PALETTES.dusk, ...cfg.palette });
  const skyLayer = cfg.tod
    ? createSky(U, FOG, () =>
        Math.max(
          0,
          TIERS.findIndex((t) => QUALITY[t] === Q),
        ),
      )
    : null; // painted sky + time of day (sky.js); other scenes keep the gradient
  const sky = skyLayer?.mesh ?? skyDome();
  scene.add(sky);
  // A scene module can supply its own world; it may add height(x,z), noCast[], update(dt, t, state).
  const world = {
    colliders: [],
    platforms: [],
    billboards: [],
    pools: [],
    shadows: [],
    solids: [],
    noCast: [],
    ...(cfg.build
      ? cfg.build({ scene, camera, renderer })
      : buildWorld(scene, cfg)),
  };
  const heightAt = (x, z, y) => (world.height ? world.height(x, z, y) : 0); // y: the asker's height, for stepping onto raised surfaces
  window.triton = {
    U,
    scene,
    camera,
    world,
    title: !!document.getElementById("title"),
  }; // console handle for live tuning; title: the title screen is up (ui.js), nothing plays

  let mirror = null;
  if (cfg.floor === "mirror") {
    mirror = makeMirror(new THREE.PlaneGeometry(4000, 4000), {
      blur: cfg.mirrorBlur ?? 0.003,
    });
    scene.add(mirror);
  } else if (cfg.floor === "matte") {
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(4000, 4000),
      matteFloorMat(world.pools, world.shadows),
    );
    floor.rotateX(-Math.PI / 2);
    scene.add(floor);
  }

  // ---- input
  // The student avatar and bike share a skinned rig; other scenes use the robed figure.
  const spotProbe = new V3(),
    spotRay = new THREE.Raycaster(),
    spotA = new V3(),
    spotD = new V3();
  const spotFree = (x, z, from) => {
    // a bike-sized spot clear of colliders, and not behind a wall from `from`
    spotProbe.set(x, 0, z);
    resolve(world.colliders, spotProbe, 0.3);
    world.collide?.(spotProbe, 0.3);
    if (Math.hypot(spotProbe.x - x, spotProbe.z - z) > 1e-3) return false;
    if (!from || !world.solids.length) return true;
    spotA.set(from.x, from.y + 0.8, from.z);
    spotD.set(x - from.x, 0, z - from.z);
    const L = spotD.length();
    if (L < 1e-3) return true;
    spotRay.set(spotA, spotD.divideScalar(L));
    spotRay.far = L + 0.6;
    return !spotRay.intersectObjects(world.solids, true).length;
  };
  const avatar =
    cfg.avatar === "student"
      ? createAvatar({
          scene,
          seed: cfg.avatarSeed ?? 11,
          spotFree,
          ground: (x, z, y) =>
            Math.max(heightAt(x, z, y), groundAt(world.platforms, x, z)),
        })
      : null;
  const player = avatar
    ? avatar.body
    : figure(cfg.robe ?? ["#d8342c", "#f6ece6"], { hat: true });
  if (avatar) {
    world.noCast.push(avatar.blob);
    avatar.blob.visible = false;
  } // the student casts a real shadow now (sun.char); the painted blob under the feet read as a pale halo round it
  // // the contact shadow is not a thing that casts one
  if (!avatar) scene.add(player);
  const fun = createSettings({
    pauseMenu: !!cfg.pauseMenu,
    resume: () => requestLock(),
  }); // settings.js: the one panel (gear / Esc)
  window.triton.settings = fun;
  const keys = {},
    taps = new Set(); // taps: codes pressed this frame (edge-triggered abilities)
  let yaw = cfg.start?.yaw ?? 0,
    pitch = 0.18,
    zoom = cfg.zoom ?? 1,
    side = 1,
    aiming = false;
  let firstPerson = false,
    jumpQueued = false; // V toggles first person; Space jumps (on the bike: a bunny hop)
  let hookHeld = false; // left mouse (pointer locked) or R held: web-swing
  const SENS = 0.0022;
  window.triton.look = (y, p = pitch, r = rig, z = zoom) => {
    yaw = y;
    pitch = p;
    rig = r;
    zoom = z;
  }; // console: aim the camera
  const look = (dx, dy) => {
    yaw -= dx * SENS;
    pitch = Math.min(1.15, Math.max(-0.85, pitch + dy * SENS));
  };

  const prompt = document.getElementById("play");
  const reticle = document.getElementById("reticle");
  const setRig = (i) => {
    rig = i;
    if (cfg.pauseMenu) store.set("triton.view", RIGS[rig].name);
    fun.refresh();
  };

  const locked = () => document.pointerLockElement === canvas;
  const requestLock = () => {
    const quiet = (r) => r?.catch?.(() => {}); // drag-to-look still works if lock is refused
    try {
      quiet(
        canvas
          .requestPointerLock({ unadjustedMovement: true })
          ?.catch?.(() => quiet(canvas.requestPointerLock())),
      );
    } catch {
      try {
        quiet(canvas.requestPointerLock());
      } catch {}
    }
  };
  prompt?.addEventListener("click", () => {
    requestLock();
    prompt.remove();
  }); // first click only; after that Esc opens Settings
  window.triton.requestLock = requestLock; // ui.js: Play on the title screen

  let drag = null; // fallback when pointer lock is unavailable
  canvas.addEventListener("mousedown", (e) => {
    if (window.triton.title) return;
    if (e.button === 2) {
      aiming = true;
      return;
    }
    if (locked()) {
      keys["Mouse" + e.button] = true;
      taps.add("Mouse" + e.button);
    }
    if (e.button === 0 && locked()) {
      hookHeld = true;
      return;
    }
    if (!locked()) {
      requestLock();
      drag = [e.clientX, e.clientY];
    }
  });
  addEventListener("mouseup", (e) => {
    keys["Mouse" + e.button] = false;
    if (e.button === 2) aiming = false;
    if (e.button === 0) hookHeld = false;
    drag = null;
  });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  addEventListener("mousemove", (e) => {
    if (window.triton.title) return;
    if (locked()) look(e.movementX, e.movementY);
    else if (drag) {
      look(e.clientX - drag[0], e.clientY - drag[1]);
      drag = [e.clientX, e.clientY];
    }
  });
  const zoomBy = (k) => {
    if (!window.triton.title) zoom = Math.min(4, Math.max(0.55, zoom * k));
  };
  canvas.addEventListener("wheel", (e) => zoomBy(1 + e.deltaY * 0.001), {
    passive: true,
  });
  const jump = () => {
    if (avatar?.riding) avatar.hop();
    else jumpQueued = true;
  }; // on the bike: a bunny hop
  addEventListener("keydown", (e) => {
    if (window.triton.title || e.target?.matches?.("input,textarea,select"))
      return; // typing in a panel, or the title screen (ui.js), is not playing
    keys[e.code] = true;
    if (!e.repeat) taps.add(e.code);
    if (e.code === "Space") e.preventDefault();
    if (e.repeat) return;
    if (fun.is("view", e.code)) setRig((rig + 1) % RIGS.length);
    if (fun.is("shoulder", e.code)) side = -side;
    if (avatar && fun.is("ride", e.code)) avatar.toggle(); // mount / dismount (within 2 m)
    if (avatar && fun.is("bike", e.code)) avatar.whistle(); // call the bike to your side
    if (fun.is("jump", e.code)) jump();
    if (fun.is("firstperson", e.code)) firstPerson = !firstPerson;
    if (IS_LOCAL && e.code === "KeyP") {
      // bug reports (local only): copy where you stand (x, feet y, z, ground there) to the clipboard
      const s = `pos ${pos.x.toFixed(1)}, ${pos.y.toFixed(2)}, ${pos.z.toFixed(1)}  ground ${heightAt(pos.x, pos.z).toFixed(2)}  yaw ${yaw.toFixed(2)}`;
      navigator.clipboard?.writeText(s).catch(() => {});
      console.log("[triton]", s);
      const t = document.createElement("div");
      t.textContent = "copied: " + s;
      t.style.cssText =
        'position:fixed;left:50%;top:48px;transform:translateX(-50%);z-index:5;font:12px/1 "Inter",system-ui,sans-serif;color:#fff;background:rgba(20,24,40,.6);padding:7px 11px;border-radius:6px;pointer-events:none';
      document.body.append(t);
      setTimeout(() => t.remove(), 2500);
    }
  });
  addEventListener("keyup", (e) => (keys[e.code] = false));
  addEventListener("blur", () => {
    for (const k in keys) keys[k] = false;
    aiming = false;
  });
  // touch.js: the stick, drag-to-look, pinch and the on-screen buttons, through the same state the keys and mouse write
  const stick = { x: 0, y: 0, on: false }; // the analog stick: x right, y forward, length 0..1
  const touch = createTouch({
    canvas,
    fun,
    blocked: () => !!window.triton.title,
    poke: () => {
      lastInput = performance.now();
    },
    look,
    zoomBy,
    jump,
    setMove: (x, y) => {
      stick.x = x;
      stick.y = y;
      stick.on = x !== 0 || y !== 0;
    },
    setHeld: (action, on) => {
      keys[fun.code(action)] = on;
    },
    tap: (action) => taps.add(fun.code(action)),
    bike: () => {
      if (avatar && !avatar.toggle()) avatar.whistle();
    }, // beside it or on it: get on / off; else call it over
    chat: () => window.triton.net?.chat?.(),
  });
  window.triton.touch = touch;

  // ---- time of day
  // cfg.tod: a 0-24 h clock (sky.js) driving sun/moon, palette, fog, shadows and uNight. ?t=19.5 in the URL
  // overrides the start time; the Time keys step 15 min (Shift: 1 h); Settings > Display has a slider and a slow clock.
  const day = cfg.tod
    ? timeOfDay({
        U,
        sky: skyLayer,
        base: { near: U.uFogNear.value, far: U.uFogFar.value },
        hour: +(
          new URLSearchParams(location.search).get("t") ??
          cfg.tod.hour ??
          17.5
        ),
        azimuth: cfg.tod.azimuth ?? 0,
        relight: () => world.relight?.(),
        bloom: () => {
          try {
            return bloom;
          } catch {
            return null;
          }
        }, // (declared below)
      })
    : null;
  window.triton.tod = day;
  // live.js: the real time and weather on campus (Settings > Display). ?t= in the URL starts with the live clock off.
  const live = day
    ? createLive({
        day,
        scene,
        U,
        timeOn: !new URLSearchParams(location.search).has("t"),
      })
    : null;
  window.triton.live = live;

  // ---- post
  if (
    !renderer.extensions.has("EXT_color_buffer_float") &&
    !renderer.extensions.has("EXT_color_buffer_half_float")
  )
    RT_TYPE = THREE.UnsignedByteType; // no float targets: 8-bit post
  const bloom = cfg.bloomLite
    ? new FilmGlow(cfg.bloom ?? 1, cfg.glowKnee) // the film chain's highlight glow (halation strength)
    : new UnrealBloomPass(
        new THREE.Vector2(innerWidth, innerHeight),
        cfg.bloom ?? 0.55,
        0.7,
        0.92,
      );
  const diffusion = new DiffusionPass(cfg.diffusion ?? 0);
  const post = new ShaderPass(PostShader);
  post.uniforms.uGrain.value = cfg.grain ?? 0.03;
  post.uniforms.uPoster.value = cfg.poster ?? 0;
  post.uniforms.uVignette.value = cfg.vignette ?? 0.35;
  if (cfg.grade) {
    const g = post.uniforms;
    g.uShoulder.value = 1;
    g.uLift.value.fromArray(cfg.grade.lift ?? [0, 0, 0]);
    g.uGain.value.fromArray(cfg.grade.gain ?? [0, 0, 0]);
    g.uSat.value = cfg.grade.sat ?? 1;
  }
  let composer;
  if (cfg.bloomLite) {
    // the film chain: two full-res passes (diffusion here is only the holder of the mist amount)
    composer = new LitePipeline(
      renderer,
      scene,
      camera,
      bloom,
      diffusion.uniforms.uAmount,
      post,
    );
    composer.exposure.value = cfg.exposure ?? 1;
    bloom.pipeline = composer; // (console: triton.passes.bloom.pipeline.exposure.value, .knee, .halT)
    if (day) composer.sunDir = () => day.sunDir;
  } else {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(bloom);
    composer.addPass(diffusion);
    composer.addPass(post);
    composer.addPass(new OutputPass());
  }
  composer.setPixelRatio(dpr);
  composer.setSize(innerWidth, innerHeight);

  // the quality, frame cap, FPS and time controls live in Settings > Display (registered below, once setQuality exists)
  // frame cap: 120 Hz screens would otherwise draw every frame twice as often for no visible gain (and spin the
  // fans). Idle (no input for 8 s) drops to 30 fps, an unfocused window to 15; any input snaps back.
  const CAPS = { 30: "30 fps", 60: "60 fps", 0: "Uncapped" };
  let fpsCap = +(store.get("triton.fpsCap") ?? 60) || 0,
    lastInput = performance.now();
  for (const ev of [
    "keydown",
    "mousemove",
    "mousedown",
    "wheel",
    "pointerlockchange",
    "focus",
  ])
    addEventListener(
      ev,
      () => {
        lastInput = performance.now();
      },
      { passive: true },
    );
  const capMs = (now) => {
    // the current frame interval target (0: every display frame)
    if (touch.busy) lastInput = now; // a thumb resting on the stick is input, though it sends no events
    if (!document.hasFocus() && !touch.busy) return 1000 / 15;
    if (now - lastInput > 8000 && !locked() && !window.triton.title)
      return 1000 / 30; // (the title flyover keeps its frame rate)
    if (now - lastInput > 8000)
      return Math.max(fpsCap ? 1000 / fpsCap : 0, 1000 / 30);
    return fpsCap ? 1000 / fpsCap : 0;
  };
  day?.set(day.hour); // again, now that the bloom pass exists
  const fpsEl = document.createElement("div");
  fpsEl.className = "fps hidden";
  fpsEl.textContent = "measuring…";
  document.body.append(fpsEl);
  const showFps = (on) => {
    fpsEl.classList.toggle("hidden", !on);
    store.set("triton.fps", on ? "1" : "");
    fun.refresh();
  };
  addEventListener("keydown", (e) => {
    if (
      fun.is("fps", e.code) &&
      !e.repeat &&
      !e.target?.matches?.("input[type=text]")
    )
      showFps(fpsEl.classList.contains("hidden"));
  });
  showFps(!!store.get("triton.fps"));

  // The window's size and density: a resize, a turned phone, iOS's URL bar sliding away (visualViewport), a move to
  // another screen or a browser zoom (devicePixelRatio). They arrive together; only a real change resizes anything.
  let fitW = innerWidth,
    fitH = innerHeight;
  const fit = () => {
    const d = Math.min(devicePixelRatio, 2);
    if (d === dpr && innerWidth === fitW && innerHeight === fitH) return;
    fitW = innerWidth;
    fitH = innerHeight;
    camera.aspect = fitW / fitH;
    camera.updateProjectionMatrix();
    if (d !== dpr) {
      dpr = d;
      canvasD = 0;
      applyRes();
    } // (applyRes sizes both)
    else {
      renderer.setSize(fitW, fitH);
      composer.setSize(fitW, fitH);
    }
  };
  addEventListener("resize", fit);
  window.visualViewport?.addEventListener("resize", fit);
  addEventListener("orientationchange", () => setTimeout(fit, 300)); // (iOS reports the old size until the turn is done)
  {
    const watch = () =>
      matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener(
        "change",
        () => {
          fit();
          watch();
        },
        { once: true },
      );
    try {
      watch();
    } catch {}
  }

  // Where Auto starts: High on a computer. A phone or tablet starts on Medium with pixels to spare (Low on a modest
  // one, or after this tab lost its drawing context: touch.js guardContext) and Auto raises it only while frames keep up.
  const lostBefore = (() => {
    try {
      return !!sessionStorage.getItem("triton.lost");
    } catch {
      return false;
    }
  })();
  const modest =
    (navigator.deviceMemory ?? 8) <= 4 ||
    (navigator.hardwareConcurrency ?? 8) <= 4;
  const autoTier = !MOBILE ? "high" : modest || lostBefore ? "low" : "medium";
  const startTier = () => {
    const q = store.get("triton.q");
    return TIERS.includes(q) && !lostBefore ? q : autoTier;
  };

  // ---- sun shadow map (orthographic light that follows the player)
  let sun = null;
  const shadowMap = (size) => {
    const S = cfg.sun.extent ?? 90;
    if (sun) {
      sun.rt.dispose();
      sun.rt.depthTexture.dispose();
    }
    const rt = new THREE.WebGLRenderTarget(size, size);
    rt.depthTexture = new THREE.DepthTexture(size, size); // compare mode + linear: each lookup is a 2x2 PCF in hardware
    Object.assign(rt.depthTexture, {
      compareFunction: THREE.LessEqualCompare,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.setRenderTarget(null); // drawn into before anything samples it: a fresh depth texture bound to a shadow sampler is a GL error on every draw (seen whenever the quality tier changed the map's size)
    U.uShadowMap.value = rt.depthTexture;
    U.uShadowOn.value = 1;
    U.uShadowTexel.value.set(1 / size, 1 / size);
    if (sun) sun.key = "";
    sun = {
      ...(sun ?? {
        cam: new THREE.OrthographicCamera(-S, S, S, -S, 1, 1400),
        bias: new THREE.Matrix4().set(
          0.5,
          0,
          0,
          0.5,
          0,
          0.5,
          0,
          0.5,
          0,
          0,
          0.5,
          0.5,
          0,
          0,
          0,
          1,
        ),
        depthMat: new THREE.MeshBasicMaterial({
          colorWrite: false,
          side: THREE.DoubleSide,
        }),
        // The canopy map accumulates crown masses in a separate scene. Its
        // mipmaps blur the masses; the sun camera moves in whole 9 m steps,
        // so the texels stay fixed over the world instead of shimmering.
        canopy: Object.assign(
          new THREE.WebGLRenderTarget(512, 512, {
            type: THREE.HalfFloatType,
            depthBuffer: false,
            generateMipmaps: true,
            minFilter: THREE.LinearMipmapLinearFilter,
            magFilter: THREE.LinearFilter,
          }),
          { key: "" },
        ),
        step: ((2 * S) / 512) * 16,
      }),
      rt,
      size,
    };
    U.uCanopyMap.value = sun.canopy.texture;
  };
  if (cfg.sun) {
    shadowMap(Math.min(cfg.sun.size ?? 2048, QUALITY[startTier()].shadow));
    sun.cam.layers.enable(1);
    const crt = new THREE.WebGLRenderTarget(512, 512);
    crt.depthTexture = new THREE.DepthTexture(512, 512);
    Object.assign(crt.depthTexture, {
      compareFunction: THREE.LessEqualCompare,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    sun.char = {
      rt: crt,
      cam: new THREE.OrthographicCamera(-3.2, 3.2, 3.2, -3.2, 1, 60),
    };
    U.uCharMap.value = crt.depthTexture;
    renderer.setRenderTarget(crt);
    renderer.clear();
    renderer.setRenderTarget(null);
  } // drawn into once now: sampling a depth texture nothing has been drawn into is a GL error // layer 1: shadow-only casters (tree canopies)

  // ---- quality: preset + (in Auto) a resolution governor driven by real frame times
  // Auto (the default) starts on High and holds the frame rate by drawing the scene at fewer pixels (scale: the share of
  // the tier's pixel budget), stepping the preset down only when that is not enough. scale never touches the canvas, so
  // a step is one render-target resize, not a new drawing buffer.
  let Q = null,
    auto = false,
    mode = "auto",
    scale = 1,
    frames = 0,
    acc = 0,
    n = 0,
    calm = 0,
    fpsShown = 0,
    raisedAt = -1e9,
    holdUntil = 0,
    backoff = 12000,
    canvasD = 0;
  const applyRes = () => {
    const lite = !!composer.setScenePixels,
      d = Math.max(0.5, Math.min(dpr, Q.dpr) * (lite ? 1 : scale));
    if (d !== canvasD) {
      canvasD = d;
      renderer.setPixelRatio(d);
      composer.setPixelRatio(d);
      renderer.setSize(innerWidth, innerHeight);
      composer.setSize(innerWidth, innerHeight);
    }
    composer.setScenePixels?.((Q.px ?? Infinity) * scale);
  };
  const setTier = (tier) => {
    Q = QUALITY[tier];
    if (sun && sun.size !== Math.min(cfg.sun.size ?? 2048, Q.shadow))
      shadowMap(Math.min(cfg.sun.size ?? 2048, Q.shadow));
    world.setDetail?.(Q.detail);
    applyRes();
  };
  // save: only the Settings panel remembers the choice. (triton.setQuality('high') from a console or a test used to be
  // remembered too, which left the page pinned to High with the governor off: hence the new key.)
  const setQuality = (name, save = false) => {
    mode = name;
    auto = name === "auto";
    scale = auto && MOBILE ? 0.7 : 1;
    calm = 0;
    holdUntil = 0;
    backoff = 12000;
    if (save) store.set("triton.q", name);
    setTier(auto ? autoTier : name);
    fun.refresh?.();
  };
  window.triton.setQuality = setQuality;
  fun.section("display", "Display", [
    {
      type: "select",
      label: "View",
      options: RIGS.map((r, i) => [i, r.name]),
      get: () => rig,
      set: (v) => setRig(+v),
    },
    {
      type: "select",
      label: "Quality",
      options: [["auto", "Auto"], ...TIERS.map((t) => [t, QUALITY[t].name])],
      get: () => mode,
      set: (v) => setQuality(v, true),
    },
    {
      type: "select",
      label: "Frame cap",
      options: Object.entries(CAPS),
      get: () => fpsCap,
      set: (v) => {
        fpsCap = +v;
        store.set("triton.fpsCap", String(fpsCap));
      },
    },
    {
      type: "toggle",
      label: "Show FPS",
      get: () => !fpsEl.classList.contains("hidden"),
      set: showFps,
    },
  ]);
  // Show Ottawa time and weather at the top center of the game HUD.
  if (day) {
    const clockEl = document.createElement("div");
    clockEl.className = "live-clock";
    clockEl.innerHTML = "<b></b><span></span>";
    document.body.append(clockEl);
    const [cT, cW] = clockEl.children,
      h12 = (h) => {
        const m = Math.floor(h * 60) % 1440,
          hh = Math.floor(m / 60);
        return `${((hh + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")} ${hh < 12 ? "AM" : "PM"}`;
      };
    const drawClock = () => {
      const t = h12(live?.time ? live.realHour() : day.hour),
        d = live?.weather && live.data,
        w = d
          ? `${d.name}${d.temp != null ? ` · ${Math.round(d.temp)}°C` : ""}`
          : "";
      if (cT.textContent !== t) cT.textContent = t;
      if (cW.textContent !== w) cW.textContent = w;
    };
    drawClock();
    day.onChange(drawClock);
    live?.onChange(drawClock);
    setInterval(drawClock, 5000);
  }
  const MIN_SCALE = 0.42; // of the tier's pixels: below this, the next tier down is the better trade
  const govern = (rawDt, cap) => {
    // called every frame with the real (unclamped) frame time and the cap's interval
    if (rawDt > 0.25 || document.hidden) return; // tab switches / hitches aren't load
    acc += rawDt;
    n++;
    if (acc < 0.5) return;
    const ms = (acc / n) * 1000;
    acc = 0;
    n = 0;
    fpsShown = 1000 / ms;
    const sr = composer.rt;
    if (!fpsEl.classList.contains("hidden"))
      fpsEl.textContent = `${Math.round(fpsShown)} fps · ${ms.toFixed(1)} ms · ${Q.name}${auto ? " (auto)" : ""} · ${sr ? sr.width + "x" + sr.height : renderer.getPixelRatio().toFixed(2) + "x"}`;
    if (!auto) return;
    const tier = TIERS.indexOf(TIERS.find((t) => QUALITY[t] === Q)),
      now = performance.now(),
      want = Math.max(1000 / 60, cap);
    // Behind the cap (60, or the idle 30): shed pixels at once, in proportion to how far behind (a frame that misses
    // vsync shows as a doubled interval, so the measure overstates it: no more than 30 % a step), then detail.
    if (ms > want * 1.12) {
      calm = 0;
      if (now - raisedAt < 6000) {
        holdUntil = Infinity;
      } // the last step up didn't hold: this is the level this machine runs at; stay (each change of resolution is a visible shift of the picture, so no retrying)
      if (scale > MIN_SCALE) {
        scale = Math.max(
          MIN_SCALE,
          scale * Math.min(0.92, Math.max(0.7, (want * 0.9) / ms)),
        );
        applyRes();
      } else if (tier > 0) {
        scale = 1;
        setTier(TIERS[tier - 1]);
      }
    } else if (ms < want * 1.05 && ++calm >= 16 && now > holdUntil) {
      // keeping up for 8 s: give some back
      calm = 0;
      raisedAt = now;
      if (scale < 1) {
        scale = Math.min(1, scale * 1.15);
        applyRes();
      } else if (tier < TIERS.length - 1) {
        scale = 0.6;
        setTier(TIERS[tier + 1]);
      }
    }
  };
  const sunX = new V3(),
    sunY = new V3(),
    sunC = new V3(),
    sunD = new V3(),
    sunE = new V3(),
    sunClear = new THREE.Color();
  window.triton.sunMaps = () => sun; // debug: the depth and canopy targets
  const sunStats = (window.triton.sunStats = { canopy: 0, frames: 0 }); // debug: how often each map was drawn
  const renderShadows = (center) => {
    const { rt, cam, bias, depthMat, step, canopy } = sun,
      L = U.uLightDir.value,
      S = cfg.sun.extent ?? 90;
    // The box lies where the view looks: its middle is the ground the camera is aimed at, at most half a box ahead
    // (so the camera's own surroundings stay inside). triton.shadowEye = { pos, dir } overrides the eye (tests).
    const eye = window.triton.shadowEye;
    if (eye) {
      sunE.fromArray(eye.pos);
      sunD.fromArray(eye.dir).normalize();
    } else {
      sunE.copy(camera.position);
      camera.getWorldDirection(sunD);
    }
    const hl = Math.hypot(sunD.x, sunD.z),
      h = Math.max(sunE.y - center.y, 0),
      ahead =
        Math.min(sunD.y < -0.02 ? (h / -sunD.y) * hl : 1e9, 0.5 * S) *
        Math.min(1, hl * 3);
    sunC.set(
      sunE.x + (sunD.x / (hl || 1)) * ahead,
      center.y,
      sunE.z + (sunD.z / (hl || 1)) * ahead,
    );
    world.sunCentre = { x: sunC.x, z: sunC.z }; // select nearby tree shadow casters
    // The sun camera itself moves in whole steps along its own axes, so the maps' texels stay fixed on the world; the
    // fade toward the rim is measured from the unsnapped middle (uKomoR), so it glides.
    sunX.set(L.z, 0, -L.x).normalize();
    sunY.crossVectors(L, sunX).normalize();
    const a0 = sunC.dot(sunX),
      b0 = sunC.dot(sunY),
      ka = Math.round(a0 / step),
      kb = Math.round(b0 / step);
    const c = sunC
      .addScaledVector(sunX, ka * step - a0)
      .addScaledVector(sunY, kb * step - b0);
    cam.position.copy(c).addScaledVector(L, 600);
    cam.lookAt(c);
    cam.updateMatrixWorld();
    const edge = 1 - step / S; // the middle can sit half a step off the map's: the fade ends inside the map whatever the snap
    U.uKomoR.value.set(
      0.5 + (a0 - ka * step) / (2 * S),
      0.5 + (b0 - kb * step) / (2 * S),
      edge * 0.8,
      edge,
    );
    const lh = Math.hypot(L.x, L.z),
      ly = Math.max(L.y, 0.12),
      kA = U.uKomoA.value; // the light's slope and azimuth
    kA.x = L.x / ly;
    kA.y = L.z / ly;
    kA.w = 1 / ly;
    {
      // Depth bias: just what one texel's slope across flat ground needs at this sun height (a fixed 0.0008 of the 1.4 km
      // range was 1.1 m, so nothing within a metre of the ground cast: no shadow for people, bikes, benches or kerbs).
      const texel =
        (cam.right - cam.left) /
        (U.uShadowTexel.value.x > 0 ? 1 / U.uShadowTexel.value.x : 2048);
      U.uShadowBias.value =
        Math.min(1.1, 0.06 + (3.0 * texel * lh) / ly) / (cam.far - cam.near);
      U.uShadowSlope.value = (1.6 * texel) / (cam.far - cam.near);
    }
    // Flecks: High only, none with the sun under ~25 degrees, none from the air; the leafy outline: High, near the ground.
    const high = Q.shadowEvery <= 1 ? 1 : 0,
      low =
        1 -
        THREE.MathUtils.smoothstep(sunE.y - heightAt(sunE.x, sunE.z), 16, 26);
    U.uKomoB.value.set(
      lh > 1e-4 ? L.x / lh : 1,
      lh > 1e-4 ? L.z / lh : 0,
      Math.min(1, Math.max(L.y, 0.36)),
      high * low > 0.01 ? 1 : 0,
    );
    U.uKomoT.value.w = high * low * THREE.MathUtils.smoothstep(L.y, 0.42, 0.62);
    U.uKomoT.value.y = U.uSunBurn ? U.uSunBurn.value : 0.5; // how far a fleck burns past open sun: the film look's HDR headroom when it is there
    const hidden = [sky, mirror, ...world.noCast].filter(Boolean),
      was = hidden.map((o) => o.visible); // put back as they were (a hidden web stays hidden)
    for (const o of hidden) o.visible = false;
    // The depth map only changes when its camera steps, the light turns, or the map is remade: the camera moves in whole
    // texel-locked steps (5.6 m), so between steps it would draw the same picture again (a 4096-square pass of the whole
    // neighbourhood's casters, every frame). It is still redrawn every 4th frame, for things that move on their own
    // (other players). The player's own shadow is its own map below, drawn every frame.
    const sKey = `${ka},${kb},${L.x.toFixed(5)},${L.y.toFixed(5)},${L.z.toFixed(5)},${rt.width},${sunStats.tier ?? ""}`;
    if (
      sKey !== sun.key ||
      ++sun.reuse >= 4 ||
      window.triton.shadowEye ||
      window.triton.shadowReuse === false
    ) {
      // (triton.shadowReuse = false: draw it every frame, for comparing)
      sun.key = sKey;
      sun.reuse = 0;
      // the lookup matrix is the one this picture was drawn with: the box also slides along the light as the player
      // rises and falls (its middle is at their height), which the key doesn't see, and a newer matrix read against an
      // older picture shifts every depth (all shadows blinked out mid-swing)
      U.uShadowMatrix.value
        .copy(bias)
        .multiply(cam.projectionMatrix)
        .multiply(cam.matrixWorldInverse);
      world.shadowPass?.(true);
      scene.overrideMaterial = depthMat;
      sunStats.frames++;
      renderer.setRenderTarget(rt);
      renderer.clear();
      renderer.render(scene, cam);
      scene.overrideMaterial = null;
      world.shadowPass?.(false);
    } else sunStats.reused = (sunStats.reused ?? 0) + 1;
    {
      // The player's own map: 6.4 m across round them (1.25 cm texels), just the body and the bike, so they cast a plain
      // body-shaped shadow on everything near them (the 300 m map's 15 cm texels cannot hold a person).
      const cs = [avatar?.body, avatar?.bikeMesh].filter((o) => o && o.visible),
        cc = sun.char;
      U.uCharOn.value = cs.length ? 1 : 0;
      if (cs.length) {
        cc.cam.position.copy(center).addScaledVector(L, 30);
        cc.cam.lookAt(center);
        cc.cam.updateMatrixWorld();
        U.uCharMatrix.value
          .copy(bias)
          .multiply(cc.cam.projectionMatrix)
          .multiply(cc.cam.matrixWorldInverse);
        const ac = renderer.autoClear;
        renderer.autoClear = false;
        renderer.setRenderTarget(cc.rt);
        renderer.clear();
        for (const m of cs) {
          const mat = m.material;
          m.material = depthMat;
          renderer.render(m, cc.cam);
          m.material = mat;
        }
        renderer.autoClear = ac;
      }
    }
    // The canopy map, with the same camera in the same frame; redrawn only when the camera steps, the light turns or the
    // trees in it change (they don't sway in it).
    const cs = world.canopyScene,
      key = cs
        ? `${ka},${kb},${L.x.toFixed(5)},${L.y.toFixed(5)},${L.z.toFixed(5)},${cs.userData.version}`
        : "";
    if (cs && key !== canopy.key) {
      canopy.key = key;
      sunStats.canopy++;
      const al = renderer.getClearAlpha();
      renderer.getClearColor(sunClear);
      renderer.setRenderTarget(canopy);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.render(cs, cam);
      renderer.setClearColor(sunClear, al);
    }
    renderer.setRenderTarget(null);
    hidden.forEach((o, i) => {
      o.visible = was[i];
    });
  };

  // ---- character + camera rig state
  const pos = new V3(cfg.start?.x ?? 0, 0, cfg.start?.z ?? 20),
    vel = new V3();
  pos.y = heightAt(pos.x, pos.z);
  let facing = avatar ? yaw + Math.PI : Math.PI,
    walkT = 0,
    lean = 0,
    vy = 0,
    air = false;
  const JUMP_V = 6.8,
    GRAVITY = 22; // ~1.05 m apex, ~0.62 s in the air: a snappy, game-feel hop
  const SWIM_Y = 1.25; // swimming: the feet float this far under the surface (the chest at the waterline; swim.js CHEST_Y)
  const eye = new V3();
  // ---- web-swing (after Insomniac's Spider-Man; fun mode): hold to shoot a web at what's inside the aim zone (the
  // [ ] brackets mid-screen). Webs stick only to real things: the drawn buildings (world.raycast) or the top of a tree
  // (world.treeTops), with a clear line from the hand. A high point swings you (the rope only pulls, a push carries
  // you along your heading, and you don't swing back past the top of the arc). A point
  // that isn't high enough to swing under is a web-zip: arms shoot out, the web connects, one hard yank launches you
  // at the point and the web lets go, so you fly there rather than being reeled in. One web per second (WEB_CD). A
  // swing lasts until you let go of the key or jump, and the next web needs a fresh press; held zips chain on the
  // beat. Shift reels in; Jump lets go with a jump.
  // A released web stays where it was and fades out.
  const WEB_CD = 1.0; // s between webs (swing or zip)
  const SWING = {
    range: 62,
    maxSpeed: 38,
    reel: 1.2,
    reelFast: 9,
    clear: 1.4,
    kick: 4,
    push: 10,
    releaseUp: 3.5,
    jumpUp: 7,
    zipShoot: 0.16,
    zipSpeed: 40,
  };
  let hook = null,
    ropeL = 0,
    ropeMax = 0,
    fling = false,
    ropeShow = 0,
    ghostFade = 0;
  const hookAt = new V3(),
    hand = new V3(),
    rd = new V3(),
    _up = new V3(0, 1, 0),
    camF = new V3(),
    aim = new V3(),
    wishDir = new V3();
  const rayO = new V3(),
    rayD = new V3();
  const ropeMesh = () => {
    const m = new THREE.Mesh(
      new THREE.CylinderGeometry(0.02, 0.02, 1, 5, 1, true).translate(
        0,
        0.5,
        0,
      ),
      new THREE.MeshBasicMaterial({
        color: "#f4f0e6",
        fog: false,
        transparent: true,
        depthWrite: false,
      }),
    );
    m.visible = false;
    m.frustumCulled = false;
    scene.add(m);
    world.noCast?.push(m);
    return m;
  };
  const rope = ropeMesh(),
    ghost = ropeMesh(); // ghost: the web you just let go of, fading where it hung
  // movement state for fun mode: ground | air | swing | zip | wall | glide | hang | climb
  const mv = {
    mode: "ground",
    t: 0,
    jumps: 0,
    charge: 0,
    flip: 0,
    super: 0,
    land: 0,
    vert: false,
    webCD: 0,
    wallCD: 0,
    ledgeCD: 0,
    hand: 1,
    rollDir: new V3(),
    rollSpeed: 0,
    carry: 0,
    carryT: 0,
    flipKind: 0,
    flipSide: 1,
    contactN: new V3(),
    contactT: 9,
    wallN: new V3(),
    ledgeY: 0,
    climb: 0,
    from: new V3(),
    to: new V3(),
    shimmy: 0,
  };
  const setMode = (m) => {
    if (mv.mode !== m) {
      mv.mode = m;
      mv.t = 0;
    }
  };
  // Web targets come only from the aim zone (the [ ] brackets mid-screen): rays from the camera through a grid over
  // the zone find the drawn buildings behind it, then a line from the hand confirms each point is really reachable
  // (the anchor is wherever that line first touches); tree tops count when they project inside the zone.
  const _ndc = new V3(),
    _proj = new V3(),
    cand = { x: 0, y: 0, z: 0, zip: false, sx: 0, sy: 0 };
  const pickAnchor = () => {
    if (!world.raycast) return null;
    const Z = fun.zoneNDC(),
      hx = pos.x,
      hy = pos.y + 1.6,
      hz = pos.z;
    let best = -1e9;
    const consider = (x, y, z, d, u, v, tree) => {
      // u, v: where it sits in the zone (-1..1)
      const dh = Math.hypot(x - hx, z - hz),
        el = Math.atan2(y - hy, dh);
      if (d < 6 || d > SWING.range || dh < 3) return;
      const swing = el > 0.22 && y - heightAt(x, z) - SWING.clear - 1.6 >= 5; // high enough to swing under; else zip to it
      const sc =
        -Math.abs(u) * 1.4 -
        Math.abs(d - 26) / 28 +
        Math.min(y - hy, 40) * 0.012 +
        (tree ? 0.05 : 0) +
        (swing
          ? -Math.abs(el - 0.8) * 1.1
          : -0.7 - Math.abs(v) * 0.4 - Math.max(0, d - 35) / 20);
      if (sc > best) {
        best = sc;
        cand.x = x;
        cand.y = y;
        cand.z = z;
        cand.zip = !swing;
        cand.u = u;
        cand.v = v;
      }
    };
    const inZone = (x, y, z) => {
      _proj.set(x, y, z).project(camera);
      return _proj.z < 1 && Math.abs(_proj.x) <= Z.x && Math.abs(_proj.y) <= Z.y
        ? _proj
        : null;
    };
    for (let gu = -3; gu <= 3; gu++)
      for (let gv = -2; gv <= 2; gv++) {
        const u = gu / 3,
          v = gv / 2;
        _ndc.set(u * Z.x, v * Z.y, 0.5).unproject(camera);
        rayD.subVectors(_ndc, camera.position).normalize();
        const h = world.raycast(camera.position, rayD, SWING.range + 25);
        if (!h) continue;
        rayO.set(hx, hy, hz);
        rayD.set(h.x - hx, h.y - hy, h.z - hz);
        const L = rayD.length();
        if (L > SWING.range + 2) continue;
        const g = world.raycast(rayO, rayD.divideScalar(L), L + 0.5);
        if (!g) continue; // nothing solid along the hand's line
        const p = inZone(g.x, g.y, g.z);
        if (p) consider(g.x, g.y, g.z, g.d, p.x / Z.x, p.y / Z.y, false);
      }
    for (const [x, y, z] of world.treeTops?.(hx, hz, SWING.range) ?? []) {
      const p = inZone(x, y, z);
      if (!p) continue;
      const u = p.x / Z.x,
        v = p.y / Z.y,
        dx = x - hx,
        dy = y - hy,
        dz = z - hz,
        d = Math.hypot(dx, dy, dz);
      rayO.set(hx, hy, hz);
      rayD.set(dx / d, dy / d, dz / d);
      const h = world.raycast(rayO, rayD, d);
      if (h && h.d < d - 1) continue; // a building in the way
      consider(x, y, z, d, u, v, true);
    }
    return best === -1e9 ? null : cand;
  };
  const findAnchor = () => {
    const c = pickAnchor();
    if (!c) {
      window.triton.lastWeb = "nothing in the zone to stick to";
      return false;
    }
    camera.getWorldDirection(camF);
    camF.y = 0;
    camF.normalize();
    aim.set(c.x - pos.x, 0, c.z - pos.z);
    if (aim.lengthSq() < 1e-4) aim.copy(camF);
    aim.normalize(); // the swing carries you toward what you shot
    hookAt.set(c.x, c.y, c.z);
    ropeL = hookAt.distanceTo(rd.set(pos.x, pos.y + 1.6, pos.z));
    hook = hookAt;
    ropeShow = 0;
    fling = false;
    mv.hand = -mv.hand;
    ghostFade = Math.min(ghostFade, 0.6);
    mv.webCD = WEB_CD; // no spamming: the next web is a second away
    if (c.zip) {
      setMode("zip");
      window.triton.lastWeb = "zip";
      return true;
    }
    const floor = heightAt(hookAt.x, hookAt.z) + SWING.clear + 1.6; // lowest the hand may swing to
    ropeMax = Math.min(ropeL, hookAt.y - floor); // longer than that: zipped in fast
    window.triton.lastWeb = "ok";
    setMode("swing");
    if (vy < 5 && pos.y - heightAt(pos.x, pos.z, pos.y) < 0.3) vy = 5;
    vel.x += aim.x * SWING.kick;
    vel.z += aim.z * SWING.kick; // throw yourself into the swing
    return true;
  };
  const dropWeb = () => {
    // the web stays where it hung and fades
    ghost.position.copy(rope.position);
    ghost.quaternion.copy(rope.quaternion);
    ghost.scale.copy(rope.scale);
    ghostFade = 1;
    hook = null;
  };
  // fun: a speed boost (a roll's exit, landing fast). Its 4 s hold restarts only when it adds speed, so hopping along
  // on the speed you already have doesn't keep it forever
  const boost = (v) => {
    if (v > mv.carry + 0.5) mv.carryT = 0;
    mv.carry = Math.max(mv.carry, v);
  };
  const releaseHook = (jump = false) => {
    if (!hook) return;
    const zip = mv.mode === "zip";
    dropWeb();
    fling = true;
    setMode("air");
    if (!zip) mv.webLatch = true; // a swing is over: the next web needs a fresh press, not just the cooldown
    if (zip) {
      if (jump) vy = Math.max(vy, JUMP_V);
      return;
    } // let go before the yank: just drop
    if (jump) vy = Math.max(vy, 0) + SWING.jumpUp;
    else if (vy > -2) vy += SWING.releaseUp; // let go on the upswing: launch
    vel.x *= 1.06;
    vel.z *= 1.06;
    // fun: let go of a swing and throw a trick (most of the time): a front flip, a back flip, a cartwheel or a flat 360
    if (fun?.on && (jump || Math.random() < 0.7)) {
      mv.flip = 0.001;
      mv.flipKind = Math.floor(Math.random() * 4);
      mv.flipSide = Math.random() < 0.5 ? -1 : 1;
    }
  };
  // the top of a ledge in front of a wall (n points out of it), if it's within reach of your hands and has headroom.
  // A real ledge is where the wall ends: a body standing on top must be able to move in over it, so a surface found
  // behind a wall that carries on upward (a lower roof or floor inside a taller building) is no ledge at all, and the
  // climb (which runs without collision) would otherwise carry you through that wall.
  const lO = new V3(),
    lD = new V3();
  const ledgeClear = (x, z, n, h) => {
    if (!world.raycast) return true;
    lD.set(-n.x, 0, -n.z).normalize();
    for (const hh of [1.0, 1.6]) {
      lO.set(x, h + hh, z);
      if (world.raycast(lO, lD, 1.3)) return false;
    } // over the wall's top, to where you'd stand (and a body's width beyond)
    return true;
  };
  const ledgeTop = (x, z, n, y) => {
    const qx = x - n.x * 0.75,
      qz = z - n.z * 0.75,
      h = heightAt(qx, qz, y + 2.0);
    if (!(h > y + 1.15 && h < y + 2.5)) return null;
    if (world.ceiling?.(qx, qz, h + 0.05, h + 1.8) != null) return null;
    if (
      world.ceiling?.(x - n.x * 0.8, z - n.z * 0.8, h + 0.05, h + 1.8) !=
        null ||
      !ledgeClear(x, z, n, h)
    )
      return null;
    return h;
  };
  const ROLL_V = 16,
    ROLL_T = 0.62; // landing faster than this (~6 m drop) rolls out of it, over this long
  const HANG = 1.9; // (player.js HANG_Y) feet below the ledge while hanging (hands on the edge)
  const p0 = new V3(),
    cN = new V3(),
    gO = new V3(),
    gD = new V3();
  // Move from `from` to the integrated pos in steps shorter than the body's radius, so nothing is tunnelled through.
  // `vert`: also stop on roofs and under ceilings met along the way (a diagonal fall or a rope's pull can cross a
  // roof edge between where the frame starts and where it ends)
  // In the air a roof is solid from the side too: a step that would put a roof slope or eave inside the body (above
  // what you can step onto, below the head) is undone, like a wall, so a fast swing can't slide in under the tiles.
  const inRoof = (x, z, y) => world.ceiling?.(x, z, y + 0.55, y + 1.7) != null;
  // `follow` (on foot, rolling): ride the surface up in each sub-step, so a fast run up a steep roof keeps its footing
  // (a whole frame's rise can be more than a step, and the roof would be lost underfoot and end up overhead)
  const sweep = (from, vert = false, follow = false) => {
    const dx = pos.x - from.x,
      dy = pos.y - from.y,
      dz = pos.z - from.z,
      n = Math.max(
        1,
        Math.ceil(Math.max(Math.hypot(dx, dz), Math.abs(dy)) / 0.2),
      );
    pos.copy(from);
    cN.set(0, 0, 0);
    let hit = false;
    for (let i = 0; i < n; i++) {
      const py = pos.y,
        px = pos.x,
        pz = pos.z;
      pos.x += dx / n;
      pos.y += dy / n;
      pos.z += dz / n;
      if (follow) {
        const g = heightAt(pos.x, pos.z, pos.y);
        if (g > pos.y) pos.y = g;
      }
      if (
        (vert || follow) &&
        (dx || dz) &&
        inRoof(pos.x, pos.z, pos.y) &&
        !inRoof(px, pz, py)
      ) {
        const hl = Math.hypot(dx, dz);
        pos.x = px;
        pos.z = pz;
        cN.x -= dx / hl;
        cN.z -= dz / hl;
        hit = true;
      }
      const p = world.collide?.(pos, 0.45);
      if (p?.n) {
        cN.x += p.x;
        cN.z += p.z;
        hit = true;
      }
      resolve(world.colliders, pos, 0.45);
      if (vert && pos.y < py) {
        const g = heightAt(pos.x, pos.z, py);
        if (pos.y < g) pos.y = g;
      } else if (vert && pos.y > py) {
        const c = world.ceiling?.(pos.x, pos.z, py + 1.75, pos.y + 1.8);
        if (c != null) pos.y = Math.min(pos.y, c - 1.8);
      }
    }
    return hit;
  };
  // Last line of defence: whatever moved you this frame (a rope, pushes from two walls at once), the frame never
  // ends on the far side of a wall. A wall crossed at waist or shoulder height puts you back on the near side.
  const unCross = (from) => {
    if (!world.raycast) return;
    for (const hh of [0.9, 1.5]) {
      gD.subVectors(pos, from);
      const L = gD.length();
      if (L < 1e-3) return;
      gD.divideScalar(L);
      gO.set(from.x, from.y + hh, from.z);
      const h = world.raycast(gO, gD, L + 0.3);
      if (!h || !h.wall) continue;
      const k = Math.max(0, h.d - 0.45) / L;
      pos.set(
        from.x + (pos.x - from.x) * k,
        from.y + (pos.y - from.y) * k,
        from.z + (pos.z - from.z) * k,
      );
      const nl = Math.hypot(h.nx, h.nz) || 1,
        vn = (vel.x * h.nx + vel.z * h.nz) / nl;
      if (vn < 0) {
        vel.x -= (h.nx / nl) * vn;
        vel.z -= (h.nz / nl) * vn;
      }
      mv.contactN.set(h.nx / nl, 0, h.nz / nl);
      mv.contactT = 0;
    }
  };
  const smooth01 = (x) => x * x * (3 - 2 * x);
  // one frame on foot: abilities, integration, collision, ground. Returns nothing; updates pos, vel, vy, air, mv.
  const stepFoot = (dt, moving) => {
    const has = (a) => !!fun?.has(a),
      tapped = (a) => !!fun && taps.has(fun.code(a));
    const jumpTap = jumpQueued;
    jumpQueued = false;
    if (
      !fun?.on &&
      (mv.mode === "hang" || mv.mode === "wall" || mv.mode === "glide")
    )
      setMode("air");
    p0.copy(pos);
    // -- swimming (world.water: water.js bodies deep enough to float in). The chest rides at the surface on a damped
    // spring (a plunge carries you under, then you bob up); strokes are drag-limited (1.5 m/s, Sprint 2.3) and turn
    // slowly; Jump climbs out onto whatever standing place is within reach ahead (deck, coping, bulkhead).
    if (mv.mode === "swim") {
      const wq = world.water?.(pos.x, pos.z);
      if (!wq?.deep) setMode("air");
      else {
        const sp = moving ? (fun.down("sprint", keys) ? 2.3 : 1.5) : 0,
          k = 1 - Math.exp(-2.4 * dt);
        vel.x += (wishDir.x * sp - vel.x) * k;
        vel.z += (wishDir.z * sp - vel.z) * k;
        vy += ((wq.y - SWIM_Y - pos.y) * 26 - vy * 5.5) * dt;
        pos.x += vel.x * dt;
        pos.z += vel.z * dt;
        pos.y = Math.max(wq.bottom, pos.y + vy * dt);
        sweep(p0);
        unCross(p0);
        if (!world.water(pos.x, pos.z)?.deep) {
          pos.x = p0.x;
          pos.z = p0.z;
          vel.x *= 0.5;
          vel.z *= 0.5;
        } // the pool's wall
        air = false;
        fling = false;
        mv.jumps = 0;
        if (jumpTap) {
          const dx = moving ? wishDir.x : Math.sin(facing),
            dz = moving ? wishDir.z : Math.cos(facing);
          for (let d = 0.4; d <= 1.61; d += 0.2) {
            const x = pos.x + dx * d,
              z = pos.z + dz * d,
              h = heightAt(x, z, wq.y + 0.9);
            if (h > wq.y - 0.3 && h < wq.y + 1.0) {
              mv.from.copy(pos);
              mv.to.set(x + dx * 0.25, h, z + dz * 0.25);
              mv.ledgeY = h;
              mv.climb = 0;
              mv.wallN.set(-dx, 0, -dz);
              vel.set(0, 0, 0);
              vy = 0;
              setMode("climb");
              break;
            }
          }
        }
        return;
      }
    }
    // -- scripted: climbing up over a ledge (no collision: you're going over the wall's top)
    if (mv.mode === "climb") {
      mv.climb = Math.min(1, mv.climb + dt / 0.55);
      const u = mv.climb,
        up = smooth01(Math.min(1, u / 0.65)),
        fw = smooth01(Math.max(0, (u - 0.4) / 0.6));
      pos.set(
        mv.from.x + (mv.to.x - mv.from.x) * fw,
        mv.from.y + (mv.to.y - mv.from.y) * up,
        mv.from.z + (mv.to.z - mv.from.z) * fw,
      );
      vel.set(0, 0, 0);
      vy = 0;
      air = true;
      if (u >= 1) {
        setMode("ground");
        air = false;
        mv.jumps = 0;
      }
      return;
    }
    // -- landing roll after a big drop: a forward somersault along the way you were going, momentum bleeding off
    if (mv.mode === "roll") {
      const u = Math.min(1, mv.t / ROLL_T),
        sp =
          mv.rollSpeed *
          (fun?.on ? 1 + 0.2 * Math.sin(Math.PI * u) + 0.15 * u : 1 - 0.65 * u); // fun: hit the ground running, faster out of it
      vel.set(mv.rollDir.x * sp, 0, mv.rollDir.z * sp);
      vy = 0;
      pos.x += vel.x * dt;
      pos.z += vel.z * dt;
      sweep(p0, false, true);
      const gy = Math.max(
        heightAt(pos.x, pos.z, pos.y),
        groundAt(world.platforms, pos.x, pos.z),
      );
      if (pos.y - gy > 0.6) {
        setMode("air");
        air = true;
        return;
      } // rolled off an edge: fall
      pos.y = Math.max(gy, damp(pos.y, gy, 14, dt));
      air = false;
      if (u >= 1) {
        setMode("ground");
        mv.land = fun?.on ? 0 : 0.2;
        if (fun?.on) boost(Math.min(32, mv.rollSpeed * 1.15));
      }
      return;
    }
    // -- hanging from a ledge: Jump climbs, Let go (or pulling away) drops, left/right shimmies along it
    if (mv.mode === "hang") {
      vel.set(0, 0, 0);
      vy = 0;
      air = true;
      const n = mv.wallN;
      if (jumpTap && ledgeClear(pos.x, pos.z, n, mv.ledgeY)) {
        mv.from.copy(pos);
        mv.to.set(pos.x - n.x * 0.8, mv.ledgeY, pos.z - n.z * 0.8);
        mv.climb = 0;
        setMode("climb");
        return;
      }
      if (
        tapped("drop") ||
        (moving &&
          wish.x * n.x + wish.z * n.z > 0.7 * Math.hypot(wish.x, wish.z))
      ) {
        setMode("air");
        mv.ledgeCD = 0.5;
        return;
      }
      const tx = -n.z,
        tz = n.x,
        sd = wish.x * tx + wish.z * tz;
      if (Math.abs(sd) > 0.5) {
        const st = Math.sign(sd) * 1.5 * dt,
          nx = pos.x + tx * st,
          nz = pos.z + tz * st,
          top = ledgeTop(nx, nz, n, pos.y);
        if (top !== null && Math.abs(top - mv.ledgeY) < 0.45) {
          pos.x = nx;
          pos.z = nz;
          mv.ledgeY = top;
          pos.y = top - HANG;
          mv.shimmy += st;
        }
      }
      return;
    }
    // -- charge jump: crouch while held, launch on release (or on Jump)
    if (has("charge") && mv.mode === "ground") {
      const launch = () => {
        vy = 9 + 19 * mv.charge;
        mv.super = mv.charge;
        setMode("air");
        air = true;
        if (moving) {
          vel.x += wishDir.x * 6 * mv.charge;
          vel.z += wishDir.z * 6 * mv.charge;
        }
        mv.charge = 0;
      };
      if (fun.down("charge", keys) && !jumpTap)
        mv.charge = Math.min(1, mv.charge + dt / 1.1);
      else if (mv.charge > 0.12) launch();
      else mv.charge = 0;
    } else mv.charge = 0;
    // -- jump: off the ground, off a web, off a wall, or again in the air
    if (jumpTap) {
      if (hook) releaseHook(true);
      else if (mv.mode === "wall") {
        const n = mv.wallN,
          k = mv.vert ? 7.5 : 8;
        vel.x = (mv.vert ? 0 : vel.x * 0.75) + n.x * k;
        vel.z = (mv.vert ? 0 : vel.z * 0.75) + n.z * k;
        vy = 9;
        setMode("air");
        fling = true;
        mv.jumps = 0;
        mv.wallCD = 0.3;
        mv.flip = mv.vert ? 0.001 : 0;
        mv.flipKind = 1; // off a wall: a back flip
      } else if (mv.mode === "ground") {
        vy = JUMP_V;
        setMode("air");
        air = true;
      } else if (has("doublejump") && mv.jumps < 1 && mv.mode !== "glide") {
        vy = JUMP_V * 1.18;
        mv.jumps++;
        mv.flip = 0.001;
        mv.flipKind = fun?.on ? Math.floor(Math.random() * 4) : 0;
        mv.flipSide = Math.random() < 0.5 ? -1 : 1;
        setMode("air");
        if (moving) {
          const hs = Math.max(Math.hypot(vel.x, vel.z), 5);
          vel.x = wishDir.x * hs;
          vel.z = wishDir.z * hs;
        } // a mid-air change of heading
      }
    }
    // -- glider: open / stow in the air
    if (tapped("glide") && has("glide")) {
      if (mv.mode === "glide") setMode("air");
      else if (mv.mode === "air" && !hook) {
        setMode("glide");
        fling = false;
      }
    }
    if (mv.mode === "glide" && !has("glide")) setMode("air");
    // -- web
    const webWant = has("web") && (hookHeld || fun.down("web", keys));
    if (!webWant) mv.webLatch = false; // the key came up: the next press can fire
    if (webWant && !hook && !mv.webLatch && mv.webCD <= 0) {
      if (!findAnchor()) mv.webCD = 0.1;
    } else if (!webWant && hook && mv.mode !== "zip") releaseHook(); // a fired zip always gets its yank (a tap is enough)
    if (!has("web") && hook) releaseHook();

    // -- horizontal velocity
    const md = mv.mode,
      ground = md === "ground";
    if (md === "swing" || (md === "air" && fling)) {
      // momentum carries, the keys only nudge
      const wl = Math.hypot(wish.x, wish.z);
      if (wl > 0) {
        vel.x += (wish.x / wl) * (hook ? 9 : 5) * dt;
        vel.z += (wish.z / wl) * (hook ? 9 : 5) * dt;
      }
      if (hook) {
        // carry on along your heading: a push forward, sideways drift bled off
        const along = vel.x * aim.x + vel.z * aim.z,
          side = vel.x * -aim.z + vel.z * aim.x,
          k = 1 - Math.exp(-1.6 * dt);
        if (along < 30) {
          vel.x += aim.x * SWING.push * dt;
          vel.z += aim.z * SWING.push * dt;
        }
        vel.x -= -aim.z * side * k;
        vel.z -= aim.x * side * k;
      }
      const hs = Math.hypot(vel.x, vel.z);
      if (hs > SWING.maxSpeed) {
        vel.x *= SWING.maxSpeed / hs;
        vel.z *= SWING.maxSpeed / hs;
      }
    } else if (md === "zip") {
      // arms out while the web flies (you hang, braking), then the yank: a launch that lands you on the point
      vel.x = damp(vel.x, 0, 6, dt);
      vel.z = damp(vel.z, 0, 6, dt);
      vy = damp(vy, 0, 8, dt);
      if (mv.t >= SWING.zipShoot) {
        rd.set(hook.x - pos.x, hook.y + 0.3 - pos.y, hook.z - pos.z); // aim the feet just over the point
        const T = Math.min(1.6, Math.max(0.22, rd.length() / SWING.zipSpeed)); // ballistic: there in T seconds under normal gravity
        vel.x = rd.x / T;
        vel.z = rd.z / T;
        vy = rd.y / T + 0.5 * GRAVITY * T;
        mv.launchT = T;
        dropWeb();
        fling = true;
        setMode("launch");
      }
    } else if (md === "launch") {
      // flying at the point: momentum only
      if (mv.t > mv.launchT + 0.45) setMode("air");
    } else if (md === "glide") {
      // ~12 m/s along your heading, steered by the movement keys
      const hs = Math.hypot(vel.x, vel.z);
      let a = hs > 0.5 ? Math.atan2(vel.x, vel.z) : facing;
      if (moving) a = dampAngle(a, Math.atan2(wishDir.x, wishDir.z), 2.4, dt);
      const sp = damp(hs, 12, 1.2, dt);
      vel.x = Math.sin(a) * sp;
      vel.z = Math.cos(a) * sp;
    } else if (md === "wall") {
      const n = mv.wallN;
      if (mv.vert) {
        vel.x = -n.x * 2;
        vel.z = -n.z * 2;
      } else {
        // along the wall, pressed into it so the collision keeps reporting it
        const vn = vel.x * n.x + vel.z * n.z;
        let tx = vel.x - n.x * vn,
          tz = vel.z - n.z * vn;
        const tl = Math.hypot(tx, tz) || 1,
          sp = Math.max(tl, 9);
        tx /= tl;
        tz /= tl;
        vel.x = tx * sp - n.x * 2;
        vel.z = tz * sp - n.z * 2;
      }
    } else {
      if (fun?.on && moving) {
        // fun: nothing kills momentum. In the air you steer at the speed you have; on the ground the
        // speed you landed with (or rolled out with) carries, easing off slowly while you keep moving
        const wl = Math.hypot(wish.x, wish.z),
          keep = ground ? mv.carry : Math.min(32, Math.hypot(vel.x, vel.z));
        if (wl > 0.1 && keep > wl) {
          wish.x *= keep / wl;
          wish.z *= keep / wl;
        }
      }
      // the boost holds for 4 s, then eases off smoothly (about a third gone a second later, 90% after three)
      if (ground) {
        mv.carryT += dt;
        mv.carry =
          fun?.on && moving
            ? mv.carryT > 4
              ? mv.carry * Math.exp(-0.9 * Math.min(1, mv.carryT - 4) * dt) -
                0.3 * dt
              : mv.carry
            : mv.carry - 10 * dt;
        mv.carry = Math.max(0, mv.carry);
      }
      const rate = moving
        ? fun?.on && !ground
          ? 3
          : 9
        : !ground && fun?.on
          ? 1.2
          : 12; // fun: let go of the keys mid-air and you keep your momentum
      vel.x = damp(vel.x, wish.x, rate, dt);
      vel.z = damp(vel.z, wish.z, rate, dt);
    }
    // -- vertical
    if (!ground) {
      let g = GRAVITY;
      if (md === "glide") {
        vy = damp(vy, -2.2, 3, dt);
        g = 0;
      } else if (md === "zip") g = 0;
      else if (md === "wall") {
        if (mv.vert) {
          vy = Math.max(0, 8 - mv.t * 6);
          g = 0;
        } else g = GRAVITY * (mv.t < 0.6 ? 0.1 : 0.45);
      }
      vy -= g * dt;
    }
    pos.x += vel.x * dt;
    pos.z += vel.z * dt;
    if (!ground) pos.y += vy * dt;
    if (hook && mv.mode === "swing") {
      // the rope only pulls: past its length, put the hand back on the sphere and drop the outward speed
      ropeMax = Math.max(
        4,
        ropeMax - (fun.down("sprint", keys) ? SWING.reelFast : SWING.reel) * dt,
      );
      ropeL = Math.max(ropeMax, ropeL - 22 * dt); // a far anchor pulls you in (web-zip), never snaps
      rd.set(pos.x - hook.x, pos.y + 1.6 - hook.y, pos.z - hook.z);
      const len = rd.length();
      if (len > ropeL) {
        rd.divideScalar(len);
        pos.addScaledVector(rd, ropeL - len);
        const out = vel.x * rd.x + vy * rd.y + vel.z * rd.z;
        if (out > 0) {
          vel.x -= rd.x * out;
          vy -= rd.y * out;
          vel.z -= rd.z * out;
        }
      }
      // the swing lasts until you let go (or jump); past the top of the forward arc it doesn't carry you back:
      // speed against your heading bleeds off, so you settle under the anchor instead
      const back = vel.x * aim.x + vel.z * aim.z;
      if (back < 0) {
        const k = 1 - Math.exp(-4 * dt);
        vel.x -= aim.x * back * k;
        vel.z -= aim.z * back * k;
      }
    }
    // -- collision: swept, so no speed goes through a wall; hitting one drops the speed into it
    if (sweep(p0, !ground, ground)) {
      const l = Math.hypot(cN.x, cN.z);
      if (l > 1e-5) {
        mv.contactN.set(cN.x / l, 0, cN.z / l);
        mv.contactT = 0;
        const vn = vel.x * mv.contactN.x + vel.z * mv.contactN.z;
        if (vn < 0) {
          vel.x -= mv.contactN.x * vn;
          vel.z -= mv.contactN.z * vn;
        }
        if (mv.mode === "launch") setMode("air"); // launched into a wall: a ledge grab or wall run can take over
      }
    }
    unCross(p0);
    if (!ground && (vy > 0 || pos.y > p0.y)) {
      // heads hit ceilings and roofs from below (a jump, or a rope's pull)
      const c = world.ceiling?.(pos.x, pos.z, p0.y + 1.75, pos.y + 1.8);
      if (c != null) {
        pos.y = Math.min(pos.y, c - 1.8);
        vy = 0;
      }
    }
    // -- ground
    const gy = Math.max(
      heightAt(pos.x, pos.z, Math.max(p0.y, pos.y - 0.3)),
      groundAt(world.platforms, pos.x, pos.z),
    );
    if (!ground) {
      if (vy <= 0 && pos.y <= gy) {
        pos.y = gy;
        const hs = Math.hypot(vel.x, vel.z);
        if (
          !hook &&
          (-vy > ROLL_V || (fun?.on && hs > 13 && -vy > 6)) &&
          mv.super < 0.25
        ) {
          // a big drop (fun: or landing at speed): roll out of it (a charge jump keeps its superhero landing)
          if (hs > 0.5) mv.rollDir.set(vel.x / hs, 0, vel.z / hs);
          else mv.rollDir.set(Math.sin(facing), 0, Math.cos(facing));
          mv.rollSpeed = fun?.on
            ? Math.min(30, Math.max(8, hs))
            : Math.min(12, Math.max(4.5, hs));
          vy = 0;
          setMode("roll");
          fling = false;
          mv.jumps = 0;
          mv.super = 0;
          mv.land = 0;
        } else if (!hook) {
          if (fun?.on) boost(Math.min(32, hs));
          mv.land = Math.max(
            mv.land,
            Math.min(1, -vy / 16) * (fun?.on ? 0.5 : 1),
          );
          vy = 0;
          setMode("ground");
          fling = false;
          mv.jumps = 0;
          mv.super = 0;
        } else vy = 0; // on a web: skim it
      }
    } else if (pos.y - gy > 0.6) {
      setMode("air");
      vy = 0;
    } // stepped off a ledge: fall, don't glide down
    else pos.y = Math.max(gy, damp(pos.y, gy, 14, dt)); // feet never lag into a slope
    air = mv.mode !== "ground";
    // -- into deep water (walked off the deck, jumped, fell): the water takes most of the speed, and you swim
    if (!hook && pos.y < p0.y + 1e-4) {
      const wq = world.water?.(pos.x, pos.z);
      if (wq?.deep && pos.y < wq.y - SWIM_Y + 0.12) {
        setMode("swim");
        vy *= 0.45;
        vel.x *= 0.6;
        vel.z *= 0.6;
        fling = false;
        air = false;
        mv.jumps = 0;
        mv.super = 0;
        mv.flip = 0;
        mv.charge = 0;
        return;
      }
    }
    // -- wall run: in the air, holding the key, against a wall (head-on: run up it)
    if (
      has("wallrun") &&
      mv.mode === "air" &&
      !hook &&
      mv.contactT < 0.1 &&
      fun.down("wallrun", keys) &&
      mv.wallCD <= 0 &&
      vy > -10
    ) {
      const n = mv.contactN,
        ix = moving ? wishDir.x : Math.sin(facing),
        iz = moving ? wishDir.z : Math.cos(facing),
        into = -(ix * n.x + iz * n.z);
      mv.wallN.copy(n);
      mv.vert = into > 0.8;
      setMode("wall");
      fling = false;
      mv.jumps = 0;
      if (mv.vert) vy = Math.max(vy, 8);
      else {
        const s0 = Math.max(Math.hypot(vel.x, vel.z), 9),
          tx = ix + n.x * into,
          tz = iz + n.z * into,
          tl = Math.hypot(tx, tz) || 1;
        vel.x = (tx / tl) * s0;
        vel.z = (tz / tl) * s0;
        vy = Math.max(vy, 3.5);
      }
    }
    if (
      mv.mode === "wall" &&
      (!fun.down("wallrun", keys) ||
        mv.contactT > 0.18 ||
        mv.t > (mv.vert ? 0.9 : 1.9) ||
        !has("wallrun"))
    ) {
      setMode("air");
      mv.wallCD = 0.25;
    }
    // -- ledge grab: falling (or running up) against a wall whose top is within reach
    if (
      has("ledge") &&
      (mv.mode === "air" || (mv.mode === "wall" && mv.vert)) &&
      mv.contactT < 0.08 &&
      vy < 3 &&
      mv.ledgeCD <= 0
    ) {
      const top = ledgeTop(pos.x, pos.z, mv.contactN, pos.y);
      if (top !== null) {
        mv.ledgeY = top;
        pos.y = top - HANG;
        vel.set(0, 0, 0);
        vy = 0;
        mv.wallN.copy(mv.contactN);
        setMode("hang");
        fling = false;
      }
    }
  };
  const prePos = new V3(),
    fxState = {};
  let aimPrev = null,
    speedBlur = 0;
  if (avatar) {
    // start on foot, the bike parked beside you, kickstand down
    avatar.attach(pos, facing);
    avatar.whistle(true);
    window.triton.player = {
      mount: avatar.mount,
      dismount: avatar.dismount,
      whistle: avatar.whistle,
      hood: avatar.hood,
      avatar,
      jump: () => {
        jumpQueued = true;
      },
      set web(v) {
        hookHeld = !!v;
      },
      get swinging() {
        return !!hook;
      },
      set firstPerson(v) {
        firstPerson = !!v;
      },
      get firstPerson() {
        return firstPerson;
      },
      get air() {
        return air;
      },
      fun,
      mv,
      keys,
      rope,
      ghost,
      get hook() {
        return hook;
      },
      get vel() {
        return vel;
      },
      get pos() {
        return pos;
      },
      get vy() {
        return vy;
      },
      set vy(v) {
        vy = v;
      },
      get facing() {
        return facing;
      },
      get riding() {
        return avatar.riding;
      },
      get bike() {
        return avatar.bike;
      },
    };
  }
  const pivot = pos.clone().add(new V3(0, 1.55, 0));
  let camDist = RIGS[rig].dist,
    fov = rigFov(RIGS[rig]),
    shoulder = 0.55;
  // The follow rig (see the frame loop): plain damped follow, eased zoom and dolly, a clean cut on a teleport.
  const cam = {
    zoom,
    zv: 0,
    d: RIGS[rig].dist,
    dv: 0,
    f: fov,
    fv: 0,
    pan: 0,
    panV: 0,
    tilt: 0,
    tiltV: 0,
    stand: 0,
    speedK: 0,
    cut: true,
    wasCut: true,
    last: pos.clone(),
    pv: new V3(),
    prev: new V3(),
    tprev: pos.clone(),
  };
  pivot.vx_ = pivot.vy_ = pivot.vz_ = 0; // the follow point's velocity (its springs' state)
  const smoothDamp = (o, k, kv, target, T, dt) => {
    // critically damped spring, exact for any dt (T: time to close most of the gap)
    const w = 2 / Math.max(T, 1e-3),
      x = w * dt,
      e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x),
      ch = o[k] - target,
      tmp = (o[kv] + w * ch) * dt;
    o[kv] = (o[kv] - w * tmp) * e;
    o[k] = target + (ch + tmp) * e;
  };
  // what a lens needs (depth of field, motion blur), for the post chain to read: focus distance to the character (m),
  // vertical fov (deg), the camera's velocity (m/s, world), and whether this frame is a cut
  const lens = (window.triton.lens = {
    focus: RIGS[rig].dist,
    fov,
    vel: new V3(),
    speed: 0,
    cut: true,
    subject: U.uFocus.value,
    motion: 1,
  });
  const ray = new THREE.Raycaster();
  const fwd = new V3(),
    right = new V3(),
    wish = new V3(),
    back = new V3(),
    origin = new V3();
  const clock = new THREE.Clock();

  const frameHooks = [];
  window.triton.onFrame = (fn) => frameHooks.push(fn); // per-frame callbacks (net.js)
  let dtMean = 0;
  const frame = (_, bench = false) => {
    // Frame time, steadied: the timer's delta wobbles a millisecond or two around the display's real interval, and
    // moving the world by that wobble shows as a fine shake of everything against the camera. While frames are
    // regular the step is their running mean; a real hitch (or a change of rate) is taken as it is.
    const raw = clock.getDelta();
    let dt = Math.min(raw, 0.05);
    if (bench)
      dt = 1 / 30; // stepped (debug) frames advance 1/30 s
    else {
      dtMean =
        dtMean > 0 && Math.abs(dt - dtMean) < 0.35 * dtMean
          ? dtMean + (dt - dtMean) * 0.1
          : dt;
      dt = dtMean;
    }
    const t = clock.elapsedTime;
    if (!bench) govern(raw, capMs(performance.now()));
    frames++;
    const R = RIGS[rig];

    // movement relative to camera heading
    const held = {
      forward: fun.down("forward", keys),
      back: fun.down("back", keys),
      left: fun.down("left", keys),
      right: fun.down("right", keys),
      sprint: fun.down("sprint", keys),
    };
    let f = (held.forward ? 1 : 0) - (held.back ? 1 : 0),
      s = (held.right ? 1 : 0) - (held.left ? 1 : 0),
      gait = 1;
    if (stick.on && !window.triton.title) {
      // the touch stick: its angle is the heading, its deflection the pace (a stroll to the full walk speed; the rim sprints)
      f += stick.y;
      s += stick.x;
      gait = Math.min(1, 0.3 + 0.7 * Math.hypot(stick.x, stick.y));
      if (stick.y > 0.3) held.forward = true;
      else if (stick.y < -0.45) held.back = true; // the bike takes switches
      if (stick.x > 0.3) held.right = true;
      else if (stick.x < -0.3) held.left = true;
    }
    fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    wish.copy(fwd).multiplyScalar(f).addScaledVector(right, s);
    const riding = !!avatar?.busy; // on the bike (or getting on/off): W/S/A/D drive the bike instead
    const moving = !riding && wish.lengthSq() > 0;
    if (moving) wishDir.copy(wish).normalize();
    else wishDir.set(0, 0, 0);
    let sprint =
      moving && !aiming && held.sprint && mv.charge === 0 && mv.mode !== "wall";
    if (moving)
      wish
        .normalize()
        .multiplyScalar(
          aiming
            ? 2.6
            : mv.charge > 0
              ? 1.4
              : sprint
                ? fun?.on
                  ? (cfg.funSprint ?? cfg.sprintSpeed ?? 7.5)
                  : (cfg.sprintSpeed ?? 7.5)
                : fun?.on
                  ? (cfg.funWalk ?? cfg.walkSpeed ?? 2.4)
                  : (cfg.walkSpeed ?? 2.4),
        ); // a quick walk; Shift runs; with Fun mode on, Shift is a superhuman dash
    if (moving && gait < 1 && !sprint) wish.multiplyScalar(gait);
    mv.t += dt;
    mv.contactT += dt;
    mv.webCD -= dt;
    mv.wallCD -= dt;
    mv.ledgeCD -= dt;
    mv.land = Math.max(0, mv.land - dt * 2.5);
    if (mv.flip > 0)
      mv.flip = mv.flip >= 1 ? 0 : Math.min(1, mv.flip + dt / 0.5);
    if (riding) {
      // the bike moves pos; collide it along the way, so it can't tunnel either
      vel.set(0, 0, 0);
      p0.copy(pos);
      sprint = avatar.ride(dt, held).sprint;
      prePos.copy(pos);
      sweep(p0);
      if (world.water?.(pos.x, pos.z)?.deep) pos.copy(p0); // no riding into a pool: its edge stops the bike like a wall
      air = false;
      vy = 0;
      hook = null;
      fling = false;
      setMode("ground");
      mv.charge = 0;
    } else {
      stepFoot(dt, moving);
      prePos.copy(pos);
      avatar?.pushOut(pos);
    }
    taps.clear();
    const B = cfg.bounds ?? 140,
      rr = Math.hypot(pos.x, pos.z);
    if (rr > B) {
      pos.x *= B / rr;
      pos.z *= B / rr;
    }

    // free-roam: body turns toward travel; aiming: body locks to camera heading and strafes
    const speed = riding ? avatar.speed : Math.hypot(vel.x, vel.z);
    const prevFacing = facing,
      md = mv.mode;
    if (riding) facing = avatar.yaw;
    else if (md === "hang" || md === "climb" || (md === "wall" && mv.vert))
      facing = dampAngle(facing, Math.atan2(-mv.wallN.x, -mv.wallN.z), 18, dt);
    else if (md === "launch")
      facing = dampAngle(facing, Math.atan2(vel.x, vel.z), 14, dt);
    else if (md === "roll")
      facing = dampAngle(
        facing,
        Math.atan2(mv.rollDir.x, mv.rollDir.z),
        25,
        dt,
      );
    else if (md === "zip" && hook)
      facing = dampAngle(
        facing,
        Math.atan2(hook.x - pos.x, hook.z - pos.z),
        16,
        dt,
      );
    else if (md === "swing")
      facing = dampAngle(
        facing,
        speed > 2 ? Math.atan2(vel.x, vel.z) : Math.atan2(aim.x, aim.z),
        8,
        dt,
      );
    else if (md === "wall" || md === "glide")
      facing = dampAngle(
        facing,
        Math.atan2(vel.x, vel.z),
        md === "wall" ? 20 : 6,
        dt,
      );
    else if (md === "swim") {
      if (speed > 0.25)
        facing = dampAngle(facing, Math.atan2(vel.x, vel.z), 3.5, dt);
    } // a swimmer comes round slowly
    else if (aiming || firstPerson)
      facing = dampAngle(facing, yaw + Math.PI, firstPerson ? 30 : 18, dt); // first person: the body faces where you look
    else if (speed > 0.3)
      facing = dampAngle(facing, Math.atan2(vel.x, vel.z), sprint ? 7 : 11, dt);
    else if (mv.charge > 0 && moving)
      facing = dampAngle(facing, Math.atan2(wishDir.x, wishDir.z), 11, dt);
    const turnRate =
      Math.atan2(Math.sin(facing - prevFacing), Math.cos(facing - prevFacing)) /
      Math.max(dt, 1e-4);
    lean = damp(
      lean,
      Math.max(-0.25, Math.min(0.25, -turnRate * speed * 0.012)),
      8,
      dt,
    );
    walkT += dt * speed * 1.7;
    if (!avatar) {
      player.position.set(
        pos.x,
        pos.y + Math.abs(Math.sin(walkT)) * 0.05 * Math.min(1, speed / 4),
        pos.z,
      );
      player.rotation.set(sprint ? 0.08 : 0, facing, lean, "YXZ");
    }
    world.shadows[world.shadows.length - 1]?.set(pos.x, 0.6, pos.z);
    U.uTime.value = t;
    world.update?.(dt, t, { pos, facing, speed, swept: !!avatar }); // swept: already collided along the way (and climbing passes over walls)
    // after the world's own collision (walls, trunks): the bike follows pos, bounces off hard hits; pose both
    if (avatar) {
      // what the body should be doing (player.js poses it)
      const fx = fxState;
      fx.mode = mv.mode;
      fx.t = mv.t;
      fx.charge = mv.charge;
      fx.flip = mv.flip;
      fx.flipKind = mv.flipKind ?? 0;
      fx.flipSide = mv.flipSide ?? 1;
      fx.super = mv.super;
      fx.land = mv.land;
      fx.vert = mv.vert;
      fx.hook = hook;
      fx.hand = mv.hand;
      fx.ledgeY = mv.ledgeY;
      fx.climb = mv.climb;
      fx.shimmy = mv.shimmy;
      fx.launch =
        mv.mode === "launch" ? Math.min(1, mv.t / (mv.launchT || 1)) : 0;
      fx.roll = mv.mode === "roll" ? Math.min(1, mv.t / ROLL_T) : 0;
      fx.wallSide =
        mv.mode === "wall" && !mv.vert
          ? -Math.sign(
              mv.wallN.x * Math.cos(facing) - mv.wallN.z * Math.sin(facing),
            ) || 1
          : 0;
      avatar.update(dt, t, {
        pos,
        prePos,
        vel,
        facing,
        lean,
        speed,
        sprint,
        air: air ? 1 : 0,
        vy,
        fx,
        look: yaw + Math.PI,
        lookPitch: pitch,
      });
    }
    const rideK = avatar ? avatar.rideAmount : 0,
      rideV = avatar?.riding ? avatar.speed / 9 : 0;
    if (riding) sprint = false; // the riding camera has its own speed response

    // camera rig: the original smooth follow. The pivot tracks the character with plain exponential damping (tight
    // horizontally, softer vertically for stairs and jumps) and the camera looks straight down its own line. No
    // springs fed by a per-frame velocity estimate, no pan/tilt composition, no bob: those read as camera shake
    // whenever frame times were uneven. A teleport or respawn is a clean cut.
    const cut =
      cam.cut ||
      pos.distanceTo(cam.last) >
        Math.max(4, (speed + Math.abs(vy)) * dt * 4 + 1);
    cam.last.copy(pos);
    const ty = pos.y + 1.55 - 0.2 * rideK; // lower while riding
    if (cut) pivot.set(pos.x, ty, pos.z);
    else if (dt > 0) {
      // exact for a target that moved steadily through the frame: the lag is speed / rate whatever the frame time, so uneven frames do not shake it
      const fol = (x, t0, t1, k) => {
        const lag = (t1 - t0) / (k * dt);
        return t1 - lag + (x - t0 + lag) * Math.exp(-k * dt);
      };
      pivot.x = fol(pivot.x, cam.tprev.x, pos.x, 20);
      pivot.z = fol(pivot.z, cam.tprev.z, pos.z, 20);
      pivot.y = fol(pivot.y, cam.tprev.y, ty, 7);
    }
    cam.tprev.set(pos.x, ty, pos.z);
    if (avatar) avatar.chest(U.uFocus.value);
    else U.uFocus.value.set(pos.x, pos.y + 1.2, pos.z);
    shoulder = damp(
      shoulder,
      side * (aiming ? 0.75 : 0.55) * Math.min(1, R.dist / 6 + 0.4),
      8,
      dt,
    );
    origin.copy(pivot).addScaledVector(right, shoulder);

    back.set(
      Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      Math.cos(yaw) * Math.cos(pitch),
    );
    // speed: dolly out a little as you go faster (sprint, the Fun-mode dash), eased
    const speedK = riding
      ? 0
      : smooth01(Math.min(1, Math.max(0, (speed - 4) / 16)));
    cam.speedK = damp(cam.speedK, speedK, 3, dt);
    cam.zoom = cut ? zoom : damp(cam.zoom, zoom, 10, dt); // the wheel eases
    // looking up pulls the camera in toward the character (Skyrim-style), aiming tightens
    let want =
      R.dist *
      cam.zoom *
      (aiming ? 0.62 : 1) *
      (1 + cam.speedK * 0.18) *
      (1 + rideK * (0.2 + 0.12 * rideV)) *
      (pitch < 0 ? 1 + pitch * 0.55 : 1);
    ray.set(origin, back);
    ray.far = want + 0.3;
    const hitD = world.cameraRay
      ? world.cameraRay(ray)
      : (ray.intersectObjects(world.solids, true)[0]?.distance ?? Infinity);
    if (hitD < Infinity) want = Math.max(0.6, hitD - 0.35);
    camDist = cut
      ? want
      : want < camDist
        ? damp(camDist, want, 30, dt)
        : damp(camDist, want, 4, dt); // snap in, ease out
    camera.position.copy(origin).addScaledVector(back, camDist);
    camera.position.y = Math.max(
      heightAt(camera.position.x, camera.position.z) + 0.4,
      camera.position.y,
    );
    camera.lookAt(origin.x - back.x, origin.y - back.y, origin.z - back.z);
    cam.cut = false;
    cam.wasCut = cut;

    // the web: shoots out over 0.08 s from the raised hand to the anchor
    rope.visible = !!hook;
    if (hook) {
      ropeShow = Math.min(1, ropeShow + dt / 0.08);
      if (avatar) avatar.hand(hand, mv.hand);
      else hand.set(pos.x, pos.y + 1.9, pos.z);
      rd.subVectors(hook, hand);
      const L = rd.length();
      rope.position.copy(hand);
      rope.quaternion.setFromUnitVectors(_up, rd.divideScalar(L));
      rope.scale.set(1, L * ropeShow, 1);
    }
    ghostFade = Math.max(0, ghostFade - dt / 0.6); // a let-go web hangs there, fading to nothing
    ghost.visible = ghostFade > 0;
    ghost.material.opacity = ghostFade * ghostFade;
    // first person: the eye sits just in front of the head (the body is hidden so it never fills the lens); on the
    // bike the view drifts back to the handlebars' heading while you ride, so steering stays natural
    if (avatar)
      avatar.body.visible =
        (!firstPerson || !!window.triton.freeCam) && !window.triton.hideAvatar; // hideAvatar: the title flyover (ui.js)
    if (firstPerson) {
      if (riding && avatar.speed > 1)
        yaw = dampAngle(yaw, facing - Math.PI, 3, dt);
      if (avatar) avatar.chest(eye).add(back.set(0, 0.47, 0));
      else eye.set(pos.x, pos.y + 1.62, pos.z);
      back.set(
        Math.sin(yaw) * Math.cos(pitch),
        Math.sin(pitch),
        Math.cos(yaw) * Math.cos(pitch),
      );
      camera.position.copy(eye).addScaledVector(back, -0.12);
      camera.lookAt(eye.x - back.x, eye.y - back.y, eye.z - back.z);
    }
    if (window.triton.freeCam) {
      const f = window.triton.freeCam;
      camera.position.set(...f.pos);
      camera.lookAt(...f.at);
    } // debug aerial

    // speed blur (PostShader uSpeed): fades in from 15 m/s, full by 30 (swings, launches, long falls)
    const fast = riding ? avatar.speed : Math.hypot(vel.x, vel.z, vy);
    speedBlur = damp(
      speedBlur,
      Math.min(1, Math.max(0, (fast - 15) / 15)) ** 1.5,
      5,
      dt,
    );
    post.uniforms.uSpeed.value = speedBlur < 0.003 ? 0 : speedBlur;
    const flySpeed =
      hook ||
      fling ||
      mv.mode === "launch" ||
      mv.mode === "glide" ||
      mv.mode === "wall"
        ? Math.min(1, Math.max(0, (Math.hypot(vel.x, vel.z, vy) - 8) / 22))
        : 0; // swinging fast: wider lens
    const rf = rigFov(R);
    cam.f = fov;
    smoothDamp(
      cam,
      "f",
      "fv",
      flySpeed * 14 +
        (firstPerson
          ? 72 + (sprint ? 6 : 0) + 8 * rideV
          : rf * (aiming ? 0.8 : 1) +
            rf * cam.speedK * (0.04 + 0.08 * Math.min(fun.camMotion, 1)) +
            rf * rideK * (0.02 + 0.13 * rideV)),
      0.3,
      dt,
    );
    fov = cam.f;
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    // the lens, for whoever draws depth of field or motion blur
    lens.focus = camera.position.distanceTo(U.uFocus.value);
    lens.fov = fov;
    lens.cut = cam.wasCut || !!window.triton.freeCam;
    lens.motion = fun.camMotion;
    if (lens.cut || dt <= 0) lens.vel.set(0, 0, 0);
    else lens.vel.subVectors(camera.position, cam.prev).divideScalar(dt);
    lens.speed = lens.vel.length();
    cam.prev.copy(camera.position);
    reticle?.classList.toggle("on", aiming || firstPerson);
    if (fun) {
      // web aim zone: shown while web swing is on; the marker shows where a web goes (or is)
      const show = fun.has("web") && !riding && !window.triton.freeCam;
      if (show && !hook && (frames % 4 === 0 || bench)) {
        const c = pickAnchor();
        aimPrev = c ? { x: c.x, y: c.y, z: c.z, zip: c.zip } : null;
      }
      const tgt = hook
        ? { x: hook.x, y: hook.y, z: hook.z, zip: mv.mode === "zip" }
        : show
          ? aimPrev
          : null;
      let px = null;
      if (tgt) {
        _proj.set(tgt.x, tgt.y, tgt.z).project(camera);
        if (_proj.z < 1)
          px = {
            x: ((_proj.x + 1) / 2) * innerWidth,
            y: ((1 - _proj.y) / 2) * innerHeight,
            zip: tgt.zip,
          };
      }
      fun.aimHUD(show, px, !hook && mv.webCD > 0);
    }

    for (const b of world.billboards)
      b.rotation.y = Math.atan2(
        camera.position.x - b.position.x,
        camera.position.z - b.position.z,
      );
    post.uniforms.uTime.value = t;
    sky.position.copy(camera.position); // the dome travels with the eye, so big worlds never leave it
    for (const fn of frameHooks) fn(dt, t);
    world.beforeRender?.(camera, pos); // cull nearby detail for this camera position
    if (
      sun &&
      U.uShadowOn.value > 0.01 &&
      (frames % Q.shadowEvery === 0 || bench)
    )
      renderShadows(pos); // no depth pass at night (strength 0)
    bloom.enabled = Q.post && bloom.strength > 0.001; // skip passes that would draw nothing
    diffusion.enabled = Q.post && diffusion.uniforms.uAmount.value > 0.001;
    composer.render();
  };
  let lastDraw = 0;
  const paced = (now) => {
    // skip display frames to hold the cap; keeps the phase so 144 Hz still averages 60
    const iv = capMs(now),
      el = now - lastDraw;
    if (iv && el < iv - 1.5) return;
    lastDraw = iv && el < iv * 2 ? lastDraw + iv : now; // on schedule: stay on the grid; fell behind: restart from now
    frame();
  };
  setQuality(lostBefore ? "auto" : store.get("triton.q") || "auto");
  {
    const t0 = performance.now();
    // Compile for where things are really drawn. The scene goes to a render target (linear output), not the canvas: compiled for the
    // canvas, every program was the wrong variant, so the first frame built the visible ones again, synchronously, and each kind first
    // seen later (a bike rack's coloured instances, at the Oval) stalled a frame for about a second. The sun's depth pass draws with
    // one material in a few shapes (plain, instanced, instanced with colours, skinned): one stand-in object of each kind.
    if (sun) {
      const kinds = new Set(),
        stand = new THREE.Scene();
      scene.traverse((o) => {
        if (!o.isMesh || !o.geometry) return;
        const k =
          (o.isInstancedMesh ? 1 : 0) |
          (o.instanceColor ? 2 : 0) |
          (o.isSkinnedMesh ? 4 : 0) |
          (o.geometry.morphAttributes?.position ? 8 : 0);
        if (kinds.has(k)) return;
        kinds.add(k);
        const p = Object.create(o);
        p.material = sun.depthMat;
        p.children = [];
        stand.children.push(p);
      });
      renderer.setRenderTarget(sun.rt);
      renderer.compile(stand, sun.cam, scene);
    }
    renderer.setRenderTarget(composer.rt ?? composer.renderTarget1 ?? null);
    const compiled = renderer.compileAsync(scene, camera);
    renderer.setRenderTarget(null);
    compiled.then(() => {
      performance.measure("load:compileAsync", {
        start: t0,
        end: performance.now(),
      });
      renderer.setAnimationLoop(paced);
    });
  }
  // Debug: render frames on demand (works even when the tab isn't painting) and post a PNG to the dev server.
  window.triton.snap = async (name = "snap", frames = 6) => {
    for (let i = 0; i < frames; i++) frame(0, true);
    const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
    await fetch(`/__snap/${name}.png`, { method: "POST", body: blob });
    return `.snaps/${name}.png`;
  };
  window.triton.step = (frames = 1) => {
    for (let i = 0; i < frames; i++) frame(0, true);
  }; // debug: advance 1/30 s frames, no PNG
  // a lost drawing context (a phone short of memory, a GPU reset): stop and say so; the reload starts on a lighter quality
  guardContext(canvas, { lost: () => renderer.setAnimationLoop(null) });
  // Debug: GPU-synced frame cost (readPixels blocks until the frame is done), plus draw calls/triangles
  // summed over every pass (shadow, scene, post). Works whether or not the tab is painting.
  window.triton.renderer = renderer;
  window.triton.composer = composer;
  window.triton.passes = { bloom, diffusion, post };
  window.triton.bench = (n = 40) => {
    const gl = renderer.getContext(),
      px = new Uint8Array(4),
      ms = [];
    renderer.info.autoReset = false;
    for (let i = 0; i < n + 5; i++) {
      renderer.info.reset();
      const t0 = performance.now();
      frame(0, true);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      if (i >= 5) ms.push(performance.now() - t0);
    }
    const { calls, triangles } = renderer.info.render;
    renderer.info.autoReset = true;
    ms.sort((a, b) => a - b);
    return {
      ms: +ms[n >> 1].toFixed(2),
      p90: +ms[Math.floor(n * 0.9)].toFixed(2),
      fps: Math.round(1000 / ms[n >> 1]),
      calls,
      mtris: +(triangles / 1e6).toFixed(2),
      px: [renderer.domElement.width, renderer.domElement.height],
      scene: composer.rt ? [composer.rt.width, composer.rt.height] : null,
    };
  };
}
