// Player avatar for the uOttawa map: a student in a cardinal hoodie, and the bike they ride.
// Both are one SkinnedMesh each (rigid skinning: every part follows a single pivot bone), sharing one small
// ShaderMaterial that does the project's two-tone sun/shade + shadow + fog, so the pair costs 2 draw calls
// (+2 in the shadow pass). Bones are the pivots (hips, torso, head, arms, legs; fork, wheels, crank, pedals,
// kickstand), posed procedurally every frame.
//
// NOTE: kit.js imports this module and this module imports kit.js (a cycle), so nothing from kit may be
// touched at module top level; only inside functions.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { U, SHADOW, FOG, rng } from "./kit.js";
import uOttawaLogoUrl from "../assets/uottawa-logo.jpg";

const V3 = THREE.Vector3,
  Q = THREE.Quaternion,
  PI = Math.PI;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
const lerp = (a, b, t) => a + (b - a) * t;
const dampAngle = (a, b, rate, dt) =>
  a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * (1 - Math.exp(-rate * dt));

// ---------------------------------------------------------------- palette
const HOOD = "#8c1515",
  HOOD_DK = "#6e0f0f",
  WHITE = "#f3efe6";
const JEANS = "#46679a",
  JEANS_DK = "#37547f",
  SHOE = "#f2f1ec",
  SOLE = "#cfcabf";
const PACK = "#2d3540",
  PACK_DK = "#20262e",
  EYE = "#2a201c";
const SKINS = [
  "#f2cba8",
  "#e3b08a",
  "#c98d66",
  "#9a6342",
  "#f5d9c0",
  "#6e4630",
];
const HAIRS = [
  "#1d1817",
  "#33251c",
  "#4f3523",
  "#7a5634",
  "#1a1a1d",
  "#a9773f",
];
const FRAMES = [
  "#26292e",
  "#26292e",
  "#2f4a3c",
  "#2b3e63",
  "#d8d0bc",
  "#8c1515",
]; // mostly dark; a few campus colours
const TYRE = "#1f2023",
  RIM = "#b7bcc3",
  SPOKE = "#8f959d",
  STEEL = "#a7adb5",
  BLACK = "#232225",
  CHAIN = "#4b4e53";

// ---------------------------------------------------------------- material (shared by rider + bike)
const VS = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
attribute vec3 aCol; attribute float aTex;
varying vec3 vWorld, vN, vCol; varying vec2 vUv; varying float vTex, vLY;
void main(){
  vUv = uv; vCol = aCol; vTex = aTex; vLY = position.y;
  #include <skinbase_vertex>
  vec3 objectNormal = normal;
  #include <skinnormal_vertex>
  vec3 transformed = position;
  #include <skinning_vertex>
  vec4 wp = modelMatrix * vec4(transformed, 1.0);
  vWorld = wp.xyz; vN = normalize(mat3(modelMatrix) * objectNormal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const FS = () => /* glsl */ `${FOG}${SHADOW}
uniform vec3 uLightDir, uShadeColor, uSunTint; uniform float uShade, uShadeScale; uniform sampler2D uMap;
varying vec3 vWorld, vN, vCol; varying vec2 vUv; varying float vTex, vLY;
void main(){
  if (vTex > 0.5 && texture2D(uMap, vUv).a < 0.5) discard;   // chest lettering decal
  if (distance(vWorld, cameraPosition) < 0.3) discard;        // camera pushed into the body: don't fill the lens
  vec3 col = vCol * (0.9 + 0.1 * smoothstep(0.0, 1.75, vLY));  // soft head-to-toe gradient
  vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
  if (uShade > 0.) { // same two-tone split as the world, but the shade keeps the cloth's hue (cardinal stays red)
    float lit = smoothstep(-0.02, 0.06, dot(n, uLightDir)) * shadowAt(vWorld + n * 0.12);
    vec3 sunlit = col * uSunTint, shade = mix(col * 0.62, uShadeColor, uShade * uShadeScale);
    const vec3 Y = vec3(0.2126, 0.7152, 0.0722); // dark cloth must not lift toward the sky colour: cap at 60% of lit
    shade *= min(1.0, mix(1.0, 0.6, smoothstep(0.15, 0.45, dot(uSunTint, Y))) * dot(sunlit, Y) / max(dot(shade, Y), 1e-4));
    col = mix(shade, sunlit, lit);
  }
  gl_FragColor = vec4(applyFog(col, vWorld), 1.0);
}`;

let MAT = null;
function avatarMat() {
  if (MAT) return MAT;
  MAT = new THREE.ShaderMaterial({
    vertexShader: VS,
    fragmentShader: FS(),
    side: THREE.DoubleSide,
    uniforms: {
      ...U,
      uMap: { value: letterTex() },
      uShadeScale: { value: 0.35 },
    },
  });
  return MAT;
}

// Keep the curved sweater decal, but lift the white artwork from the supplied
// logo so the JPEG's cardinal background does not print as a square on the hoodie.
function letterTex() {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const x = c.getContext("2d");
  const t = new THREE.CanvasTexture(c);
  t.anisotropy = 4;
  const logo = new Image();
  logo.onload = () => {
    x.drawImage(logo, 0, 0, c.width, c.height);
    const pixels = x.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < pixels.data.length; i += 4) {
      // In the source JPEG the background's green channel is about 11,
      // whereas the white crest and wordmark are much brighter.
      const opacity = clamp((pixels.data[i + 1] - 22) / 195, 0, 1);
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = 255;
      pixels.data[i + 3] = Math.round(opacity * 255);
    }
    x.putImageData(pixels, 0, 0);
    t.needsUpdate = true;
  };
  logo.src = uOttawaLogoUrl;
  return t;
}

// ---------------------------------------------------------------- geometry builder (rigid skinning)
const _m4 = new THREE.Matrix4(),
  _e = new THREE.Euler(),
  _q = new Q();
const T = (g, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) =>
  g.applyMatrix4(
    _m4.compose(
      new V3(x, y, z),
      _q.setFromEuler(_e.set(rx, ry, rz)),
      new V3(sx, sy, sz),
    ),
  );
const seg = (a, b, r1, r2, radial = 8) => {
  // cylinder from a (radius r1) to b (radius r2)
  const d = new V3().subVectors(b, a),
    len = d.length();
  const g = new THREE.CylinderGeometry(r2, r1, len, radial, 1);
  return g.applyMatrix4(
    _m4.compose(
      new V3().addVectors(a, b).multiplyScalar(0.5),
      new Q().setFromUnitVectors(new V3(0, 1, 0), d.normalize()),
      new V3(1, 1, 1),
    ),
  );
};
const v = (x, y, z) => new V3(x, y, z);

const shade = (hex, k) =>
  "#" + new THREE.Color(hex).multiplyScalar(k).getHexString();
class Rig {
  constructor(flat = false) {
    this.parts = [];
    this.bones = [];
    this.at = [];
    this.flat = flat;
  } // flat: faceted low-poly normals
  bone(name, parent, x, y, z) {
    // bind pose has identity rotations, so local = world - parent world
    const b = new THREE.Bone();
    b.name = name;
    const p = parent ? this.at[this.bones.indexOf(parent)] : v(0, 0, 0);
    b.position.set(x - p.x, y - p.y, z - p.z);
    b.userData.rest = b.position.clone();
    parent?.add(b);
    this.bones.push(b);
    this.at.push(v(x, y, z));
    return b;
  }
  add(g, bone, col, tex = 0) {
    if (typeof tex === "function") {
      g = tex(g);
      tex = 0;
    }
    for (const k of Object.keys(g.attributes))
      if (k !== "position" && k !== "normal" && k !== "uv")
        g.deleteAttribute(k);
    if (this.flat) {
      if (g.index) g = g.toNonIndexed();
      g.computeVertexNormals();
    }
    if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
    const n = g.attributes.position.count,
      c = new THREE.Color(col),
      bi = this.bones.indexOf(bone);
    const C = new Float32Array(n * 3),
      S = new Float32Array(n * 4),
      W = new Float32Array(n * 4),
      X = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      C[i * 3] = c.r;
      C[i * 3 + 1] = c.g;
      C[i * 3 + 2] = c.b;
      S[i * 4] = bi;
      W[i * 4] = 1;
      X[i] = tex;
    }
    g.setAttribute("aCol", new THREE.BufferAttribute(C, 3));
    g.setAttribute("skinIndex", new THREE.BufferAttribute(S, 4));
    g.setAttribute("skinWeight", new THREE.BufferAttribute(W, 4));
    g.setAttribute("aTex", new THREE.BufferAttribute(X, 1));
    this.parts.push(g);
  }
  geometry() {
    // the parts merged into one (and let go)
    const g =
      this.parts.length === 1 ? this.parts[0] : mergeGeometries(this.parts);
    if (this.parts.length > 1) for (const p of this.parts) p.dispose();
    this.parts = [g];
    return g;
  }
  build() {
    const mesh = new THREE.SkinnedMesh(this.geometry(), avatarMat());
    mesh.add(this.bones[0]);
    mesh.updateMatrixWorld(true);
    mesh.bind(new THREE.Skeleton(this.bones));
    mesh.frustumCulled = false;
    return mesh;
  }
}

// ---------------------------------------------------------------- the student (~1.74 m, real proportions: head 1/7.5)
// After the turnaround sheet: boxy cardinal hoodie with the white block-S-and-tree, hood down, kangaroo pocket,
// straight blue jeans, chunky white sneakers, short dark hair. Low-poly on purpose: few sides, flat-shaded facets.
const POSE_BONES = [
  "hips",
  "torso",
  "head",
  "uArmL",
  "fArmL",
  "uArmR",
  "fArmR",
  "thighL",
  "shinL",
  "footL",
  "thighR",
  "shinR",
  "footR",
  "chest",
  "neck",
  "handL",
  "handR",
];
const LEG = [0.41, 0.41],
  ARM = [0.28, 0.25];
const HIPS_Y = 0.95,
  SPINE = 0.05,
  CHEST = 0.2,
  SHOULDER = [0.19, 0.21]; // bone offsets (IK walks this chain)

// ---- looks (the customiser): sex m|f, top h(oodie)|t(ee), hair colour, clothing colour, as one 14-character string
// shared with net.js and the UI. The default is the student as he has always been.
export const DEFAULT_LOOK = "mh2a1f199a1a1f";
const LOOK_RE = /^[mf][ht][0-9a-f]{12}$/;
export function parseLook(s) {
  s = typeof s === "string" ? s.trim().toLowerCase() : "";
  if (!LOOK_RE.test(s)) s = DEFAULT_LOOK;
  return {
    sex: s[0],
    top: s[1],
    hair: "#" + s.slice(2, 8),
    color: "#" + s.slice(8, 14),
    str: s,
  };
}
const storedLook = () => {
  try {
    return localStorage.getItem("triton.look");
  } catch {
    return null;
  }
};
const skinOf = (seed) =>
  seed === 11 ? "#dba67c" : SKINS[Math.floor(rng(seed)() * SKINS.length)];
const _c = new THREE.Color(),
  _w = new THREE.Color("#ffffff");
const lum = (hex) => {
  _c.set(hex);
  return 0.2126 * _c.r + 0.7152 * _c.g + 0.0722 * _c.b;
}; // linear luminance
const tint = (hex, k) => "#" + _c.set(hex).lerp(_w, k).getHexString();

// The skeleton: the same bones in the same order for every look, so a look change only swaps the geometry.
function studentBones() {
  const R = new Rig(true),
    B = {};
  B.root = R.bone("root", null, 0, 0, 0);
  B.hips = R.bone("hips", B.root, 0, HIPS_Y, 0);
  B.torso = R.bone("torso", B.hips, 0, HIPS_Y + SPINE, 0);
  B.chest = R.bone("chest", B.torso, 0, HIPS_Y + SPINE + CHEST, 0);
  B.neck = R.bone("neck", B.chest, 0, 1.44, 0);
  B.head = R.bone("head", B.neck, 0, 1.51, 0);
  B.hoodUp = R.bone("hoodUp", B.head, 0, 1.51, 0);
  B.hoodDown = R.bone("hoodDown", B.chest, 0, 1.43, -0.07);
  B.glider = R.bone("glider", B.root, 0, 1.96, 0.04);
  for (const [s, k] of [
    [1, "L"],
    [-1, "R"],
  ]) {
    B["uArm" + k] = R.bone("uArm" + k, B.chest, SHOULDER[0] * s, 1.41, 0);
    B["fArm" + k] = R.bone("fArm" + k, B["uArm" + k], SHOULDER[0] * s, 1.13, 0);
    B["hand" + k] = R.bone("hand" + k, B["fArm" + k], SHOULDER[0] * s, 0.88, 0);
    B["thigh" + k] = R.bone("thigh" + k, B.hips, 0.095 * s, 0.9, 0);
    B["shin" + k] = R.bone("shin" + k, B["thigh" + k], 0.095 * s, 0.49, 0);
    B["foot" + k] = R.bone("foot" + k, B["shin" + k], 0.095 * s, 0.08, 0);
  }
  B.pony = R.bone("pony", B.head, 0, 1.68, -0.09); // the ponytail: tucked away (scaled to nothing) under a raised hood
  return { R, B };
}

// The merged geometry of one student for a look, skinned to `bones` (studentBones order).
function studentGeom(bones, B, skin, L) {
  const R = new Rig(true);
  R.bones = bones;
  const fem = L.sex === "f",
    tee = L.top === "t",
    hair = L.hair;
  const C = THREE.CylinderGeometry,
    S = THREE.SphereGeometry,
    X = THREE.BoxGeometry;
  // the cloth's two-tone: a darker shade for hems, cuffs and the pocket, a lighter one for the pocket's lip
  const dflt = L.color === "#9a1a1f",
    dark = lum(L.color) < 0.012;
  const HOODIE = L.color,
    HOODIE_DK = dflt
      ? "#7a1418"
      : dark
        ? tint(L.color, 0.05)
        : shade(L.color, 0.6),
    HOODIE_LT = dflt ? "#a82227" : tint(L.color, dark ? 0.12 : 0.1);
  const PRINT = lum(L.color) > 0.55 ? HOOD : WHITE; // the block S: white, or cardinal on a pale top
  const DENIM = "#33568a",
    DENIM_DK = "#284673",
    LIP = shade(skin, 0.82);
  const ZK = tee ? 0.6 : 0.64; // top depth / width
  // the top's radius by height: the boxy hoodie; a tee sits closer; hers tapers a little to the waist and is narrower at the shoulder
  const w = tee ? 0.93 : 1,
    k0 = w * (fem ? 0.96 : 1),
    k1 = w * (fem ? 0.9 : 1),
    k2 = w * (fem ? 0.92 : 1);
  const rH = (y) =>
    (y < 1.2
      ? 0.176 + (0.006 * (y - 0.92)) / 0.28
      : 0.182 + 0.012 * Math.min(1, (y - 1.2) / 0.16)) *
    (y < 1.2
      ? lerp(k0, k1, clamp((y - 0.95) / 0.25, 0, 1))
      : lerp(k1, k2, Math.min(1, (y - 1.2) / 0.16)));
  const lw = fem ? 0.94 : 1,
    aw = fem ? 0.9 : 1; // leg and arm girth

  // jeans seat + waist (hips)
  R.add(T(new C(0.158, 0.148, 0.16, 8), 0, 0.905, 0, 1, 1, 0.7), B.hips, DENIM);
  R.add(
    T(new C(0.12, 0.09, 0.06, 8), 0, 0.82, 0.0, 1, 1, 0.75),
    B.hips,
    DENIM_DK,
  ); // crotch
  // top: lower body (spine), upper body + shoulder slope (chest), hem; the hoodie's kangaroo pocket
  R.add(
    T(new C(rH(1.2), rH(0.95), 0.27, 8), 0, 1.075, 0, 1, 1, ZK),
    B.torso,
    HOODIE,
  );
  R.add(
    T(
      new C(rH(0.95) - 0.004, rH(0.95) - 0.006, 0.055, 8),
      0,
      0.925,
      0,
      1,
      1,
      ZK + 0.01,
    ),
    B.torso,
    HOODIE_DK,
  );
  if (!tee) {
    R.add(
      T(
        new X(0.24 * k0, 0.11, 0.012),
        0,
        1.03,
        rH(1.03) * ZK + 0.001,
        1,
        1,
        1,
        -0.04,
      ),
      B.torso,
      HOODIE_DK,
    );
    R.add(
      T(
        new X(0.2 * k0, 0.012, 0.014),
        0,
        1.088,
        rH(1.09) * ZK + 0.003,
        1,
        1,
        1,
        -0.04,
      ),
      B.torso,
      HOODIE_LT,
    );
  }
  R.add(
    T(new C(rH(1.36), rH(1.2), 0.18, 8), 0, 1.28, 0, 1, 1, ZK),
    B.chest,
    HOODIE,
  );
  R.add(
    T(
      new C(tee ? 0.074 : 0.09, rH(1.36), 0.09, 8),
      0,
      1.405,
      0,
      1,
      1,
      ZK + 0.04,
    ),
    B.chest,
    HOODIE,
  );
  // the uOttawa crest and wordmark: a curved decal on the chest, alpha-tested
  {
    const y = 1.265;
    // The chest widens toward the shoulders. A straight decal cylinder sinks
    // into its upper half and leaves only fragments of the logo visible.
    const topRadius = rH(y + 0.1) + 0.014;
    const bottomRadius = rH(y - 0.1) + 0.014;
    R.add(
      T(new C(topRadius, bottomRadius, 0.2, 8, 1, true, -0.55, 1.1),
        0, y, 0, 1, 1, ZK),
      B.chest,
      PRINT,
      1,
    );
  }
  if (tee) {
    // crew neck: a ribbed ring round the base of the neck
    R.add(
      T(
        new THREE.TorusGeometry(0.064, 0.015, 4, 8).rotateX(PI / 2),
        0,
        1.452,
        0.004,
        1,
        1,
        0.92,
        0.12,
      ),
      B.chest,
      HOODIE_DK,
    );
  } else {
    // hood, down: a thick collar roll and the flap lying on the upper back
    R.add(
      T(
        new THREE.TorusGeometry(0.1, 0.05, 5, 8, PI * 1.2)
          .rotateX(-PI / 2)
          .rotateY(-0.1 * PI),
        0,
        1.44,
        0.0,
        1,
        1.1,
        0.95,
      ),
      B.hoodDown,
      HOODIE,
    );
    R.add(
      T(new S(0.13, 7, 5), 0, 1.36, -0.13, 1.05, 0.75, 0.42),
      B.hoodDown,
      HOODIE_DK,
    );
    R.add(
      T(new S(0.115, 7, 5), 0, 1.365, -0.125, 0.98, 0.7, 0.4),
      B.hoodDown,
      HOODIE,
    );
    // hood, up (only when toggled)
    R.add(
      T(
        new S(0.13, 10, 8, PI / 2 + 0.95, 2 * PI - 1.9, 0, 0.72 * PI),
        0,
        1.63,
        -0.01,
        1,
        1.08,
        1.05,
      ),
      B.hoodUp,
      HOODIE,
    );
  }
  // neck, head (skull + jaw + nose + ears), face, hair
  R.add(T(new C(0.046, 0.052, 0.11, 6), 0, 1.485, 0.0), B.neck, skin);
  R.add(T(new S(0.098, 8, 6), 0, 1.625, 0.0, 0.9, 1.06, 1.0), B.head, skin);
  R.add(
    T(new C(0.078, 0.046, 0.085, 6), 0, 1.55, 0.016, 1, 1, 1.05),
    B.head,
    skin,
  );
  R.add(
    T(
      new THREE.ConeGeometry(0.016, 0.04, 4).rotateX(PI / 2 + 0.35),
      0,
      1.6,
      0.098,
    ),
    B.head,
    shade(skin, 0.95),
  );
  for (const s of [1, -1]) {
    R.add(
      T(new S(0.022, 5, 4), 0.088 * s, 1.61, -0.005, 0.5, 1, 0.8),
      B.head,
      shade(skin, 0.93),
    );
    R.add(T(new X(0.022, 0.012, 0.01), 0.034 * s, 1.622, 0.088), B.head, EYE); // eyes
    if (fem) {
      R.add(
        T(
          new X(0.03, 0.006, 0.012),
          0.035 * s,
          1.647,
          0.09,
          1,
          1,
          1,
          0,
          0,
          -0.1 * s,
        ),
        B.head,
        hair,
      ); // finer brows
      R.add(
        T(
          new X(0.018, 0.1, 0.056),
          0.094 * s,
          1.607,
          0.014,
          1,
          1,
          1,
          0,
          0,
          0.06 * s,
        ),
        B.head,
        hair,
      ); // side locks to the jaw, over the ears
    } else {
      R.add(
        T(
          new X(0.032, 0.008, 0.012),
          0.035 * s,
          1.648,
          0.09,
          1,
          1,
          1,
          0,
          0,
          -0.1 * s,
        ),
        B.head,
        hair,
      ); // brows, a touch raised inside: friendly
      R.add(
        T(new X(0.01, 0.035, 0.022), 0.085 * s, 1.625, 0.018),
        B.head,
        hair,
      ); // sideburns
    }
  }
  R.add(T(new X(0.03, 0.006, 0.01), 0, 1.565, 0.086), B.head, LIP);
  R.add(
    T(
      new S(0.106, 8, 5, 0, 2 * PI, 0, 0.5 * PI).rotateX(-0.55),
      0,
      1.632,
      -0.012,
      0.95,
      1.05,
      1.06,
    ),
    B.head,
    hair,
  ); // cap, hairline up off the brow
  if (fem) {
    R.add(
      T(
        new S(0.103, 7, 5, PI * 0.9, PI * 1.2, PI * 0.28, PI * 0.5),
        0,
        1.622,
        -0.012,
        0.97,
        1.0,
        1.08,
      ),
      B.head,
      hair,
    ); // back and sides, down to the nape
    for (const [x, y, z, sx, sy, sz, ry, rz] of [
      [-0.03, 1.714, 0.045, 0.1, 0.034, 0.085, 0.25, 0.22],
      [0.045, 1.708, 0.05, 0.075, 0.034, 0.08, -0.25, -0.3],
      [0.0, 1.724, -0.005, 0.11, 0.04, 0.11, 0.4, 0],
    ])
      R.add(T(new X(1, 1, 1), x, y, z, sx, sy, sz, 0.25, ry, rz), B.head, hair); // a side-parted fringe swept across the brow
    // ponytail: gathered high at the back with a tie in the top's colour, the tail clear of the hood roll
    R.add(
      seg(v(0, 1.7, -0.075), v(0, 1.682, -0.135), 0.04, 0.033, 6),
      B.pony,
      hair,
    );
    R.add(
      seg(v(0, 1.688, -0.118), v(0, 1.68, -0.142), 0.037, 0.037, 6),
      B.pony,
      HOODIE,
    );
    R.add(
      seg(v(0, 1.69, -0.135), v(0, 1.64, -0.185), 0.034, 0.04, 6),
      B.pony,
      hair,
    );
    R.add(
      seg(v(0, 1.64, -0.185), v(0, 1.505, -0.2), 0.04, 0.015, 6),
      B.pony,
      hair,
    );
  } else {
    R.add(
      T(
        new S(0.1, 7, 5, PI * 0.9, PI * 1.2, PI * 0.3, PI * 0.42),
        0,
        1.62,
        -0.012,
        0.95,
        1.0,
        1.06,
      ),
      B.head,
      hair,
    ); // back and sides
    for (const [x, y, z, sx, sy, sz, ry] of [
      [-0.04, 1.712, 0.05, 0.07, 0.035, 0.07, 0.3],
      [0.03, 1.718, 0.045, 0.08, 0.04, 0.08, -0.2],
      [0.0, 1.725, 0.0, 0.1, 0.04, 0.1, 0.5],
      [0.06, 1.69, 0.07, 0.05, 0.03, 0.05, 0.2],
      [-0.065, 1.69, 0.068, 0.045, 0.03, 0.05, -0.3],
    ])
      R.add(T(new X(1, 1, 1), x, y, z, sx, sy, sz, 0.25, ry, 0), B.head, hair); // chunky tufts on top, swept forward
  }
  // arms: sleeves, elbows, cuffs (a tee: short sleeves over bare arms), hands (palm, curled fingers, thumb)
  for (const [s, k] of [
    [1, "L"],
    [-1, "R"],
  ]) {
    const x = SHOULDER[0] * s * (fem ? 0.945 : 1),
      uA = B["uArm" + k],
      fA = B["fArm" + k],
      hd = B["hand" + k];
    R.add(
      T(
        new S((tee ? 0.06 : 0.066) * aw, 6, 4),
        x * (tee ? 0.95 : 0.97),
        tee ? 1.368 : 1.385,
        0,
      ),
      uA,
      HOODIE,
    );
    if (tee) {
      R.add(
        seg(v(x, 1.375, 0), v(x, 1.262, 0), 0.063 * aw, 0.064 * aw, 6),
        uA,
        HOODIE,
      );
      R.add(
        seg(v(x, 1.27, 0), v(x, 1.245, 0), 0.065 * aw, 0.065 * aw, 6),
        uA,
        HOODIE_DK,
      ); // sleeve hem, above the elbow
      R.add(
        seg(v(x, 1.262, 0), v(x, 1.135, 0), 0.051 * aw, 0.046 * aw, 6),
        uA,
        skin,
      );
      R.add(T(new S(0.044 * aw, 6, 4), x, 1.13, 0), fA, skin);
      R.add(
        seg(v(x, 1.13, 0), v(x, 0.875, 0), 0.046 * aw, 0.035 * aw, 6),
        fA,
        skin,
      );
    } else {
      R.add(
        seg(v(x, 1.4, 0), v(x, 1.135, 0), 0.07 * aw, 0.06 * aw, 6),
        uA,
        HOODIE,
      );
      R.add(T(new S(0.06 * aw, 6, 4), x, 1.13, 0), fA, HOODIE);
      R.add(
        seg(v(x, 1.13, 0), v(x, 0.925, 0), 0.06 * aw, 0.055 * aw, 6),
        fA,
        HOODIE,
      );
      R.add(
        seg(v(x, 0.93, 0), v(x, 0.885, 0), 0.054 * aw, 0.052 * aw, 6),
        fA,
        HOODIE_DK,
      );
    }
    R.add(T(new X(0.03, 0.075, 0.072), x, 0.84, 0.004), hd, skin);
    R.add(
      T(
        new X(0.028, 0.055, 0.066),
        x - 0.002 * s,
        0.79,
        0.012,
        1,
        1,
        1,
        0.35,
        0,
        0,
      ),
      hd,
      skin,
    );
    R.add(
      T(
        new X(0.022, 0.045, 0.022),
        x + 0.004 * s,
        0.835,
        0.045,
        1,
        1,
        1,
        -0.4,
        0,
        0,
      ),
      hd,
      skin,
    );
    // legs: straight jeans, knee, hem over the sneaker; sneakers: chunky upper, toe cap, collar, light sole
    const lx = 0.095 * s,
      th = B["thigh" + k],
      sh = B["shin" + k],
      ft = B["foot" + k];
    R.add(
      seg(v(lx, 0.95, 0), v(lx, 0.49, 0), 0.088 * lw, 0.07 * lw, 7),
      th,
      DENIM,
    );
    R.add(T(new S(0.068 * lw, 6, 4), lx, 0.49, 0), sh, DENIM);
    R.add(
      seg(v(lx, 0.49, 0), v(lx, 0.12, 0), 0.068 * lw, 0.068 * lw, 7),
      sh,
      DENIM,
    );
    R.add(
      seg(v(lx, 0.14, 0), v(lx, 0.1, 0), 0.071 * lw, 0.072 * lw, 7),
      sh,
      DENIM_DK,
    );
    R.add(T(new X(0.108, 0.085, 0.2), lx, 0.065, 0.012), ft, SHOE);
    R.add(
      T(
        new C(0.054, 0.054, 0.108, 6, 1).rotateZ(PI / 2),
        lx,
        0.06,
        0.12,
        1,
        0.75,
        1,
      ),
      ft,
      SHOE,
    );
    R.add(
      T(new X(0.07, 0.03, 0.09), lx, 0.105, 0.045, 1, 1, 1, -0.25),
      ft,
      "#e4e2dc",
    ); // tongue / laces
    R.add(T(new X(0.118, 0.028, 0.29), lx, 0.014, 0.038), ft, SOLE);
  }
  // paraglider (fun mode): cardinal and white cells over a light frame, folded away unless gliding
  {
    const gy = 1.96,
      Rr = 1.5,
      n = 9;
    for (let i = 0; i < n; i++) {
      const a = (i - (n - 1) / 2) * 0.17,
        x = Math.sin(a) * Rr,
        y = gy + 0.9 + Math.cos(a) * Rr - Rr;
      R.add(
        T(new X(0.27, 0.05, 0.85), x, y, -0.05, 1, 1, 1, 0.08, 0, -a),
        B.glider,
        i % 2 ? WHITE : HOOD,
      );
    }
    const ex = Math.sin(0.68) * Rr,
      ey = gy + 0.9 + Math.cos(0.68) * Rr - Rr;
    for (const s of [1, -1])
      for (const z of [0.25, -0.3])
        R.add(
          seg(
            v(ex * s * 0.97, ey, z),
            v(0.24 * s, gy + 0.04, 0.06),
            0.006,
            0.006,
            3,
          ),
          B.glider,
          "#e8e2d6",
        );
    R.add(
      seg(v(-0.3, gy + 0.03, 0.06), v(0.3, gy + 0.03, 0.06), 0.014, 0.014, 5),
      B.glider,
      "#3a3d44",
    );
  }
  return R.geometry();
}

