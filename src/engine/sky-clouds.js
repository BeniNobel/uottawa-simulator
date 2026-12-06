// The clouds: one flat layer of fair-weather cumulus, painted into a panorama the sky dome reads with a single
// bilinear lookup per pixel.
//
// Everything is horizontal. The layer is a height field: every base sits on one level (so the clouds line up in rows
// receding to the horizon), each cloud is several times wider than it is tall, its top a low dome gently billowed by
// 2D noise, and a longer, fuller bank lies far off on the horizon. Nothing forms within a few km of the map's middle,
// so nothing looms overhead. No 3D noise, no light march: the tone of a cloud is how high in it you are and whether
// its edge faces the light, which is all a painter would put down (white tops, pale blue bases, a bright rim).
//
// The panorama holds no colour, only (premultiplied by opacity)
//   R  light (0 base and shaded side .. 1 top and sunlit side)
//   G  height in the cloud (0 base .. 1 top)
//   B  how much of the cloud is this side of the haze
//   A  opacity, built up softly over a few texels, so the dome can cut a crisp edge from one bilinear read
// and the dome colours it from the time-of-day palette, so only the sun moving (or the cover changing) needs a new
// bake. A bake is sliced into strips over about half a second of frames into a spare target and cross-faded in.
//
// It covers azimuth 360 x elevation 0..43 degrees (nothing is ever higher): 4096 x 512 RGBA8 = 8 MB on High,
// 3072 x 384 = 4.5 MB on Medium, 2048 x 256 = 2 MB on Low; the second target exists only during a bake and its fade.
// The layer sits on a deliberately small planet (R = 520 km), so it curves down into the horizon.
import * as THREE from "three";
import { CLOUD_COVER } from "./clouds.js";

const TRI = new THREE.BufferGeometry();
TRI.setAttribute(
  "position",
  new THREE.BufferAttribute(
    new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]),
    3,
  ),
);
const VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const EL_MAX = 0.75; // rad: the top of the panorama

const BAKE_FS = /* glsl */ `precision highp float;
varying vec2 vUv;
uniform sampler2D uCloudTex; uniform vec3 uKey; uniform float uCloudCover;
${CLOUD_COVER}
const float RP = 520000.0, H0 = 1500.0, TH = 1300.0, SIGMA = 0.03;
// e: how far inside a cloud's outline xz is (<= 0: clear sky); top: the cloud's height there, in units of TH
// (k: metres per panorama texel there: the noise is read at that scale, so it never aliases into speckle)
float cloudShape(vec2 xz, float k, out float top){
  float L = length(xz), far = smoothstep(13000.0, 30000.0, L);
  vec2 w = cloudField(xz * vec2(0.62, 1.0), 1.0);                       // (stretched: long banks, lying east-west)
  float e = cloudRaw(w.x, uCloudCover, far * 0.16) - 0.15 - 1.6 * (1.0 - smoothstep(4500.0, 9500.0, L)); // the clearing overhead
  top = 0.0; if (e < -0.12) return e;
  float bil = textureLod(uCloudTex, xz / 3100.0 + 0.13, log2(max(k / 6.0, 1.0))).r * 0.76 + textureLod(uCloudTex, xz / 1700.0, log2(max(k / 3.3, 1.0))).b * 0.24; // round billows, two sizes
  bil = smoothstep(0.12, 0.8, bil);                                     // (inverted-Worley peaks are cones: rounded into domes)
  e += (bil - 0.48) * 0.42 * smoothstep(-0.12, 0.15, e);                // they scallop the outline
  top = (0.5 + 0.5 * w.y) * (1.0 + 0.7 * far) * sqrt(clamp(e / 0.9, 0.0, 1.0)) * (0.62 + 0.7 * bil); // and heap the top
  return e;
}
float shellFar(vec3 ro, vec3 rd, float r){ float b = dot(ro, rd), h = b * b - (dot(ro, ro) - r * r); return h < 0.0 ? -1.0 : -b + sqrt(h); }
void main(){
  float az = (vUv.x - 0.5) * 6.2831853, el = pow(vUv.y, 1.3333333) * ${EL_MAX.toFixed(3)};   // texel -> direction (CLOUD_PANO inverts it)
  vec3 rd = vec3(cos(az) * cos(el), sin(el), sin(az) * cos(el));
  vec3 C = vec3(0.0, -RP, 0.0), ro = vec3(0.0, 40.0, 0.0);
  vec3 acc = vec3(0.0); float T = 1.0;
  float t0 = shellFar(ro - C, rd, RP + H0), t1 = shellFar(ro - C, rd, RP + H0 + TH * 2.0);
  vec2 sun = normalize(uKey.xz + 1e-5);
  if (t0 > 0.0 && t1 > t0) {
    // Samples sit on fixed shells round the eye, the same for every texel (spaced at a constant ratio), so neighbouring
    // rows and columns cut a cloud's edge at the same depths: a smooth line, never combed into streaks. A ray only
    // evaluates the shells inside the layer.
    const float TMIN = 1500.0, GK = pow(60000.0 / TMIN, 1.0 / float(STEPS));
    float t = TMIN, dt;
    for (int i = 0; i < STEPS; i++, t += dt) { dt = t * (GK - 1.0);
      if (t < t0) continue;
      if (t > t1) break;
      vec3 p = ro + rd * t; float k = t * 0.0016, hf = (length(p - C) - RP - H0) / TH, top, e = cloudShape(p.xz, k, top);
      if (e <= 0.0 || hf >= top) continue;
      float rel = hf / top, d = smoothstep(0.0, 0.3, 1.0 - rel) * smoothstep(0.0, 0.1, e) * smoothstep(-0.02, 0.05, hf);
      float t2, e2 = cloudShape(p.xz + sun * 450.0, k, t2);                 // does the cloud fall away toward the light?
      float light = clamp(1.3 * rel - 0.12 + clamp((top - t2) * 1.8, -0.4, 0.5) * (0.4 + 0.6 * uKey.y), 0.0, 1.0);
      float a = 1.0 - exp(-d * SIGMA * dt), w = T * a;
      acc += w * vec3(light, rel, exp(-t * 0.9e-5));
      T *= 1.0 - a;
      if (T < 0.01) break;
    }
  }
  float hz = smoothstep(0.0, 0.02, rd.y);                                 // meet the haze cleanly at the horizon line
  gl_FragColor = vec4(acc, 1.0 - T) * hz;
}`;

