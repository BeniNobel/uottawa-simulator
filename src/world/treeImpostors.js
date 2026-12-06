// The species and world positions are supplied by uOttawa's nature module.
import * as THREE from "three";
import { U, FOG, SHADOW, CAMFADE, TOON } from "../engine/kit.js";
import { FOLIAGE_GLSL } from "../engine/trees.js";
import { isMobile } from "../engine/touch.js";

const V3 = THREE.Vector3;
const SMALL = isMobile();

// ---- impostor atlas: each prototype rendered from 8 azimuths (horizontal, orthographic) into one row
const IMP_VIEWS = 8,
  IMP_CELL = SMALL ? 128 : 256; // (phones: a quarter of the atlas; far trees are a few pixels tall there)
// Trees whose materials can write a G-buffer (trees.js crownMaterial / barkMaterial: uBake) are baked unlit: albedo
// into the colour atlas, the soft crown normal (its length carries the ambient occlusion) and a leaf/bark flag into a
// half-size second atlas. Their impostors are lit when drawn, with the same light model as the full trees, so they
// turn with their tree, follow the time of day for free and never need re-baking. Anything else (the palm) is
// baked lit, as before, and re-baked (rebake) when the time of day moves the sun: the night grade, fog and sun
// shadows are switched off while baking (impostors get them at draw time).
export function bakeImpostors(renderer, protos, atlas = null, only = null) {
  // only: re-bake just that row (spreads the cost)
  const baked = protos.map((p, i) => ({ p, i })).filter(({ p }) => !p.bush);
  if (!atlas) {
    const rt = new THREE.WebGLRenderTarget(
      IMP_VIEWS * IMP_CELL,
      baked.length * IMP_CELL,
      { type: THREE.HalfFloatType },
    );
    const rtN = new THREE.WebGLRenderTarget(
      (IMP_VIEWS * IMP_CELL) / 2,
      (baked.length * IMP_CELL) / 2,
    );
    for (const t of [rt, rtN]) {
      t.texture.generateMipmaps = true;
      t.texture.minFilter = THREE.LinearMipmapLinearFilter;
      t.texture.magFilter = THREE.LinearFilter;
    }
    atlas = {
      tex: rt.texture,
      texN: rtN.texture,
      rows: baked.length,
      info: new Map(),
      rt,
      rtN,
    };
  }
  const { rt, rtN, info } = atlas;
  const saved = [
      "uGradeAmt",
      "uLampAmt",
      "uFogNear",
      "uFogFar",
      "uShadowOn",
      "uCloudShadow",
    ].map((k) => [k, U[k].value]),
    fogX = U.uFogExp.value.x;
  U.uGradeAmt.value = 0;
  U.uLampAmt.value = 0;
  U.uFogNear.value = 1e6;
  U.uFogFar.value = 2e6;
  U.uShadowOn.value = 0;
  U.uCloudShadow.value = 0;
  U.uFogExp.value.x = 0;
  const scene = new THREE.Scene(),
    cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  const prevClear = renderer.getClearColor(new THREE.Color()),
    prevAlpha = renderer.getClearAlpha(),
    prevFocus = U.uFocus.value.clone();
  const flat = new THREE.Color().setRGB(0.5, 0.5, 0.5);
  if (only === null) {
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.setRenderTarget(rtN);
    renderer.setClearColor(flat, 1);
    renderer.clear();
  }
  baked.forEach(({ p, i }, row) => {
    if (only !== null && row !== only) return;
    const drawn = p.group.children.filter((m) => m.layers.mask & 1),
      gbuf = drawn.every((m) => m.material.uniforms.uBake);
    const box = new THREE.Box3().setFromObject(p.group),
      leaf =
        (p.leaves?.material.uniforms.uLeaf.value ?? 0) *
        Math.sqrt(p.leaves?.material.uniforms.uAspect?.value ?? 1); // elliptical cards reach wider
    const R = Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z) + leaf,
      y0 = Math.min(box.min.y, 0) - 0.3,
      H = box.max.y + leaf - y0;
    const pad = 1.06,
      D = R * 2 + 30;
    const tints = p.group.children
      .map((m) => m.material.uniforms)
      .map((u) => [
        u,
        u.uTint?.value,
        u.uTintVar?.value,
        u.uLodFade?.value.clone(),
      ]);
    for (const [u] of tints) {
      if (u.uTint) u.uTint.value = 0;
      if (u.uTintVar) u.uTintVar.value = 0;
      if (u.uLodFade) u.uLodFade.value.set(0, 0, 0);
    }
    scene.add(p.group);
    for (const [target, mode, k] of gbuf
      ? [
          [rt, 1, 1],
          [rtN, 2, 0.5],
        ]
      : [[rt, 0, 1]]) {
      if (gbuf) for (const m of drawn) m.material.uniforms.uBake.value = mode;
      renderer.setClearColor(...(mode === 2 ? [flat, 1] : [0x000000, 0]));
      for (let v = 0; v < IMP_VIEWS; v++) {
        const th = (v / IMP_VIEWS) * Math.PI * 2;
        cam.left = -R * pad;
        cam.right = R * pad;
        cam.bottom = y0;
        cam.top = y0 + H * pad;
        cam.updateProjectionMatrix();
        cam.position.set(Math.sin(th) * D, 0, Math.cos(th) * D);
        cam.lookAt(0, 0, 0);
        U.uFocus.value.copy(cam.position).multiplyScalar(3); // "character" behind the lens: no camera-clearing fades
        target.viewport.set(
          v * IMP_CELL * k,
          row * IMP_CELL * k,
          IMP_CELL * k,
          IMP_CELL * k,
        );
        target.scissor.copy(target.viewport);
        target.scissorTest = true;
        renderer.setRenderTarget(target);
        if (only !== null) renderer.clear();
        renderer.render(scene, cam);
      }
      target.scissorTest = false;
      target.viewport.set(0, 0, target.width, target.height);
    }
    if (gbuf) for (const m of drawn) m.material.uniforms.uBake.value = 0;
    scene.remove(p.group);
    for (const [u, t, tv, lf] of tints) {
      if (u.uTint) u.uTint.value = t;
      if (u.uTintVar) u.uTintVar.value = tv;
      if (lf) u.uLodFade.value.copy(lf);
    }
    info.set(i, { row, R: R * pad, y0, H: H * pad, gbuf });
  });
  renderer.setRenderTarget(null);
  renderer.setClearColor(prevClear, prevAlpha);
  U.uFocus.value.copy(prevFocus);
  for (const [k, v] of saved) U[k].value = v;
  U.uFogExp.value.x = fogX;
  return atlas;
}
// One camera-facing (around Y) quad per tree; blends the two baked views nearest the viewing azimuth (in the tree's
// own frame, so the impostor shows the side of the tree you are looking at), lights it like the full tree, applies
// the per-tree hue, and crossfades in/out over the full->impostor and impostor->blob bands.
// Every species shares the one mesh (one draw call): the instance carries its atlas row in the unused corner of its
// matrix (m[3]), and the row looks up its cell size, light tints and crossfade bands.
export function impostorMat(atlas, protos) {
  const rows = [...atlas.info.entries()].sort((a, b) => a[1].row - b[1].row),
    one = new V3(1, 1, 1),
    N = rows.length;
  const lu = rows.map(([k]) => protos[k].leaves?.material.uniforms);
  return new THREE.ShaderMaterial({
    uniforms: {
      ...U,
      uAtlas: { value: atlas.tex },
      uAtlasN: { value: atlas.texN },
      uRows: { value: atlas.rows },
      uDimA: { value: rows.map(([, f]) => new V3(f.R, f.y0, f.H)) },
      uBandA: { value: rows.map(() => new THREE.Vector4()) },
      uGbufA: { value: rows.map(([, f]) => (f.gbuf ? 1 : 0)) },
      uKSA: { value: lu.map((u) => u?.uKS?.value ?? one) },
      uKLA: { value: lu.map((u) => u?.uKL?.value ?? one) },
    },
    vertexShader: /* glsl */ `
      uniform vec3 uDimA[${N}], uKSA[${N}], uKLA[${N}]; uniform vec4 uBandA[${N}]; uniform float uGbufA[${N}];
      varying vec2 vUv; varying float vF, uRow, uGbuf; varying vec3 vWorld, vOrigin, vC0, vC2, uKS, uKL; varying vec4 uBand;
      void main(){
        int row = int(instanceMatrix[0].w + 0.5); vec3 uDim = uDimA[row];
        uRow = float(row); uGbuf = uGbufA[row]; uKS = uKSA[row]; uKL = uKLA[row]; uBand = uBandA[row];
        vec3 o = instanceMatrix[3].xyz; float sxz = length(instanceMatrix[0].xyz), sy = length(instanceMatrix[1].xyz);
        vec2 dh = normalize(cameraPosition.xz - o.xz + 1e-4);
        vec3 wp = o + vec3(dh.y, 0.0, -dh.x) * position.x * uDim.x * sxz + vec3(0.0, (uDim.y + position.y * uDim.z) * sy, 0.0);
        vC0 = uGbuf > 0.5 ? instanceMatrix[0].xyz / sxz : vec3(1.0, 0.0, 0.0); vC2 = uGbuf > 0.5 ? normalize(instanceMatrix[2].xyz) : vec3(0.0, 0.0, 1.0);
        vec3 d3 = vec3(dh.x, 0.0, dh.y);
        vF = mod(atan(dot(vC0, d3), dot(vC2, d3)) / (6.2831853 / ${IMP_VIEWS}.0) + ${IMP_VIEWS}.0, ${IMP_VIEWS}.0);
        vUv = vec2(position.x * 0.5 + 0.5, position.y); vWorld = wp; vOrigin = o;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: /* glsl */ `${FOG}${SHADOW}${CAMFADE}
      uniform vec3 uLightDir, uShadeColor, uSunTint; uniform float uShade;
      ${TOON}${FOLIAGE_GLSL}
      uniform sampler2D uAtlas, uAtlasN; uniform float uRows;
      varying vec2 vUv; varying float vF, uRow, uGbuf; varying vec3 vWorld, vOrigin, vC0, vC2, uKS, uKL; varying vec4 uBand;
      vec2 cell(float i){ return vec2((mod(i, ${IMP_VIEWS}.0) + clamp(vUv.x, 0.004, 0.996)) / ${IMP_VIEWS}.0, (uRow + clamp(vUv.y, 0.004, 0.996)) / uRows); }
      void main(){
        float i0 = floor(vF), t = vF - i0; vec2 u0 = cell(i0), u1 = cell(i0 + 1.0);
        vec4 c = mix(texture2D(uAtlas, u0), texture2D(uAtlas, u1), t);
        if (c.a < 0.4) discard;
        treeLod(vOrigin, vec3(uBand.xy, -1.0)); treeLod(vOrigin, vec3(uBand.zw, 1.0)); // in from full trees, out to blobs
        vec3 col = c.rgb / c.a;
        if (uGbuf > 0.5) {
          vec4 g = mix(texture2D(uAtlasN, u0), texture2D(uAtlasN, u1), t);
          vec3 nl = g.rgb * 2.0 - 1.0, n = normalize(vC0 * nl.x + vec3(0.0, nl.y, 0.0) + vC2 * nl.z + 1e-5);
          float sh = cloudShadow(vWorld);
          vec3 leaf = foliageLight(treeTint(col, vOrigin.xz), uKS, uKL, n, sh, clamp((length(nl) - 0.35) / 0.65, 0.0, 1.0), normalize(vWorld - cameraPosition));
          vec3 bark = toonShade(col * (0.86 + 0.26 * fHash(vOrigin.xz + 1.3)), n, dot(n, uLightDir), sh, uShade * 0.85);
          col = mix(bark, leaf, smoothstep(0.25, 0.75, g.a));
        } else {
          float th = fract(sin(dot(vOrigin.xz, vec2(12.9898, 78.233))) * 43758.5453);
          col *= mix(vec3(1.06, 1.03, 0.86), vec3(0.88, 0.98, 1.05), th) * (0.92 + 0.14 * fract(th * 7.3));
        }
        gl_FragColor = vec4(applyFog(col, vWorld), 1.0);
      }`,
  });
}
// Far canopy: one lumpy ellipsoid per tree, painted as a crown (light top, dark base, soft clumps) by the same light
// model. Its colour is the species' leaf colour, packed into the unused corner of the instance matrix (m[3]).
export function blobMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...U, uLodFade: { value: new THREE.Vector3() } },
    vertexShader: /* glsl */ `
      varying vec3 vWorld, vN, vOrigin, vAlb, vLocal;
      void main(){
        mat4 M = instanceMatrix; float code = M[0].w; M[0].w = 0.0;
        vAlb = vec3(floor(code / 65536.0), mod(floor(code / 256.0), 256.0), mod(code, 256.0)) / 255.0;
        float h = fract(sin(dot(position, vec3(12.9898, 78.233, 37.719)) + M[3].x * 0.37 + M[3].z * 0.11) * 43758.5453);
        vec3 p = position * (0.84 + 0.3 * h); // lumps: no two crowns the same ball
        vec3 s2 = vec3(dot(M[0].xyz, M[0].xyz), dot(M[1].xyz, M[1].xyz), dot(M[2].xyz, M[2].xyz));
        vN = normalize(M[0].xyz * normal.x / s2.x + M[1].xyz * normal.y / s2.y + M[2].xyz * normal.z / s2.z);
        vec4 wp = modelMatrix * M * vec4(p, 1.0); vOrigin = M[3].xyz; vWorld = wp.xyz; vLocal = position;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `${FOG}${SHADOW}${CAMFADE}
      uniform vec3 uLightDir, uShadeColor, uSunTint;
      ${TOON}${FOLIAGE_GLSL}
      varying vec3 vWorld, vN, vOrigin, vAlb, vLocal;
      void main(){
        treeLod(vOrigin, uLodFade);
        { vec3 d = vLocal * 9.0 + vOrigin.xzx; float lf = sin(d.x + sin(d.y * 1.3)) * sin(d.y * 1.2 + 1.7) * sin(d.z * 1.1 + sin(d.x)); // the outline breaks into leaf clumps
          if (abs(dot(normalize(vN), normalize(vWorld - cameraPosition))) < 0.34 + 0.3 * lf) discard; }
        vec3 q = vLocal * 3.3 + vOrigin.xzx * 0.13;
        float nz = sin(q.x + sin(q.y * 1.3)) * sin(q.y + sin(q.z * 1.7)) * sin(q.z + sin(q.x * 1.1)); // soft clumps
        vec3 n = normalize(vN + vec3(0.0, 0.2 + 0.45 * nz, 0.0));
        float ao = smoothstep(-1.1, 0.25, vLocal.y) * (0.72 + 0.28 * nz);
        vec3 alb = treeTint(vAlb, vOrigin.xz) * (0.9 + 0.14 * nz);
        vec3 col = foliageLight(alb, vec3(0.58, 0.7, 0.92), vec3(1.45, 1.3, 1.05), n, cloudShadow(vWorld), ao, normalize(vWorld - cameraPosition));
        gl_FragColor = vec4(applyFog(col, vWorld), 1.0);
      }`,
  });
}
