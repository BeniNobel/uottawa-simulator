export function blobSectors(THREE, blobs, MAX) {
  const SECTORS = 72,
    SEC = (Math.PI * 2) / SECTORS,
    MARGIN = 0.35;
  const tiers = blobs.map((b) => ({
    b,
    sorted: new Float32Array(MAX * 16),
    start: new Int32Array(SECTORS + 1),
    n: 0,
    x: 0,
    z: 0,
    minR: 400,
    from: 0,
    to: -1,
  }));
  const secOf = new Int32Array(MAX),
    f = new THREE.Vector3(),
    r = new THREE.Vector3(),
    u = new THREE.Vector3(),
    TAU = Math.PI * 2;
  const set = (t, back, n, pos, minR) => {
    const T = tiers[t];
    T.n = n;
    T.x = pos.x;
    T.z = pos.z;
    T.minR = minR;
    T.to = -1;
    T.b.count = 0;
    T.start.fill(0);
    for (let i = 0; i < n; i++) {
      const a =
          Math.atan2(back[i * 16 + 14] - pos.z, back[i * 16 + 12] - pos.x) +
          Math.PI,
        s = Math.min(SECTORS - 1, Math.floor(a / SEC));
      secOf[i] = s;
      T.start[s + 1]++;
    }
    for (let s = 0; s < SECTORS; s++) T.start[s + 1] += T.start[s];
    const next = T.start.slice();
    for (let i = 0; i < n; i++)
      T.sorted.set(back.subarray(i * 16, i * 16 + 16), next[secOf[i]]++ * 16);
  };
  const update = (camera) => {
    const e = camera.matrixWorld.elements,
      tv = Math.tan((camera.fov * Math.PI) / 360),
      th = tv * camera.aspect;
    f.set(-e[8], -e[9], -e[10]);
    r.set(e[0], e[1], e[2]);
    u.set(e[4], e[5], e[6]);
    const bearing = Math.atan2(f.z, f.x);
    let half = 0,
      all =
        Math.abs(Math.asin(Math.max(-1, Math.min(1, f.y)))) + Math.atan(tv) >
        1.4;
    for (const a of [-1, 1])
      for (const c of [-1, 1]) {
        const x = f.x + r.x * th * a + u.x * tv * c,
          z = f.z + r.z * th * a + u.z * tv * c;
        let d = Math.abs(Math.atan2(z, x) - bearing);
        if (d > Math.PI) d = TAU - d;
        half = Math.max(half, d);
      }
    for (const T of tiers) {
      if (!T.n) continue;
      const moved = Math.hypot(
          camera.position.x - T.x,
          camera.position.z - T.z,
        ),
        pad = Math.asin(Math.min(1, (moved + 20) / T.minR));
      const h = half + pad,
        full = all || h * 2 + MARGIN * 2 >= TAU - SEC * 2;
      const lo = bearing - h + Math.PI,
        hi = bearing + h + Math.PI;
      if (
        T.to >= 0 &&
        (T.full
          ? full
          : (lo >= T.from && hi <= T.to) ||
            (lo + TAU >= T.from && hi + TAU <= T.to) ||
            (lo - TAU >= T.from && hi - TAU <= T.to))
      )
        continue;
      T.full = full;
      T.from = lo - MARGIN;
      T.to = hi + MARGIN;
      const a = T.b.instanceMatrix.array;
      let c = 0;
      const put = (s0, s1) => {
        const i0 = T.start[s0],
          i1 = T.start[s1];
        a.set(T.sorted.subarray(i0 * 16, i1 * 16), c * 16);
        c += i1 - i0;
      };
      if (full) put(0, SECTORS);
      else {
        const s0 = Math.floor(T.from / SEC),
          s1 = Math.ceil(T.to / SEC);
        const w0 = ((s0 % SECTORS) + SECTORS) % SECTORS,
          len = Math.min(SECTORS, s1 - s0),
          w1 = w0 + len;
        if (w1 <= SECTORS) put(w0, w1);
        else {
          put(w0, SECTORS);
          put(0, w1 - SECTORS);
        }
      }
      T.b.count = c;
      T.b.instanceMatrix.clearUpdateRanges?.();
      T.b.instanceMatrix.addUpdateRange?.(0, c * 16);
      T.b.instanceMatrix.needsUpdate = true;
    }
  };
  return { set, update };
}