// One student: the skinned mesh, its bones, and the look controls (look swap = geometry swap; mesh and bones stay).
function buildStudent(seed, look) {
  const { R, B } = studentBones(),
    skin = skinOf(seed);
  let L = parseLook(look),
    hoodUp = false;
  R.parts.push(studentGeom(R.bones, B, skin, L));
  const mesh = R.build();
  B.glider.scale.setScalar(1e-4);
  const st = {
    mesh,
    B,
    skin,
    get look() {
      return L.str;
    },
    get hair() {
      return L.hair;
    },
    applyHood() {
      // the hood only exists on the hoodie; the ponytail tucks inside it when it is up
      const up = hoodUp && L.top === "h";
      B.hoodUp.scale.setScalar(up ? 1 : 1e-4);
      B.hoodDown.scale.setScalar(up ? 1e-4 : 1);
      B.pony.scale.setScalar(up ? 1e-4 : 1);
    },
    hood(up = true) {
      if (L.top !== "h") return;
      hoodUp = !!up;
      st.applyHood();
    },
    setLook(s, resetHood = false) {
      const N = parseLook(s);
      if (resetHood) hoodUp = false;
      if (N.str !== L.str) {
        L = N;
        const old = mesh.geometry;
        mesh.geometry = studentGeom(R.bones, B, skin, L);
        old.dispose();
      }
      st.applyHood();
      return L.str;
    },
  };
  st.applyHood();
  return st;
}

// ---------------------------------------------------------------- the bike (commuter / road hybrid)
// Bike-local frame: +z forward, origin on the ground midway between the tyre contacts.
const WR = 0.335,
  HUB = 0.51;
function bikeGeom() {
  const RH = v(0, WR, -HUB),
    FH = v(0, WR, HUB),
    BBp = v(0, 0.28, -0.08);
  const seatDir = v(0, Math.sin(1.274), -Math.cos(1.274)); // 73 degree seat tube
  const ankleLow = v(0, BBp.y - 0.17 + 0.075, BBp.z - 0.06); // ankle with the pedal at the bottom
  let s = 0.4,
    S;
  for (; s < 1; s += 0.005) {
    // saddle height: leg 96% straight at the bottom of the stroke
    S = BBp.clone()
      .addScaledVector(seatDir, s)
      .add(v(0, 0.035, 0));
    if (
      Math.hypot(S.y + 0.06 - ankleLow.y, S.z + 0.03 - ankleLow.z) >=
      0.96 * (LEG[0] + LEG[1])
    )
      break;
  }
  const ST = BBp.clone().addScaledVector(seatDir, 0.5); // seat tube top
  const axis = v(0, Math.sin(1.274), -Math.cos(1.274)); // steering axis (also 73 deg)
  const HB = v(0, 0.63, 0.43),
    HT = HB.clone().addScaledVector(axis, 0.16);
  const barY = S.y + 0.1,
    barZ = 0.31;
  return { RH, FH, BB: BBp, S, ST, axis, HB, HT, barY, barZ, gripX: 0.255 };
}

function buildBike(color) {
  const G = bikeGeom(),
    { RH, FH, BB, S, ST, axis, HB, HT, barY, barZ } = G;
  const R = new Rig(),
    B = {};
  B.root = R.bone("frame", null, 0, 0, 0);
  B.fork = R.bone("fork", B.root, HB.x, HB.y, HB.z);
  B.fWheel = R.bone("fWheel", B.fork, FH.x, FH.y, FH.z);
  B.rWheel = R.bone("rWheel", B.root, RH.x, RH.y, RH.z);
  B.crank = R.bone("crank", B.root, BB.x, BB.y, BB.z);
  B.pedalL = R.bone("pedalL", B.crank, 0.13, BB.y + 0.17, BB.z);
  B.pedalR = R.bone("pedalR", B.crank, -0.13, BB.y - 0.17, BB.z);
  const KP = v(0.06, 0.29, -0.17);
  B.kick = R.bone("kick", B.root, KP.x, KP.y, KP.z);
  const add = (g, b, c) => R.add(g, b, c);
  const P = (p, x = 0, y = 0, z = 0) => v(p.x + x, p.y + y, p.z + z);
  // frame
  add(seg(ST, HT, 0.019, 0.019, 7), B.root, color);
  add(seg(BB, HB, 0.024, 0.021, 7), B.root, color);
  add(seg(BB, P(ST, 0, 0.02, -0.006), 0.02, 0.019, 7), B.root, color);
  add(
    seg(
      HB.clone().addScaledVector(axis, -0.02),
      HT.clone().addScaledVector(axis, 0.02),
      0.027,
      0.027,
      8,
    ),
    B.root,
    color,
  );
  for (const s of [1, -1]) {
    add(seg(P(ST, 0.018 * s), P(RH, 0.05 * s), 0.011, 0.01, 5), B.root, color);
    add(
      seg(P(BB, 0.035 * s), P(RH, 0.055 * s), 0.013, 0.011, 5),
      B.root,
      color,
    );
  }
  add(
    seg(
      BB.clone().add(v(-0.09, 0, 0)),
      BB.clone().add(v(0.09, 0, 0)),
      0.03,
      0.03,
      8,
    ),
    B.root,
    color,
  ); // BB shell
  // seat post + saddle
  add(seg(ST, P(S, 0, -0.03, 0.01), 0.013, 0.013, 6), B.root, STEEL);
  add(
    T(
      new THREE.SphereGeometry(0.07, 10, 5),
      S.x,
      S.y,
      S.z - 0.025,
      1,
      0.38,
      1.05,
    ),
    B.root,
    BLACK,
  );
  add(
    T(new THREE.BoxGeometry(0.045, 0.03, 0.12), S.x, S.y + 0.003, S.z + 0.075),
    B.root,
    BLACK,
  );
  // fork, stem, flat bar, grips, headlight
  for (const s of [1, -1])
    add(
      seg(P(HB, 0.032 * s), P(FH, 0.048 * s), 0.014, 0.011, 6),
      B.fork,
      color,
    );
  add(
    seg(P(HB, 0.04, 0, 0), P(HB, -0.04, 0, 0), 0.018, 0.018, 6),
    B.fork,
    color,
  );
  const stemTop = HT.clone().addScaledVector(axis, 0.07);
  add(seg(HT, stemTop, 0.016, 0.016, 6), B.fork, BLACK);
  add(seg(stemTop, v(0, barY, barZ), 0.015, 0.015, 6), B.fork, BLACK);
  add(
    seg(v(-0.3, barY, barZ), v(0.3, barY, barZ), 0.011, 0.011, 6),
    B.fork,
    STEEL,
  );
  for (const s of [1, -1])
    add(
      seg(v(0.2 * s, barY, barZ), v(0.305 * s, barY, barZ), 0.017, 0.017, 6),
      B.fork,
      BLACK,
    );
  add(
    T(
      new THREE.CylinderGeometry(0.026, 0.02, 0.05, 8).rotateX(PI / 2),
      0,
      HT.y - 0.03,
      HT.z + 0.045,
    ),
    B.fork,
    "#efeadb",
  );
  {
    // front wire basket (the campus commuter signature): rims, uprights, a solid floor, two stays to the hub
    const W = 0.17,
      z0 = HT.z + 0.07,
      z1 = z0 + 0.25,
      y0 = HT.y - 0.055,
      y1 = y0 + 0.19,
      wr = 0.0045;
    const rect = (y) => {
      for (const [a, b] of [
        [
          [-W, z0],
          [W, z0],
        ],
        [
          [W, z0],
          [W, z1],
        ],
        [
          [W, z1],
          [-W, z1],
        ],
        [
          [-W, z1],
          [-W, z0],
        ],
      ])
        add(
          seg(v(a[0], y, a[1]), v(b[0], y, b[1]), wr * 1.4, wr * 1.4, 4),
          B.fork,
          BLACK,
        );
    };
    rect(y0);
    rect(y1);
    rect((y0 + y1) / 2);
    for (const x of [-W, -W / 3, W / 3, W])
      for (const z of [z0, z1])
        add(seg(v(x, y0, z), v(x, y1, z), wr, wr, 3), B.fork, BLACK);
    for (const z of [z0 + 0.08, z0 + 0.16])
      for (const x of [-W, W])
        add(seg(v(x, y0, z), v(x, y1, z), wr, wr, 3), B.fork, BLACK);
    add(
      T(new THREE.BoxGeometry(2 * W, 0.006, z1 - z0), 0, y0, (z0 + z1) / 2),
      B.fork,
      BLACK,
    );
    for (const x of [-1, 1])
      add(
        seg(
          v(0.05 * x, FH.y + 0.01, FH.z),
          v(0.1 * x, y0, z0 + 0.12),
          0.006,
          0.006,
          4,
        ),
        B.fork,
        BLACK,
      );
    add(
      seg(
        HT.clone().addScaledVector(axis, 0.02),
        v(0, y0, z0),
        0.008,
        0.008,
        4,
      ),
      B.fork,
      BLACK,
    );
  }
  // wheels: tyre, rim, hub, 16 spokes
  const wheel = (hub, bone) => {
    add(
      T(
        new THREE.TorusGeometry(WR - 0.021, 0.021, 6, 30).rotateY(PI / 2),
        hub.x,
        hub.y,
        hub.z,
      ),
      bone,
      TYRE,
    );
    add(
      T(
        new THREE.TorusGeometry(WR - 0.04, 0.009, 4, 30).rotateY(PI / 2),
        hub.x,
        hub.y,
        hub.z,
      ),
      bone,
      RIM,
    );
    add(seg(P(hub, -0.05), P(hub, 0.05), 0.019, 0.019, 8), bone, STEEL);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * 2 * PI,
        sd = i % 2 ? 1 : -1;
      add(
        seg(
          P(hub, 0.03 * sd, Math.sin(a) * 0.02, Math.cos(a) * 0.02),
          P(
            hub,
            0,
            Math.sin(a + 0.25 * sd) * (WR - 0.045),
            Math.cos(a + 0.25 * sd) * (WR - 0.045),
          ),
          0.0028,
          0.0028,
          3,
        ),
        bone,
        SPOKE,
      );
    }
  };
  wheel(FH, B.fWheel);
  wheel(RH, B.rWheel);
  add(
    T(
      new THREE.CylinderGeometry(0.042, 0.042, 0.008, 12).rotateZ(PI / 2),
      RH.x - 0.06,
      RH.y,
      RH.z,
    ),
    B.rWheel,
    STEEL,
  );
  // fenders (strips over each wheel) + rear reflector
  const fender = (hub, bone, a0, arc) =>
    add(
      T(
        new THREE.TorusGeometry(WR + 0.03, 0.012, 4, 14, arc)
          .scale(1, 1, 2.4)
          .rotateZ(a0)
          .rotateY(PI / 2),
        hub.x,
        hub.y,
        hub.z,
      ),
      bone,
      BLACK,
    );
  fender(RH, B.root, -0.25, 2.1);
  fender(FH, B.fork, 0.75, 1.9);
  add(
    T(
      new THREE.BoxGeometry(0.045, 0.03, 0.012),
      0,
      RH.y + Math.sin(0.5) * (WR + 0.035),
      RH.z - Math.cos(0.5) * (WR + 0.035),
      1,
      1,
      1,
      -1.0,
    ),
    B.root,
    "#c3201c",
  );
  // drivetrain: chainring, chain, cranks, pedals
  add(
    T(
      new THREE.CylinderGeometry(0.095, 0.095, 0.008, 18).rotateZ(PI / 2),
      BB.x - 0.065,
      BB.y,
      BB.z,
    ),
    B.crank,
    STEEL,
  );
  for (const s of [1, -1])
    add(
      seg(P(BB, -0.066, 0.095 * s), P(RH, -0.062, 0.042 * s), 0.005, 0.005, 4),
      B.root,
      CHAIN,
    );
  add(
    seg(P(BB, -0.085), P(BB, -0.085, -0.17), 0.013, 0.011, 6),
    B.crank,
    STEEL,
  );
  add(seg(P(BB, 0.085), P(BB, 0.085, 0.17), 0.013, 0.011, 6), B.crank, STEEL);
  add(
    T(new THREE.BoxGeometry(0.085, 0.022, 0.07), 0.15, BB.y + 0.17, BB.z),
    B.pedalL,
    BLACK,
  );
  add(
    T(new THREE.BoxGeometry(0.085, 0.022, 0.07), -0.15, BB.y - 0.17, BB.z),
    B.pedalR,
    BLACK,
  );
  // kickstand (left side): built pointing down; the bone swings it up along the chainstay
  const kd = v(0.22, -1, -0.12).normalize(),
    th = 0.12,
    tn = Math.tan(th);
  const KL = (KP.x * tn - KP.y) / (kd.y - kd.x * tn); // reaches the ground with the bike leaned 0.12 rad onto it
  add(
    seg(KP, KP.clone().addScaledVector(kd, KL), 0.011, 0.009, 5),
    B.kick,
    STEEL,
  );
  add(
    T(
      new THREE.BoxGeometry(0.03, 0.012, 0.05),
      KP.x + kd.x * KL,
      KP.y + kd.y * KL + 0.004,
      KP.z + kd.z * KL,
    ),
    B.kick,
    STEEL,
  );
  const mesh = R.build();
  B.kickUp = new Q().setFromUnitVectors(kd, v(0.03, 0.12, -1).normalize());
  return { mesh, B, G, parkRoll: -th };
}

// ---------------------------------------------------------------- posing
const _E = new THREE.Euler();
const qe = (q, x, y, z, o = "XYZ") => q.setFromEuler(_E.set(x, y, z, o));
const newPose = () => ({
  q: POSE_BONES.map(() => new Q()),
  hp: v(0, 0.95, 0),
  x: new Float32Array(4),
});
function blendPose(out, a, b, w) {
  for (let i = 0; i < out.q.length; i++) out.q[i].copy(a.q[i]).slerp(b.q[i], w);
  out.hp.lerpVectors(a.hp, b.hp, w);
  return out;
}

// Two-bone IK. S joint and T target in rider-root space, Qp the parent's root-space rotation. Bones hang along
// their local -Y; their +Z faces `zDir` (knees forward, elbows back => pass the negated pole).
const _d = v(),
  _p = v(),
  _ue = v(),
  _ul = v(),
  _x = v(),
  _y = v(),
  _z = v(),
  _mm = new THREE.Matrix4(),
  _wa = new Q(),
  _wb = new Q(),
  _zp = v();
function boneWorld(out, dir, zDir) {
  _y.copy(dir).negate();
  _z.copy(zDir).addScaledVector(_y, -zDir.dot(_y));
  if (_z.lengthSq() < 1e-8) _z.set(0, 0, 1).addScaledVector(_y, -_y.z);
  _z.normalize();
  _x.crossVectors(_y, _z);
  return out.setFromRotationMatrix(_mm.makeBasis(_x, _y, _z));
}
function ik2(S, Tg, pole, L1, L2, Qp, qa, qb, zSign, wbOut) {
  _d.subVectors(Tg, S);
  let dist = _d.length();
  _d.divideScalar(dist || 1);
  dist = clamp(dist, Math.abs(L1 - L2) + 0.03, (L1 + L2) * 0.999);
  const ca = clamp((L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist), -1, 1),
    sa = Math.sqrt(1 - ca * ca);
  _p.copy(pole).addScaledVector(_d, -pole.dot(_d)).normalize();
  _ue.copy(_d).multiplyScalar(ca).addScaledVector(_p, sa);
  _ul.copy(_d).multiplyScalar(dist).addScaledVector(_ue, -L1).normalize();
  _zp.copy(_p).multiplyScalar(zSign);
  boneWorld(_wa, _ue, _zp);
  boneWorld(_wb, _ul, _zp);
  qa.copy(Qp).invert().multiply(_wa);
  qb.copy(_wa).invert().multiply(_wb);
  if (wbOut) wbOut.copy(_wb);
}

// ---------------------------------------------------------------- avatar + controller
const STAND = v(0.45, 0, 0.02); // where you stand beside the bike (its left, kickstand side), bike-local
const FRONT = 0.3; // the collision point (the app's `pos`) sits this far ahead of the bike's middle
const MOUNT_T = 0.45,
  DISMOUNT_T = 0.4;

// Another player: the student uses the same rig and poses as the local avatar. A remote rider uses poseRide with a bike.
const REMOTE_ROPE = v(0, 0.86, 0.5).normalize(),
  _remoteFlight = newPose(); // other players' webs are not drawn: their arm reaches up and ahead
export function remoteStudent(scene, seed, look) {
  const st = buildStudent(seed, look),
    bones = POSE_BONES.map((n) => st.B[n]),
    P = newPose();
  let phase = 0,
    was = 0,
    ease = 1;
  const Lg = { ph: 0, G: gaitOf(0, {}) },
    T2 = newPose();
  const RG = bikeGeom(),
    RIDE_REMOTE = v(0, RG.S.y - 0.84, RG.S.z + 0.03);
  const gripL = v(RG.gripX, RG.barY, RG.barZ).sub(RIDE_REMOTE);
  const gripR = v(-RG.gripX, RG.barY, RG.barZ).sub(RIDE_REMOTE);
  const pedalL = v(),
    pedalR = v();
  const remoteBikeState = { stand: 0, crank: 0, steer: 0 };
  scene.add(st.mesh);
  return {
    mesh: st.mesh,
    get look() {
      return st.look;
    },
    setLook(look) {
      return st.setLook(look, true);
    }, // pooled rigs are handed from player to player: a full reset (no look = the default)
    // mode: 0 on the ground, 1 in the air, 2 on a web, 3 gliding, 4 on a wall, 5 hanging, 6 riding.
    // from a ledge. vy: their vertical speed. The pose eases from one to the next, so a late or missing update never pops.
    update(dt, t, x, y, z, yaw, speed, mode = 0, vy = 0) {
      phase = strideClock(Lg, speed, dt);
      if (mode === 6) {
        remoteBikeState.crank += (speed * dt) / WR / 2.8;
        const ca = Math.cos(remoteBikeState.crank),
          sa = Math.sin(remoteBikeState.crank);
        pedalL
          .set(0.12, RG.BB.y + 0.17 * ca + 0.07, RG.BB.z + 0.17 * sa - 0.06)
          .sub(RIDE_REMOTE);
        pedalR
          .set(-0.12, RG.BB.y - 0.17 * ca + 0.07, RG.BB.z - 0.17 * sa - 0.06)
          .sub(RIDE_REMOTE);
        poseRide(T2, gripL, gripR, pedalL, pedalR, remoteBikeState);
      } else if (mode === 2) poseSwing(T2, REMOTE_ROPE, seed & 1, vy, t);
      else if (mode === 3) poseGlide(T2, t);
      else if (mode === 5) poseHang(T2, t, HANG_Y, 0, 0);
      else if (mode === 4) poseLoco(T2, phase, Math.max(speed, 10), t);
      else if (mode === 1) {
        poseAir(T2, vy, t);
        const fly = smooth(9, 13, Math.hypot(speed, Math.max(0, -vy) * 0.6)); // flung off a web or falling far: the flight poses, one kind per player
        if (fly > 0.01)
          blendPose(T2, T2, poseFlight(_remoteFlight, vy, t, seed % 3), fly);
      } else poseLoco(T2, phase, speed, t);
      if (mode !== was) {
        was = mode;
        ease = 0;
      }
      ease = Math.min(1, ease + dt * 7);
      if (ease >= 1) blendPose(P, T2, T2, 0);
      else blendPose(P, P, T2, Math.min(1, dt * 14));
      const g = mode === 3 ? 1 : 1e-4;
      if (st.B.glider.scale.x !== g) st.B.glider.scale.setScalar(g);
      for (let i = 0; i < bones.length; i++) bones[i].quaternion.copy(P.q[i]);
      st.B.hips.position.copy(P.hp);
      st.mesh.position.set(
        x,
        y + (mode === 6 ? RIDE_REMOTE.y : 0),
        z + (mode === 6 ? RIDE_REMOTE.z - FRONT : 0),
      );
      st.mesh.rotation.y = yaw;
    },
  };
}

