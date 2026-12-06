// The swim stroke. player.js poses the avatar; while the mover is in 'swim' (kit.js) this runs after it each frame
// before rendering and writes its own pose over the bones and body's transform.
//
// Reference (what the timing and shapes are taken from):
//  - Front crawl, by its usual coaching phases (Wikipedia "Front crawl"; 220 Triathlon, "Front crawl: what are the
//    different stages of the stroke?"; UNLV swimming-kinematics slides): entry and catch out in front, pull and push
//    under the body to the hip (taken here as 0.56 of the cycle), recovery over the water (the rest); the arms half a
//    cycle apart; the trunk rolling toward the pulling arm; a six-beat flutter kick (three kicks to each arm stroke)
//    from the hips, knees soft, toes pointed. Swum head-up (the water-polo / lifeguard crawl: chin forward, back
//    arched, flatter roll), which keeps the face in view. About 1.9 m per cycle, so 1.5 m/s is 0.8 cycles a second:
//    the cycle is driven by distance covered, never by time. The recovery is a straight-arm one (a simplification).
//  - Treading water (from general knowledge of sculling and the eggbeater kick, no source consulted): body upright
//    with a slight forward lean, hands sculling in and out under the surface with bent elbows (1.3 Hz), the legs
//    circling alternately, thighs out and forward, a small bob twice per cycle.
import * as THREE from "three";

const TAU = Math.PI * 2,
  CHEST_Y = 1.25; // (kit.js SWIM_Y: the mover floats the feet this far under the surface)
const S = {
  w: 0,
  c: 0,
  phase: 0,
  tt: 0,
  hand: [new THREE.Vector3(), new THREE.Vector3()],
};
const q = new THREE.Quaternion(),
  qy = new THREE.Quaternion(),
  e = new THREE.Euler(),
  v = new THREE.Vector3(),
  X = new THREE.Vector3(1, 0, 0),
  Y = new THREE.Vector3(0, 1, 0);
const ease = (x) => x * x * (3 - 2 * x),
  mix = (a, b, t) => a + (b - a) * t,
  clamp01 = (x) => Math.min(1, Math.max(0, x));

export function swimPose(pl, water, dt) {
  const av = pl?.avatar;
  if (!av?.bones) return;
  const on = pl.mv.mode === "swim";
  S.w += ((on ? 1 : 0) - S.w) * (1 - Math.exp(-(on ? 7 : 12) * dt));
  pl.swim = S;
  if (S.w < 0.004) {
    S.w = 0;
    return;
  }
  const B = av.bones,
    w = ease(S.w),
    speed = Math.hypot(pl.vel.x, pl.vel.z);
  S.c += (ease(clamp01((speed - 0.3) / 0.8)) - S.c) * (1 - Math.exp(-5 * dt)); // 0 treading .. 1 crawl
  const c = S.c;
  S.phase = (S.phase + (dt * speed) / 1.9) % 1;
  S.tt = (S.tt + dt * 1.3) % 1;
  const set = (b, x, y, z) => {
    q.setFromEuler(e.set(x, y, z, "XYZ"));
    b.quaternion.slerp(q, w);
  };

  // ---- trunk: upright when treading, laid along the surface (head up) in the crawl, rolling toward the pulling arm
  const roll = 0.3 * Math.sin(TAU * S.phase) * c,
    pitch = mix(0.16, 1.1, c);
  set(B.hips, 0, 0, 0);
  set(B.torso, -0.18 * c, roll * 0.4, 0);
  set(B.chest, -0.2 * c, roll * 0.3, 0);
  set(B.neck, -0.42 * c, -roll * 0.5, 0);
  set(B.head, -0.46 * c + 0.05 * (1 - c), -roll * 0.5, 0);
  for (let k = 0; k < 2; k++) {
    const sg = k ? -1 : 1,
      n = k ? "R" : "L";
    // -- crawl arm: one turn of the shoulder per cycle (pull through the water in front, recover over the back)
    const u = (S.phase + k * 0.5) % 1,
      pull = u < 0.56,
      a = pull ? u / 0.56 : (u - 0.56) / 0.44;
    const ax = pull ? -2.95 + 2.85 * Math.pow(a, 1.25) : -0.1 + 3.43 * ease(a); // -2.95: reaching ahead; -0.1: by the hip; on round to 3.33 (= -2.95)
    const az =
      sg * (pull ? 0.12 * Math.sin(Math.PI * a) : 0.5 * Math.sin(Math.PI * a)); // the recovering elbow swings wide
    const ae = pull
      ? -0.5 * Math.sin(Math.PI * a)
      : -0.85 * Math.sin(Math.PI * a);
    // -- treading arm: out to the side and forward, elbow bent, the forearm sculling in and out
    const sc = Math.sin(TAU * S.tt + k * 0.6);
    const tx = -0.5,
      tz = sg * 1.0,
      ty = sg * 0.42 * sc,
      te = -0.95 + 0.14 * sc;
    q.setFromEuler(e.set(mix(tx, ax, c), ty * (1 - c), mix(tz, az, c), "ZYX"));
    B["uArm" + n].quaternion.slerp(q, w);
    set(B["fArm" + n], mix(te, ae, c), 0, 0);
    set(B["hand" + n], 0.15 * c, 0, 0);
    // -- legs: the flutter kick (three beats to the arm stroke), or the eggbeater
    const kb = Math.sin(TAU * 3 * S.phase + k * Math.PI),
      eg = TAU * S.tt + k * Math.PI;
    set(
      B["thigh" + n],
      mix(-0.8 + 0.22 * Math.sin(eg), 0.08 + 0.26 * kb, c),
      0,
      sg * mix(0.42 + 0.14 * Math.cos(eg), 0.03, c),
    );
    set(
      B["shin" + n],
      mix(1.25 + 0.35 * Math.sin(eg + 1.2), 0.22 + 0.3 * Math.max(0, -kb), c),
      0,
      0,
    );
    set(B["foot" + n], mix(0.35, 0.75, c), 0, 0);
  }
  // ---- the body: chest at the waterline (pos.y carries the plunge and the float back up), pivoting about the chest
  const body = av.body,
    bob =
      0.03 * Math.sin(TAU * 2 * S.tt) * (1 - c) +
      0.02 * Math.sin(TAU * 2 * S.phase) * c;
  q.setFromAxisAngle(Y, pl.facing)
    .multiply(qy.setFromAxisAngle(X, pitch))
    .multiply(qy.setFromAxisAngle(Y, roll));
  body.quaternion.slerp(q, w);
  v.set(0, CHEST_Y, 0).applyQuaternion(body.quaternion);
  const ty0 = pl.pos.y + CHEST_Y - 0.09 - 0.02 * c + bob; // the shoulders just clear when treading; the back awash in the crawl, legs trailing under
  body.position.set(
    mix(body.position.x, pl.pos.x - v.x, w),
    mix(body.position.y, ty0 - v.y, w),
    mix(body.position.z, pl.pos.z - v.z, w),
  );
  body.updateMatrixWorld(true);
  av.hand(S.hand[0], -1);
  av.hand(S.hand[1], 1); // (side > 0 is the right hand)
}
