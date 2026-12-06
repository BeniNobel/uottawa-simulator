// Touch controls (phones, tablets, hybrid laptops) and the two phone-shaped things the renderer needs to know.
// createTouch(api) is called once by kit.js with a small input API:
//   canvas                 the game canvas (stick, look and pinch are read from it; anything drawn over it wins)
//   blocked()              true while the game takes no input (the title screen)
//   look(dx, dy)           turn the camera, in mouse counts
//   setMove(x, y)          the stick: x right, y forward, length 0..1 (0, 0 when released)
//   setHeld(action, on)    hold / release a Settings action ('sprint', 'web', 'wallrun')
//   tap(action)            one press of a Settings action ('glide')
//   jump()  bike()  chat() the three buttons
//   zoomBy(k)              multiply the camera distance (pinch)
//   fun                    settings.js (on, has(ability), isOpen)
// Left half: a floating stick, born where the thumb lands (deflection is speed; past the rim sprints). Right half:
// drag to look. Two fingers: pinch to zoom. Bottom right: Jump, Bike, Chat, and with Fun mode on, Web (hold) and Glide.
// Nothing here runs per frame: pointer events write transforms and call the API; the HUD costs nothing while idle.
// The look of it is in hud.css (the mobile block at the end).

const coarse = () =>
  !!(
    window.matchMedia?.("(pointer: coarse)").matches &&
    navigator.maxTouchPoints > 0
  );
// A phone or tablet (the renderer starts lighter there, kit.js): a touch-first device, or an iPad calling itself a Mac.
export const isMobile = () =>
  coarse() ||
  /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
  (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));

const ICON = {
  jump: '<path d="M12 20V5M5.5 11.5L12 5l6.5 6.5"/>',
  bike: '<circle cx="5.5" cy="16" r="3.5"/><circle cx="18.5" cy="16" r="3.5"/><path d="M5.5 16l4-8.5h5.5l3.5 8.5M9.5 7.5l4 8.5h-8M8 5h3M15 7.5l-1.5 8.5"/>',
  chat: '<path d="M5 4.5h14a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5h-7.5L7 20.5v-4H5A1.5 1.5 0 0 1 3.5 15V6A1.5 1.5 0 0 1 5 4.5z"/>',
  web: '<path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4"/><path d="M12 7.5l3.2 1.3 1.3 3.2-1.3 3.2-3.2 1.3-3.2-1.3L7.5 12l1.3-3.2z"/>',
  glide:
    '<path d="M2.5 11.5C6 5.5 18 5.5 21.5 11.5c-3.2-1.6-6.3-1.6-9.5 0-3.2-1.6-6.3-1.6-9.5 0z"/><path d="M5 11l7 8.5 7-8.5M12 11.5v8"/>',
};
const NAME = {
  jump: "Jump",
  bike: "Bike",
  chat: "Chat",
  web: "Web swing",
  glide: "Glider",
};