export function remoteBike(scene) {
  const bike = buildBike(FRAMES[0]);
  scene.add(bike.mesh);
  let wheel = 0;
  return {
    mesh: bike.mesh,
    update(dt, speed) {
      wheel += (speed * dt) / WR;
      bike.B.fWheel.quaternion.setFromAxisAngle(v(1, 0, 0), wheel);
      bike.B.rWheel.quaternion.setFromAxisAngle(v(1, 0, 0), wheel);
      bike.B.crank.quaternion.setFromAxisAngle(v(1, 0, 0), wheel / 2.8);
      bike.mesh.position.z = -FRONT;
    },
  };
}

export function createAvatar({
  scene,
  ground,
  spotFree = () => true,
  seed = 11,
  bikeColor = null,
  hood = false,
  look = null,
}) {
  const st = buildStudent(seed, look ?? storedLook()),
    bk = buildBike(bikeColor ?? FRAMES[0]);
  const { B } = st,
    K = bk.B,
    G = bk.G;
  scene.add(st.mesh, bk.mesh);
  const bones = POSE_BONES.map((n) => B[n]);
  const RIDE = v(0, G.S.y - 0.84, G.S.z + 0.03);

  // state
  let mode = "foot",
    m = 0,
    standW = 0,
    wantOff = false,
    pos = null,
    footFacing = 0;
  const bike = {
    x: 0,
    z: 0,
    y: 0,
    hf: 0,
    hr: 0,
    hopY: 0,
    hopV: 0,
    yaw: 0,
    pitch: 0,
    roll: bk.parkRoll,
    steer: 0.3,
    wheel: 0,
    crank: 0,
    kick: 1,
    v: 0,
    pedal: 0,
    stand: 0,
    pop: 1,
  };
  const startOff = v(),
    riderPos = v(),
    riderQ = new Q(),
    qF = new Q(),
    qY = new Q(),
    tmp = v(),
    tmp2 = v();
  let startYaw = 0,
    phase = 0,
    hit = 0;
  const Lg = { ph: 0, G: gaitOf(0, {}) };
  const loco = newPose(),
    stand = newPose(),
    ride = newPose(),
    out = newPose(),
    target = newPose();
  const tiltQ = new Q(),
    localQ = new Q(),
    flipQ = new Q();
  let modeWas = "",
    modeT = 0,
    gl = 0,
    glV = 0;

  // HUD hint ("E  ride" / "B  call bike")
  const hint = document.createElement("div");
  hint.className = "bike-hint key-hint"; // (hud.css hides it outside the game)
  hint.style.cssText =
    "position:fixed;left:50%;bottom:calc(64px + env(safe-area-inset-bottom, 0px));transform:translateX(-50%);z-index:2;pointer-events:none;font-size:13px;line-height:1;letter-spacing:.28em;text-transform:uppercase;color:var(--ink);text-shadow:0 1px 3px rgb(6 8 20 / .55);transition:opacity .2s;opacity:0";
  document.body.append(hint);
  let hintText = "";
  const setHint = (s) => {
    if (s !== hintText) {
      hintText = s;
      if (s) hint.innerHTML = s;
      hint.style.opacity = s ? "1" : "0";
    }
  };

  const fwdOf = (yaw, out) => out.set(Math.sin(yaw), 0, Math.cos(yaw));
  // Wheel contacts follow the ground: each tyre sits as low as it can without any point of its rim profile
  // going under the ground ahead of or behind its hub (so curbs, steps and hollows push it up, never through).
  const PROFILE = [-0.3, -0.22, -0.12, 0, 0.12, 0.22, 0.3];
  const contact = (x, z, fx, fz, ref) => {
    // ref: the wheel's current contact height (steps up at most a stair)
    let hub = -1e9;
    for (const s of PROFILE)
      hub = Math.max(
        hub,
        ground(x + fx * s, z + fz * s, ref) + Math.sqrt(WR * WR - s * s),
      );
    return hub - WR;
  };
  const heights = () => {
    const fx = Math.sin(bike.yaw),
      fz = Math.cos(bike.yaw);
    return [
      contact(bike.x + fx * HUB, bike.z + fz * HUB, fx, fz, bike.hf),
      contact(bike.x - fx * HUB, bike.z - fz * HUB, fx, fz, bike.hr),
    ];
  };
  const TYRE = Array.from({ length: 36 }, (_, i) => (Math.PI * 2 * i) / 36); // the whole tyre: kerbs and step risers meet its front, not just its bottom
  const pose = () => {
    // y and pitch that put both hubs WR over their contacts, then lift by any tyre point still inside
    const p = Math.asin(
      Math.max(-0.6, Math.min(0.6, (bike.hf - bike.hr) / (2 * HUB))),
    );
    bike.pitch = p;
    bike.y = (bike.hf + bike.hr) / 2 + WR * (1 - Math.cos(p));
    // exact check in the bike's frame (yaw, pitch, roll as the mesh is posed): tyre points vs the ground below them
    const cy = Math.cos(bike.yaw),
      sy = Math.sin(bike.yaw),
      cp = Math.cos(p),
      sp = Math.sin(p),
      cr = Math.cos(bike.roll),
      sr = Math.sin(bike.roll);
    let lift = 0;
    for (const hz of [HUB, -HUB])
      for (const a of TYRE) {
        const ly = WR + WR * Math.sin(a),
          lz = hz + WR * Math.cos(a);
        const x = -ly * sr,
          y = ly * cr * cp + lz * sp,
          z = -ly * cr * sp + lz * cp;
        lift = Math.max(
          lift,
          ground(
            bike.x + x * cy + z * sy,
            bike.z - x * sy + z * cy,
            hz > 0 ? bike.hf : bike.hr,
          ) -
            (bike.y + y),
        );
      }
    bike.y += lift + 0.02;
  };
  const park = (x, z, yaw) => {
    bike.x = x;
    bike.z = z;
    bike.yaw = yaw;
    bike.v = 0;
    bike.hf = bike.hr = pos ? pos.y : ground(x, z); // parked beside you: on whatever you stand on
    [bike.hf, bike.hr] = heights();
    pose();
  };
  const toBikeLocal = (p, out) => {
    // yaw-only bike frame
    const dx = p.x - bike.x,
      dz = p.z - bike.z,
      c = Math.cos(bike.yaw),
      s = Math.sin(bike.yaw);
    return out.set(dx * c - dz * s, p.y - bike.y, dx * s + dz * c);
  };
  const dist = () => (pos ? Math.hypot(pos.x - bike.x, pos.z - bike.z) : 99);

  const api = {
    body: st.mesh,
    bikeMesh: bk.mesh,
    bones: B,
    bikeBones: K,
    blob: new THREE.Object3D(), // kit.js hides a contact-shadow mesh by this name; this version has none
    get riding() {
      return mode !== "foot";
    },
    get mode() {
      return mode;
    },
    get busy() {
      return mode !== "foot";
    },
    get speed() {
      return Math.abs(bike.v);
    },
    get yaw() {
      return bike.yaw;
    },
    get rideAmount() {
      return mode === "foot" ? 0 : smooth(0.45, 1, m);
    },
    get bike() {
      return bike;
    },
    attach(p, facing) {
      pos = p;
      footFacing = facing;
    },
    hood(up = true) {
      st.hood(up);
    }, // nothing to raise on a tee
    get look() {
      return st.look;
    },
    // the customiser: swaps the student's geometry in place (same mesh, bones, pose and bike), so it is fine on every click
    setLook(s) {
      return st.setLook(s);
    },
    mount() {
      if (mode !== "foot" || !pos || dist() > 2.0) return false;
      mode = "mount";
      m = 0;
      wantOff = false;
      toBikeLocal(riderPos.copy(pos), startOff);
      startYaw = Math.atan2(
        Math.sin(footFacing - bike.yaw),
        Math.cos(footFacing - bike.yaw),
      );
      fwdOf(bike.yaw, tmp);
      pos.set(bike.x + tmp.x * FRONT, bike.y, bike.z + tmp.z * FRONT);
      return true;
    },
    dismount() {
      if (mode !== "ride") return false;
      if (Math.abs(bike.v) > 1.2) {
        wantOff = true;
        return true;
      } // brake to a stop first
      mode = "dismount";
      m = 1;
      wantOff = false;
      bike.v = 0;
      return true;
    },
    toggle() {
      return mode === "foot" ? api.mount() : api.dismount();
    },
    hop() {
      if (mode === "ride" && bike.hopY === 0 && bike.hopV === 0)
        bike.hopV = 4.3;
    }, // ~0.42 m clear of the ground
    // B: the bike arrives parked beside you (the nearest free spot: right side first, ready to mount)
    whistle(instant = false) {
      if (mode !== "foot" || !pos) return false;
      const f = footFacing,
        c0 = Math.cos(f),
        s0 = Math.sin(f),
        tries = [];
      // [right, forward] offsets in the player's frame + bike yaw: right side first (you stand at its kickstand
      // side, ready to mount), then left (turned round so the kickstand side still faces you), behind, ahead
      for (const k of [1, 1.6, 2.4])
        tries.push(
          [STAND.x * k, 0, 0],
          [-STAND.x * k, 0, PI],
          [0, -1.5 * k, PI / 2],
          [0, 1.7 * k, PI / 2],
        );
      for (const [rt, fw, dy] of tries) {
        const yaw = f + dy,
          x = pos.x - c0 * rt + s0 * fw,
          z = pos.z + s0 * rt + c0 * fw;
        const fx = Math.sin(yaw) * HUB,
          fz = Math.cos(yaw) * HUB;
        if (
          spotFree(x, z, pos) &&
          spotFree(x + fx, z + fz, pos) &&
          spotFree(x - fx, z - fz, pos)
        ) {
          const hf = ground(x + fx, z + fz),
            hr = ground(x - fx, z - fz);
          if (Math.abs(hf - hr) > 0.45) continue;
          park(x, z, yaw);
          bike.kick = 1;
          bike.roll = bk.parkRoll;
          bike.steer = 0.3;
          bike.pop = instant ? 1 : 0;
          return true;
        }
      }
      park(pos.x, pos.z, f);
      bike.pop = instant ? 1 : 0; // nowhere free: drop it right here
      return true;
    },
    // keep the walking player out of the parked bike (a capsule between the hubs)
    pushOut(p) {
      if (mode !== "foot") return;
      fwdOf(bike.yaw, tmp);
      const t = clamp(
        (p.x - bike.x) * tmp.x + (p.z - bike.z) * tmp.z,
        -HUB - 0.1,
        HUB + 0.1,
      );
      const dx = p.x - (bike.x + tmp.x * t),
        dz = p.z - (bike.z + tmp.z * t),
        d = Math.hypot(dx, dz),
        R = 0.42;
      if (d < R && d > 1e-4) {
        p.x += (dx / d) * (R - d);
        p.z += (dz / d) * (R - d);
      }
    },

    // Riding input + physics; moves `pos` (x, z, y). Called instead of walking while busy.
    ride(dt, held) {
      // held: { forward, back, left, right, sprint }, resolved from Settings by kit.js
      fwdOf(bike.yaw, tmp);
      if (mode === "mount" || mode === "dismount") {
        bike.v = damp(bike.v, 0, 10, dt);
      } else {
        const thr = !wantOff && held.forward,
          brk = wantOff || held.back;
        const steerIn = (held.left ? 1 : 0) - (held.right ? 1 : 0);
        const sprint = thr && held.sprint;
        const top = sprint ? 13 : 9.5,
          acc = sprint ? 3.8 : 2.8;
        let v0 = bike.v;
        if (thr && v0 < top)
          v0 = Math.min(
            top,
            v0 + acc * dt * (1 - (0.55 * Math.max(0, v0)) / top),
          );
        else if (thr && v0 > top) v0 = Math.max(top, v0 - 1.2 * dt);
        if (brk)
          v0 =
            v0 > 0
              ? Math.max(0, v0 - 6.5 * dt)
              : Math.max(-1.3, v0 - 1.6 * dt * (wantOff ? 0 : 1));
        if (!thr && !brk)
          v0 -=
            Math.sign(v0) *
            Math.min(Math.abs(v0), (0.12 + 0.004 * v0 * v0) * dt); // coast
        v0 -= 9.81 * Math.sin(bike.pitch) * 0.55 * dt; // slopes
        bike.v = v0;
        const av = Math.abs(v0);
        const w =
          ((steerIn * 2.4) / (1 + 0.28 * av)) *
          Math.min(1, av / 1.2) *
          Math.sign(v0 || 1);
        bike.yaw += w * dt;
        bike.stand = damp(bike.stand, sprint ? 1 : 0, 5, dt);
        const rollT =
          clamp(((-v0 * w) / 9.81) * 1.15, -0.436, 0.436) +
          bike.stand * 0.07 * Math.sin(bike.crank);
        bike.roll = damp(bike.roll, rollT, 5, dt);
        bike.steer = damp(
          bike.steer,
          clamp(
            av > 0.4
              ? Math.atan((w * 2 * HUB) / Math.max(av, 1)) + steerIn * 0.05
              : steerIn * 0.45,
            -0.6,
            0.6,
          ),
          10,
          dt,
        );
        bike.pedal = thr && v0 > 0.1 ? 1 : 0;
        if (wantOff && av < 1.2) api.dismount();
        api._sprint = sprint;
      }
      fwdOf(bike.yaw, tmp);
      bike.x += tmp.x * bike.v * dt;
      bike.z += tmp.z * bike.v * dt;
      pos.set(bike.x + tmp.x * FRONT, bike.y, bike.z + tmp.z * FRONT);
      return { sprint: !!api._sprint && mode === "ride" };
    },

    // After the world's collision pushed `pos` around: carry the bike with it, bounce off hard hits, settle on the
    // ground, then pose bike + rider. `s`: { pos, prePos, vel, facing, lean, speed, sprint }
    update(dt, t, s) {
      pos = s.pos;
      if (mode === "ride") {
        fwdOf(bike.yaw, tmp);
        const cx = pos.x - s.prePos.x,
          cz = pos.z - s.prePos.z,
          back = -(cx * tmp.x + cz * tmp.z);
        if (back > 1e-4 && bike.v > 0) {
          // pushed back by a wall or trunk
          const frac = back / Math.max(bike.v * dt, 1e-4);
          if (frac > 0.5 && bike.v > 2.5) {
            bike.v = -0.22 * bike.v;
            hit = 1;
          } // hard hit: stop and bounce
          else bike.v *= 1 - Math.min(1, frac) * (bike.v < 2.5 ? 1 : 0.6);
        }
        bike.x = pos.x - tmp.x * FRONT;
        bike.z = pos.z - tmp.z * FRONT;
        // wheels rise at once and settle smoothly: the damping can lag going down, never into the ground
        const [hf, hr] = heights();
        bike.hf = Math.max(hf, damp(bike.hf, hf, 14, dt));
        bike.hr = Math.max(hr, damp(bike.hr, hr, 14, dt));
        pose();
        if (bike.hopV > 0 || bike.hopY > 0) {
          // bunny hop: the whole bike leaves the ground, nose a little high
          bike.hopV -= 22 * dt;
          bike.hopY = Math.max(0, bike.hopY + bike.hopV * dt);
          if (bike.hopY === 0) bike.hopV = 0;
          bike.y += bike.hopY;
          bike.pitch += bike.hopY * 0.35;
        }
        pos.y = bike.y;
      } else if (mode !== "foot") {
        // mounting / dismounting: the bike stays put, pos sits on its nose
        fwdOf(bike.yaw, tmp);
        pos.set(bike.x + tmp.x * FRONT, bike.y, bike.z + tmp.z * FRONT);
      }
      hit = Math.max(0, hit - dt * 3);

      // transitions
      if (mode === "mount") {
        m = Math.min(1, m + dt / MOUNT_T);
        if (m >= 1) mode = "ride";
      }
      if (mode === "dismount") {
        m = Math.max(0.45, m - (dt * 0.55) / DISMOUNT_T);
        if (m <= 0.45) {
          // standing beside the parked bike: hand control back to walking
          mode = "foot";
          standW = 1;
          bike.v = 0;
          bike.stand = 0;
          qY.setFromAxisAngle(_y.set(0, 1, 0), bike.yaw);
          tmp2.copy(STAND).applyQuaternion(qY);
          pos.set(
            bike.x + tmp2.x,
            ground(bike.x + tmp2.x, bike.z + tmp2.z, bike.y),
            bike.z + tmp2.z,
          );
          s.vel?.set(0, 0, 0);
          footFacing = bike.yaw;
        }
      }
      if (mode === "foot") footFacing = s.facing;
      const onBike = mode === "foot" ? 0 : smooth(0.45, 1, m);
      bike.kick =
        mode === "foot" ? damp(bike.kick, 1, 12, dt) : 1 - smooth(0.6, 0.95, m);
      if (mode !== "ride") {
        bike.roll = damp(bike.roll, bk.parkRoll * bike.kick, 10, dt);
        bike.steer = damp(bike.steer, 0.3 * bike.kick, 8, dt);
        bike.pedal = 0;
        if (mode === "foot") bike.v = 0;
      }

      // wheels + crank (freewheel: when coasting the cranks settle level)
      bike.wheel += (bike.v * dt) / WR;
      if (bike.pedal) bike.crank += (bike.v * dt) / WR / 2.8;
      else if (mode !== "mount") {
        const level = Math.round((bike.crank - PI / 2) / PI) * PI + PI / 2;
        bike.crank = damp(bike.crank, level, 4, dt);
      }
      bike.pop = Math.min(1, bike.pop + dt / 0.35);

      // bike transform + bones
      const bm = bk.mesh;
      bm.position.set(bike.x, bike.y, bike.z);
      bm.rotation.set(-bike.pitch, bike.yaw, bike.roll, "YXZ");
      const pp = bike.pop,
        ps =
          pp >= 1
            ? 1
            : 1 + Math.sin(pp * PI) * 0.15 - (1 - pp) * (1 - pp) * 0.9;
      bm.scale.setScalar(ps);
      K.fork.quaternion.setFromAxisAngle(G.axis, bike.steer);
      K.fWheel.quaternion.setFromAxisAngle(_x.set(1, 0, 0), bike.wheel);
      K.rWheel.quaternion.setFromAxisAngle(_x, bike.wheel);
      K.crank.quaternion.setFromAxisAngle(_x, bike.crank);
      K.pedalL.quaternion.setFromAxisAngle(_x, -bike.crank);
      K.pedalR.quaternion.copy(K.pedalL.quaternion);
      K.kick.quaternion.identity().slerp(K.kickUp, 1 - bike.kick);

      // ----- rider
      const vel = s.vel,
        sp = mode === "foot" ? Math.hypot(vel.x, vel.z) : 0,
        F = s.fx ?? {},
        fm = mode === "foot" ? (F.mode ?? (s.air ? "air" : "ground")) : "bike";
      const fx = Math.sin(s.facing),
        fz = Math.cos(s.facing),
        along = sp > 0.05 ? (vel.x * fx + vel.z * fz) / sp : 1;
      phase = strideClock(
        Lg,
        fm === "wall" ? Math.max(sp, 9) : sp,
        dt,
        along < -0.3 && fm === "ground",
      );
      if (fm !== modeWas) {
        modeWas = fm;
        modeT = 0;
      }
      modeT += dt;

      // root: yaw + lean, then (on foot) a tilt toward the web, a roll off the wall, a flip, all about a pivot in the body
      let pivotH = 1.0;
      if (mode === "foot") {
        _tq.identity(); // world-space tilt: hang off the web (the body lines up with the rope)
        if ((fm === "swing" || fm === "zip") && F.hook) {
          tmp
            .set(F.hook.x - pos.x, F.hook.y - pos.y - 1.45, F.hook.z - pos.z)
            .normalize();
          _tq.setFromUnitVectors(
            _y.set(0, 1, 0),
            tmp2
              .set(0, 1, 0)
              .lerp(tmp, fm === "zip" ? 0.15 : 0.7)
              .normalize(),
          );
          pivotH = fm === "zip" ? 1.1 : 1.45;
        } else if (fm === "launch") {
          // diving along the flight, coming upright to land
          tmp.set(vel.x, s.vy ?? 0, vel.z).normalize();
          _tq.setFromUnitVectors(
            _y.set(0, 1, 0),
            tmp2
              .set(0, 1, 0)
              .lerp(tmp, 0.6 * (1 - smooth(0.7, 1, F.launch ?? 0)))
              .normalize(),
          );
        }
        tiltQ.slerp(_tq, 1 - Math.exp(-(fm === "launch" ? 16 : 10) * dt));
        // body-local: roll the feet onto the wall, pitch into the glide
        const roll = fm === "wall" && !F.vert ? (F.wallSide ?? 0) * 0.62 : 0,
          pitch = fm === "glide" ? 0.14 : fm === "wall" && F.vert ? -0.12 : 0;
        localQ.slerp(
          _qa.setFromEuler(_E.set(pitch, 0, roll)),
          1 - Math.exp(-12 * dt),
        );
        // somersaults: the double-jump flip, and the landing roll (forward, about the tucked body's middle, low down)
        const rollA =
          fm === "roll" ? 2 * PI * smooth(0.1, 0.8, F.roll ?? 0) : 0;
        if (fm === "roll") pivotH = 0.45;
        {
          // flips: 0 front, 1 back, 2 side (a cartwheel), 3 a flat 360 (corkscrew); the landing roll goes forward
          const kind = F.flip > 0 ? (F.flipKind ?? 0) : 0,
            a = F.flip > 0 ? 2 * PI * smooth(0, 1, F.flip) : rollA;
          if (kind === 1) flipQ.setFromAxisAngle(_x.set(1, 0, 0), -a);
          else if (kind === 2)
            flipQ.setFromAxisAngle(_x.set(0, 0, 1), a * (F.flipSide ?? 1));
          else if (kind === 3)
            flipQ.setFromAxisAngle(_x.set(0, 1, 0), a * (F.flipSide ?? 1));
          else flipQ.setFromAxisAngle(_x.set(1, 0, 0), a);
        }
        riderQ
          .setFromEuler(_E.set(0, s.facing, s.lean * 0.6, "YXZ"))
          .premultiply(tiltQ)
          .multiply(localQ)
          .multiply(flipQ);
        riderPos.set(0, pivotH, 0).applyQuaternion(riderQ).negate().add(pos);
        riderPos.y += pivotH;
        if (fm === "hang" || fm === "climb")
          riderPos.addScaledVector(
            _off.set(fx, 0, fz),
            0.2 * (fm === "hang" ? 1 : 1 - smooth(0.5, 1, F.climb)),
          ); // chest to the wall
        _qh.copy(riderQ).invert();
      }

      // bike points in rider-root space for the stand / ride poses
      const grip = (sx, o) => {
        // grip (steered) in bike-local
        o.set(G.gripX * sx, G.barY, G.barZ)
          .sub(G.HB)
          .applyAxisAngle(G.axis, bike.steer)
          .add(G.HB);
        return o;
      };
      if (mode !== "foot" || standW > 0) {
        poseStand(
          stand,
          grip(1, _gA)
            .sub(STAND)
            .add(_off.set(-0.02, 0.02, -0.05)),
          _gB.set(0, G.S.y + 0.03, G.S.z - 0.02).sub(STAND),
        );
      }
      if (mode !== "foot") {
        poseLoco(loco, phase, 0, t);
        const ca = Math.cos(bike.crank),
          sa = Math.sin(bike.crank),
          BBp = G.BB;
        // pedal axle (bike-local), then ankle = a little above and behind the ball of the foot
        _pL
          .set(0.12, BBp.y + 0.17 * ca, BBp.z + 0.17 * sa)
          .add(_off.set(0, 0.07, -0.06))
          .sub(RIDE);
        _pR
          .set(-0.12, BBp.y - 0.17 * ca, BBp.z - 0.17 * sa)
          .add(_off.set(0, 0.07, -0.06))
          .sub(RIDE);
        poseRide(
          ride,
          grip(1, _gA)
            .sub(RIDE)
            .add(_off.set(-0.015, 0.02, -0.05)),
          grip(-1, _gB)
            .sub(RIDE)
            .add(_off.set(0.015, 0.02, -0.05)),
          _pL,
          _pR,
          bike,
        );
      }

      let bump = 0;
      if (mode === "foot") {
        // the pose for what the body is doing, then eased toward (fast, so cycles keep their snap; slower right after a change)
        const ropeL = F.hook
          ? tmp
              .set(F.hook.x - pos.x, F.hook.y - pos.y - 1.45, F.hook.z - pos.z)
              .applyQuaternion(_qh)
              .normalize()
          : null;
        poseFoot(target, {
          fm,
          F,
          ph: phase,
          sp,
          t,
          vy: s.vy ?? 0,
          rope: ropeL,
          ledge: (F.ledgeY ?? 0) - pos.y,
        });
        standW = Math.max(0, standW - dt / 0.3);
        if (standW > 0) blendPose(target, target, stand, smooth(0, 1, standW));
        const rate =
          F.flip > 0 || fm === "zip" || fm === "launch" || fm === "roll"
            ? 30
            : modeT < 0.25
              ? 11
              : 24; // the web-zip snaps
        blendPose(out, out, target, 1 - Math.exp(-rate * dt));
      } else if (m < 0.45) {
        blendPose(out, loco, stand, smooth(0, 1, m / 0.45));
      } else {
        const u = (m - 0.45) / 0.55;
        blendPose(out, stand, ride, smooth(0, 1, u));
        bump = Math.sin(PI * u);
        out.q[10].premultiply(qe(_qa, 1.15 * bump, 0, -0.45 * bump)); // right leg swings over the saddle
        out.q[11].multiply(qe(_qa, 0.9 * bump, 0, 0));
      }
      for (let i = 0; i < bones.length; i++) bones[i].quaternion.copy(out.q[i]);
      B.hips.position.copy(out.hp);
      // glider: pops open with a little overshoot, folds away fast
      gl = damp(gl, fm === "glide" ? 1 : 0, fm === "glide" ? 9 : 16, dt);
      glV = fm === "glide" ? glV + dt : 0;
      B.glider.scale.setScalar(
        Math.max(
          1e-4,
          gl *
            (1 + 0.12 * Math.sin(Math.min(glV, 0.6) * 10) * Math.exp(-glV * 5)),
        ),
      );

      // rider root transform
      if (mode !== "foot") {
        // frame = bike yaw, plus its pitch/roll once seated; offset from where you stood -> beside -> saddle
        qF.setFromEuler(
          _E.set(-bike.pitch * onBike, bike.yaw, bike.roll * onBike, "YXZ"),
        );
        let yawOff = 0;
        if (m < 0.45) {
          const u = smooth(0, 1, m / 0.45);
          tmp2.lerpVectors(startOff, STAND, u);
          yawOff = startYaw * (1 - u);
        } else {
          const u = smooth(0, 1, (m - 0.45) / 0.55);
          tmp2.lerpVectors(STAND, RIDE, u);
          tmp2.y += 0.1 * bump;
        }
        riderPos
          .copy(tmp2)
          .applyQuaternion(qF)
          .add(_off.set(bike.x, bike.y, bike.z));
        riderQ.copy(qF).multiply(qY.setFromAxisAngle(_y.set(0, 1, 0), yawOff));
        tiltQ.identity();
        localQ.identity();
      }
      st.mesh.position.copy(riderPos);
      st.mesh.quaternion.copy(riderQ);
      st.mesh.updateMatrixWorld(true);

      // hint
      const near = mode === "foot" && dist() <= 2.0;
      const key = (a) => window.triton.settings?.label(a) ?? "";
      setHint(
        mode === "ride"
          ? Math.abs(bike.v) < 0.5
            ? `<b>${key("ride")}</b> &nbsp;get off`
            : ""
          : near
            ? `<b>${key("ride")}</b> &nbsp;ride`
            : mode === "foot" && dist() > 25
              ? `<b>${key("bike")}</b> &nbsp;call your bike`
              : "",
      );
    },
    // the character's chest, for the foliage camera fade
    chest(out) {
      return out
        .copy(B.hips.position)
        .add(_off.set(0, 0.32, 0.04))
        .applyQuaternion(riderQ)
        .add(riderPos);
    },
    // the palm of a hand in world space (side > 0: right), for the web's end
    hand(out, side = 1) {
      return (side > 0 ? B.handR : B.handL).localToWorld(
        out.set(0, -0.06, 0.01),
      );
    },
    get hit() {
      return hit;
    },
  };
  st.mesh.userData.avatar = api;
  api.hood(hood);
  return api;
}
const _gA = v(),
  _gB = v(),
  _pL = v(),
  _pR = v(),
  _off = v(),
  _qa = new Q(),
  _qh = new Q(),
  _qt = new Q(),
  _j = v(),
  _tq = new Q(),
  _wl = new Q(),
  _wf = new Q();
