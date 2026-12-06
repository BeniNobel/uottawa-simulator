// Painted sky + time of day for Triton (Genshin / BotW feel).
//
// Sky: one dome shader. The clear-sky gradient (deep zenith -> mid -> luminous horizon, darker opposite the sun) is
// airColor() in kit.js FOG, shared with the fog; on top come the sunset/sunrise band, a three-lobe sun halo, an HDR
// sun disc, a phase-lit moon, rotating stars, a low city horizon, and the clouds: a volumetric cumulus deck
// painted into a panorama (sky-clouds.js) and coloured here from the palette, one bilinear read per pixel.
//
// The fog's in-scatter colour, `fogColor(dir)`, is that same sky function looking along the ground, and it is what the
// dome shows at and below the horizon, so distant terrain melts into the sky whichever way you look.
//
// Time of day: a 0-24 h clock at uOttawa's latitude. The sun follows the real solar arc; the palette is keyframed
// (night, blue hour, dawn, sunrise, morning, noon, golden afternoon, golden hour, sunset, dusk) and drives the
// light direction and tint, shade colour, sky, clouds, fog colour and density, shadow strength, a night grade and
// uNight (0 day .. 1 night) for lit windows, lanterns and stars.
import * as THREE from "three";
import { CLOUD_PANO, createCloudBaker } from "./sky-clouds.js";

const D2R = Math.PI / 180;
const LAT = 45.42 * D2R; // Ottawa
const DEC = 23.44 * D2R; // 21 June (summer solstice)
const SOLAR_NOON = 13.07; // model-day solar noon in Ottawa
const MOON_LAG = 165 * D2R,
  MOON_DEC = -14 * D2R; // a waxing gibbous moon, up from early evening to dawn

// Direction to a body (unit vector, +x east, +y up, +z south) from its hour angle and declination.
function horizontal(H, dec, out = new THREE.Vector3()) {
  const sa =
    Math.sin(LAT) * Math.sin(dec) + Math.cos(LAT) * Math.cos(dec) * Math.cos(H);
  const east = -Math.cos(dec) * Math.sin(H);
  const north =
    Math.sin(dec) * Math.cos(LAT) - Math.cos(dec) * Math.sin(LAT) * Math.cos(H);
  return out.set(east, sa, -north).normalize();
}
export const sunDir = (hour, out) =>
  horizontal((hour - SOLAR_NOON) * 15 * D2R, DEC, out);
export const moonDir = (hour, out) =>
  horizontal((hour - SOLAR_NOON) * 15 * D2R - MOON_LAG, MOON_DEC, out);

// ---------------------------------------------------------------- tweaks
// Live art-direction sliders applied after the keyframes, so they hold at every hour. Neutral defaults; the
// current set persists in localStorage (triton.sky2), and "Copy" puts the non-default values on the clipboard.
// [key, label, min, max, step, default]
export const TWEAK_ROWS = [
  ["skyBright", "Sky bright", 0.5, 1.5, 0.01, 1],
  ["skySat", "Sky sat", 0, 2, 0.01, 1],
  ["skyHue", "Sky hue", -40, 40, 1, 0],
  ["horizon", "Horizon", 0.6, 1.4, 0.01, 1],
  ["band", "Sunset band", 0, 2, 0.01, 1],
  ["glow", "Sun glow", 0, 2, 0.01, 1],
  ["halo", "Sun halo", 0, 2, 0.01, 1],
  ["sunWarm", "Sun warmth", -1, 1, 0.01, 0],
  ["sunBright", "Sun bright", 0.6, 1.4, 0.01, 1],
  ["shade", "Shade", 0.5, 1.5, 0.01, 1],
  ["deep", "Shade depth", 0.4, 2.5, 0.01, 1],
  ["burn", "Sun burn", 0, 2, 0.01, 1],
  ["clouds", "Clouds", -0.5, 0.5, 0.01, 0],
  ["cloudBright", "Cloud bright", 0.6, 1.4, 0.01, 1],
  ["haze", "Haze", 0, 3, 0.01, 1],
  ["stars", "Stars", 0, 2, 0.01, 1],
];
export const TWEAK = Object.fromEntries(TWEAK_ROWS.map((r) => [r[0], r[5]]));
const loadTweak = () => {
  if (!["localhost", "127.0.0.1", "[::1]"].includes(location.hostname))
    return {};
  try {
    // the tuner is local-only (labs/dev.js)
    return JSON.parse(localStorage.getItem("triton.sky2")) ?? {};
  } catch {
    return {};
  }
};
const saveTweak = (tw) => {
  try {
    localStorage.setItem("triton.sky2", JSON.stringify(tw));
  } catch {}
};
const WARM = new THREE.Color("#ffa860"),
  COOL = new THREE.Color("#b8d0ff"),
  hsl = {};
const sat = (c, s) => {
  const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return c.setRGB(
    Math.max(0, l + (c.r - l) * s),
    Math.max(0, l + (c.g - l) * s),
    Math.max(0, l + (c.b - l) * s),
  );
};
function tweakPalette(P, t) {
  for (const k of ["skyTop", "skyMid"]) {
    P[k].multiplyScalar(t.skyBright);
    if (t.skyHue) P[k].offsetHSL(t.skyHue / 360, 0, 0);
  }
  for (const k of ["skyTop", "skyMid", "horizon", "band"]) sat(P[k], t.skySat);
  P.horizon.multiplyScalar(t.horizon);
  P.bandAmt *= t.band;
  P.glow.multiplyScalar(t.glow);
  P.halo *= t.halo;
  if (t.sunWarm)
    P.sun.lerp(t.sunWarm > 0 ? WARM : COOL, Math.abs(t.sunWarm) * 0.6);
  P.sun.multiplyScalar(t.sunBright);
  P.shadeAmt = Math.min(1, P.shadeAmt * t.shade);
  if (t.deep !== 1)
    P.deep.setRGB(
      Math.min(1, P.deep.r / t.deep),
      Math.min(1, P.deep.g / t.deep),
      Math.min(1, P.deep.b / t.deep),
    ); // deeper = darker shade
  P.burn *= t.burn;
  P.cover = THREE.MathUtils.clamp(P.cover + t.clouds, 0, 1);
  for (const k of ["cloudLit", "cloudShade", "rim"])
    P[k].multiplyScalar(t.cloudBright);
  P.fog[0] *= t.haze;
  P.fog[1] *= t.haze;
  P.stars *= t.stars;
}