export function createTouch(api) {
  const { canvas, fun } = api,
    root = document.documentElement;
  const hud = document.createElement("div");
  hud.className = "touch-hud off";
  hud.innerHTML = `<div class="touch-stick"><i></i></div><div class="touch-btns">${Object.keys(
    ICON,
  )
    .map(
      (k) =>
        `<button class="touch-btn" data-k="${k}" aria-label="${NAME[k]}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ICON[k]}</svg></button>`,
    )
    .join("")}</div>`;
  document.body.append(hud);
  const stickEl = hud.firstChild,
    knob = stickEl.firstChild,
    btn = Object.fromEntries(
      [...hud.querySelectorAll(".touch-btn")].map((b) => [b.dataset.k, b]),
    );

  let on = false;
  // what shows: the HUD only in touch mode and with Settings closed; Web and Glide only while those abilities are on
  const sync = () => {
    hud.classList.toggle("off", !on || !!fun?.isOpen);
    btn.web.classList.toggle("gone", !fun?.has("web"));
    btn.glide.classList.toggle("gone", !fun?.has("glide"));
    btn.chat.classList.toggle("gone", !window.triton?.net?.chat); // no room (offline, or net.js not up yet): no Chat
  };
  const setOn = (v) => {
    if (v === on) return;
    on = v;
    root.classList.toggle("touch", v);
    if (!v) dropAll();
    sync();
  };
  // Settings redraws itself (and the gear's dot) whenever a switch changes: that is when to look again
  const mo = new MutationObserver(sync);
  for (const el of document.querySelectorAll(".fun-gear, .fun-panel"))
    mo.observe(el, {
      attributes: true,
      attributeFilter: ["class"],
      childList: el.classList.contains("fun-panel"),
    });

  // ---- stick, look, pinch: every touch on the canvas is one of the three
  const R = 54; // stick radius, CSS px: full deflection
  const P = new Map(); // pointerId -> { x, y } for the look / pinch fingers
  const stick = { id: -1, ox: 0, oy: 0, t: 0, far: false, sprint: false };
  let pinch = 0; // last distance between the two pinch fingers (0: not pinching)
  const lookGain = () =>
    2.6 * Math.min(1, Math.max(0.6, 430 / Math.min(innerWidth, innerHeight))); // mouse counts per CSS px: a thumb's sweep turns ~130 degrees on a phone, a little less per px on a tablet
  const placeStick = (kx, ky) => {
    stickEl.style.transform = `translate3d(${stick.ox - R}px, ${stick.oy - R}px, 0)`;
    knob.style.transform = `translate3d(${kx}px, ${ky}px, 0)`;
  };
  const sprint = (v) => {
    if (v !== stick.sprint) {
      stick.sprint = v;
      api.setHeld("sprint", v);
      api.setHeld("wallrun", v);
      stickEl.classList.toggle("run", v);
    }
  };
  const endStick = () => {
    if (stick.id < 0) return;
    stick.id = -1;
    sprint(false);
    api.setMove(0, 0);
    stickEl.classList.remove("on");
  };
  const dropAll = () => {
    endStick();
    P.clear();
    pinch = 0;
    for (const k in held) release(k);
  };
  const dist2 = () => {
    const [a, b] = [...P.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  canvas.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" || api.blocked()) return;
    setOn(true);
    api.poke();
    if (P.size === 0 && stick.id < 0) sync();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {}
    // a second finger on the stick's side while the stick hasn't gone anywhere yet: the two are a pinch, not a stick and a look
    if (
      stick.id >= 0 &&
      !stick.far &&
      P.size === 0 &&
      e.clientX < innerWidth / 2 &&
      e.timeStamp - stick.t < 300
    ) {
      P.set(stick.id, { x: stick.ox, y: stick.oy });
      endStick();
    }
    if (stick.id < 0 && P.size === 0 && e.clientX < innerWidth / 2) {
      Object.assign(stick, {
        id: e.pointerId,
        ox: e.clientX,
        oy: e.clientY,
        t: e.timeStamp,
        far: false,
      });
      placeStick(0, 0);
      stickEl.classList.add("on");
      return;
    }
    P.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pinch = P.size === 2 ? dist2() : 0;
  });
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerId === stick.id) {
      let dx = e.clientX - stick.ox,
        dy = e.clientY - stick.oy,
        d = Math.hypot(dx, dy);
      if (d > R * 1.6) {
        const k = 1 - (R * 1.6) / d;
        stick.ox += dx * k;
        stick.oy += dy * k;
        dx -= dx * k;
        dy -= dy * k;
        d = R * 1.6;
      } // the base trails a thumb that runs off
      if (d > R * 0.3) stick.far = true;
      const m = Math.min(1, d / R),
        dead = 0.14,
        g = m <= dead ? 0 : (m - dead) / (1 - dead),
        u = d > 1e-3 ? g / d : 0;
      sprint(stick.sprint ? d > R * 0.92 : d > R * 1.08);
      api.setMove(dx * u, -dy * u);
      api.poke();
      const c = d > R ? R / d : 1;
      placeStick(dx * c, dy * c);
      return;
    }
    const p = P.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x,
      dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    api.poke();
    if (P.size >= 2) {
      const d = dist2();
      if (pinch > 0 && d > 0) api.zoomBy(pinch / d);
      pinch = d;
      return;
    }
    if (!api.blocked()) {
      const g = lookGain();
      api.look(dx * g, dy * g);
    }
  });
  const up = (e) => {
    if (e.pointerId === stick.id) endStick();
    else if (P.delete(e.pointerId)) pinch = 0;
  };
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("lostpointercapture", up);
  // a tap on the canvas must not also arrive as a mouse click (which would ask for pointer lock), and the page never
  // scrolls, zooms or selects under a thumb
  canvas.addEventListener(
    "touchstart",
    (e) => {
      if (e.cancelable) e.preventDefault();
    },
    { passive: false },
  );
  hud.addEventListener(
    "touchstart",
    (e) => {
      if (e.cancelable && e.target.closest(".touch-btn:not([data-k=chat])"))
        e.preventDefault();
    },
    { passive: false },
  );
  for (const ev of ["gesturestart", "gesturechange"])
    document.addEventListener(ev, (e) => e.preventDefault(), {
      passive: false,
    }); // iOS page pinch
  hud.addEventListener("contextmenu", (e) => e.preventDefault());

  // ---- buttons: Jump, Bike, Glide act on the press; Web is held; Chat opens on the release (a focused field needs a finished tap)
  const held = {};
  const release = (k) => {
    if (!held[k]) return;
    held[k] = false;
    btn[k].classList.remove("on");
    if (k === "web") api.setHeld("web", false);
  };
  hud.addEventListener("pointerdown", (e) => {
    const b = e.target.closest(".touch-btn");
    if (!b || api.blocked()) return;
    const k = b.dataset.k;
    api.poke();
    try {
      b.setPointerCapture(e.pointerId);
    } catch {}
    held[k] = true;
    b.classList.add("on");
    if (k === "jump") api.jump();
    else if (k === "bike") api.bike();
    else if (k === "glide") api.tap("glide");
    else if (k === "web") api.setHeld("web", true);
  });
  const btnUp = (e) => {
    const k = e.target.closest?.(".touch-btn")?.dataset.k;
    if (k) release(k);
  };
  hud.addEventListener("pointerup", btnUp);
  hud.addEventListener("pointercancel", btnUp);
  hud.addEventListener("lostpointercapture", btnUp);
  btn.chat.addEventListener("click", () => {
    if (!api.blocked()) api.chat();
  });

  // ---- when touch mode is on: from the start on a touch-first device, else at the first real touch (a hybrid laptop);
  // a mouse taking the pointer lock hands the screen back to the keyboard
  addEventListener(
    "touchstart",
    () => {
      if (!api.blocked()) setOn(true);
      api.poke();
    },
    { passive: true, capture: true },
  );
  document.addEventListener("pointerlockchange", () => {
    if (document.pointerLockElement) setOn(false);
  });
  addEventListener("blur", dropAll);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) dropAll();
  });
  if (coarse()) setOn(true);
  else sync();

  return {
    get on() {
      return on;
    },
    set on(v) {
      setOn(!!v);
    },
    get busy() {
      return stick.id >= 0 || P.size > 0 || !!held.web;
    }, // a finger is down: the player is playing, even if nothing moves
    sync,
    hud,
  };
}

// The drawing context can be taken away (a phone under memory pressure, a GPU reset). Without this the canvas just
// goes black for good. The world cannot be drawn again in place (its geometry lives only on the GPU once uploaded), so
// the way back is a reload: at once if the context returns (the first time), else on a tap. lost(): stop drawing.
export function guardContext(canvas, { lost } = {}) {
  let el = null,
    n = 0;
  try {
    n = +sessionStorage.getItem("triton.lost") || 0;
  } catch {}
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    lost?.();
    try {
      sessionStorage.setItem("triton.lost", String(n + 1));
    } catch {} // the reload starts on a lighter quality (kit.js)
    if (el) return;
    el = document.createElement("button");
    el.className = "gl-lost";
    el.innerHTML =
      "<span><b>The picture was lost</b><i>Tap to reload</i></span>";
    el.addEventListener("click", () => location.reload());
    document.body.append(el);
  });
  canvas.addEventListener("webglcontextrestored", () => {
    if (n < 1) location.reload();
  }); // (not twice in a row: no reload loops)
}