const POLE_KNEE = v(0, 0, 1),
  POLE_EL_L = v(0.55, -0.35, -0.75).normalize(),
  POLE_EL_R = v(-0.55, -0.35, -0.75).normalize();
const POLE_HANG_L = v(0.8, -0.2, -0.4).normalize(),
  POLE_HANG_R = v(-0.8, -0.2, -0.4).normalize(),
  _sh = v(),
  _tg = v(),
  _tg2 = v();

// ---------------------------------------------------------------- on-foot poses
// Indices into POSE_BONES. Bones hang along local -Y and face +Z; +X rotation swings a limb back (or bends a knee),
// +Z raises the left arm outward (-Z the right one).
const HIPS = 0,
  SPN = 1,
  HEAD = 2,
  UA = 3,
  FA = 4,
  TH = 7,
  SH = 8,
  FT = 9,
  CHS = 13,
  NECK = 14,
  HAND = 15;
const ua = (k) => UA + k * 2,
  fa = (k) => FA + k * 2,
  th = (k) => TH + k * 3,
  sh = (k) => SH + k * 3,
  ft = (k) => FT + k * 3,
  hand = (k) => HAND + k;
const HANG_Y = 1.9; // feet below the ledge while hanging (kit.js HANG)

// ---------------------------------------------------------------- motion data
// SOURCE. The tables below are clips of the "starter man" in blendi's oil-paint demo (https://patch.gg/blendi/oil-paint,
// commit f376c6e; code MIT, character and clips CC0 1.0): `Walk`, `Jump_Start`, `Jump_Loop`, `Jump_Land` from
// Quaternius' Universal Animation Library (CC0); `Run` and `AM_Idle` Patch's own (CC0). A small script read them out
// of public/figure/starter-man-clips.glb: for each key it poses the demo's skeleton and writes down, per POSE_BONES
// bone, the rotation that puts our segment along theirs (Euler XYZ, degrees, three per key), the hips' place (hp, mm)
// and the toes' bend (toe: L,R degrees). Trunk, hips and arms are theirs at 0.9 size. The legs are ours (an ankle
// 8 cm up, not their 15): each ankle is placed where it would ride inside their foot and the knee is solved as a pure
// hinge between hip and ankle, folding the way their knee points (so a knee can only fold backwards). Loops start
// at the left foot's strike. Baked in, as the demo's animator does at run time (src/figure/animator.js):
// applyPosture (upper spine opened 8.1 degrees), uprightTrunk (the Run's 20 degree lean held to 11), evenSpine.
//
// FITTED TO A PERSON'S GAIT when baked (nothing below is changed at run time):
//   Stride. Run: the starter man's own stride at full size, 3.67 m, so 5.5 m/s is 180 steps/min (his cadence).
//     Walk: the clip strolls (1.25 m strides, 90 steps/min, 0.94 m/s); its strides are lengthened to 1.40 m, so the
//     game's 1.6 m/s walk is 137 steps/min (a brisk walk; longer strides overreach these legs).
//   No slide. Through each stance the point of the sole that is on the ground (heel, then ball, then toe tip) is
//     moved back at exactly stride/cycle and not sideways (corrections up to 4.7 cm run, 17 cm walk, eased out
//     over the swing).
//   The Walk's knees. As keyed (by hand, by Quaternius) it carries them 15-25 degrees more bent than a person: 14-35
//     in stance, 88 in swing. Normal walking (table T3 of pmc.ncbi.nlm.nih.gov/articles/PMC555760; the same figures
//     as Winter's normative data): about 20 in loading, near straight in mid-stance, 60 in early swing, toe-off at
//     60-62% of the cycle. So: the swing foot is carried at a fifth of its clearance, the hips 1 cm higher with
//     0.8 of their bob and never further from a planted ankle than the leg reaches, and the trailing leg is let go
//     at 56-62% of the cycle instead of the clip's 69%. Result (left knee): 18-24 loading, 8 mid-stance, 30 as the
//     other heel strikes, straight at toe-off, 70 at the top of the swing; hips bob 5 cm (90.1 to 95.3).
//   The Run is as made, bar the stride: knee 32 at the strike, 24 mid-stance, 120 at the top of the swing; each
//     foot down 17% of the cycle, the rest flight. People: toe-off at 36-39% (Novacheck, "The biomechanics of
//     running", Gait & Posture 7, 1998), knee about 25 at the strike and 90 in swing (secondary summary,
//     taylorfrancis.com 9780203488300 ch. 34): so a light, quick runner's, with a high heel.
const IDLE = {
  n: 12,
  loop: true,
  T: 3.5,
  stride: 0,
  st: null,
  hp: [
    -32, 950, -17, -8, 951, -4, 33, 947, 15, 57, 948, 23, 53, 945, 25, 29, 946,
    21, -2, 947, 9, -26, 949, -10, -35, 949, -18, -34, 950, -18, -33, 951, -17,
    -33, 950, -17,
  ],
  toe: [
    -1, -4, -1, -4, -1, -5, -1, -26, -1, -4, -2, -2, -2, -2, -1, -2, -1, -3, -1,
    -3, -1, -3, -1, -3,
  ],
  hips: [
    1, -3, 1, 1, -1, 2, 2, 3, 2, 2, 6, 1, 2, 5, 2, 2, 2, 4, 2, 0, 3, 0, -5, 2,
    1, -6, 2, 1, -5, 1, 0, -4, 1, 0, -4, 1,
  ],
  torso: [
    -5, 3, 3, -5, 3, 2, -5, 2, 1, -4, 0, 0, -3, 1, -2, -3, 2, -4, -3, 2, -4, -2,
    4, -2, -4, 5, -1, -5, 4, 1, -5, 3, 2, -5, 3, 2,
  ],
  head: [
    -2, 0, -1, -4, 0, 0, -4, 0, -1, -4, 0, 1, -4, 0, -3, -3, 0, -1, -4, 0, -2,
    -3, 0, 1, -5, 0, -2, -3, 0, -2, -2, 0, -1, -2, 0, -1,
  ],
  uArmL: [
    8, 3, 4, 6, 1, 4, 6, 1, 6, 5, 1, 6, 5, 0, 8, 5, 1, 9, 5, 5, 8, 5, 5, 7, 6,
    5, 6, 7, 4, 5, 7, 4, 5, 8, 3, 4,
  ],
  fArmL: [
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, -3, 0, 0, -3, 0, 0, -1, 0, 0,
  ],
  uArmR: [
    11, -8, -7, 10, -1, -7, 9, -3, -7, 8, -1, -6, 9, 0, -5, 10, -4, -4, 10, -2,
    -4, 10, -8, -5, 10, -10, -6, 11, -8, -6, 11, -7, -7, 11, -8, -7,
  ],
  fArmR: [
    -16, 0, 0, -16, 0, 0, -16, 0, 0, -14, 0, 0, -15, 0, 0, -16, 0, 0, -17, 0, 0,
    -17, 0, 0, -15, 0, 0, -15, 0, 0, -16, 0, 0, -16, 0, 0,
  ],
  thighL: [
    -10.7, 1.3, 2.7, -10.4, 0.2, -1.2, -11, 3.1, -3.4, -11, -4.8, -5, -10.7,
    -7.1, -6.6, -10.1, 0.5, -5.9, -10.7, 1.1, -2.2, -9.5, 2.8, 0.9, -10.9, 4.1,
    2.4, -11.3, 4.6, 2.9, -10.6, 5.1, 3.1, -10.6, 4.3, 2.9,
  ],
  shinL: [
    22.4, 0, 0, 21.9, 0, 0, 22.4, 0, 0, 22.5, 0, 0, 22.7, 0, 0, 22.3, 0, 0,
    22.6, 0, 0, 22.5, 0, 0, 22.5, 0, 0, 22.5, 0, 0, 22.5, 0, 0, 22.5, 0, 0,
  ],
  footL: [
    -11.6, -0.4, -2.7, -11.9, 1.3, -2.7, -13.1, -3.8, -1.8, -13.2, 1.5, -0.8,
    -13.9, 4.6, -0.9, -13, -0.5, -1.7, -12.6, -0.6, -2, -12.1, 0.7, -2, -11.6,
    -0.2, -1.9, -11.4, -1.8, -2.3, -11.5, -3.1, -2.7, -11.6, -2.5, -2.6,
  ],
  thighR: [
    -11, 7.4, 0.3, -10.2, 9.7, -2.9, -9.2, 9.6, -5.7, -18.7, -3.3, -8.2, -9.5,
    -9, -10.1, -10.6, -6.1, -10.5, -10.7, -0.5, -5.7, -10.4, 3, -2.3, -12, 4.2,
    -0.9, -11.9, 5.7, -0.2, -10.8, 8.2, 0.4, -10.9, 8.7, 0.4,
  ],
  shinR: [
    24.2, 0, 0, 24.5, 0, 0, 24.5, 0, 0, 41.3, 0, 0, 24.4, 0, 0, 24.7, 0, 0,
    24.8, 0, 0, 24.6, 0, 0, 24.4, 0, 0, 24.2, 0, 0, 24.1, 0, 0, 24.3, 0, 0,
  ],
  footR: [
    -11.8, -6.7, -10.3, -12.3, -8.2, -10.9, -13.3, -10.1, -10.8, 0.8, -4.7,
    -7.1, -14.5, 3.1, -1.9, -15.5, 2.2, -1.2, -14.5, -1.8, -3.6, -12.9, -1.7,
    -4.6, -11.9, -2, -5.5, -11.8, -4.4, -6.7, -11.9, -7.3, -8.1, -11.9, -7.4,
    -9.2,
  ],
  chest: [
    -5, 3, 3, -5, 3, 2, -5, 2, 1, -4, 0, 0, -3, 1, -2, -3, 2, -4, -3, 2, -4, -2,
    4, -2, -4, 5, -1, -5, 4, 1, -5, 3, 2, -5, 3, 2,
  ],
  neck: [
    7, -1, 1, 9, -1, 2, 9, -1, 2, 6, 0, 1, 7, 0, 2, 8, 0, 1, 8, 0, 2, 8, 0, 0,
    11, 0, 1, 9, -1, 2, 8, -1, 2, 8, -1, 2,
  ],
  handL: [
    -6, -2, 4, 6, -1, 3, 0, -2, 4, -4, -2, 4, 1, -2, 4, 1, -2, 3, -6, -3, 0, -7,
    -2, 0, -12, -2, -1, -10, -2, 1, -6, -1, 2, -6, -1, 3,
  ],
  handR: [
    2, 2, 1, 5, -4, 1, 4, -1, 2, -1, 0, 1, 2, -1, 0, 2, 4, 2, 3, 0, -1, 5, 3, 0,
    5, 5, -1, 1, 2, 0, 1, 2, 1, 2, 2, 1,
  ],
};
// WALK: real motion capture. CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu, free to use), subject 07,
// trial 12 "brisk walk": one stride (0.89 s, 135 steps/min), retargeted to these legs, knees hinging straight ahead.
const WALK = {
  n: 40,
  loop: true,
  T: 1,
  stride: 1.71,
  st: [0, 0.62, 0.5, 0.62],
  hp: [
    -11, 871, 36, -4, 870, 40, 1, 871, 42, 6, 874, 43, 11, 881, 42, 13, 887, 37,
    14, 895, 31, 14, 900, 26, 16, 902, 22, 18, 903, 20, 19, 901, 17, 20, 899,
    13, 22, 897, 10, 23, 895, 8, 24, 891, 5, 24, 887, 5, 24, 882, 5, 24, 875, 5,
    24, 869, 7, 22, 863, 12, 20, 862, 18, 17, 860, 21, 12, 862, 24, 7, 867, 25,
    1, 873, 24, -4, 881, 21, -5, 886, 16, -7, 890, 11, -8, 893, 7, -10, 894, 4,
    -10, 895, 4, -11, 895, 4, -12, 895, 3, -14, 894, 3, -15, 892, 3, -15, 892,
    5, -14, 889, 9, -16, 884, 12, -17, 878, 20, -16, 874, 29,
  ],
  toe: [
    -15, 1, -12, -3, -4, 5, -2, 5, -2, 5, 0, 5, -2, -2, -2, -6, -2, -10, -4, -7,
    -2, -11, -2, -16, 0, -14, -3, -10, -5, -12, -3, -16, -8, -14, -4, -16, -4,
    -12, -15, -18, -17, -17, -17, -12, -14, -7, 2, -3, 0, -1, -7, 2, -7, 3, -12,
    5, -11, 4, -6, 5, -5, 2, -6, 1, -14, 0, -17, -2, -16, 1, -15, -3, -13, -1,
    -11, -1, -16, 4, -14, 5,
  ],
  hips: [
    -0.4, -6.7, -0.4, -0.4, -6, -0.9, -0.7, -5.7, -1.1, -0.7, -5.5, -1.2, -0.7,
    -5.9, -0.7, -0.8, -6, 0, -0.6, -5.8, 0.6, -0.3, -5, 1.2, -0.3, -3.8, 1.5,
    -0.4, -2.2, 1.6, -0.6, -0.3, 1.4, -0.4, 0.8, 1.2, -0.3, 1.9, 0.7, -0.2, 2.8,
    0.5, -0.2, 3.8, 0.3, -0.3, 5, -0.2, -0.4, 6.3, -0.8, -0.6, 6.8, -1.1, -0.5,
    7.1, -1.1, -1, 6.7, -0.4, -1.3, 6.4, 0, -1.3, 5.7, 0.9, -1, 4.8, 1.2, -0.7,
    4.7, 0.9, -0.4, 5, 0.8, -0.2, 4.5, -0.2, 0.1, 3.8, -0.8, 0.7, 3.4, -1.1,
    1.1, 2.9, -1.4, 1.4, 2.3, -1.4, 1.3, 1.6, -0.9, 1.6, 0.7, -0.6, 1.9, -0.3,
    -0.5, 1.8, -1.7, -0.3, 1.7, -2.9, 0.2, 1.7, -4.3, 0.4, 1.2, -5.5, 0.7, 0.8,
    -6.4, 0.6, 0.1, -6.6, 0.3, -0.6, -6.6, 0.1,
  ],
  torso: [
    2.7, 5.3, 2, 2.8, 4.7, 1.1, 3, 4.4, 0.4, 3.4, 3.9, -0.4, 3.4, 3.7, -1.1,
    3.7, 3.1, -1.6, 3.7, 2.8, -1.8, 3.4, 2.2, -1.7, 3.5, 1.3, -1.6, 3.3, 0.3,
    -1.5, 3.3, -1.2, -1.3, 3.1, -2, -1.3, 2.8, -2.9, -1.2, 2.7, -3.5, -1.4, 2.6,
    -4.1, -1.7, 2.9, -4.7, -1.9, 2.9, -5.5, -1.8, 2.9, -5.7, -1.7, 2.8, -5.9,
    -1.6, 2.8, -5.7, -1.7, 2.8, -5.7, -1.9, 2.8, -5, -1.8, 2.9, -4.5, -1.1, 3,
    -4.3, -0.2, 3.2, -3.7, 0.3, 3.2, -3.1, 1.3, 2.9, -2, 1.3, 2.6, -1.4, 1.4,
    2.7, -0.5, 1.5, 2.6, 0.2, 1.5, 2.7, 1.1, 1.3, 2.6, 1.8, 1.3, 2.6, 2.6, 1.6,
    2.7, 3.4, 1.9, 2.8, 4.1, 2, 2.8, 4.6, 2.1, 2.9, 5.2, 2, 3, 5.5, 2.3, 3.1,
    5.6, 2.6, 2.9, 5.5, 2.6,
  ],
  head: [
    -0.2, 0, 0, -0.2, 0, 0.5, 0.1, 0, 0.8, 0.2, 0, 0.6, 0, -0.1, 0.5, -0.1,
    -0.1, 0.5, 0.1, -0.3, 0.2, 0.1, -0.3, -0.1, 0.7, -0.2, 0.1, 0.3, -0.2, -0.2,
    0.7, -0.2, -0.8, 1, -0.3, -0.7, 0.9, -0.3, -1, 1.4, -0.5, -1.4, 1.4, -0.7,
    -1.3, 1, -0.7, -1.4, 1.3, -0.6, -1, 0.7, -0.3, -0.7, 1.2, -0.3, -1.4, 1.8,
    -0.1, -1.6, 0, 0, 0, 1.3, 0, -1.4, 1.5, 0, -1.6, 0.8, 0.2, -1.1, -0.5, 0.1,
    0.1, -0.6, 0.2, 0.2, -0.7, 0.3, 0.5, -0.7, 0.3, 0.6, -1, 0.4, 1.4, -0.8,
    0.5, 2.2, -1.1, 0.4, 1.6, -1.1, 0.5, 2.1, -1.2, 0.5, 1.6, -1.7, 0.5, 1.7,
    -1.3, 0.4, 1.1, -1, 0.4, 0.4, -2, 0.2, 0.1, -1.1, 0.1, -0.1, -0.7, 0.1,
    -0.3, -0.8, 0, -0.5,
  ],
  uArmL: [
    30.9, 0.7, 3.5, 30.5, 3.5, 3, 29.2, 4.8, 3.1, 27.8, 4.3, 3, 26.4, 2.8, 3.2,
    23.4, 0.9, 3.4, 20.5, -0.6, 4, 18.1, -2.4, 4.2, 15.3, -4.7, 4.4, 13.1, -7.6,
    4.7, 10.7, -10.5, 5, 8.4, -13.9, 6.2, 5.8, -16.1, 7, 3.8, -17.8, 8, 0.7,
    -17.4, 8.4, -2.5, -17.6, 8.5, -5, -17.8, 8.1, -8.2, -16.6, 6.8, -9.5, -14.6,
    5.8, -10, -14, 5.7, -9.9, -13, 5.8, -8.6, -11.7, 5.3, -7.4, -11.5, 5.2,
    -6.2, -10.6, 4.4, -4.9, -10.7, 4.1, -3.4, -9.8, 2.6, -1.8, -10.9, 2.4, 0.9,
    -11.1, 2.3, 3.7, -12.2, 3, 6.7, -13.3, 4.1, 9.7, -14.4, 5.3, 13.2, -14.2,
    6.2, 16.7, -15.5, 7.2, 19.5, -14.4, 7.3, 22.5, -13, 7.6, 24.9, -11.1, 7.1,
    27.3, -9.5, 6.9, 28.4, -6.8, 5.9, 29.4, -4.2, 5.3, 30.2, -2.1, 4.6,
  ],
  fArmL: [
    -17, 0, -0.2, -15, 0, 0.2, -13.6, 0, 0.4, -13.4, 0, 0.4, -13.5, 0, 0.2,
    -13.7, 0, -0.1, -14.3, 0, -0.3, -15.3, 0.1, -0.5, -17, 0.2, -0.9, -19.1,
    0.3, -1.3, -22.1, 0.6, -1.7, -25.1, 0.9, -2.2, -28.7, 1.3, -2.5, -31.5, 1.6,
    -2.7, -35.2, 1.8, -2.6, -36.5, 1.9, -2.5, -38.2, 2.1, -2.5, -38.8, 2, -2.3,
    -40.2, 1.8, -2, -41.5, 1.8, -1.9, -42.3, 1.7, -1.7, -43.5, 1.6, -1.6, -44,
    1.6, -1.6, -43.7, 1.5, -1.5, -43.3, 1.5, -1.5, -42.8, 1.4, -1.4, -40.9, 1.4,
    -1.6, -39.4, 1.4, -1.7, -38.5, 1.4, -1.8, -37.3, 1.5, -2, -35.7, 1.5, -2.2,
    -34.5, 1.4, -2.3, -33.5, 1.5, -2.5, -32, 1.3, -2.4, -30.4, 1.1, -2.2, -28,
    0.8, -1.9, -25.6, 0.6, -1.7, -22.8, 0.4, -1.3, -20.3, 0.2, -0.9, -18.2, 0.1,
    -0.6,
  ],
  uArmR: [
    -0.5, 19.1, -14.1, 0.5, 17.6, -13.3, 1.8, 16.3, -12.6, 2.6, 15.9, -11.9,
    2.9, 14.7, -10.3, 3.5, 13.6, -8.9, 4.7, 12.5, -7.8, 7.3, 11.5, -7.6, 9.2,
    9.9, -7.5, 11.4, 8.6, -7.7, 13.7, 7.2, -8.3, 15.3, 4.8, -8.3, 17.1, 2.5,
    -8.7, 18.4, -0.1, -8.5, 20, -2.7, -8.1, 22.6, -4.9, -8, 23.3, -8, -8.3,
    23.4, -11.2, -8.2, 24, -13.5, -8.3, 23.6, -15, -8.2, 23.2, -16.2, -7.9,
    22.8, -16.7, -7.6, 21.3, -15.9, -8, 20.1, -14.1, -8.5, 18.7, -10.8, -8.2,
    15.7, -9.4, -8.9, 13.9, -7.2, -8.9, 11.7, -5.6, -9.1, 9.7, -3.4, -9.1, 8,
    -0.1, -9.4, 6.6, 2.8, -9.6, 6.2, 6.5, -10.7, 4.5, 9.3, -11.7, 2.9, 12.5,
    -13, 1.5, 15.3, -14, 0.3, 18, -15.2, -0.9, 19.5, -15.5, -2.1, 20.9, -15.7,
    -1.9, 20.8, -15.7, -1.3, 20.1, -15.1,
  ],
  fArmR: [
    -48.4, -3.2, 2.7, -49.3, -3, 2.6, -49.9, -2.9, 2.4, -49.7, -2.8, 2.4, -47.6,
    -2.4, 2.2, -45.8, -2.1, 2.1, -43.9, -1.8, 1.9, -42.1, -1.6, 1.8, -39.7,
    -1.3, 1.6, -37.4, -1.1, 1.5, -35.6, -0.9, 1.3, -33.3, -0.6, 1, -31.4, -0.4,
    0.7, -29.3, -0.2, 0.4, -27.6, 0, 0, -29.5, 0.1, -0.2, -27.6, 0.2, -0.6,
    -25.3, 0.4, -1, -23.3, 0.4, -1.3, -20.4, 0.3, -1.5, -19.4, 0.4, -1.7, -17.8,
    0.3, -1.8, -17, 0.3, -1.7, -17.7, 0.3, -1.5, -18.3, 0.2, -1.1, -17.9, 0.2,
    -1, -18.7, 0.2, -0.7, -20.8, 0.2, -0.5, -22.8, 0.1, -0.3, -26.1, -0.1, 0.2,
    -29.6, -0.3, 0.6, -34.8, -0.7, 1.1, -38.1, -1.2, 1.5, -41.4, -1.7, 1.9,
    -44.2, -2.2, 2.2, -46.7, -2.8, 2.6, -48.3, -3.2, 2.7, -49.5, -3.5, 2.9,
    -50.2, -3.6, 2.9, -49.7, -3.4, 2.8,
  ],
  thighL: [
    -42.6, -2.2, 2.4, -43.2, -1.8, 1.9, -42.2, -1.3, 1.4, -40.1, -0.6, 0.7,
    -37.2, 0.2, -0.2, -33.7, 0.8, -1.2, -30.2, 1.3, -2.3, -26.8, 1.6, -3.2,
    -23.5, 1.8, -4.1, -20.2, 1.8, -4.8, -16.9, 1.5, -5, -13.8, 1.2, -5.1, -10.2,
    0.9, -5, -6.7, 0.6, -5, -3.5, 0.3, -4.8, -1.1, 0.1, -3.8, 1.3, -0.1, -2.5,
    4.1, -0.1, -1.4, 6.7, -0.1, -0.8, 10.2, -0.2, -1.2, 13, -0.3, -1.4, 15.3,
    -0.7, -2.5, 12.3, -0.7, -3.3, 7.1, -0.4, -3, 0.7, 0, -2.5, -6, 0.1, -1,
    -13.1, 0.1, -0.4, -20, 0, 0.1, -26.3, -0.3, 0.7, -31.8, -0.6, 1, -35.4,
    -0.5, 0.7, -38.7, -0.7, 0.8, -41.2, -1.2, 1.4, -42, -1.7, 1.9, -42.1, -2,
    2.3, -41.9, -2.5, 2.8, -40.8, -2.6, 3, -40.2, -2.9, 3.4, -40.1, -2.7, 3.1,
    -40.4, -2.2, 2.6,
  ],
  shinL: [
    34.4, 0, 0, 40.6, 0, 0, 44, 0, 0, 46, 0, 0, 46.3, 0, 0, 45.4, 0, 0, 43.6, 0,
    0, 41.7, 0, 0, 40.7, 0, 0, 39.9, 0, 0, 39.2, 0, 0, 37.7, 0, 0, 35.8, 0, 0,
    33.8, 0, 0, 32.9, 0, 0, 33.8, 0, 0, 34.8, 0, 0, 35.5, 0, 0, 35.6, 0, 0,
    35.4, 0, 0, 35.4, 0, 0, 35, 0, 0, 43.1, 0, 0, 53.8, 0, 0, 63.4, 0, 0, 70.7,
    0, 0, 75.6, 0, 0, 77.7, 0, 0, 77.5, 0, 0, 75, 0, 0, 70.3, 0, 0, 63.7, 0, 0,
    55.1, 0, 0, 45.3, 0, 0, 35.2, 0, 0, 27.2, 0, 0, 21.4, 0, 0, 18.7, 0, 0,
    21.2, 0, 0, 26.6, 0, 0,
  ],
  footL: [
    -6, 0, 0, -6.5, 0, 0, -8.2, 0, 0, -11.3, 0, 0, -14.6, 0, 0, -17.3, 0, 0,
    -19.1, 0, 0, -21.1, 0, 0, -23.3, 0, 0, -24.6, 0, 0, -26.7, 0, 0, -28.4, 0,
    0, -29.6, 0, 0, -30, 0, 0, -30.9, 0, 0, -31.8, 0, 0, -32.2, 0, 0, -31, 0, 0,
    -28, 0, 0, -23.3, 0, 0, -14.2, 0, 0, -0.2, 0, 0, 12.4, 0, 0, 18.5, 0, 0,
    14.4, 0, 0, 7.2, 0, 0, 1.8, 0, 0, -5.6, 0, 0, -11.9, 0, 0, -17.3, 0, 0,
    -22.3, 0, 0, -23.4, 0, 0, -23.2, 0, 0, -22.4, 0, 0, -21.2, 0, 0, -20.4, 0,
    0, -19.8, 0, 0, -19.5, 0, 0, -18.5, 0, 0, -12.1, 0, 0,
  ],
  thighR: [
    13.4, 0.5, 2.2, 11.8, 0.4, 2.1, 8, 0.3, 1.9, 3.2, 0.1, 2, -2.8, -0.1, 1.3,
    -9, -0.1, 0.5, -15, -0.1, 0.2, -20.8, -0.1, 0.3, -25.4, -0.2, 0.5, -29.4,
    -0.5, 0.9, -32.8, -0.7, 1.1, -36, -0.8, 1.2, -38.1, -0.9, 1.1, -39.7, -0.8,
    0.9, -40.9, -0.7, 0.8, -41.5, -0.7, 0.8, -41.6, -0.8, 1, -41.5, -1.3, 1.5,
    -41.8, -1.6, 1.7, -41.5, -1.9, 2.1, -42, -2, 2.3, -42.4, -1.9, 2.1, -41.8,
    -2.3, 2.5, -39.8, -2.8, 3.3, -36.8, -2.9, 3.8, -33.4, -3.4, 5.2, -29.9,
    -3.6, 6.3, -26.8, -3.5, 6.8, -23.7, -3.3, 7.5, -20.8, -3, 7.9, -17.1, -2.4,
    7.7, -13.6, -1.9, 7.6, -10.6, -1.4, 7.6, -6.8, -0.9, 7.2, -3.2, -0.4, 6.4,
    0.7, 0.1, 5.5, 4.9, 0.4, 4.2, 7.9, 0.5, 3.7, 10.9, 0.6, 3.3, 13.8, 0.6, 2.5,
  ],
  shinR: [
    33.2, 0, 0, 38.7, 0, 0, 47.9, 0, 0, 57.1, 0, 0, 65.4, 0, 0, 71.3, 0, 0,
    74.2, 0, 0, 74.6, 0, 0, 72.9, 0, 0, 69.8, 0, 0, 65.2, 0, 0, 59.3, 0, 0,
    52.1, 0, 0, 44.8, 0, 0, 37.7, 0, 0, 32.1, 0, 0, 27.7, 0, 0, 25.3, 0, 0,
    26.2, 0, 0, 30, 0, 0, 35, 0, 0, 40.4, 0, 0, 44, 0, 0, 45.7, 0, 0, 46, 0, 0,
    44.8, 0, 0, 42.7, 0, 0, 41.4, 0, 0, 39.9, 0, 0, 38.9, 0, 0, 37.6, 0, 0,
    36.1, 0, 0, 34.7, 0, 0, 33.2, 0, 0, 31.7, 0, 0, 29.5, 0, 0, 27.9, 0, 0,
    28.1, 0, 0, 28.9, 0, 0, 29.4, 0, 0,
  ],
  footR: [
    1.1, 0, 0, 8.4, 0, 0, 16.2, 0, 0, 18.8, 0, 0, 13, 0, 0, 7.1, 0, 0, 0.6, 0,
    0, -5.1, 0, 0, -12.9, 0, 0, -17, 0, 0, -19.5, 0, 0, -21.6, 0, 0, -21.7, 0,
    0, -21.8, 0, 0, -22.7, 0, 0, -24, 0, 0, -25.8, 0, 0, -24.7, 0, 0, -23.3, 0,
    0, -19.1, 0, 0, -11.6, 0, 0, -10.3, 0, 0, -11.4, 0, 0, -14.2, 0, 0, -17.6,
    0, 0, -19.8, 0, 0, -21.3, 0, 0, -23.3, 0, 0, -24.7, 0, 0, -26.5, 0, 0,
    -28.8, 0, 0, -29.3, 0, 0, -28.9, 0, 0, -28.6, 0, 0, -27.4, 0, 0, -25.1, 0,
    0, -22.1, 0, 0, -19.4, 0, 0, -14.8, 0, 0, -8, 0, 0,
  ],
  chest: [
    3.2, 4.7, -1.5, 2.5, 4.5, -0.4, 2.4, 4.5, 0.3, 2.3, 4.1, 0.9, 2.1, 4, 0.9,
    2.9, 3.5, 0.5, 3.2, 3, -0.2, 2.8, 2.4, -0.7, 2.9, 1.4, -0.9, 2.7, 0.4, -0.8,
    2.8, -1, -0.3, 2.8, -1.8, -0.1, 2.8, -2.6, 0.6, 2.9, -3.2, 0.8, 3.1, -3.7,
    1, 3.3, -4.1, 1.5, 3.5, -4.8, 2.3, 3.9, -4.9, 2.8, 3.5, -5.2, 2.9, 3.8, -5,
    2.4, 3.8, -5, 1.9, 3.3, -4.6, 1, 3, -4.3, 0.2, 2.6, -4.3, -0.1, 2.4, -3.9,
    -0.9, 2.7, -3.4, -0.4, 3, -2.2, 0.3, 2.7, -1.6, 0.4, 2.5, -0.7, 0.6, 2.5, 0,
    0.3, 2.7, 0.9, -0.2, 2.5, 1.5, -0.6, 2.5, 2.2, -0.8, 2.9, 3, -1.1, 3.3, 3.5,
    -1.7, 3.3, 4, -1.7, 3.6, 4.5, -2.1, 4, 4.7, -2.3, 4.2, 4.8, -2.4, 4.2, 4.7,
    -2.4,
  ],
  neck: [
    0.4, 0.1, 0, 0.5, 0.1, -0.1, 0.2, 0, 0.1, -0.4, -0.1, 0.2, 0.2, 0, 0.3,
    -0.7, -0.1, 0.4, -1, -0.2, 1, -0.2, 0, 1, -0.4, -0.1, 0.7, 0.3, 0, 0.7, 0.5,
    0.1, 0.8, 0.2, 0, 1.1, 0.3, 0, 1.1, 0, 0, 1.7, -0.2, 0, 2.1, -0.6, -0.1,
    2.3, -0.8, -0.1, 1.8, -0.9, -0.2, 1, -0.9, -0.2, 1, -1.1, -0.2, 0.5, -0.5,
    -0.1, 0.2, -1.1, -0.2, 0.1, -1.5, -0.3, 0.2, -1.1, -0.2, -0.3, -0.2, -0.1,
    -0.2, -0.1, 0, -0.8, 0.2, 0, -1, 0.5, 0.1, -1.1, 1.2, 0.2, -1.3, 1.2, 0.2,
    -1.6, 1.2, 0.2, -1.3, 1.4, 0.2, -1.7, 1.1, 0.2, -1.7, 1, 0.2, -2.1, 0.5,
    0.1, -1.7, 0.3, 0.1, -1.3, 0.8, 0.1, -0.9, -0.1, 0, -0.6, -0.3, 0, -0.4,
    0.1, 0, -0.1,
  ],
  handL: [
    -7.4, 1, -4, -7.1, 1, -5, -6.8, 0.9, -5.7, -7, 1, -6.1, -7, 1.3, -6.9, -7.8,
    1.3, -5.9, -8.3, 1.5, -5.5, -7.5, 1.4, -4.7, -7.3, 1.4, -4.1, -7.1, 1.5,
    -3.5, -6.7, 1.3, -2.7, -6.1, 1.3, -2.3, -8.8, 0.3, -0.4, -9.8, -0.4, 0.4,
    -8.6, 0.1, -0.1, -9.8, -0.2, 0.2, -10, -1.7, 1.5, -10.3, -2.8, 2.3, -10.3,
    -3.2, 2.4, -10.5, -3.9, 2.8, -10.4, -4.6, 3.2, -11, -4.3, 2.9, -11, -3.9,
    2.6, -11.1, -3.2, 2.1, -10.8, -2.3, 1.6, -10.3, -1.4, 1, -10.4, -1.3, 1,
    -10.5, -0.9, 0.7, -10, -0.8, 0.7, -9.6, -0.4, 0.4, -9.7, 0.2, -0.2, -9.8,
    0.5, -0.5, -8.6, 0.8, -1, -8.5, 1.5, -2, -8.9, 1.6, -2.3, -9.2, 1.7, -2.8,
    -9.9, 1.3, -2.3, -9.1, 1.3, -2.8, -8.3, 1.4, -3.7, -7.7, 1.2, -3.9,
  ],
  handR: [
    3.3, 9.7, -9.2, 2.4, 8.8, -7.9, 4.1, 9.8, -9.3, 2.8, 10.4, -9.6, 4.2, 9.7,
    -10.1, 4.4, 9.1, -10.2, 4.5, 8.7, -10.6, 4.9, 8, -10.7, 4.6, 7.1, -10.5,
    4.2, 6.3, -10.2, 3.9, 5.5, -9.8, 3.6, 5, -9.9, 5.7, 3.7, -9, 2.9, 3.9, -9.4,
    3.8, 3, -8.6, 4.6, 3.6, -10.1, 5.1, 3.1, -10.2, 4.1, 2.5, -9.4, 2.7, 2.2,
    -9.1, 1.8, 1.8, -9.2, 2.7, 1.4, -9.3, 1.9, 1.3, -9.5, 1.4, 1.3, -9.4, 2.3,
    1.4, -9.9, 2.5, 1.6, -9.7, 0.7, 1.8, -8.5, 0.5, 2.2, -9.2, 1.3, 2.5, -8.9,
    1.8, 2.9, -8.6, 3, 3.6, -9.2, 3.8, 4.4, -9.5, 4.7, 5.2, -9.2, 4.7, 5.8,
    -8.9, 5.4, 6.7, -9.1, 4.5, 7.4, -8.7, 4.8, 8.1, -8.7, 4.3, 8.7, -8.6, 4.6,
    9.5, -9, 3.6, 9.6, -8.6, 3.1, 9.8, -8.8,
  ],
};
const JOG = {
  n: 20,
  loop: true,
  T: 0.667,
  stride: 1.86,
  st: [0, 0.188, 0.5, 0.183],
  hp: [
    -12, 921, -2, -4, 933, -7, 6, 944, -11, 16, 943, -12, 23, 954, -10, 27, 966,
    -9, 29, 973, -7, 28, 973, -3, 23, 965, 2, 17, 950, 5, 11, 925, 4, 4, 932, 0,
    -6, 938, -4, -17, 933, -6, -25, 949, -8, -29, 962, -9, -30, 968, -9, -27,
    967, -6, -23, 959, -2, -18, 944, 0,
  ],
  toe: [
    -12, 9, -14, 6, -16, 3, -16, 0, -13, -2, -7, -4, -1, -6, 5, -7, 9, -7, 11,
    -8, 12, -10, 11, -12, 10, -15, 7, -15, 4, -11, 2, -5, -1, 2, -3, 7, -6, 10,
    -9, 10,
  ],
  hips: [
    -2, -14, -1, -4, -7, -2, -5, 2, -4, -3, 9, -5, 0, 15, -5, 3, 19, -6, 4, 21,
    -5, 4, 19, -5, 3, 15, -4, 2, 10, -3, 0, 5, -3, -2, 0, -2, -4, -7, 0, -3,
    -15, 2, -1, -21, 3, 1, -24, 3, 3, -25, 3, 3, -23, 3, 2, -21, 2, 0, -19, 1,
  ],
  torso: [
    5, 8, -4, 7, 4, -2, 7, -1, 0, 6, -7, 2, 4, -11, 3, 2, -15, 4, 1, -17, 4, 1,
    -16, 5, 2, -14, 5, 3, -11, 4, 4, -7, 4, 5, -3, 2, 7, 1, 0, 6, 7, -2, 5, 11,
    -4, 3, 14, -5, 2, 15, -5, 1, 15, -5, 2, 14, -5, 4, 12, -5,
  ],
  head: [
    -16, -1, -1, -17, -1, 0, -17, -1, 0, -15, -1, 1, -13, -1, 2, -11, -1, 3,
    -10, -1, 4, -10, -1, 5, -10, -1, 4, -11, -1, 3, -13, -1, 1, -15, -1, 0, -16,
    -1, -2, -15, -1, -3, -13, -1, -4, -12, -1, -4, -11, -1, -3, -11, -1, -3,
    -12, -1, -2, -14, -1, -1,
  ],
  uArmL: [
    60, 13, 13, 46, 10, 15, 30, 5, 16, 16, 1, 16, 3, -3, 16, -5, -5, 16, -9, -6,
    15, -7, -7, 16, 0, -8, 15, 11, -8, 15, 25, -7, 15, 40, -4, 15, 54, -1, 14,
    66, 3, 14, 75, 7, 14, 81, 10, 13, 84, 11, 13, 83, 12, 12, 79, 13, 12, 71,
    14, 12,
  ],
  fArmL: [
    -93, 0, 0, -98, 0, 0, -101, 0, 0, -103, 0, 0, -104, 0, 0, -104, 0, 0, -104,
    0, 0, -103, 0, 0, -102, 0, 0, -100, 0, 0, -99, 0, 0, -98, 0, 0, -95, 0, 0,
    -90, 0, 0, -86, 0, 0, -83, 0, 0, -82, 0, 0, -82, 0, 0, -84, 0, 0, -88, 0, 0,
  ],
  uArmR: [
    18, 20, -19, 32, 17, -19, 45, 13, -19, 59, 8, -19, 70, 3, -20, 77, -1, -21,
    81, -4, -21, 81, -6, -20, 77, -6, -20, 69, -5, -19, 58, -2, -19, 43, 2, -19,
    25, 6, -18, 8, 10, -17, -3, 12, -16, -10, 14, -15, -11, 16, -15, -9, 18,
    -16, -4, 20, -17, 5, 21, -18,
  ],
  fArmR: [
    -97, 0, 0, -95, 0, 0, -93, 0, 0, -89, 0, 0, -87, 0, 0, -85, 0, 0, -85, 0, 0,
    -85, 0, 0, -86, 0, 0, -88, 0, 0, -92, 0, 0, -96, 0, 0, -98, 0, 0, -99, 0, 0,
    -100, 0, 0, -100, 0, 0, -100, 0, 0, -100, 0, 0, -99, 0, 0, -98, 0, 0,
  ],
  thighL: [
    -21, 3.1, 3.1, -10.8, 3.1, 2.6, -5.8, 3.9, 4.6, -11.1, 10.9, 10.2, -20.1,
    14.2, 16.8, -19.7, 13.9, 20.9, -5.6, 3.5, 15.3, 9.2, 0, 13.9, 12, 0.2, 12.7,
    4.7, -0.5, 9.7, -6.1, -0.6, 6.1, -16.2, 0.7, 3.2, -26.4, 2.4, 1.8, -35.7,
    3.4, 2.2, -41.2, 3.7, 3.2, -43.7, 3.6, 4.3, -43.1, 3.3, 5.2, -38.9, 3.2,
    5.5, -32.7, 3.4, 5, -27.6, 3.5, 3.9,
  ],
  shinL: [
    35.6, 0, 0, 29.6, 0, 0, 30.8, 0, 0, 42.9, 0, 0, 59.9, 0, 0, 69.4, 0, 0,
    65.9, 0, 0, 53.7, 0, 0, 52.8, 0, 0, 64.4, 0, 0, 78.4, 0, 0, 87.3, 0, 0,
    92.9, 0, 0, 94.1, 0, 0, 88.2, 0, 0, 77.5, 0, 0, 64.1, 0, 0, 49.7, 0, 0,
    38.8, 0, 0, 36.6, 0, 0,
  ],
  footL: [
    -14.6, 9.6, -3.9, -12.7, 3.2, -3.4, -10.7, -5.3, -2.3, -7, -19.8, 3.1, 5,
    -27, 16, 18.9, -23.5, 27.4, 30.5, -10.9, 19.4, 48.3, -5, 13.8, 61.8, -1.3,
    11.2, 66.8, 0.7, 6.9, 65.2, 0.3, 1.9, 59.5, -1.1, -2.8, 49.2, -1.7, -7.2,
    36.7, -0.4, -11, 24.4, 3.5, -13.6, 13.7, 8.8, -13.8, 5.2, 13.4, -11.9, -1,
    16, -9, -6.1, 16.1, -6.2, -11.9, 13.8, -4.3,
  ],
  thighR: [
    -0.5, 1.8, -6.2, -11.6, 0.1, -1.4, -22.8, -2.4, 1.4, -33.6, -4.3, 1.6,
    -40.7, -5.3, 0.6, -43.9, -5.5, -0.3, -43.5, -5.4, -0.8, -39.6, -5.2, -0.7,
    -33.6, -4.9, 0, -27.1, -4.5, 1.3, -20.8, -3.8, 2.4, -11.5, -3, 2.7, -5.6,
    -4.3, -0.1, -11.6, -17.8, -10.8, -16.7, -12, -13.7, -15.1, -12.9, -19.8,
    -0.6, -7.1, -19, 17.3, 0.4, -15.5, 19.2, 0.1, -14.6, 11.3, 1.4, -11.2,
  ],
  shinR: [
    75.5, 0, 0, 85.4, 0, 0, 91.2, 0, 0, 92.2, 0, 0, 86.6, 0, 0, 75.9, 0, 0,
    62.3, 0, 0, 48.4, 0, 0, 37.9, 0, 0, 33, 0, 0, 32.7, 0, 0, 30.1, 0, 0, 32.1,
    0, 0, 46.6, 0, 0, 62, 0, 0, 69.1, 0, 0, 61.5, 0, 0, 44.9, 0, 0, 44.9, 0, 0,
    59.1, 0, 0,
  ],
  footR: [
    63.2, -3.6, -6.8, 57.1, -2.9, -1.3, 47.3, -2.2, 3.2, 35.6, -2.8, 6.7, 24,
    -5.4, 8.8, 13.8, -9.1, 8.7, 6, -12, 6.9, 0.6, -12.9, 4.9, -3.3, -11.8, 3.6,
    -6.7, -9.3, 3, -9.8, -5.6, 2.9, -10.5, -0.7, 2.5, -10.4, 7.3, 1.3, -7, 28.1,
    -7.3, 3.8, 24.6, -17.1, 18.6, 22.6, -29.1, 33.1, 13.5, -26.6, 51.8, 4.9,
    -16.8, 64.3, 0.5, -15.8, 66.9, -2.7, -12.1,
  ],
  chest: [
    5, 8, -4, 7, 4, -2, 7, -1, 0, 6, -7, 2, 4, -11, 3, 2, -15, 4, 1, -17, 4, 1,
    -16, 5, 2, -14, 5, 3, -11, 4, 4, -7, 4, 5, -3, 2, 7, 1, 0, 6, 7, -2, 5, 11,
    -4, 3, 14, -5, 2, 15, -5, 1, 15, -5, 2, 14, -5, 4, 12, -5,
  ],
  neck: [
    10, 1, 5, 10, 1, 4, 10, 1, 2, 11, 1, 0, 11, 1, -2, 11, 1, -4, 10, 1, -6, 10,
    1, -6, 10, 0, -6, 10, 0, -5, 10, 0, -4, 10, -1, -2, 9, -1, 1, 10, -1, 4, 11,
    -1, 6, 12, 0, 7, 12, 0, 8, 12, 1, 8, 11, 1, 7, 11, 1, 6,
  ],
  handL: [
    -5, 6, -1, -2, 6, -3, 2, 5, -6, 5, 5, -9, 7, 4, -11, 8, 3, -10, 7, 3, -9, 6,
    3, -10, 3, 3, -11, 0, 4, -13, -4, 5, -13, -7, 7, -12, -9, 7, -10, -10, 7,
    -7, -8, 6, -4, -6, 6, -2, -5, 6, 0, -5, 6, 1, -5, 6, 1, -6, 6, 1,
  ],
  handR: [
    4, -8, 13, 1, -9, 10, -1, -10, 7, -3, -10, 4, -5, -10, 3, -7, -10, 3, -9,
    -10, 2, -10, -10, 2, -10, -10, 2, -9, -10, 2, -8, -10, 2, -5, -10, 3, -2,
    -9, 5, 0, -9, 8, 0, -9, 10, 1, -9, 12, 2, -9, 14, 5, -8, 15, 7, -7, 15, 6,
    -8, 15,
  ],
};
const RUN = {
  n: 20,
  loop: true,
  T: 0.667,
  stride: 3.311,
  st: [0, 0.167, 0.5, 0.163],
  hp: [
    -11, 916, -3, -2, 936, -8, 8, 944, -12, 17, 943, -12, 24, 956, -10, 28, 967,
    -9, 29, 974, -6, 27, 972, -2, 22, 963, 3, 16, 946, 6, 10, 920, 4, 2, 934, 0,
    -8, 936, -5, -19, 932, -6, -26, 951, -8, -30, 964, -9, -30, 968, -9, -27,
    966, -6, -22, 957, -2, -17, 941, 0,
  ],
  toe: [
    -12, 9, -15, 6, -16, 3, -16, 0, -12, -3, -6, -5, 0, -6, 6, -7, 9, -7, 12,
    -8, 12, -10, 11, -13, 9, -15, 7, -15, 4, -11, 1, -4, -1, 3, -4, 8, -6, 10,
    -9, 10,
  ],
  hips: [
    -3, -13, -1, -5, -5, -2, -5, 3, -4, -3, 11, -5, 1, 16, -5, 3, 20, -6, 4, 21,
    -5, 4, 19, -5, 3, 14, -4, 2, 9, -3, 0, 4, -3, -2, -1, -2, -4, -8, 0, -3,
    -16, 2, -1, -22, 3, 1, -24, 3, 3, -25, 3, 3, -23, 3, 2, -21, 1, 0, -18, 0,
  ],
  torso: [
    9, 8, -4, 10, 3, -2, 11, -2, 0, 9, -7, 3, 7, -12, 4, 6, -15, 5, 5, -17, 5,
    5, -16, 5, 5, -14, 5, 6, -11, 5, 8, -7, 4, 9, -2, 2, 10, 2, -1, 9, 7, -3, 8,
    12, -5, 6, 14, -6, 5, 15, -6, 5, 15, -6, 6, 14, -6, 7, 11, -5,
  ],
  head: [
    -16, -1, -1, -17, -1, 0, -16, -1, 0, -14, -1, 1, -12, -1, 2, -11, -1, 4,
    -10, -1, 4, -10, -1, 5, -10, -1, 4, -11, -1, 3, -13, -1, 1, -16, -1, -1,
    -16, -1, -3, -15, -1, -4, -13, -1, -4, -12, -1, -4, -11, -1, -3, -12, -1,
    -3, -12, -1, -2, -14, -1, -1,
  ],
  uArmL: [
    51, 12, 14, 37, 9, 16, 21, 4, 17, 7, 0, 17, -5, -3, 17, -13, -5, 17, -15,
    -6, 17, -13, -7, 17, -5, -7, 17, 7, -7, 16, 21, -6, 15, 36, -3, 15, 49, 0,
    14, 61, 4, 14, 69, 7, 14, 75, 9, 13, 77, 11, 13, 76, 12, 13, 71, 12, 12, 63,
    13, 12,
  ],
  fArmL: [
    -94, 0, 0, -99, 0, 0, -102, 0, 0, -103, 0, 0, -104, 0, 0, -104, 0, 0, -104,
    0, 0, -103, 0, 0, -102, 0, 0, -100, 0, 0, -99, 0, 0, -98, 0, 0, -94, 0, 0,
    -89, 0, 0, -85, 0, 0, -82, 0, 0, -81, 0, 0, -82, 0, 0, -85, 0, 0, -89, 0, 0,
  ],
  uArmR: [
    13, 19, -19, 27, 16, -19, 41, 12, -18, 54, 7, -19, 65, 3, -20, 72, 0, -21,
    75, -3, -21, 74, -5, -20, 69, -4, -20, 61, -3, -19, 49, 0, -18, 33, 3, -18,
    15, 7, -17, -1, 10, -16, -12, 12, -16, -17, 14, -15, -18, 16, -16, -15, 18,
    -17, -9, 20, -18, 0, 20, -19,
  ],
  fArmR: [
    -97, 0, 0, -95, 0, 0, -92, 0, 0, -89, 0, 0, -86, 0, 0, -85, 0, 0, -85, 0, 0,
    -85, 0, 0, -86, 0, 0, -89, 0, 0, -93, 0, 0, -97, 0, 0, -99, 0, 0, -99, 0, 0,
    -100, 0, 0, -100, 0, 0, -100, 0, 0, -100, 0, 0, -99, 0, 0, -98, 0, 0,
  ],
  thighL: [
    -25.5, 14.2, 7.8, -11.3, 12.7, 5.7, 0.2, 10.7, 7, 5.3, 8, 9.9, 10.9, -0.3,
    11.4, 17.8, -6.6, 12.1, 21.9, -9.3, 12.2, 22.1, -9.9, 11.4, 17.8, -8.6, 9.7,
    9.8, -5.9, 7.6, -1.5, -1.9, 6.2, -14.5, 2.7, 6.6, -28.5, 6.7, 9.1, -41.9,
    9.7, 12.9, -53, 11.4, 16.7, -59.7, 12.4, 19.2, -61.5, 13.4, 19.9, -58.4,
    14.7, 18.7, -50.9, 15.9, 15.8, -40.1, 16, 12,
  ],
  shinL: [
    33.7, 0, 0, 30.7, 0, 0, 28.7, 0, 0, 31.4, 0, 0, 39.9, 0, 0, 49.2, 0, 0,
    60.8, 0, 0, 74.5, 0, 0, 89.1, 0, 0, 103.2, 0, 0, 114.4, 0, 0, 121.4, 0, 0,
    121.9, 0, 0, 115.9, 0, 0, 105.1, 0, 0, 90.1, 0, 0, 73.9, 0, 0, 59.3, 0, 0,
    47.8, 0, 0, 40.4, 0, 0,
  ],
  footL: [
    -8.7, -3.5, -3, -12.8, -8.2, -3.1, -13.9, -13.3, -2.8, -10.3, -16.8, -0.6,
    -3.6, -12.2, 1.6, 4.9, -7.2, 2, 13.1, -4.2, 1.7, 19.5, -2.7, 1, 23.6, -2,
    0.5, 25, -1.7, 0.3, 24.6, -1.8, 0.3, 22.1, -2.4, 0.5, 19.6, -3, 0.5, 16.8,
    -3.2, 0.1, 13.5, -2.8, -0.5, 10.1, -1.9, -1.1, 6.4, -1.1, -1.6, 2.5, -0.6,
    -1.9, -1.4, -0.9, -2.1, -5.5, -1.9, -2.4,
  ],
  thighR: [
    4.8, 7.4, -3.3, -8.9, 1.4, -1.7, -23.7, -4.7, -2.6, -38.1, -9.4, -5.6,
    -50.2, -12, -9.3, -58.1, -13.2, -11.9, -60.6, -13.9, -12.6, -57.7, -14.7,
    -11.3, -50, -15.3, -8.2, -38.7, -14.8, -4.2, -23.4, -12.5, -0.4, -8.4, -8.9,
    0.9, 4.2, -4.9, -1.6, 10.4, -0.5, -6.3, 17.7, 8.6, -9.1, 25.2, 13.5, -11.3,
    29.4, 15.2, -12.3, 29.6, 15.4, -11.8, 25.2, 14.4, -9.7, 17, 11.8, -6.5,
  ],
  shinR: [
    109.8, 0, 0, 117.5, 0, 0, 118.7, 0, 0, 113.7, 0, 0, 103.4, 0, 0, 89.4, 0, 0,
    74.1, 0, 0, 60.1, 0, 0, 48.7, 0, 0, 40.6, 0, 0, 32.9, 0, 0, 29.4, 0, 0,
    27.4, 0, 0, 30.5, 0, 0, 37.9, 0, 0, 45.8, 0, 0, 56.6, 0, 0, 69.6, 0, 0,
    83.9, 0, 0, 98.2, 0, 0,
  ],
  footR: [
    24.1, -0.7, 0.2, 20.7, -0.7, -0.1, 17.6, -0.5, -0.5, 14.4, -0.5, -0.7, 11.4,
    -0.7, -0.8, 8.6, -1, -0.8, 5.8, -1, -0.7, 2.9, -0.5, -0.5, 0, 0.6, -0.1,
    -3.4, 2.1, 0.6, -6.5, 4, 1.4, -11.7, 6.5, 2.4, -14.3, 9.4, 2.6, -10.7, 10.7,
    0.6, -3.5, 4.9, -0.4, 6.1, 1.5, 0, 14.7, 0.4, 0.5, 21.1, 0.2, 0.8, 24.6, 0,
    0.7, 25.2, -0.4, 0.5,
  ],
  chest: [
    9, 8, -4, 10, 3, -2, 11, -2, 0, 9, -7, 3, 7, -12, 4, 6, -15, 5, 5, -17, 5,
    5, -16, 5, 5, -14, 5, 6, -11, 5, 8, -7, 4, 9, -2, 2, 10, 2, -1, 9, 7, -3, 8,
    12, -5, 6, 14, -6, 5, 15, -6, 5, 15, -6, 6, 14, -6, 7, 11, -5,
  ],
  neck: [
    8, 1, 5, 8, 1, 4, 8, 1, 2, 9, 1, 0, 9, 1, -2, 9, 1, -4, 8, 1, -6, 8, 1, -6,
    8, 0, -6, 8, 0, -5, 8, 0, -3, 7, 0, -1, 7, -1, 2, 8, -1, 4, 9, -1, 6, 10, 0,
    7, 10, 0, 8, 9, 0, 7, 9, 1, 7, 8, 1, 6,
  ],
  handL: [
    -5, 6, -1, -2, 6, -3, 2, 5, -6, 6, 5, -10, 8, 4, -11, 8, 3, -10, 7, 3, -9,
    6, 3, -10, 3, 3, -11, -1, 4, -13, -4, 6, -13, -7, 7, -12, -10, 7, -9, -10,
    7, -6, -8, 6, -4, -6, 6, -1, -5, 6, 0, -5, 6, 1, -5, 6, 1, -6, 6, 1,
  ],
  handR: [
    4, -9, 13, 1, -10, 10, -2, -10, 6, -4, -10, 4, -5, -10, 3, -7, -10, 2, -9,
    -10, 2, -10, -10, 2, -10, -10, 2, -9, -10, 2, -7, -10, 2, -5, -10, 3, -2,
    -9, 6, 0, -9, 8, 0, -9, 10, 1, -9, 12, 3, -9, 14, 5, -8, 15, 7, -7, 15, 6,
    -8, 15,
  ],
};
const JUMP_UP = {
  n: 8,
  loop: false,
  T: 1.333,
  stride: 0,
  st: null,
  hp: [
    -14, 563, -111, -34, 918, -31, -39, 925, -33, -37, 923, -37, -34, 919, -43,
    -32, 915, -50, -30, 913, -56, -29, 911, -58,
  ],
  toe: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  hips: [
    6, -13, 1, -25, -15, -9, -32, -17, -13, -31, -16, -12, -26, -14, -11, -21,
    -13, -9, -17, -12, -8, -15, -11, -8,
  ],
  torso: [
    25, 1, 1, 10, 0, 1, 30, -2, 0, 31, -2, 0, 28, -2, 1, 24, -2, 2, 20, -2, 2,
    18, -2, 3,
  ],
  head: [
    -15, 9, -2, 9, 10, -3, 9, 12, -8, 7, 11, -8, 10, 11, -8, 12, 10, -8, 15, 9,
    -7, 16, 9, -7,
  ],
  uArmL: [
    -39, -5, 25, 30, -13, 32, -2, 11, 66, -25, 19, 77, -19, 16, 77, -9, 13, 75,
    0, 9, 73, 5, 8, 72,
  ],
  fArmL: [
    -32, 0, 0, -51, 0, 0, -44, 0, 0, -33, 0, 0, -30, 0, 0, -29, 0, 0, -28, 0, 0,
    -28, 0, 0,
  ],
  uArmR: [
    -29, 7, -37, 52, 12, -55, -7, -12, -94, -23, -12, -101, -17, -13, -98, -8,
    -15, -92, 3, -15, -84, 9, -14, -80,
  ],
  fArmR: [
    -44, 0, 0, -69, 0, 0, -64, 0, 0, -54, 0, 0, -44, 0, 0, -36, 0, 0, -30, 0, 0,
    -28, 0, 0,
  ],
  thighL: [
    -79.4, -7.5, 19, -25.4, 5.9, 33.2, -14.7, 8.9, 54.3, -17.4, 13.7, 50, -23.1,
    16.1, 47.6, -28.9, 16.8, 46.6, -33.7, 16.7, 46.1, -35.8, 16.4, 45.9,
  ],
  shinL: [
    102.5, 0, 0, 108.1, 0, 0, 133.2, 0, 0, 124.6, 0, 0, 116.2, 0, 0, 110.7, 0,
    0, 108, 0, 0, 107.3, 0, 0,
  ],
  footL: [
    -27.6, -8.6, -12.3, 8.1, -19.7, -10.2, -29.2, -33.3, -24.3, -32.6, -24.2,
    -24.6, -26.4, -21.7, -20.9, -24.5, -20.4, -19.1, -25.3, -19.6, -18.5, -26.1,
    -19.2, -18.4,
  ],
  thighR: [
    -59.7, -14.4, -44.5, -3.1, -37.5, -20.3, -51.1, -26.6, -35.5, -36.1, -31.1,
    -32.2, -20.1, -36.3, -24.5, -6.7, -39.4, -14.8, -0.6, -40.1, -8.4, 0, -40.1,
    -6.8,
  ],
  shinR: [
    108.9, 0, 0, 56, 0, 0, 113.7, 0, 0, 95.8, 0, 0, 73.2, 0, 0, 51.8, 0, 0,
    39.4, 0, 0, 36.6, 0, 0,
  ],
  footR: [
    -58.2, 13.3, 16.1, 26.9, 21.7, -7.9, -18.7, 24.2, -3.2, -24, 27.7, 1.8,
    -6.4, 27.3, -2.4, 14, 23.8, -7, 23.4, 21, -7.6, 25.1, 20.1, -7.3,
  ],
  chest: [
    25, 1, 1, 10, 0, 1, 30, -2, 0, 31, -2, 0, 28, -2, 1, 24, -2, 2, 20, -2, 2,
    18, -2, 3,
  ],
  neck: [
    -22, -1, -1, 7, 2, -1, -7, 5, 0, -9, 5, 0, -8, 4, -1, -5, 4, -1, -3, 3, -1,
    -2, 3, -1,
  ],
  handL: [
    -12, 0, -3, -11, 27, 0, -4, 39, -6, -4, 25, -7, -4, 25, -7, -4, 26, -7, -4,
    27, -7, -4, 27, -7,
  ],
  handR: [
    -13, -1, 5, -16, -30, -2, -14, -15, 3, -10, 3, -4, -11, 2, -2, -12, -2, 1,
    -13, -6, 4, -14, -8, 5,
  ],
};
const JUMP_AIR = {
  n: 8,
  loop: true,
  T: 2.5,
  stride: 0,
  st: null,
  hp: [
    -29, 911, -58, -26, 911, -58, -22, 911, -57, -19, 911, -56, -19, 911, -56,
    -23, 911, -57, -27, 911, -57, -30, 911, -58,
  ],
  toe: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  hips: [
    -15, -11, -8, -15, -13, -6, -15, -13, -3, -15, -12, 0, -15, -10, 0, -15, -8,
    -2, -15, -8, -5, -15, -9, -7,
  ],
  torso: [
    18, -2, 3, 18, -3, 2, 18, -3, 2, 18, -3, 1, 18, -3, 1, 18, -3, 2, 18, -2, 2,
    18, -2, 3,
  ],
  head: [
    16, 9, -7, 17, 9, -8, 18, 8, -9, 19, 8, -10, 18, 8, -9, 17, 9, -8, 16, 9,
    -7, 15, 9, -7,
  ],
  uArmL: [
    5, 8, 72, 4, 8, 72, 4, 8, 72, 4, 6, 71, 3, 4, 71, 4, 3, 71, 4, 4, 72, 5, 6,
    72,
  ],
  fArmL: [
    -28, 0, 0, -24, 0, 0, -20, 0, 0, -21, 0, 0, -24, 0, 0, -29, 0, 0, -32, 0, 0,
    -31, 0, 0,
  ],
  uArmR: [
    9, -14, -80, 8, -13, -80, 7, -14, -80, 7, -16, -79, 7, -17, -78, 8, -18,
    -78, 9, -17, -78, 9, -15, -79,
  ],
  fArmR: [
    -28, 0, 0, -30, 0, 0, -34, 0, 0, -38, 0, 0, -40, 0, 0, -38, 0, 0, -34, 0, 0,
    -30, 0, 0,
  ],
  thighL: [
    -35.8, 16.4, 45.9, -33.7, 21.1, 42.6, -31.4, 25.6, 38.6, -30.3, 27.8, 36.1,
    -31.9, 26.3, 37.4, -34.7, 21.9, 41.1, -36.7, 16.9, 45, -37, 14.5, 47,
  ],
  shinL: [
    107.3, 0, 0, 103, 0, 0, 98.5, 0, 0, 96.3, 0, 0, 98.5, 0, 0, 103.2, 0, 0,
    107.6, 0, 0, 109.4, 0, 0,
  ],
  footL: [
    -26.1, -19.2, -18.4, -24.5, -17.3, -17.8, -22.4, -16.6, -16.4, -21.1, -17.5,
    -14.9, -21.7, -19.2, -14.3, -23.5, -21.1, -14.7, -25.4, -22, -16.2, -26.5,
    -21.3, -17.8,
  ],
  thighR: [
    0, -40.1, -6.8, -1.7, -39.4, -9.7, -8.3, -38.6, -16.5, -14.9, -37.1, -22.4,
    -17.7, -36.6, -24, -15.8, -38, -21, -10, -39.8, -15, -3.5, -40.6, -9,
  ],
  shinR: [
    36.6, 0, 0, 35.6, 0, 0, 41.2, 0, 0, 48.7, 0, 0, 53.7, 0, 0, 53.8, 0, 0,
    49.1, 0, 0, 42.3, 0, 0,
  ],
  footR: [
    25.1, 20.1, -7.3, 26.1, 21, -8, 23.7, 21.6, -8.1, 19.9, 21.4, -7.2, 17,
    20.4, -6.1, 16.4, 19.4, -5.4, 18.3, 19, -5.5, 21.9, 19.4, -6.4,
  ],
  chest: [
    18, -2, 3, 18, -3, 2, 18, -3, 2, 18, -3, 1, 18, -3, 1, 18, -3, 2, 18, -2, 2,
    18, -2, 3,
  ],
  neck: [
    -2, 3, -1, -2, 3, -2, -2, 3, -2, -2, 2, -2, -2, 3, -1, -2, 3, -1, -2, 3, -1,
    -2, 3, -1,
  ],
  handL: [
    -4, 27, -7, -4, 27, -7, -4, 27, -7, -4, 27, -7, -4, 27, -7, -4, 27, -7, -4,
    27, -7, -4, 27, -7,
  ],
  handR: [
    -14, -8, 5, -14, -8, 5, -14, -8, 5, -14, -8, 5, -14, -8, 5, -14, -8, 5, -14,
    -8, 5, -14, -8, 5,
  ],
};
const JUMP_LAND = {
  n: 10,
  loop: false,
  T: 0.95,
  stride: 0,
  st: null,
  hp: [
    -29, 961, -45, -14, 553, -111, -12, 469, -110, -10, 534, -106, -9, 639,
    -100, -8, 746, -92, -7, 834, -83, -7, 891, -73, -7, 910, -64, -7, 912, -56,
  ],
  toe: [-30, -26, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  hips: [
    -4, -13, -6, 6, -13, 1, 15, -13, 3, 18, -13, 4, 17, -13, 4, 15, -13, 3, 11,
    -13, 3, 7, -13, 2, 3, -13, 1, 0, -13, 0,
  ],
  torso: [
    14, -2, 3, 16, 1, 1, 20, 1, 1, 24, 1, 1, 27, 1, 0, 27, 1, 1, 25, 1, 1, 22,
    1, 1, 18, 1, 1, 13, 0, 1,
  ],
  head: [
    23, 9, -9, 21, 7, -6, 5, 8, -5, 2, 8, -5, 4, 8, -5, 8, 8, -5, 14, 8, -6, 20,
    8, -6, 22, 9, -5, 19, 10, -4,
  ],
  uArmL: [
    1, 9, 71, -30, 3, 47, -47, 0, 31, -54, -10, 22, -57, -16, 18, -52, -18, 17,
    -44, -19, 17, -33, -19, 17, -21, -18, 17, -9, -18, 17,
  ],
  fArmL: [
    -32, 0, 0, -22, 0, 0, -24, 0, 0, -35, 0, 0, -47, 0, 0, -51, 0, 0, -50, 0, 0,
    -47, 0, 0, -43, 0, 0, -39, 0, 0,
  ],
  uArmR: [
    6, -12, -75, -8, -15, -71, -24, -6, -61, -37, 3, -47, -44, 7, -38, -42, 8,
    -34, -35, 8, -32, -24, 8, -30, -12, 8, -29, 0, 8, -28,
  ],
  fArmR: [
    -40, 0, 0, -42, 0, 0, -44, 0, 0, -44, 0, 0, -44, 0, 0, -44, 0, 0, -44, 0, 0,
    -44, 0, 0, -44, 0, 0, -44, 0, 0,
  ],
  thighL: [
    -35.6, 26.7, 30.6, -81.2, -8.2, 18.8, -98.9, -14.2, 16.3, -94.5, -10.3,
    16.9, -82.2, -4, 17.7, -67.3, 1.9, 17.4, -51.4, 7.2, 16.2, -36.5, 11.8,
    14.5, -29, 14, 14, -24.7, 14.2, 13.8,
  ],
  shinL: [
    34.2, 0, 0, 103.9, 0, 0, 115.5, 0, 0, 106.8, 0, 0, 90.9, 0, 0, 71.6, 0, 0,
    51, 0, 0, 32, 0, 0, 26.2, 0, 0, 26.1, 0, 0,
  ],
  footL: [
    29.7, -28.4, 12.7, -27.8, -8.6, -12.6, -28.8, -7.6, -18.9, -28, -6.8, -18.4,
    -24.8, -6.9, -15.6, -19.1, -7.4, -13.2, -11.7, -8.2, -11.3, -4.1, -9.6,
    -9.8, -2.3, -10.9, -8.6, -3, -10.9, -8,
  ],
  thighR: [
    -5.4, -43.9, -15.4, -60.2, -13.1, -43.5, -67.6, -1.2, -32, -67.9, -5.2,
    -31.5, -61.6, -12.2, -30.6, -51.1, -19.8, -28.9, -38.2, -27.4, -26.1, -24.7,
    -34.9, -22.4, -17.5, -40.4, -21.9, -14.4, -43.6, -23.5,
  ],
  shinR: [
    27.8, 0, 0, 110.5, 0, 0, 122.9, 0, 0, 113.4, 0, 0, 96.2, 0, 0, 75.9, 0, 0,
    54.7, 0, 0, 34.9, 0, 0, 27, 0, 0, 25.8, 0, 0,
  ],
  footR: [
    7.1, 19.9, 4.4, -59, 11.9, 16.2, -64.5, -2.5, 17.9, -59.3, -1.6, 16, -51,
    -0.1, 13.5, -41.3, 2.2, 12.1, -31.2, 5.1, 11.6, -22, 8.8, 11.8, -18.7, 13,
    12.6, -18.7, 16.3, 13.5,
  ],
  chest: [
    14, -2, 3, 16, 1, 1, 20, 1, 1, 24, 1, 1, 27, 1, 0, 27, 1, 1, 25, 1, 1, 22,
    1, 1, 18, 1, 1, 13, 0, 1,
  ],
  neck: [
    2, 3, -1, -13, -1, -1, -17, -1, -1, -22, -1, -1, -24, -1, -1, -24, -1, -1,
    -22, -1, -1, -19, -1, -1, -15, -1, -1, -10, -1, -2,
  ],
  handL: [
    -4, 27, -7, -4, 13, -8, -6, 10, -7, -9, 11, -5, -11, 6, -3, -12, 3, -2, -12,
    3, -2, -12, 2, -2, -12, 2, -3, -12, 1, -3,
  ],
  handR: [
    -14, -8, 5, -14, -4, 5, -13, -1, 5, -12, -4, 2, -12, -10, 0, -12, -11, -1,
    -12, -11, -1, -12, -9, 0, -12, -7, 1, -13, -5, 3,
  ],
};
const CLIPS = [IDLE, WALK, JOG, RUN, JUMP_UP, JUMP_AIR, JUMP_LAND];
{
  // tables -> quaternions (signs kept continuous along each bone's track), metres, radians
  const e = new THREE.Euler(),
    k = new Q(),
    D = PI / 180,
    NB = POSE_BONES.length;
  for (const c of CLIPS) {
    c.q = new Float32Array(c.n * NB * 4);
    POSE_BONES.forEach((name, b) => {
      const a = c[name];
      let px = 0,
        py = 0,
        pz = 0,
        pw = 1;
      for (let i = 0; i < c.n; i++) {
        k.setFromEuler(e.set(a[i * 3] * D, a[i * 3 + 1] * D, a[i * 3 + 2] * D));
        if (i && k.x * px + k.y * py + k.z * pz + k.w * pw < 0)
          k.set(-k.x, -k.y, -k.z, -k.w);
        c.q.set(
          [(px = k.x), (py = k.y), (pz = k.z), (pw = k.w)],
          (i * NB + b) * 4,
        );
      }
    });
    c.p = Float32Array.from(c.hp, (x) => x / 1000);
    c.t = Float32Array.from(c.toe, (x) => x * D);
  }
}
// A clip at u (0..1 through it; loops wrap, the others hold their ends): Catmull-Rom through the keys.
function sampleClip(c, u, P) {
  const n = c.n,
    NB = POSE_BONES.length,
    q = c.q,
    hp = c.p;
  const f = c.loop ? (u - Math.floor(u)) * n : clamp(u, 0, 1) * (n - 1),
    i1 = Math.min(Math.floor(f), c.loop ? n - 1 : n - 2),
    t = f - i1,
    t2 = t * t,
    t3 = t2 * t;
  const ix = (j) => (c.loop ? ((j % n) + n) % n : clamp(j, 0, n - 1)),
    i0 = ix(i1 - 1),
    i2 = ix(i1 + 1),
    i3 = ix(i1 + 2);
  const w0 = -0.5 * t3 + t2 - 0.5 * t,
    w1 = 1.5 * t3 - 2.5 * t2 + 1,
    w2 = -1.5 * t3 + 2 * t2 + 0.5 * t,
    w3 = 0.5 * t3 - 0.5 * t2;
  for (let b = 0; b < NB; b++) {
    const a = (i0 * NB + b) * 4,
      o = (i1 * NB + b) * 4,
      d = (i2 * NB + b) * 4,
      g = (i3 * NB + b) * 4;
    const s0 =
        q[a] * q[o] +
          q[a + 1] * q[o + 1] +
          q[a + 2] * q[o + 2] +
          q[a + 3] * q[o + 3] <
        0
          ? -w0
          : w0,
      s2 =
        q[d] * q[o] +
          q[d + 1] * q[o + 1] +
          q[d + 2] * q[o + 2] +
          q[d + 3] * q[o + 3] <
        0
          ? -w2
          : w2,
      s3 =
        q[g] * q[o] +
          q[g + 1] * q[o + 1] +
          q[g + 2] * q[o + 2] +
          q[g + 3] * q[o + 3] <
        0
          ? -w3
          : w3;
    P.q[b]
      .set(
        q[a] * s0 + q[o] * w1 + q[d] * s2 + q[g] * s3,
        q[a + 1] * s0 + q[o + 1] * w1 + q[d + 1] * s2 + q[g + 1] * s3,
        q[a + 2] * s0 + q[o + 2] * w1 + q[d + 2] * s2 + q[g + 2] * s3,
        q[a + 3] * s0 + q[o + 3] * w1 + q[d + 3] * s2 + q[g + 3] * s3,
      )
      .normalize();
  }
  P.hp.set(
    hp[i0 * 3] * w0 + hp[i1 * 3] * w1 + hp[i2 * 3] * w2 + hp[i3 * 3] * w3,
    hp[i0 * 3 + 1] * w0 +
      hp[i1 * 3 + 1] * w1 +
      hp[i2 * 3 + 1] * w2 +
      hp[i3 * 3 + 1] * w3,
    hp[i0 * 3 + 2] * w0 +
      hp[i1 * 3 + 2] * w1 +
      hp[i2 * 3 + 2] * w2 +
      hp[i3 * 3 + 2] * w3,
  );
  P.x[0] = c.t[i1 * 2] + (c.t[i2 * 2] - c.t[i1 * 2]) * t;
  P.x[1] = c.t[i1 * 2 + 1] + (c.t[i2 * 2 + 1] - c.t[i1 * 2 + 1]) * t;
  return P;
}

// ---------------------------------------------------------------- gait: which clips, how fast, feet that don't slide
// The game's speeds are a person's: a brisk walk at 1.6 m/s, a run at 5.5 (Shift), slower when aiming or crouched.
//   speed      0      1.3     2.6     7.5
//   clip       Idle   Walk    Jog     Run        (120 steps/min walking, 169 jogging, 205 running)
// The default is a relaxed walk at 1.3 m/s (0.65 m steps); Shift runs at 7.5. The Jog (the Run clip at an easy jog's
// stride with a low heel) is what the body passes through between them. Which clips are mixed follows the speed with a
// short lag (a sixth of a second), so a sudden change of pace is a change of gait over a few steps and not in a frame;
// the phase still advances by the real distance covered.
//
// What the tables' making does about knees and feet (tools: the bake script; measured there and in the game):
//   - the leg is never straightened past 99.5% of its length and nears that softly, and the hips come down to meet a
//     planted foot first: the knee keeps 11 degrees or more and cannot snap straight when a stride asks for more
//     reach than the leg has;
//   - the Run's longer stride (4.39 m at 7.5 m/s, 205 steps/min; the clip's own is 3.31 m) is made by re-timing the
//     cycle (the same ground contact covered sooner, a longer flight), not by stretching the reach. Stretching it was
//     the knee pop: the foot's target ran out of reach at toe-off, the leg locked straight (0-4 degrees) and re-bent,
//     28 degrees in one 60 fps frame; it is 9 now, the clip's own rate;
//   - the Jog's shorter stride is scaled only near the ground, fading out over 0.7 m of foot height (10 a frame);
//   - the Walk: its 74% stance and hurried 26% swing are re-timed to a person's 65 / 35 (the double support played
//     faster), its strides shortened to what these legs reach (1.3 m), the hips set on one smooth 4 cm wave (lowest
//     in double support, highest over the standing leg), the swing foot carried at a fifth of its clearance, and the
//     arms made a relaxed stroll's: a small pendulum from the shoulder (about 18 degrees forward, 12 back), elbows
//     nearly straight (12-20 degrees), forearm and hand trailing the upper arm by 4% of the cycle.
// One running gait for every speed from the default up, and the Walk below it:
//   speed      0      1.3     2.6 ........ 4.8 ........ 9.75 ........ 16
//   clip       Idle   Walk    Jog  --------- (heel and lean rising) ---------  Run
//   steps/min         120     168          180          200           220
//   stride m          1.3     1.86         3.2          5.85          8.7     (flight share of the cycle: 61% .. 87%)
// Jog and Run are the same clip with the same foot contacts at the same phases (the Jog with a short stride, a low
// heel and less lean), so mixing them never averages two different knee shapes. That was the pop at 4.8 m/s and
// through walk <-> run: the Run table had been re-timed (stance 12% of the cycle against the Jog's 19%), and a
// cross-fade of the two slid the knee between two curves as the weight moved. Up to the Run's own stride (3.31 m,
// at 5.3 m/s) the mix is simply the one whose stride fits the speed. Past it the stride grows the way a runner's
// does: the contact with the ground stays the clip's own (0.55 m), covered at the body's speed, and the flight
// between contacts lengthens; 16 m/s is long flights between brief contacts. That re-timing is done on the phase
// itself: Lg.ph is the clip's phase, advanced at the rate the part it is in (stance or flight) needs, so it never
// jumps or runs backwards when the speed changes mid-stride.
// At the default speed the arms and trunk are the relaxed Walk's (in step: both loops start at the left foot's
// strike), giving way to the Run's driving arms with speed.
const CADENCE = [
  [2.6, 1.4],
  [4.8, 1.5],
  [9.75, 1.667],
  [16, 1.833],
]; // strides per second (x120 = steps per minute)
const WALK_AT = 2.0,
  JOG_AT = 2.6,
  LOOPS = [IDLE, WALK, JOG, RUN];
function gaitOf(sp, G, dt = -1) {
  const w = G.w ?? (G.w = [0, 0, 0, 0]);
  const bl = (G.bl =
    dt >= 0 && G.bl !== undefined ? damp(G.bl, sp, 6, dt) : sp); // the speed the mix is for: it follows the real one with a lag
  w[0] = w[1] = w[2] = w[3] = 0;
  const run = bl <= WALK_AT ? 0 : smooth(WALK_AT, JOG_AT, bl),
    walk = bl <= WALK_AT ? smooth(0, WALK_AT, bl) : 1 - run;
  let i = 0;
  while (i < CADENCE.length - 2 && bl > CADENCE[i + 1][0]) i++;
  const cad = lerp(
    CADENCE[i][1],
    CADENCE[i + 1][1],
    clamp((bl - CADENCE[i][0]) / (CADENCE[i + 1][0] - CADENCE[i][0]), 0, 1),
  );
  const rs = Math.max(bl, JOG_AT) / cad,
    mv = walk + run; // the running stride at this speed
  const h = clamp((rs - JOG.stride) / (RUN.stride - JOG.stride), 0, 1); // up to the Run's own stride (3.31 m, at 5.3 m/s): the mix of Jog and Run that has that stride
  w[0] = 1 - walk - run;
  w[1] = walk;
  w[2] = run * (1 - h);
  w[3] = run * h;
  const stride = mv > 0 ? (walk * WALK.stride + run * rs) / mv : WALK.stride;
  const s = RUN.st[1],
    k = Math.min(1, RUN.stride / rs); // past it: stance as a share of the clip's own (a sprint: shorter, the flight longer)
  G.sp = sp;
  G.cyc = sp > 0.02 ? Math.min(sp / stride, 2.1) : 0;
  G.stride = stride;
  G.mv = smooth(0.15, 1.0, sp);
  G.k = mv > 0 ? (walk + run * k) / mv : 1;
  G.relax = 1 - smooth(JOG_AT, 6.5, bl);
  G.beta = lerp(WALK.st[1], s * k, mv > 0 ? run / mv : 0);
  return G;
}
// advance the clip phase: stance parts (the first RUN.st[1] after each strike, at 0 and 0.5) take k of their share of the cycle
function stepPhase(Lg, dt) {
  const G = Lg.G,
    s = RUN.st[1],
    u = Lg.ph,
    st = u < s || (u >= 0.5 && u < 0.5 + s);
  Lg.ph = (u + G.cyc * dt * (st ? 1 / G.k : (0.5 - s) / (0.5 - s * G.k))) % 1;
}
const makeLegs = () => ({
  ph: 0,
  live: false,
  drop: 0,
  G: gaitOf(0, {}),
  feet: [0, 1].map(() => ({
    w: v(),
    off: 0,
    a: v(),
    q: new Q(),
    lock: false,
    lw: v(),
    dl: v(),
  })),
});

// Standing, walking, running, sprinting: the clips mixed for this speed, at this phase (0..1). t: seconds, for the idle.
const _mixP = newPose(),
  _relP = newPose(),
  _G = {};
const RELAX = [
  [UA, 0.8],
  [FA, 0.8],
  [UA + 2, 0.8],
  [FA + 2, 0.8],
  [HAND, 0.8],
  [HAND + 1, 0.8],
  [SPN, 0.5],
  [CHS, 0.5],
  [NECK, 0.5],
  [HEAD, 0.5],
];
function clipLoco(P, ph, sp, t, G = null) {
  if (!G) G = gaitOf(sp, _G);
  const w = G.w,
    u = ph - Math.floor(ph);
  let acc = 0,
    walked = false;
  for (let j = 0; j < 4; j++) {
    if (w[j] <= 0) continue;
    const dst = acc > 0 ? _mixP : P;
    sampleClip(LOOPS[j], j ? u : t / IDLE.T, dst);
    if (!j) dst.x[0] = dst.x[1] = 0;
    if (acc > 0) blendPose(P, P, _mixP, w[j] / (acc + w[j]));
    acc += w[j];
    walked ||= j === 1;
  }
  const rl = G.relax * (w[2] + w[3]); // the running gait at an easy pace: the Walk's loose arms and upright trunk
  if (rl > 0.01) {
    sampleClip(WALK, u, _relP);
    for (const [b, k] of RELAX) P.q[b].slerp(_relP.q[b], rl * k);
  }
  // the default pace (4.8 m/s) as an easy, contained jog: arms carried close with a small swing, knees that lift and
  // kick back less. The thighs (where each foot lands) are untouched, so the stride and the planted feet stay as they
  // are. Full at the default speed, gone by a sprint.
  const calm = (w[2] + w[3]) * (1 - smooth(5.5, 8.5, sp));
  if (calm > 0.01) {
    for (let k = 0; k < 2; k++) {
      P.q[ua(k)].slerp(_calmArm[k], 0.45 * calm);
      P.q[fa(k)].slerp(_calmFore, 0.35 * calm);
      const q = P.q[sh(k)],
        a = 2 * Math.atan2(q.x, q.w),
        b = a > 0.35 ? 0.35 + (a - 0.35) * (1 - 0.4 * calm) : a;
      q.setFromAxisAngle(_xAxis, b);
    }
  }
  return P;
}
const _xAxis = new V3(1, 0, 0),
  _calmArm = [
    new Q().setFromEuler(new THREE.Euler(0.05, 0, 0.1)),
    new Q().setFromEuler(new THREE.Euler(0.05, 0, -0.1)),
  ],
  _calmFore = new Q().setFromEuler(new THREE.Euler(-1.25, 0, 0));

// Standing, walking, running: real clips (above), mixed by speed. ph is the step clock in radians (one stride per 2 pi):
// the avatar advances it by the ground covered (strideClock), so the feet keep their places.
function poseLoco(P, ph, sp, t) {
  return clipLoco(P, ph / (2 * PI), sp, t);
}
// the step clock: one stride per 2 pi, advanced at speed / stride (stance and flight each at their own rate)
function strideClock(Lg, sp, dt, back = false) {
  gaitOf(sp, Lg.G, dt);
  if (back) Lg.ph = (((Lg.ph - Lg.G.cyc * dt) % 1) + 1) % 1;
  else stepPhase(Lg, dt);
  return Lg.ph * 2 * PI;
}

// Crouch c (0..1): hips drop, knees out, chest over the knees; arms swung back like a standing long jump.
function poseCrouch(P, c, t, armsBack = 1) {
  const sh_ = smooth(0.85, 1, c) * 0.02 * Math.sin(t * 47); // full charge: trembling with stored power
  P.hp.set(sh_, HIPS_Y - 0.36 * c, -0.05 * c);
  qe(P.q[HIPS], 0.5 * c, 0, 0);
  qe(P.q[SPN], 0.25 * c, 0, 0);
  qe(P.q[CHS], 0.12 * c, 0, sh_ * 2);
  qe(P.q[NECK], -0.3 * c, 0, 0);
  qe(P.q[HEAD], -0.5 * c, 0, 0);
  for (let k = 0; k < 2; k++) {
    const sg = k ? -1 : 1;
    qe(
      P.q[ua(k)],
      armsBack * (0.95 * c) - (1 - armsBack) * 0.7 * c,
      0,
      sg * (0.18 * c),
    );
    qe(P.q[fa(k)], -0.25 - 0.3 * (1 - armsBack) * c, 0, 0);
    qe(P.q[hand(k)], 0.3 * c, 0, 0);
    qe(P.q[th(k)], -1.35 * c, 0, sg * 0.14 * c);
    qe(P.q[sh(k)], 2.1 * c, 0, 0);
    qe(P.q[ft(k)], -0.25 * c, 0, -sg * 0.1 * c);
  }
  return P;
}

// Airborne: a running-jump split on the way up, arms out reaching for balance at the top, legs reaching for the
// ground on the way down, windmilling on a long drop.
function poseAir(P, vy, t) {
  const up = smooth(-1.5, 4, vy),
    fall = smooth(-5, -15, vy),
    fl = Math.sin(t * 9) * 0.35 * fall;
  P.hp.set(0, HIPS_Y, 0);
  qe(P.q[HIPS], 0.06 - 0.1 * fall, 0, 0);
  qe(P.q[SPN], 0.1 * up, 0, 0);
  qe(P.q[CHS], 0.06 * up - 0.08 * fall, 0, 0);
  qe(P.q[NECK], -0.05, 0, 0);
  qe(P.q[HEAD], -0.12 * up + 0.25 * fall, 0, 0);
  for (let k = 0; k < 2; k++) {
    const sg = k ? -1 : 1;
    qe(
      P.q[ua(k)],
      (k ? -1.35 : 0.55) * up + (1 - up) * (-0.4 + sg * fl),
      0,
      sg * (0.25 + 0.75 * (1 - up) + 0.35 * fall),
    );
    qe(P.q[fa(k)], -0.45 - 0.5 * up * (k ? 1 : 0.4), 0, 0);
    qe(P.q[hand(k)], 0.1, 0, 0);
    qe(
      P.q[th(k)],
      up * (k ? 0.4 : -1.2) +
        (1 - up) * (k ? -0.15 : -0.5) -
        0.1 * fall * sg * Math.sin(t * 7),
      0,
      sg * 0.06,
    );
    qe(P.q[sh(k)], up * (k ? 0.7 : 1.5) + (1 - up) * (k ? 0.25 : 0.55), 0, 0);
    qe(P.q[ft(k)], 0.15 + 0.2 * up, 0, 0);
  }
  return P;
}

// Flying through the air at speed (fun mode: off a web, out of a launch), after Insomniac's Spider-Man. Going up and
// over the top, one of three (chosen per flight): v 0 the tuck (knees pulled to the chest, both arms flung wide and
// back), v 1 the leap (lead knee tucked, the other leg long behind, arms wide), v 2 the reach (one arm stretched up
// and ahead, the other leg long behind). Falling hard they stay upright: the tuck opens a little, the reach becomes
// a brace (arms out, knees soft), the leap the spread-eagle, chest to the ground. Flips come from the root (F.flipKind).
let _airV = 0,
  _airT = 1e9,
  _launchK = 1e9,
  _zipFrog = false;
function poseFlight(P, vy, t, v) {
  const fall = smooth(-6, -15, vy),
    up = 1 - fall,
    sw = Math.sin(t * 3.1) * 0.06,
    sw2 = Math.sin(t * 2.3 + 1) * 0.06;
  const tuck = v === 0 ? 1 : 0,
    leap = v === 1 ? up : 0,
    reach = v === 2 ? up : 0,
    brace = v === 2 ? fall : 0,
    spread = v === 1 ? fall : 0;
  P.hp.set(0, HIPS_Y, 0);
  // the tuck is hunched over its spread knees; falling it opens a little but stays upright
  qe(
    P.q[HIPS],
    0.3 * tuck + 0.25 * leap + 0.35 * reach + 0.1 * brace + 1.05 * spread,
    0,
    sw * (tuck + leap),
  );
  qe(
    P.q[SPN],
    (0.45 - 0.15 * fall) * tuck + 0.05 * reach + 0.1 * brace - 0.15 * spread,
    0,
    0,
  );
  qe(
    P.q[CHS],
    (0.35 - 0.1 * fall) * tuck -
      0.1 * leap -
      0.1 * reach +
      0.05 * brace -
      0.2 * spread,
    0.15 * leap,
    0,
  );
  qe(P.q[NECK], -0.35 * tuck - 0.15 * reach - 0.1 * brace - 0.3 * spread, 0, 0);
  qe(
    P.q[HEAD],
    -0.45 * tuck - 0.25 * (leap + reach) - 0.2 * brace - 0.55 * spread,
    0,
    0,
  );
  for (let k = 0; k < 2; k++) {
    const sg = k ? -1 : 1,
      lead = k === 0 ? 1 : 0;
    // arms
    const uaX =
      tuck * 1.02 +
      leap * (-0.3 - 0.3 * lead) +
      reach * (lead ? -2.8 : 0.55) +
      brace * -0.3 +
      spread * -0.7 +
      sw * sg;
    const uaZ =
      sg *
      (tuck * (1.2 + 0.15 * fall) +
        leap * (1.3 + 0.1 * lead) +
        reach * (lead ? 0.2 : 0.5) +
        brace * 1.25 +
        spread * 1.35);
    qe(P.q[ua(k)], uaX, 0, uaZ);
    qe(
      P.q[fa(k)],
      -(
        tuck * 0.0 +
        leap * 0.45 +
        reach * (lead ? 0.08 : 0.3) +
        brace * 0.4 +
        spread * 0.35
      ),
      0,
      0,
    );
    qe(P.q[hand(k)], -0.1 * (1 - tuck), 0, sg * 0.35 * (leap + brace + spread));
    // legs: the tuck's knees spread wide (some 110-120 degrees apart), feet under the seat
    const thX =
      tuck * (-1.75 + 0.5 * fall) +
      leap * (lead ? -1.6 : 0.5) +
      reach * (lead ? -1.2 : 0.65) +
      brace * (lead ? -0.55 : -0.2) +
      spread * (0.35 + sw2 * sg);
    const shX =
      tuck * (2.2 - 0.5 * fall) +
      leap * (lead ? 2.0 : 0.45) +
      reach * (lead ? 1.8 : 0.55) +
      brace * (lead ? 1.0 : 0.6) +
      spread * 0.75;
    qe(
      P.q[th(k)],
      thX,
      0,
      sg *
        (0.95 * tuck +
          0.12 * leap +
          0.08 * reach +
          0.15 * brace +
          0.4 * spread),
    );
    qe(P.q[sh(k)], shX, 0, 0);
    qe(P.q[ft(k)], 0.45, 0, 0);
  }
  return P;
}

// Double jump: tucked into a ball (the root does the somersault).
function poseTuck(P) {
  P.hp.set(0, HIPS_Y + 0.05, 0);
  qe(P.q[HIPS], 0.45, 0, 0);
  qe(P.q[SPN], 0.35, 0, 0);
  qe(P.q[CHS], 0.25, 0, 0);
  qe(P.q[NECK], 0.15, 0, 0);
  qe(P.q[HEAD], 0.2, 0, 0);
  for (let k = 0; k < 2; k++) {
    const sg = k ? -1 : 1;
    qe(P.q[ua(k)], -0.75, 0, sg * 0.3);
    qe(P.q[fa(k)], -1.7, 0, 0);
    qe(P.q[hand(k)], 0.4, 0, 0);
    qe(P.q[th(k)], -2.0, 0, sg * 0.12);
    qe(P.q[sh(k)], 2.3, 0, 0);
    qe(P.q[ft(k)], 0.3, 0, 0);
  }
  return P;
}

// Landing roll (u 0..1): absorb the hit in a deep crouch, tuck into a ball for the somersault (the root turns it,
// about a pivot low in the body, so the ball is what touches the ground), then unfold and stand up out of it.
function poseRoll(P, u, t) {
  const tuck = Math.sin(PI * clamp((u - 0.05) / 0.8, 0, 1)),
    rise = smooth(0.75, 1, u);
  poseCrouch(P, (1 - rise) * (1 - 0.4 * tuck), t, 0);
  blendPose(P, P, poseTuck(_tuck), tuck);
  P.hp.y -= 0.42 * tuck; // the ball sits low: the roll's pivot is the middle of it
  return P;
}

// Charge-jump launch: the superhero take-off, right fist punched at the sky, left arm along the body, legs together.
function poseSuper(P) {
  P.hp.set(0, HIPS_Y, 0);
  qe(P.q[HIPS], -0.05, 0, 0);
  qe(P.q[SPN], -0.08, 0, 0);
  qe(P.q[CHS], -0.1, 0.15, 0);
  qe(P.q[NECK], -0.15, 0, 0);
  qe(P.q[HEAD], -0.3, 0, 0);
  qe(P.q[ua(1)], -3.0, 0, -0.15);
  qe(P.q[fa(1)], -0.05, 0, 0);
  qe(P.q[hand(1)], 0.5, 0, 0);
  qe(P.q[ua(0)], 0.25, 0, 0.12);
  qe(P.q[fa(0)], -0.2, 0, 0);
  qe(P.q[hand(0)], 0.3, 0, 0);
  for (let k = 0; k < 2; k++) {
    const sg = k ? -1 : 1;
    qe(P.q[th(k)], 0.12 + (k ? 0.08 : 0), 0, -sg * 0.02);
    qe(P.q[sh(k)], 0.12 + (k ? 0.35 : 0), 0, 0);
    qe(P.q[ft(k)], 0.55, 0, 0);
  }
  return P;
}

// Swinging: the web hand reaches straight up the rope (IK), the other arm out behind for balance; legs trail on
// the drop, tuck up through the bottom of the arc and as you climb out of it.
function poseSwing(P, rope, k, vy, t) {
  // After Insomniac's Spider-Man: the web arm locked straight up the rope; legs held together, knees bent with the
  // shins trailing back; the free arm out to its side and down, hand open. Climbing out of the swing the knees tuck up
  // in front; dropping into it the legs hang longer behind.
  const u = clamp(vy / 9, -1, 1),
    climb = Math.max(0, u),
    drop = Math.max(0, -u);
  P.hp.set(0, HIPS_Y, 0);
  qe(P.q[HIPS], -0.1 + 0.3 * climb + 0.1 * drop, k ? 0.12 : -0.12, 0);
  qe(P.q[SPN], 0.05 + 0.1 * climb, 0, 0);
  qe(P.q[CHS], -0.1, k ? 0.28 : -0.28, k ? -0.1 : 0.1);
  qe(P.q[NECK], -0.1, 0, 0);
  qe(P.q[HEAD], -0.35, k ? -0.15 : 0.15, 0);
  const o = 1 - k,
    so = o ? -1 : 1,
    flare = Math.sin(t * 2.4) * 0.08; // the free arm (+Z outward for the left arm, -Z for the right)
  qe(P.q[ua(o)], 0.15 - 0.45 * climb + flare, 0, so * (1.05 + 0.25 * drop));
  qe(P.q[fa(o)], -0.25 - 0.25 * climb, 0, 0);
  qe(P.q[hand(o)], -0.1, 0, so * 0.4);
  for (let j = 0; j < 2; j++) {
    const sg = j ? -1 : 1,
      back = j !== k; // the leg opposite the web arm stretches out behind; the other bends up in front
    if (back) {
      qe(P.q[th(j)], 0.4 + 0.25 * drop - 0.15 * climb, 0, sg * 0.05);
      qe(P.q[sh(j)], 0.3 + 0.15 * climb, 0, 0);
      qe(P.q[ft(j)], 0.6, 0, 0);
    } else {
      qe(P.q[th(j)], -0.55 - 0.75 * climb + 0.2 * drop, 0, sg * 0.06);
      qe(P.q[sh(j)], 1.45 + 0.35 * climb, 0, 0);
      qe(P.q[ft(j)], 0.45, 0, 0);
    }
  }
  shoulderOf(P, k, _sh);
  armIK(
    P,
    k,
    _tg.copy(_sh).addScaledVector(rope, 0.62),
    k ? POLE_EL_R : POLE_EL_L,
  );
  qe(P.q[hand(k)], -0.2, 0, 0);
  return P;
}

// Web-zip, part 1: both arms shot straight out along the web while it flies, knees up, braced for the yank.
function poseZipShoot(P, rope, t) {
  P.hp.set(0, HIPS_Y, 0);
  qe(P.q[HIPS], 0.05, 0, 0);
  qe(P.q[SPN], -0.05, 0, 0);
  qe(P.q[CHS], -0.12, 0, 0);
  qe(P.q[NECK], -0.1, 0, 0);
  qe(P.q[HEAD], -0.2, 0, 0);
  for (let j = 0; j < 2; j++) {
    const sg = j ? -1 : 1;
    qe(P.q[th(j)], -0.55 - 0.15 * j, 0, sg * 0.1);
    qe(P.q[sh(j)], 0.9 + 0.2 * j, 0, 0);
    qe(P.q[ft(j)], 0.3, 0, 0);
    qe(P.q[hand(j)], 0.1, 0, 0);
    shoulderOf(P, j, _sh);
    armIK(
      P,
      j,
      (j ? _tg2 : _tg)
        .copy(_sh)
        .addScaledVector(rope, 0.7)
        .add(_off.set(sg * 0.03, 0, 0)),
      j ? POLE_EL_R : POLE_EL_L,
    );
  }
  return P;
}

// Web-zip, part 2 (the launch): a sharp yank of both arms down and back, then flying at the point in the dynamic
// leap after the reference sheet: one knee tucked high, the other leg trailing long, arms flung wide, chest open;
// the legs come through to land at the end. k: 0 launched .. 1 at the point. w: the web hand's side leads.
function poseLaunch(P, k, w, t) {
  const yank = 1 - smooth(0.0, 0.22, k),
    land = smooth(0.78, 1, k),
    fly = 1 - yank;
  P.hp.set(0, HIPS_Y, 0);
  qe(P.q[HIPS], 0.15 * fly - 0.2 * land, (w ? 0.15 : -0.15) * fly, 0);
  qe(P.q[SPN], 0.25 * yank - 0.1 * fly, 0, 0);
  qe(P.q[CHS], 0.2 * yank - 0.18 * fly, (w ? -0.25 : 0.25) * fly, 0);
  qe(P.q[NECK], -0.1, 0, 0);
  qe(P.q[HEAD], -0.3 * fly, 0, 0);
  for (let j = 0; j < 2; j++) {
    const sg = j ? -1 : 1,
      lead = j === w ? 1 : 0,
      flap = Math.sin(t * 7 + j) * 0.06 * fly;
    // arms: yanked down and back to the hips, then flung wide (elbows soft, hands open)
    qe(
      P.q[ua(j)],
      0.95 * yank + (-0.35 - 0.25 * lead + flap) * fly,
      0,
      sg * (0.25 * yank + (1.25 + 0.2 * lead) * fly),
    );
    qe(P.q[fa(j)], -0.1 * yank - (0.45 + 0.35 * (1 - lead)) * fly, 0, 0);
    qe(P.q[hand(j)], 0.4 * yank - 0.15 * fly, 0, -sg * 0.2 * fly);
    // legs: the lead knee tucked high, the other leg stretched out behind; both come forward to land
    const thL = lead ? -1.35 : 0.4,
      knL = lead ? 1.8 : 0.45;
    qe(
      P.q[th(j)],
      (thL * (1 - land) - 0.85 * land) * fly - 0.6 * yank,
      0,
      sg * (0.18 * fly),
    );
    qe(P.q[sh(j)], (knL * (1 - land) + 1.1 * land) * fly + 0.9 * yank, 0, 0);
    qe(P.q[ft(j)], 0.45 * (1 - land), 0, 0);
  }
  return P;
}

// Gliding: both hands on the bar overhead, legs together and swaying under you.
function poseGlide(P, t) {
  const sw = Math.sin(t * 2.2) * 0.12;
  P.hp.set(0, HIPS_Y, 0);
  qe(P.q[HIPS], 0.05, 0, sw * 0.2);
  qe(P.q[SPN], 0.02, 0, 0);
  qe(P.q[CHS], -0.06, 0, 0);
  qe(P.q[NECK], 0, 0, 0);
  qe(P.q[HEAD], 0.05, 0, 0);
  for (let k = 0; k < 2; k++) {
    const sg = k ? -1 : 1;
    qe(P.q[th(k)], -0.3 + sw * sg, 0, -sg * 0.02);
    qe(P.q[sh(k)], 0.4 - sw * sg * 0.5, 0, 0);
    qe(P.q[ft(k)], 0.45, 0, 0);
    qe(P.q[hand(k)], 0.0, 0, 0);
  }
  armIK(P, 0, _tg.set(0.24, 1.96, 0.1), POLE_EL_L);
  armIK(P, 1, _tg2.set(-0.24, 1.96, 0.1), POLE_EL_R);
  return P;
}

// Hanging off a ledge (both hands on the edge, looking up, legs dangling), shimmying, or climbing up over it.
function poseHang(P, t, ledge, shimmy, climb) {
  const sw = Math.sin(t * 1.7) * 0.08,
    step = Math.sin(shimmy * 7);
  const lift =
      climb > 0 ? Math.sin(PI * clamp((climb - 0.15) / 0.75, 0, 1)) : 0,
    fw = smooth(0.4, 1, climb),
    done = smooth(0.75, 1, climb);
  P.hp.set(0, HIPS_Y, 0);
  qe(P.q[HIPS], -0.05 + 0.6 * lift, 0, step * 0.05);
  qe(P.q[SPN], 0.05 + 0.3 * lift, 0, 0);
  qe(P.q[CHS], -0.08 + 0.2 * lift, 0, 0);
  qe(P.q[NECK], -0.15 * (1 - lift), 0, 0);
  qe(P.q[HEAD], -0.35 * (1 - lift) + 0.1 * lift, 0, 0);
  for (let k = 0; k < 2; k++) {
    const sg = k ? -1 : 1;
    // climbing: right knee comes up onto the edge, the left leg pushes off the wall
    qe(
      P.q[th(k)],
      -0.12 + sw + step * sg * 0.25 + lift * (k ? -1.6 : 0.25),
      0,
      sg * 0.05,
    );
    qe(
      P.q[sh(k)],
      0.3 + Math.max(0, step * sg) * 0.4 + lift * (k ? 2.1 : 0.5),
      0,
      0,
    );
    qe(P.q[ft(k)], 0.35, 0, 0);
    qe(P.q[hand(k)], 0.6, 0, 0);
  }
  // hands stay on the edge as the body rises past it (they push down at the end), then let go
  const hy = ledge - 0.04,
    hz = 0.44 - 0.2 * (1 - smooth(0.5, 1, climb)) - 0.8 * fw; // the edge, seen from the (moving) root
  armIK(P, 0, _tg.set(0.22 + step * 0.05, hy, hz), POLE_HANG_L);
  armIK(P, 1, _tg2.set(-0.22 + step * 0.05, hy, hz), POLE_HANG_R);
  if (done > 0) blendPose(P, P, poseLoco(_rest, 0, 0, t), done);
  return P;
}
const _rest = newPose(),
  _tuck = newPose(),
  _super = newPose(),
  _crouch = newPose(),
  _flight = newPose();

// Everything on foot: picks and mixes the poses above for the mover's state (kit.js fx).
function poseFoot(P, { fm, F, ph, sp, t, vy, rope, ledge }) {
  if (fm === "swing" && rope)
    return poseSwing(P, rope, F.hand > 0 ? 1 : 0, vy, t);
  if (fm === "zip" && rope) return poseZipShoot(P, rope, t);
  if (fm === "launch") {
    // the zip's flight; some of the time it's the frog tuck between the yank and the landing
    const k = F.launch ?? 0;
    if (k < _launchK) _zipFrog = Math.random() < 0.45;
    _launchK = k;
    poseLaunch(P, k, F.hand > 0 ? 1 : 0, t);
    if (_zipFrog)
      blendPose(
        P,
        P,
        poseFlight(_flight, vy, t, 0),
        smooth(0.1, 0.28, k) * (1 - smooth(0.7, 0.9, k)),
      );
    return P;
  }
  if (fm === "roll") return poseRoll(P, F.roll ?? 0, t);
  if (fm === "glide") return poseGlide(P, t);
  if (fm === "hang") return poseHang(P, t, HANG_Y, F.shimmy ?? 0, 0);
  if (fm === "climb") return poseHang(P, t, ledge, 0, F.climb ?? 0);
  if (fm === "wall") {
    if (F.vert) {
      // running up a wall: knees high, hands clawing upward
      poseLoco(P, ph * 1.15, 9, t);
      for (let k = 0; k < 2; k++) {
        const s = Math.sin(ph + (k ? PI : 0));
        qe(P.q[ua(k)], -2.5 + 0.6 * s, 0, (k ? -1 : 1) * 0.25);
        qe(P.q[fa(k)], -0.5 - 0.4 * Math.max(0, s), 0, 0);
        P.q[th(k)].premultiply(qe(_qa, -0.45, 0, 0));
      }
      qe(P.q[HEAD], -0.45, 0, 0);
      qe(P.q[NECK], -0.15, 0, 0);
      return P;
    }
    // along a wall: a sprint with the wall-side hand trailing along it
    poseLoco(P, ph, Math.max(sp, 10), t);
    const n = (F.wallSide ?? 1) > 0 ? 0 : 1,
      sg = n ? -1 : 1;
    qe(P.q[ua(n)], -0.2, 0, sg * 1.35);
    qe(P.q[fa(n)], -0.25, 0, 0);
    qe(P.q[hand(n)], -0.4, 0, sg * 0.6);
    qe(P.q[HEAD], -0.15, (F.wallSide ?? 1) * -0.25, 0);
    return P;
  }
  if (fm === "air") {
    poseAir(P, vy, t);
    const fly = smooth(9, 13, Math.hypot(sp, Math.max(0, -vy) * 0.6)); // flung off a web, a launch, a long fall: Spidey poses
    if (fly > 0.01) {
      if ((F.t ?? 0) < _airT)
        _airV = (_airV + 1 + ((Math.random() * 2) | 0)) % 3;
      _airT = F.t ?? 0;
      blendPose(P, P, poseFlight(_flight, vy, t, _airV), fly);
    }
    if (F.super > 0.25 && vy > -2)
      blendPose(
        P,
        P,
        poseSuper(_super),
        smooth(0.25, 0.6, F.super) * smooth(-2, 3, vy),
      );
    if (F.flip > 0)
      blendPose(
        P,
        P,
        poseTuck(_tuck),
        Math.sin(PI * clamp(F.flip * 1.25, 0, 1)),
      );
    return P;
  }
  // ground: locomotion, the charge crouch, and a squash on landing (a heavy one after a big fall)
  poseLoco(P, ph, sp, t);
  if (F.charge > 0)
    blendPose(
      P,
      P,
      poseCrouch(_crouch, F.charge, t, 1),
      smooth(0, 0.25, F.charge),
    );
  if (F.land > 0.02) {
    const L = F.land,
      hero = L > 0.55;
    poseCrouch(_crouch, Math.min(1, L * (hero ? 1.1 : 0.7)), t, 0);
    if (hero) {
      qe(_crouch.q[ua(1)], -0.25, 0, -0.35);
      qe(_crouch.q[fa(1)], -0.1, 0, 0);
      qe(_crouch.q[th(1)], -0.2, 0, -0.1);
      qe(_crouch.q[sh(1)], 2.4, 0, 0);
      qe(_crouch.q[ua(0)], 0.6, 0, 0.7);
    } // superhero landing: knee and fist down
    blendPose(P, P, _crouch, smooth(0, 0.35, L) * (1 - smooth(0.6, 1, sp / 6)));
  }
  return P;
}

// Standing at the bike's left: left hand on the left grip, right hand on the saddle, turned toward it.
function poseStand(P, gripL, saddle) {
  P.hp.set(0, 0.95, 0);
  qe(P.q[0], 0.04, -0.15, 0);
  qe(P.q[1], 0.14, -0.32, 0);
  qe(P.q[2], -0.12, 0.2, 0);
  for (let k = 0; k < 2; k++) {
    const sg = k ? -1 : 1;
    qe(P.q[7 + k * 3], -0.04, 0, sg * 0.04);
    qe(P.q[8 + k * 3], 0.06, 0, 0);
    qe(P.q[9 + k * 3], -0.02, 0, 0);
  }
  armsIK(P, gripL, saddle, POLE_EL_L, POLE_EL_R);
  return P;
}
// Shoulder k (0 left, 1 right) in rider-root space, walking hips -> spine -> chest; leaves the upper arm's parent
// rotation in _qt for ik2.
function shoulderOf(P, k, out) {
  _qt.copy(P.q[HIPS]).multiply(P.q[SPN]);
  out
    .set(0, SPINE, 0)
    .applyQuaternion(P.q[HIPS])
    .add(P.hp)
    .add(_j.set(0, CHEST, 0).applyQuaternion(_qt));
  _qt.multiply(P.q[CHS]);
  return out.add(
    _j.set(k ? -SHOULDER[0] : SHOULDER[0], SHOULDER[1], 0).applyQuaternion(_qt),
  );
}
function armIK(P, k, target, pole) {
  shoulderOf(P, k, _sh);
  ik2(_sh, target, pole, ARM[0], ARM[1], _qt, P.q[ua(k)], P.q[fa(k)], -1);
}
function armsIK(P, tL, tR, poleL, poleR) {
  armIK(P, 0, tL, poleL);
  armIK(P, 1, tR, poleR);
}

// Seated, hands on the bars, feet on the pedals (IK), standing on the pedals when sprinting.
function poseRide(P, gL, gR, pL, pR, bike) {
  const sd = bike.stand,
    rock = sd * 0.12 * Math.sin(bike.crank);
  P.hp.set(0, 0.95 + 0.13 * sd, 0.1 * sd);
  const hp = 0.24 + 0.2 * sd,
    tp = 0.17 + 0.18 * sd; // upright commuter; sprint drops forward
  qe(P.q[0], hp, 0, rock * 0.5);
  qe(P.q[1], tp, bike.steer * 0.15, -rock * 0.3);
  qe(P.q[2], -(hp + tp) + 0.12, bike.steer * 0.35, 0);
  const Qh = P.q[0];
  for (let k = 0; k < 2; k++) {
    const j = _j
      .set(k ? -0.095 : 0.095, -0.05, 0)
      .applyQuaternion(Qh)
      .add(P.hp);
    _tq.copy(Qh);
    ik2(
      j,
      k ? pR : pL,
      POLE_KNEE,
      LEG[0],
      LEG[1],
      _tq,
      P.q[7 + k * 3],
      P.q[8 + k * 3],
      1,
      _wl,
    );
    _wf.setFromEuler(
      _E.set(0.12 + 0.12 * Math.sin(bike.crank + (k ? PI : 0)), 0, 0),
    ); // ankling
    P.q[9 + k * 3].copy(_wl).invert().multiply(_wf);
  }
  armsIK(P, gL, gR, POLE_EL_L, POLE_EL_R);
  return P;
}