// ---------------------------------------------------------------- keyframes
// Colours are sRGB hex; numbers interpolate linearly, colours in linear space, eased between keys.
// sun: light tint on lit faces; shade/shadeAmt: shade colour (legacy model) and shade strength; fill/bounce: linear
// multipliers for the hue-preserving shade model (cool sky fill in shadow, warm ground bounce on down faces);
// glow: the sun-side horizon glow (fog + sky); band/bandAmt: the sunset band above the horizon;
// fog: [distance density 1/m, height-fog density, height falloff 1/m, max, desaturation] (look-research §2.4: noon
// gives ~15 % haze at 300 m, ~42 % at 1 km); shadow: sun-shadow strength; cshadow: cloud-shadow darkening;
// grade/gradeMul/desat: the night exposure grade on lit surfaces (emissive windows and lanterns bypass it);
// warm: lamps burn a deeper orange; gold: the low sun's glow on buildings (warmer, brighter sunlit walls and roofs, windows catching the sun);
// leaf: how much further saturated colours (foliage, dry grass, tile) sink in low light, 1 = no further; lamps: street
// and flood lights; cover: cloud cover; halo: sun halo strength; bloom: extra bloom; stars.
// deep: what open shade multiplies a surface by in TOON (the sky's fill as the film sees it: 2 to 2.5 stops under the
// sun by day, cool; close to the key at night). fill stays the older, lighter multiplier that foliage normalises
// against. burn: how far sun flecks run past the sunlit colour in HDR (U.uSunBurn).
// Day skies are the reference cerulean (final image: zenith ~#3e87b0, mid ~#4a96bb, hazier and lighter only low
// down); cloud shadow sides are that same blue lightened, never lavender.
const K = (h, o) => ({ h, ...o });
const NIGHT = {
  // Ottawa at night: deep blue sky, dark grounds, warm stone and lamps
  skyTop: "#060c2a",
  skyMid: "#0d1b4e",
  horizon: "#1f2d62",
  band: "#3b3a72",
  bandAmt: 0.45,
  glow: "#000000",
  sun: "#c4d4ff",
  shade: "#3a4a92",
  shadeAmt: 0.55,
  fill: [0.36, 0.44, 0.66],
  deep: [0.65, 0.69, 0.81],
  bounce: [0.05, 0.06, 0.09],
  cloudLit: "#5a70b0",
  cloudShade: "#141e50",
  rim: "#8ea2d8",
  cover: 0.34,
  fog: [0.0021, 0.0012, 1 / 30, 0.96, 0.4],
  shadow: 0.35,
  cshadow: 0,
  grade: 1,
  gradeMul: "#4c5570",
  desat: 0.45,
  leaf: 0.42,
  lamps: 1,
  halo: 0,
  bloom: 0.08,
  stars: 1,
};
const BLUE_DEEP = {
  // blue hour: the sky still holds light, the ground has already gone
  skyTop: "#0e1a50",
  skyMid: "#26348a",
  horizon: "#5c4e8e",
  band: "#94608e",
  bandAmt: 0.4,
  glow: "#1c0e26",
  sun: "#c0c8f4",
  shade: "#3c4a96",
  shadeAmt: 0.55,
  fill: [0.36, 0.42, 0.64],
  deep: [0.65, 0.68, 0.8],
  bounce: [0.08, 0.07, 0.09],
  cloudLit: "#4c5a9c",
  cloudShade: "#1a2258",
  rim: "#a094cc",
  cover: 0.34,
  fog: [0.0016, 0.0012, 1 / 28, 0.94, 0.34],
  shadow: 0,
  cshadow: 0,
  grade: 1,
  gradeMul: "#646886",
  desat: 0.36,
  leaf: 0.45,
  lamps: 1,
  halo: 0.2,
  bloom: 0.06,
  stars: 0.7,
};
const KEYS = [
  K(0, NIGHT),
  K(3.9, NIGHT),
  K(4.65, BLUE_DEEP),
  K(5.3, {
    // morning blue hour: a cool sky, rosy horizon
    skyTop: "#22357e",
    skyMid: "#5a6cb4",
    horizon: "#c0a4c6",
    band: "#e6a2b2",
    bandAmt: 0.5,
    glow: "#3c2030",
    sun: "#d4b4d4",
    shade: "#4a559c",
    shadeAmt: 0.56,
    fill: [0.38, 0.42, 0.62],
    deep: [0.65, 0.68, 0.79],
    bounce: [0.14, 0.11, 0.12],
    cloudLit: "#9c88b4",
    cloudShade: "#3a3f80",
    rim: "#ffc0b8",
    cover: 0.44,
    fog: [0.0012, 0.002, 1 / 22, 0.92, 0.3],
    shadow: 0,
    cshadow: 0,
    grade: 1,
    gradeMul: "#747290",
    desat: 0.3,
    halo: 0.4,
    bloom: 0.02,
    stars: 0.25,
    leaf: 0.5,
    lamps: 1,
  }),
  K(5.9, {
    // sunrise: peach horizon, pink band, first light, the marine layer in the valley
    skyTop: "#365c9e",
    skyMid: "#8fa4cc",
    horizon: "#ffc8a2",
    band: "#ff9e88",
    bandAmt: 0.74,
    glow: "#ff9440",
    sun: "#ffb27c",
    shade: "#5a6ca4",
    shadeAmt: 0.59,
    fill: [0.42, 0.46, 0.64],
    deep: [0.46, 0.5, 0.66],
    bounce: [0.3, 0.22, 0.16],
    cloudLit: "#f9a78f",
    cloudShade: "#948cb0",
    rim: "#f8bfaa",
    cover: 0.44,
    fog: [0.00081, 0.0013, 1 / 20, 0.94, 0.28],
    shadow: 0.35,
    cshadow: 0,
    grade: 0.7,
    gradeMul: "#b4a4b4",
    desat: 0.12,
    halo: 1.02,
    bloom: 0,
    stars: 0,
    leaf: 0.55,
    lamps: 0.4,
    gold: 0.7,
    burn: 0.6,
  }),
  K(6.5, {
    // low morning sun, misty
    skyTop: "#3f74b0",
    skyMid: "#96b6d4",
    horizon: "#ffe2bd",
    band: "#ffc29b",
    bandAmt: 0.46,
    glow: "#ff9d59",
    sun: "#ffcc98",
    shade: "#5c789c",
    shadeAmt: 0.58,
    fill: [0.42, 0.47, 0.63],
    deep: [0.3, 0.34, 0.5],
    bounce: [0.32, 0.23, 0.14],
    cloudLit: "#fadcc4",
    cloudShade: "#a4b4d0",
    rim: "#fae4cc",
    cover: 0.44,
    fog: [0.00037, 0.0005, 1 / 22, 0.92, 0.25],
    shadow: 0.8,
    cshadow: 0,
    grade: 0.15,
    gradeMul: "#e0d4cc",
    desat: 0.05,
    halo: 1.06,
    bloom: 0,
    stars: 0,
    leaf: 0.72,
    lamps: 0,
    gold: 1,
    burn: 1.8,
  }),
  K(9, {
    // crisp morning
    skyTop: "#2c80b8",
    skyMid: "#3c9ccb",
    horizon: "#a2dce6",
    band: "#ffffff",
    bandAmt: 0,
    glow: "#3b3326",
    sun: "#fff6e6",
    shade: "#527a98",
    shadeAmt: 0.56,
    fill: [0.42, 0.5, 0.6],
    deep: [0.17, 0.265, 0.47],
    bounce: [0.3, 0.22, 0.12],
    cloudLit: "#fbf9f2",
    cloudShade: "#b4d2e8",
    rim: "#ffffff",
    cover: 0.4,
    fog: [0.00022, 0.00014, 1 / 30, 0.9, 0.22],
    shadow: 1,
    cshadow: 0,
    grade: 0,
    gradeMul: "#ffffff",
    desat: 0,
    halo: 0.86,
    bloom: 0,
    stars: 0,
    gold: 0.08,
    burn: 1.6,
  }),
  K(13, {
    // noon: deep cerulean, towering white cumulus
    skyTop: "#267ab6",
    skyMid: "#3094c8",
    horizon: "#94d6e4",
    band: "#ffffff",
    bandAmt: 0,
    glow: "#262420",
    sun: "#fffaf0",
    shade: "#4c7696",
    shadeAmt: 0.56,
    fill: [0.4, 0.52, 0.62],
    deep: [0.16, 0.26, 0.5],
    bounce: [0.3, 0.22, 0.12],
    cloudLit: "#fbf9f2",
    cloudShade: "#b0d0e8",
    rim: "#ffffff",
    cover: 0.42,
    fog: [0.0002, 0.00007, 1 / 35, 0.9, 0.22],
    shadow: 1,
    cshadow: 0,
    grade: 0,
    gradeMul: "#ffffff",
    desat: 0,
    halo: 0.75,
    bloom: 0,
    stars: 0,
    burn: 1.6,
  }),
  K(17.5, {
    // golden afternoon
    skyTop: "#2c7cb4",
    skyMid: "#3c98c6",
    horizon: "#aad6dc",
    band: "#ffd6ad",
    bandAmt: 0.14,
    glow: "#3d2a12",
    sun: "#fff0d6",
    shade: "#527698",
    shadeAmt: 0.56,
    fill: [0.4, 0.48, 0.62],
    deep: [0.17, 0.255, 0.48],
    bounce: [0.34, 0.24, 0.12],
    cloudLit: "#fcf5e6",
    cloudShade: "#b4cee4",
    rim: "#fff2d8",
    cover: 0.42,
    fog: [0.0002, 0.00009, 1 / 32, 0.9, 0.18],
    shadow: 1,
    cshadow: 0,
    grade: 0,
    gradeMul: "#ffffff",
    desat: 0,
    halo: 0.91,
    bloom: 0,
    stars: 0,
    gold: 0.3,
    burn: 1.7,
  }),
  K(19.4, {
    // golden hour: orange light, blue-grey shade (sunlit wall ~#c89951 against ~#6b6c77)
    skyTop: "#3a6ea6",
    skyMid: "#82a6c6",
    horizon: "#ffdaa6",
    band: "#ffb27b",
    bandAmt: 0.58,
    glow: "#ff9941",
    sun: "#ffb878",
    shade: "#5c6c9a",
    shadeAmt: 0.66,
    fill: [0.36, 0.42, 0.64],
    deep: [0.31, 0.34, 0.5],
    bounce: [0.42, 0.26, 0.1],
    cloudLit: "#fad4b5",
    cloudShade: "#8f9cc4",
    rim: "#fae4bd",
    cover: 0.44,
    fog: [0.00023, 0.0002, 1 / 30, 0.92, 0.15],
    shadow: 1,
    cshadow: 0,
    grade: 0.2,
    gradeMul: "#e6d4c0",
    desat: 0.03,
    halo: 1.06,
    bloom: 0,
    stars: 0,
    leaf: 0.68,
    lamps: 0,
    gold: 1,
    burn: 2.0,
  }),
  K(19.62, {
    // late golden hour, the same picture a stop darker: final values, so BAKED doesn't apply again
    skyTop: "#3a66a4",
    skyMid: "#8aa0c4",
    horizon: "#ffe1a9",
    band: "#ffab78",
    bandAmt: 0.6266,
    glow: "#ff953e",
    sun: "#ffb776",
    shade: "#5a6a98",
    shadeAmt: 0.6528,
    fill: [0.3623, 0.4155, 0.6377],
    deep: [0.32, 0.35, 0.51],
    bounce: [0.4177, 0.2555, 0.1],
    cloudLit: "#facdae",
    cloudShade: "#8a96be",
    rim: "#fae0ba",
    cover: 0.44,
    fog: [0.000627, 0.000529, 1 / 30, 0.92, 0.15],
    shadow: 0.9207,
    cshadow: 0,
    grade: 0.62,
    gradeMul: "#c6b9ae",
    desat: 0.0357,
    leaf: 0.58,
    lamps: 0.04,
    gold: 0.9773,
    halo: 1.0528,
    bloom: 0,
    stars: 0,
    burn: 1.8,
    final: true,
  }),
  K(20.45, {
    // sunset: orange all the way up, peach into a muted blue, not pink or purple
    skyTop: "#44538e",
    skyMid: "#cf8b78",
    horizon: "#fcb069",
    band: "#f07a47",
    bandAmt: 0.81,
    glow: "#f37a30",
    sun: "#ffa070",
    shade: "#5c5aa4",
    shadeAmt: 0.61,
    fill: [0.3, 0.31, 0.56],
    deep: [0.44, 0.45, 0.62],
    bounce: [0.32, 0.18, 0.09],
    cloudLit: "#f27f6b",
    cloudShade: "#84749c",
    rim: "#f8bea9",
    cover: 0.44,
    fog: [0.00037, 0.00034, 1 / 30, 0.92, 0.15],
    shadow: 0.3,
    cshadow: 0,
    grade: 0.6,
    gradeMul: "#a88a80",
    desat: 0.16,
    halo: 1.03,
    bloom: 0,
    stars: 0,
    leaf: 0.42,
    lamps: 0.1,
    gold: 0.8,
    burn: 0.8,
  }),
  K(21.05, {
    // dusk: afterglow under a deepening blue
    skyTop: "#141f6a",
    skyMid: "#4c3f96",
    horizon: "#d67c6c",
    band: "#c8587a",
    bandAmt: 0.8,
    glow: "#6a2414",
    sun: "#c098b4",
    shade: "#424892",
    shadeAmt: 0.56,
    fill: [0.36, 0.36, 0.58],
    deep: [0.64, 0.64, 0.76],
    bounce: [0.2, 0.14, 0.1],
    cloudLit: "#ec8ea6",
    cloudShade: "#8088c8",
    rim: "#f4a08c",
    cover: 0.55,
    fog: [0.0012, 0.001, 1 / 30, 0.92, 0.28],
    shadow: 0,
    cshadow: 0,
    grade: 1,
    gradeMul: "#7c7690",
    desat: 0.25,
    halo: 0.5,
    bloom: 0.02,
    stars: 0.2,
    leaf: 0.42,
    lamps: 0.9,
  }),
  K(21.7, { ...BLUE_DEEP, warm: 0.4 }),
  K(22.15, {
    // blue hour after dark: complementary colours, a blue sky over warm ground and orange lamps
    skyTop: "#0a1440",
    skyMid: "#1c2971",
    horizon: "#7c5048",
    band: "#b4623c",
    bandAmt: 0.55,
    glow: "#110719",
    sun: "#d8c4b8",
    shade: "#3b4a94",
    shadeAmt: 0.55,
    fill: [0.42, 0.38, 0.46],
    deep: [0.68, 0.66, 0.7],
    bounce: [0.16, 0.1, 0.06],
    cloudLit: "#3e4d88",
    cloudShade: "#141c49",
    rim: "#b07a6a",
    cover: 0.32,
    fog: [0.00185, 0.0012, 1 / 29, 0.95, 0.37],
    shadow: 0.175,
    cshadow: 0,
    grade: 1,
    gradeMul: "#746058",
    desat: 0.3,
    leaf: 0.42,
    lamps: 1,
    warm: 1,
    halo: 0.1,
    bloom: 0.09,
    stars: 0.85,
  }),
  K(22.6, NIGHT),
  K(24, NIGHT),
];
for (const k of KEYS) {
  k.leaf ??= 1;
  k.lamps ??= 0;
  k.gold ??= 0;
  k.warm ??= 0;
  k.burn ??= 0;
}
// The approved warmth and strength of the daytime sun (once set with the sky sliders), still applied on top of the
// keys' sun colour; it fades out as the keys' own night grade takes over. Everything else is written into the keys.
const BAKED = { sunWarm: 0.38, sunBright: 1.07 };
const COLOR_KEYS = [
  "skyTop",
  "skyMid",
  "horizon",
  "band",
  "glow",
  "sun",
  "shade",
  "cloudLit",
  "cloudShade",
  "rim",
  "gradeMul",
];
const LIN = KEYS.map((k) => {
  const o = { ...k };
  for (const c of COLOR_KEYS) o[c] = new THREE.Color(k[c]);
  for (const c of ["fill", "bounce", "deep"])
    o[c] = new THREE.Color().setRGB(...k[c]); // already linear multipliers
  o.fog = k.fog.slice();
  const w = k.final ? 0 : 1 - k.grade,
    t = {};
  delete o.final;
  for (const r of TWEAK_ROWS)
    t[r[0]] = r[5] + ((BAKED[r[0]] ?? r[5]) - r[5]) * w;
  tweakPalette(o, t);
  return o;
});

