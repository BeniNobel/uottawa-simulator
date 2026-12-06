// Where the clouds are. One coverage function shared by the volumetric cloud bake (sky-clouds.js) and the cloud
// shadows on the ground (kit.js SHADOW), so the shadows on the lawns belong to the clouds overhead.
//
// The cloud field lives in its own frame, which turns slowly about the vertical axis through the map origin (the
// drift): uCloudDrift = (cos, sin) of that angle. Hosts declare uCloudTex (the tileable noise from sky.js: R billowy
// Perlin-Worley, G value fbm, B fine Worley, A smooth low fbm), uCloudCover and uCloudDrift.
export const CLOUD_COVER = /* glsl */ `
// p: cloud-frame metres. x: raw cover field (~0.3 .. 0.8), y: an independent ~3 km noise (how high each cell towers)
vec2 cloudField(vec2 p, float lod){
  vec2 q = p / 15000.0;
  vec4 a = textureLod(uCloudTex, q, lod);
  vec4 b = textureLod(uCloudTex, vec2(q.x * 0.31 - q.y * 0.19, q.x * 0.19 + q.y * 0.31) + 0.37, lod); // a second, turned scale hides the tile
  return vec2(a.a * 0.5 + b.a * 0.44 + (a.r - 0.4) * 0.36, a.g); // broad masses first; the billowy channel only notches their edges
}
// cover 0..1 from the field; bias > 0 lets more through (the bank toward the horizon)
float cloudRaw(float m, float cover, float bias){ return (m - (mix(0.60, 0.34, cover) - bias)) / 0.15; } // linear: 0 at the edge of the cover, climbing toward the middle of a cell
float cloudCov(float m, float cover, float bias){ return smoothstep(0.0, 1.0, cloudRaw(m, cover, bias)); }`;

export const WEATHER = /* glsl */ `${CLOUD_COVER}
vec2 cloudWeather(vec2 p, float lod){
  vec2 f = cloudField(vec2(p.x * uCloudDrift.x + p.y * uCloudDrift.y, p.y * uCloudDrift.x - p.x * uCloudDrift.y), lod);
  return vec2(cloudCov(f.x, uCloudCover, 0.0), f.y);
}`;