// The dome's lookup: one bilinear read (two during a cross-fade). uPanoMix: x, y = weights of the two panoramas,
// z = the drift turn / 2 pi.
export const CLOUD_PANO = /* glsl */ `
uniform sampler2D uPanoA, uPanoB; uniform vec3 uPanoMix;
const float CLOUD_TOP = ${Math.sin(EL_MAX).toFixed(4)};  // sin of the panorama's top elevation: no cloud above it
vec4 cloudPano(vec3 d){
  vec2 uv = vec2(atan(d.z, d.x) * 0.15915494 + 0.5 - uPanoMix.z, pow(asin(clamp(d.y, 0.0, 1.0)) * ${(1 / EL_MAX).toFixed(5)}, 0.75)); // v = elevation^0.75: more rows low down
  vec4 c = vec4(0.0);
  if (uPanoMix.x > 0.0) c += uPanoMix.x * texture2D(uPanoA, uv);
  if (uPanoMix.y > 0.0) c += uPanoMix.y * texture2D(uPanoB, uv);
  return c;
}`;

// noiseTex: the uniform holding sky.js's 2D noise. Returns { uniforms, update(renderer, key, cover, turn, dt), ... }.
export function createCloudBaker(noiseTex, tier = () => 2) {
  // tier: 0 Low, 1 Medium, 2 High (kit.js QUALITY)
  const STRIPS = 32;
  const panoRT = () => {
    const rt = new THREE.WebGLRenderTarget(4, 4, {
      depthBuffer: false,
      magFilter: THREE.LinearFilter,
      minFilter: THREE.LinearFilter,
      generateMipmaps: false,
    });
    rt.texture.wrapS = THREE.RepeatWrapping;
    rt.texture.wrapT = THREE.ClampToEdgeWrapping;
    return rt;
  };
  const rts = [panoRT(), panoRT()];
  const uniforms = {
    uPanoA: { value: rts[0].texture },
    uPanoB: { value: rts[1].texture },
    uPanoMix: { value: new THREE.Vector3(0, 0, 0) },
  };
  const scene = new THREE.Scene(),
    cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
    quad = new THREE.Mesh(TRI, null);
  quad.frustumCulled = false;
  scene.add(quad);
  let mat = null,
    lastRenderer = null;
  let front = -1,
    state = "idle",
    job = null,
    fade = 0,
    fadeLen = 0; // front: the panorama on show (-1: none yet)
  const baked = { key: new THREE.Vector3(), cover: -1 },
    key = new THREE.Vector3();

  const init = () => {
    mat = new THREE.ShaderMaterial({
      defines: { STEPS: 128 },
      vertexShader: VS,
      fragmentShader: BAKE_FS,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uCloudTex: noiseTex,
        uKey: { value: new THREE.Vector3(0, 1, 0) },
        uCloudCover: { value: 0.5 },
      },
    });
  };

  // Nested inside the frame's own render (like a Reflector), so everything it touches is put back.
  const guard = (renderer, fn) => {
    const rt = renderer.getRenderTarget(),
      face = renderer.getActiveCubeFace(),
      mip = renderer.getActiveMipmapLevel(),
      xr = renderer.xr.enabled,
      sh = renderer.shadowMap.autoUpdate,
      ac = renderer.autoClear;
    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = false;
    try {
      fn();
    } finally {
      renderer.xr.enabled = xr;
      renderer.shadowMap.autoUpdate = sh;
      renderer.autoClear = ac;
      renderer.setRenderTarget(rt, face, mip);
    }
  };

  const start = (renderer, cover, quick) => {
    const q = renderer.capabilities.maxTextureSize < 4096 ? 0 : tier(); // the panorama follows the quality preset
    const W = [2048, 3072, 4096][q],
      H = W / 8,
      back = front === 0 ? 1 : 0,
      rt = rts[back];
    if (rt.width !== W) rt.setSize(W, H);
    const steps = [72, 96, 128][q];
    if (mat.defines.STEPS !== steps) {
      mat.defines.STEPS = steps;
      mat.needsUpdate = true;
    }
    job = {
      rt,
      back,
      H,
      cursor: 0,
      total: STRIPS,
      quick,
      key: key.clone(),
      cover,
    };
    mat.uniforms.uKey.value.copy(key);
    mat.uniforms.uCloudCover.value = cover;
    state = "bake";
  };
  const strips = (renderer, n) => {
    const { rt, H } = job,
      sh = H / STRIPS;
    quad.material = mat;
    rt.scissorTest = true;
    for (let i = 0; i < n && job.cursor < job.total; i++, job.cursor++) {
      rt.scissor.set(0, job.cursor * sh, rt.width, sh);
      renderer.setRenderTarget(rt);
      renderer.render(scene, cam);
    }
    rt.scissorTest = false;
    if (job.cursor < job.total) return;
    baked.key.copy(job.key);
    baked.cover = job.cover;
    fadeLen = job.quick ? 0 : 0.9;
    fade = 0;
    state = "fade";
  };
  const show = () => {
    const m = uniforms.uPanoMix.value,
      k = fadeLen > 0 ? Math.min(fade / fadeLen, 1) : 1,
      s = k * k * (3 - 2 * k);
    if (state === "fade") {
      m.x = job.back === 0 ? s : front < 0 ? 0 : 1 - s;
      m.y = job.back === 1 ? s : front < 0 ? 0 : 1 - s;
    } else {
      m.x = front === 0 ? 1 : 0;
      m.y = front === 1 ? 1 : 0;
    }
  };

  // keyDir: the light on the clouds (world); turn: the drift angle (rad); dt: real seconds since the last call
  const update = (renderer, keyDir, cover, turn, dt, sync = false) => {
    lastRenderer = renderer;
    const c = Math.cos(turn),
      s = Math.sin(turn);
    key
      .set(keyDir.x * c + keyDir.z * s, keyDir.y, keyDir.z * c - keyDir.x * s)
      .normalize(); // into the cloud frame
    uniforms.uPanoMix.value.z = turn / (2 * Math.PI);
    for (let guardN = 0; guardN < 8; guardN++) {
      if (state === "idle") {
        const moved = baked.cover < 0 ? 9 : baked.key.angleTo(key),
          dc = Math.abs(cover - baked.cover);
        if (moved < 0.1 && dc < 0.03) break;
        guard(renderer, () => {
          if (!mat) init();
          start(renderer, cover, front < 0 ? false : moved > 0.4 || dc > 0.15);
        });
        if (front < 0) job.first = true;
      }
      if (state === "bake") {
        guard(renderer, () =>
          strips(renderer, sync ? 1e9 : job.quick || job.first ? 4 : 1),
        );
        if (state === "bake") break;
      }
      if (state === "fade") {
        fade += sync ? 1e9 : dt;
        if (fade >= fadeLen) {
          front = job.back;
          state = "idle";
          job = null;
          rts[1 - front].dispose();
          if (sync) continue;
        } // the old panorama's memory goes back until the next bake
      }
      break;
    }
    show();
  };
  return {
    uniforms,
    update,
    get busy() {
      return state !== "idle";
    },
    get renderer() {
      return lastRenderer;
    },
    get target() {
      return front < 0 ? null : rts[front];
    },
    get mat() {
      return mat;
    },
    rebake() {
      baked.cover = -1;
    },
  }; // (debug handles)
}