export function paletteAt(hour, out = {}) {
  hour = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < LIN.length - 2 && LIN[i + 1].h <= hour) i++;
  const a = LIN[i],
    b = LIN[i + 1],
    t0 = (hour - a.h) / Math.max(b.h - a.h, 1e-6),
    t = t0 * t0 * (3 - 2 * t0);
  for (const k in a) {
    if (k === "h") continue;
    if (a[k].isColor) (out[k] ??= new THREE.Color()).copy(a[k]).lerp(b[k], t);
    else if (Array.isArray(a[k]))
      out[k] = a[k].map((v, j) => v + (b[k][j] - v) * t);
    else out[k] = a[k] + (b[k] - a[k]) * t;
  }
  return out;
}

// ---------------------------------------------------------------- noise texture
// 256^2 tileable RGBA: R = billowy Perlin-Worley (cumulus heads), G = value fbm (erosion detail),
// B = fine Worley (cauliflower edges), A = smooth low fbm (coverage / cirrus / horizon bank).
function noiseTexture(N = 256) {
  let s = 1337;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const lattice = (P) => Float32Array.from({ length: P * P }, rnd);
  const vnoise = (L, P, x, y) => {
    // x, y in [0, P)
    const xi = Math.floor(x),
      yi = Math.floor(y),
      fx = x - xi,
      fy = y - yi;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10),
      v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const g = (i, j) => L[(((j % P) + P) % P) * P + (((i % P) + P) % P)];
    const a = g(xi, yi),
      b = g(xi + 1, yi),
      c = g(xi, yi + 1),
      d = g(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fbm = (Ls, P0, x, y, oct, gain = 0.5) => {
    let f = 0,
      amp = 0.5,
      w = 0;
    for (let o = 0; o < oct; o++) {
      const P = P0 << o;
      f += amp * vnoise(Ls[o], P, x * P, y * P);
      w += amp;
      amp *= gain;
    }
    return f / w;
  };
  const cellPts = (P) => Float32Array.from({ length: P * P * 2 }, rnd);
  const worley = (pts, P, x, y) => {
    // x, y in [0,1): distance to the nearest feature point (wrapping), ~0..1
    const gx = x * P,
      gy = y * P,
      ix = Math.floor(gx),
      iy = Math.floor(gy);
    let d = 9;
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const cx = ix + i,
          cy = iy + j,
          k = (((cy % P) + P) % P) * P + (((cx % P) + P) % P);
        const dx = cx + pts[2 * k] - gx,
          dy = cy + pts[2 * k + 1] - gy;
        d = Math.min(d, dx * dx + dy * dy);
      }
    return Math.sqrt(d);
  };
  const L4 = [4, 8, 16, 32, 64].map(lattice),
    L8 = [8, 16, 32, 64, 128].map(lattice),
    L3 = [3, 6, 12, 24].map(lattice);
  const W5 = cellPts(5),
    W10 = cellPts(10),
    W14 = cellPts(14),
    W28 = cellPts(28);
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u = x / N,
        v = y / N,
        k = (y * N + x) * 4;
      const pf = fbm(L4, 4, u, v, 4);
      const w =
        1 -
        Math.min(1, worley(W5, 5, u, v) * 1.25) * 0.65 -
        Math.min(1, worley(W10, 10, u, v) * 1.3) * 0.35;
      const pw = Math.min(1, Math.max(0, w * 0.62 + pf * 0.55 - 0.08));
      const g = fbm(L8, 8, u, v, 5);
      const b =
        1 -
        Math.min(1, worley(W14, 14, u, v) * 1.2) * 0.6 -
        Math.min(1, worley(W28, 28, u, v) * 1.3) * 0.4;
      const a = fbm(L3, 3, u, v, 4);
      data[k] = pw * 255;
      data[k + 1] = g * 255;
      data[k + 2] = Math.max(0, b) * 255;
      data[k + 3] = a * 255;
    }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------- sky dome
// FOG (kit.js) supplies airColor() and fogColor(): the clear-sky gradient is one function, and the fog's in-scatter
// colour is that function looking along the ground, so terrain melts into the sky whichever way you look.
export function createSky(U, FOG, tier) {
  // tier: () => 0 | 1 | 2, the quality preset (panorama size)
  const noise = { value: (U.uCloudTex.value = noiseTexture()) }; // shared with the cloud shadows (kit SHADOW)
  const clouds = createCloudBaker(noise, tier);
  const uniforms = {
    ...U,
    ...clouds.uniforms,
    uNoise: noise,
    uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
    uKeyDir: { value: new THREE.Vector3(0, 1, 0) },
    uBandCol: { value: new THREE.Color() },
    uBandAmt: { value: 0 },
    uCloudLit: { value: new THREE.Color() },
    uCloudShade: { value: new THREE.Color() },
    uRimCol: { value: new THREE.Color() },
    uHalo: { value: 1 },
    uStars: { value: 0 },
    uSunCol: { value: new THREE.Color() },
    uStarRot: { value: new THREE.Matrix3() },
    uSunVis: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms,
    vertexShader: /* glsl */ `varying vec3 vWorld;
      void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp; gl_Position.z = gl_Position.w * 0.9999995; }`, // on the far plane
    fragmentShader: /* glsl */ `${FOG}
    uniform vec3 uShadeColor, uSunTint, uMoonDir, uKeyDir, uBandCol, uCloudLit, uCloudShade, uRimCol, uSunCol;
    uniform float uBandAmt, uHalo, uStars, uNight, uTime, uSunVis;
    uniform sampler2D uNoise; uniform mat3 uStarRot;
    varying vec3 vWorld;
    ${CLOUD_PANO}
    float hash13(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
    void main(){
      vec3 v = normalize(vWorld - cameraPosition);
      float h = v.y, hp = max(h, 0.0);
      float cs = dot(v, uSunDir), cm = dot(v, uMoonDir), m = max(cs, 0.0);
      vec2 vh = normalize(v.xz + 1e-5), sh = normalize(uSunDir.xz + 1e-5);
      float side = clamp(dot(vh, sh) * 0.5 + 0.5, 0.0, 1.0);                      // 1 toward the sun's azimuth, 0 opposite
      float hz = 1.0 - hp; hz *= hz; hz *= hz * (1.0 - hp);                       // the thick air near the horizon

      // clear sky: deep zenith -> mid -> luminous horizon, darker opposite the sun (airColor, shared with the fog)
      vec3 c = airColor(v, hp);
      // sunset / sunrise band: a soft stripe above the horizon, strongest under the sun, faint opposite
      float bq = (hp - 0.1) / 0.1, band = exp(-bq * bq) * mix(0.3, 1.0, pow(side, 1.5));
      c = mix(c, uBandCol, uBandAmt * band);

      // stars (rotating about the celestial pole) and a faint milky way
      if (uStars > 0.001 && h > 0.0) {
        vec3 sv = uStarRot * v, sp = sv * 150.0, cell = floor(sp);
        float r = hash13(cell);
        float st = 0.0;
        if (r > 0.93) {
          vec3 o = vec3(hash13(cell + 7.1), hash13(cell + 3.7), hash13(cell + 1.3)) * 0.6 + 0.2;
          float d = length(fract(sp) - o), mag = (r - 0.93) / 0.07;
          float tw = 0.75 + 0.25 * sin(uTime * (1.5 + 3.0 * r) + r * 80.0);
          st = (1.0 - smoothstep(0.0, 0.08 + 0.1 * mag, d)) * (0.35 + 1.4 * mag * mag) * tw;
        }
        float mw = textureLod(uNoise, sv.xz * 0.6 + 0.3, 1.0).g * textureLod(uNoise, sv.xy * 1.7, 1.0).a;
        float gq = dot(sv, normalize(vec3(0.3, 0.2, 0.93))) / 0.18, galaxy = exp(-gq * gq) * smoothstep(0.35, 0.8, mw);
        float vis = uStars * smoothstep(0.0, 0.25, h);
        c += (vec3(0.85, 0.9, 1.0) * st * (1.0 + st) + vec3(0.1, 0.12, 0.2) * galaxy) * vis;
      }

      // moon: a sphere lit by the real sun direction (so the phase is right), with painted maria and a soft halo
      float mr = 0.032;
      vec3 mR = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)) + 1e-5), mU = cross(mR, uMoonDir);
      vec2 mp = vec2(dot(v, mR), dot(v, mU)) / mr;
      float md = length(mp), mVis = smoothstep(-0.02, 0.04, uMoonDir.y) * step(0.0, cm);
      float mAA = fwidth(md) * 1.5;
      if (md < 1.0 + mAA && mVis > 0.0) {
        vec3 n = mR * mp.x + mU * mp.y - uMoonDir * sqrt(max(1.0 - md * md, 0.0));
        float lit = smoothstep(-0.04, 0.12, dot(n, uSunDir));
        float maria = smoothstep(0.5, 0.62, textureLod(uNoise, mp * 0.22 + 0.4, 0.0).a);
        vec3 moon = mix(vec3(1.0, 0.98, 0.9), vec3(0.78, 0.8, 0.86), maria * 0.8) * mix(1.6, 0.55, 1.0 - uNight);
        vec3 dark = c + vec3(0.012, 0.016, 0.03) * uNight;
        float a = (1.0 - smoothstep(1.0 - mAA, 1.0 + mAA, md)) * mVis * smoothstep(0.1, 0.6, uNight); // not by day: its unlit side reads as a grey disc
        c = mix(c, mix(dark, moon, lit), a);
      }
      c += vec3(0.5, 0.58, 0.85) * (pow(max(cm, 0.0), 900.0) * 0.35 + pow(max(cm, 0.0), 60.0) * 0.06) * uNight * mVis;

      // the clouds: one bilinear lookup into the painted panorama (sky-clouds.js), coloured here from the palette
      vec4 cl = h > -0.01 && h < CLOUD_TOP ? cloudPano(v) : vec4(0.0);
      float A0 = max(cl.a, 1e-3), A = smoothstep(0.3, 0.56, cl.a), clear = (1.0 - A) * (1.0 - A); // the panorama's soft edge, cut crisp

      // sun: an HDR disc the bloom spreads, hidden behind cloud
      float sAA = fwidth(cs) * 1.5, cr = 0.99982;                       // cos(1.1 deg)
      c = mix(c, uSunCol * 10.0, smoothstep(cr - sAA, cr + sAA, cs) * uSunVis * clear);

      if (A > 0.003) {
        float lr = clamp(cl.r / A0, 0.0, 1.0), hr = clamp(cl.g / A0, 0.0, 1.0), near = clamp(cl.b / A0, 0.0, 1.0);
        float b3 = smoothstep(0.12, 0.8, lr) * 3.0; lr = (floor(b3) + smoothstep(0.38, 0.62, fract(b3))) / 3.0; // three painted tones: shade, half-tone, light
        float ck = max(dot(v, uKeyDir), 0.0), fwd = ck * ck; fwd *= fwd;
        vec3 lit = mix(uCloudLit, uRimCol, fwd) * (1.0 + 0.5 * fwd);            // white tops, into HDR toward the sun
        vec3 body = mix(uCloudShade, lit, lr);                                  // bases and shaded sides: the sky's own blue, paled
        body = mix(body, lit * 1.05, (1.0 - smoothstep(0.5, 0.86, cl.a)) * smoothstep(0.12, 0.45, hr)); // a thin bright rim round the top
        body += uRimCol * pow(ck, 24.0) * clear * 1.6;                          // silver lining where thin cloud crosses the sun
        c = mix(c, mix(airColor(v, 0.03), body, near), A);                      // the far bank sinks into the horizon haze
      }

      // halo: a tight core, a ring and a broad bloom, strongest in the thick air; cloud dims it
      c += uSunCol * (pow(m, 7.0) * 0.16 + pow(m, 40.0) * 0.24 + pow(m, 600.0) * 1.3) * (0.55 + 0.9 * hz) * uHalo * uSunVis * (1.0 - 0.6 * A);

      // aerial perspective: at and below the horizon line the sky is the fog colour
      vec3 fc = fogColor(v);
      c = mix(fc, c, smoothstep(-0.004, 0.03, h));
      // Ottawa's downtown horizon stays low and flat behind the campus.
      float horizonAA = fwidth(h) * 1.2;
      if (h < 0.006) c = mix(c, mix(fc, uAirMid, 0.05), 1.0 - smoothstep(-horizonAA, horizonAA, h));
      gl_FragColor = vec4(c, 0.0); // alpha 0 marks sky for the god rays (kit.js GodRayPass); the world writes 1
    }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1200, 48, 24), mat);
  // Drawn after the opaque scene at the far plane, so early-z skips every pixel the world already covers:
  // only visible sky is shaded (at the spawn view ~5% of the screen).
  mesh.renderOrder = 1000;
  mesh.frustumCulled = false;
  mesh.userData.isSky = true;
  return { mesh, uniforms, clouds };
}

// ---------------------------------------------------------------- night lights
// One small map instead of hundreds of real lights: R intensity, G ground height, B how high the light reaches (FOG's
// lampLight). lights: [x, y, z, radius m, reach m, intensity 0..1], lamps and floodlit facades alike.
export function bakeNightLights(U, lights) {
  if (!lights.length) return;
  const N = 1024,
    ys = lights.map((l) => l[1]),
    y0 = Math.min(...ys),
    yr = Math.max(Math.max(...ys) - y0, 1);
  let x0 = 1e9,
    x1 = -1e9,
    z0 = 1e9,
    z1 = -1e9;
  for (const [x, , z, r] of lights) {
    x0 = Math.min(x0, x - r);
    x1 = Math.max(x1, x + r);
    z0 = Math.min(z0, z - r);
    z1 = Math.max(z1, z + r);
  }
  const ext = Math.max(x1 - x0, z1 - z0, 1) * 1.01,
    data = new Uint8Array(N * N * 4),
    best = new Float32Array(N * N);
  for (const [x, y, z, r, reach, amt] of lights) {
    const cx = ((x - x0) / ext) * N,
      cz = ((z - z0) / ext) * N,
      rt = (r / ext) * N;
    for (
      let j = Math.max(0, Math.floor(cz - rt));
      j <= Math.min(N - 1, Math.ceil(cz + rt));
      j++
    )
      for (
        let i = Math.max(0, Math.floor(cx - rt));
        i <= Math.min(N - 1, Math.ceil(cx + rt));
        i++
      ) {
        const q = 1 - ((i + 0.5 - cx) ** 2 + (j + 0.5 - cz) ** 2) / (rt * rt);
        if (q <= 0) continue;
        const v = q * q * amt,
          k = j * N + i;
        data[k * 4] = Math.min(255, data[k * 4] + v * 255);
        if (v > best[k]) {
          best[k] = v;
          data[k * 4 + 1] = ((y - y0) / yr) * 255;
          data[k * 4 + 2] = Math.min(255, (reach / 96) * 255);
        }
      }
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  U.uLampTex.value = t;
  U.uLampRect.value.set(x0, z0, 1 / ext, 1 / ext);
  U.uLampY.value.set(y0, yr);
}

// ---------------------------------------------------------------- weather
// Real weather (live.js) laid over the keyframes, so it holds at every hour. w: cloud 0..1 (sky fraction covered),
// fog 0..1 (ground fog / marine layer), rain 0..1 (drizzle .. downpour). w.on = 0 leaves the art-directed sky untouched.
const GREY = new THREE.Color(),
  GREY2 = new THREE.Color(),
  TMP = new THREE.Color();
function weatherPalette(P, w) {
  const on = w.on;
  if (!on) return;
  const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const grey = (c, k) => c.lerp(GREY.setScalar(lum(c)), k);
  // cover: 0 % -> a few wisps, 100 % -> a closed deck. The keyframes' own (~0.42) is a fair-weather day.
  P.cover += (0.06 + 0.9 * Math.pow(w.cloud, 0.85) - P.cover) * on;
  const o =
    on *
    Math.max(
      THREE.MathUtils.smoothstep(w.cloud, 0.55, 0.98),
      w.rain,
      w.fog * 0.8,
    ); // how overcast the light is
  const wet = on * Math.max(w.rain, w.fog);
  for (const k of ["skyTop", "skyMid", "horizon"]) grey(P[k], 0.75 * o);
  P.skyTop.lerp(P.skyMid, 0.5 * o);
  P.horizon.multiplyScalar(1 - 0.12 * wet);
  // the cloud panorama stops at 43 deg, the sky above it: under a deck its colours sink into the grey sky, one ceiling
  const sky = GREY2.copy(P.skyMid);
  P.cloudLit.lerp(TMP.copy(sky).multiplyScalar(1.12), 0.8 * o);
  P.cloudShade.lerp(TMP.copy(sky).multiplyScalar(0.78), 0.7 * o);
  P.rim.lerp(P.cloudLit, 0.85 * o);
  grey(P.sun, 0.55 * o).multiplyScalar(1 - 0.38 * o); // the sun through cloud: dimmer and whiter
  grey(P.band, 0.6 * o);
  P.bandAmt *= 1 - 0.75 * o;
  P.glow.multiplyScalar(1 - 0.85 * o);
  P.halo *= 1 - 0.9 * o;
  P.gold *= 1 - 0.85 * o;
  P.burn *= 1 - 0.9 * o;
  P.shadow *= 1 - 0.8 * o; // flat light under a deck
  P.cshadow = Math.max(
    P.cshadow,
    0.35 * on * THREE.MathUtils.smoothstep(w.cloud, 0.2, 0.5) * (1 - o),
  ); // broken cloud: shadows sweep the lawns
  P.deep.lerp(P.fill, 0.45 * o); // shade close to the light: soft, low contrast
  P.fog[0] += on * (0.0045 * w.fog + 0.0012 * w.rain + 0.00015 * o);
  P.fog[1] += on * (0.006 * w.fog + 0.001 * w.rain);
  P.fog[3] = Math.min(0.99, P.fog[3] + 0.06 * wet);
  P.fog[4] = Math.min(0.7, P.fog[4] + 0.2 * o);
  P.leaf *= 1 - 0.15 * o;
  P.desat = Math.min(1, P.desat + 0.12 * o);
  P.lamps = Math.max(
    P.lamps,
    0.5 * wet * (1 - THREE.MathUtils.smoothstep(P.shadow, 0.2, 0.6)),
  ); // grey dusk comes early
  P.stars *= 1 - Math.max(o, THREE.MathUtils.smoothstep(w.cloud, 0.3, 0.8));
}

// ---------------------------------------------------------------- time of day controller
// base: the scene's fog range ({ near, far }) at multiplier 1. hooks: relight() re-bakes lighting-dependent
// caches (tree impostors), bloom() returns the bloom pass (night adds a little).
// azimuth: optional art-direction turn of the whole sun/moon arc, degrees clockwise (0 = true astronomy).
export function timeOfDay({
  U,
  sky,
  base,
  hour = 17.5,
  azimuth = 0,
  relight = null,
  bloom = null,
}) {
  const turn = new THREE.Matrix4().makeRotationY(-azimuth * D2R);
  const P = {},
    sun = new THREE.Vector3(),
    moon = new THREE.Vector3(),
    key = new THREE.Vector3(),
    light = new THREE.Vector3();
  const m4 = new THREE.Matrix4(),
    rx = new THREE.Matrix4().makeRotationX(Math.PI / 2 - LAT);
  let bloomAdd = 0,
    bakedDir = null,
    bakedSun = null,
    lastBake = -1e9,
    bakeTimer = 0,
    listeners = [];
  const st = { hour, clock: false, rate: 1 / 60 }; // clock: game hours per real second (1/60 = one game minute per second)
  const tw = { ...TWEAK, ...loadTweak() }; // art-direction offsets on top of the keyframes (skyPanel)
  const wx = { on: 0, cloud: 0.4, fog: 0, rain: 0 }; // the real weather (live.js), weatherPalette

  const relightNow = () => {
    clearTimeout(bakeTimer);
    bakeTimer = 0;
    lastBake = performance.now();
    bakedDir = U.uLightDir.value.clone();
    bakedSun = U.uSunTint.value.clone();
    relight?.();
  };
  const maybeRelight = () => {
    // > ~8 deg of light travel (or a big tint change): re-bake, at most every 0.5 s
    if (!relight) return;
    if (!bakedDir) {
      bakedDir = U.uLightDir.value.clone();
      bakedSun = U.uSunTint.value.clone();
      return;
    } // the load-time bake
    const moved = bakedDir.angleTo(U.uLightDir.value) > 8 * D2R;
    const tint =
      Math.abs(bakedSun.r - U.uSunTint.value.r) +
        Math.abs(bakedSun.g - U.uSunTint.value.g) +
        Math.abs(bakedSun.b - U.uSunTint.value.b) >
      0.12;
    if (!moved && !tint) return;
    const wait = 500 - (performance.now() - lastBake);
    if (wait <= 0 && !bakeTimer)
      bakeTimer = setTimeout(relightNow, 0); // never inside a render
    else if (!bakeTimer) bakeTimer = setTimeout(relightNow, wait);
  };

  const apply = () => {
    const h = ((st.hour % 24) + 24) % 24;
    paletteAt(h, P);
    tweakPalette(P, tw);
    weatherPalette(P, wx);
    sunDir(h, sun).applyMatrix4(turn);
    moonDir(h, moon).applyMatrix4(turn);
    const sunAlt = Math.asin(sun.y) / D2R;
    // uNight: 0 in daylight, 1 once the sun is 8 deg under
    const night = THREE.MathUtils.smoothstep(-sunAlt, -4, 8);
    // light: the sun (held at least 9 deg up, so shadows stay readable) by day, the moon (>= 28 deg) by night,
    // swapped through twilight while the shadows are off and the contrast is lowest.
    const lift = (d, minAlt) => {
      const a = Math.max(Math.asin(d.y), minAlt * D2R),
        f = Math.hypot(d.x, d.z) || 1;
      return new THREE.Vector3(
        (d.x / f) * Math.cos(a),
        Math.sin(a),
        (d.z / f) * Math.cos(a),
      );
    };
    const sw = THREE.MathUtils.smoothstep(-sunAlt, 0.5, 6);
    light.copy(lift(sun, 9)).lerp(lift(moon, 28), sw).normalize();
    key.copy(sw > 0.5 ? moon : sun); // what lights the clouds
    U.uLightDir.value.copy(light);
    U.uSunDir.value.copy(sun);
    U.uSkyTop.value.copy(P.skyTop);
    U.uSkyMid.value.copy(P.skyMid);
    U.uHorizon.value.copy(P.horizon);
    U.uSunTint.value.copy(P.sun);
    U.uShadeColor.value.copy(P.shade);
    U.uShade.value = P.shadeAmt;
    U.uFogGlow.value
      .copy(P.glow)
      .multiplyScalar(THREE.MathUtils.smoothstep(sunAlt, -6, 2) * 0.9);
    U.uFogExp.value.set(P.fog[0], P.fog[1], P.fog[2], base.hfogBase ?? -5);
    U.uFogMisc.value.set(P.fog[3], P.fog[4]);
    U.uFill?.value.copy(P.fill);
    U.uBounce?.value.copy(P.bounce);
    U.uDeep?.value.copy(P.deep);
    if (U.uSunBurn) U.uSunBurn.value = P.burn * P.shadow;
    U.uCloudCover.value = P.cover;
    U.uCloudSun.value.copy(light);
    U.uCloudShadow.value =
      P.cshadow * THREE.MathUtils.smoothstep(sunAlt, 3, 12);
    U.uShadowOn.value = P.shadow;
    U.uNight.value = night;
    U.uGradeAmt.value = P.grade;
    U.uGradeMul.value.copy(P.gradeMul);
    U.uGradeDesat.value = P.desat;
    U.uGradeLeaf.value = P.leaf;
    U.uLampAmt.value = P.lamps;
    U.uGold.value = P.gold;
    U.uLampWarm.value = P.warm;
    if (sky) {
      const s = sky.uniforms;
      s.uMoonDir.value.copy(moon);
      s.uKeyDir.value.copy(key);
      s.uBandCol.value.copy(P.band);
      s.uBandAmt.value = P.bandAmt;
      s.uCloudLit.value.copy(P.cloudLit);
      s.uCloudShade.value.copy(P.cloudShade);
      s.uRimCol.value.copy(P.rim);
      s.uHalo.value = P.halo;
      s.uStars.value = Math.max(P.stars, night * night);
      s.uSunCol.value.copy(P.sun).lerp(new THREE.Color(1, 1, 1), 0.35);
      s.uSunVis.value = THREE.MathUtils.smoothstep(sunAlt, -3, 1);
      m4.makeRotationY((h / 24) * Math.PI * 2 * 1.0027).multiply(rx);
      s.uStarRot.value.setFromMatrix4(m4);
    }
    const b = bloom?.();
    if (b) {
      b.strength = Math.max(0, b.strength - bloomAdd + P.bloom);
      bloomAdd = P.bloom;
    }
    maybeRelight();
    for (const f of listeners) f(st.hour);
  };

  let lastT = performance.now(),
    lastTime = NaN;
  const DRIFT = 0.00035; // rad/s: the cloud field turns slowly about the vertical (clouds.js); ~1.2 deg a minute
  const tick = (renderer) => {
    // per rendered frame: the slow clock, cloud drift and bakes, and re-asserting shadow strength (a quality switch resets it)
    const now = performance.now(),
      dt = Math.min((now - lastT) / 1000, 0.25);
    lastT = now;
    const turn = U.uTime.value * DRIFT;
    U.uCloudDrift.value.set(Math.cos(turn), Math.sin(turn));
    if (st.clock) {
      st.hour = (st.hour + dt * st.rate) % 24;
      apply();
    } else U.uShadowOn.value = P.shadow;
    if (
      sky?.clouds &&
      renderer?.isWebGLRenderer &&
      U.uTime.value !== lastTime
    ) {
      lastTime = U.uTime.value;
      sky.clouds.update(renderer, key, P.cover, turn, dt);
    } // once a frame (not per extra view of the scene)
  };
  if (sky) sky.mesh.onBeforeRender = tick;
  // debug / snapshots: finish any cloud bake now instead of over the next second of frames
  const cloudsReady = () => {
    const r = sky?.clouds?.renderer;
    if (r) sky.clouds.update(r, key, P.cover, U.uTime.value * DRIFT, 0, true);
    return !!r;
  };

  const api = {
    get hour() {
      return st.hour;
    },
    set(h) {
      st.hour = ((h % 24) + 24) % 24;
      apply();
    },
    step(dh) {
      api.set(st.hour + dh);
    },
    get clock() {
      return st.clock;
    },
    set clock(on) {
      st.clock = !!on;
      lastT = performance.now();
    },
    set rate(r) {
      st.rate = r;
    },
    onChange(f) {
      listeners.push(f);
    },
    tweak: tw,
    retweak: () => {
      saveTweak(tw);
      apply();
    },
    weather: wx,
    reweather: () => apply(), // live.js: set weather.{on, cloud, fog, rain}, then reweather()
    relight: relightNow,
    cloudsReady,
    clouds: sky?.clouds,
    palette: P,
    sunDir: sun,
    moonDir: moon,
    label: (h) => {
      const m = Math.round((((h % 24) + 24) % 24) * 60) % 1440;
      return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    },
  };
  apply();
  return api;
}
