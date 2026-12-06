import * as PL from "./engine/player.js";
import { character } from "./character.ts";

const DEFAULT_LOOK = PL.DEFAULT_LOOK ?? "mh2a1f199a1a1f";
const LOOK_RE = /^[mf][ht][0-9a-f]{12}$/;
const HAIR = [
  "2a1f19",
  "0f0e10",
  "4f3523",
  "7a5634",
  "a9773f",
  "d9b56a",
  "8a3b22",
  "b9b4ae",
  "d98aa6",
  "4a6fb0",
];
const CLOTH = [
  "9a1a1f",
  "f3efe6",
  "1f2126",
  "6f747c",
  "2b3e63",
  "2f6b4f",
  "d9a93a",
  "c9623a",
  "6b4a8a",
  "7fb0d0",
  "e3a1b4",
  "4a3a2c",
];
const store = {
  get(k) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
};
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const touch = () =>
  matchMedia("(pointer: coarse)").matches &&
  !matchMedia("(any-pointer: fine)").matches;

const CSS = `
.sheet { position: fixed; z-index: 12; padding: 24px 22px 20px; display: grid; gap: 18px; align-content: start; overflow: auto; overscroll-behavior: contain; scrollbar-width: none;
  transition: opacity .35s ease, transform .5s var(--ease), visibility 0s; }
.sheet::-webkit-scrollbar { display: none; }
.sheet.hidden { opacity: 0; pointer-events: none; visibility: hidden; transition: opacity .25s ease, transform .4s var(--ease), visibility 0s .4s; }
.sheet h2 { margin: 0; font-size: 12px; font-weight: 300; letter-spacing: .32em; text-transform: uppercase; opacity: .62; }
.sheet p { margin: 0; font-size: 14px; line-height: 1.5; opacity: .8; }
.sheet p.small { font-size: 12.5px; opacity: .62; }
.sheet .row { display: grid; gap: 9px; }
.sheet .foot { display: flex; gap: 8px; } .sheet .foot .btn { flex: 1; padding: 0 12px; }
.seg { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 6px; }
.seg .btn { min-height: 40px; padding: 0 8px; font-size: 11px; letter-spacing: .2em; text-indent: .2em; }
.seg .btn.on { background: rgb(246 238 242 / .2); border-color: rgb(246 238 242 / .6); }
.swatches { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; }
.swatch { appearance: none; aspect-ratio: 1; min-width: 0; padding: 0; border-radius: 50%; border: 1px solid var(--line); cursor: pointer; background-clip: padding-box;
  outline: 1px solid transparent; outline-offset: 3px; transition: outline-color .2s, transform .25s var(--ease); }
.swatch:hover { transform: scale(1.08); } .swatch.on { outline-color: var(--ink); }
.look-sheet { left: calc(28px + var(--sl)); top: 50%; width: min(340px, calc(100vw - 32px)); max-height: calc(100dvh - 48px - var(--st) - var(--sb)); transform: translateY(-50%); }
.look-sheet.hidden { transform: translateY(-50%) translateX(-14px); }
.look-drag { position: fixed; inset: 0; z-index: 11; cursor: grab; touch-action: none; } .look-drag.hidden { display: none; } .look-drag:active { cursor: grabbing; }
@media (max-width: 700px), (max-height: 520px) and (orientation: portrait) { /* phones upright: the editor is a bottom sheet, the character stands above it */
  .look-sheet { left: calc(10px + var(--sl)); right: calc(10px + var(--sr)); top: auto; bottom: calc(10px + var(--sb)); width: auto; max-height: 60dvh; transform: none; padding: 16px 16px 14px; gap: 11px; }
  .look-sheet h2 { display: none; } .look-sheet .row { gap: 6px; } .look-sheet .field, .look-sheet .seg .btn { min-height: 38px; } .look-sheet .foot .btn { min-height: 42px; }
  .look-sheet.hidden { transform: translateY(16px); }
  .swatches { grid-template-columns: repeat(10, 1fr); gap: 6px; } .swatches.cloth { grid-template-columns: repeat(12, 1fr); }
}
@media (max-height: 520px) and (orientation: landscape) { /* phones sideways: a narrow column, two controls a row */
  .look-sheet { left: calc(10px + var(--sl)); width: min(320px, 46vw); padding: 14px; gap: 10px; max-height: calc(100dvh - 20px); }
}
`;

export function ui(ottawa, triton) {
  const title = document.getElementById("title");
  if (!title) return;
  document.head.append(Object.assign(el("style"), { textContent: CSS }));
  const body = document.body,
    set = triton.settings,
    cut = document.getElementById("title-cut");
  const placeEl = document.getElementById("title-place"),
    countEl = document.getElementById("title-count");
  const ground = (x, z) => ottawa.heightAt(x, z);

  // ------------------------------------------------------------------ the flyover
  // Each shot circles a point: bearing a (0 = camera south of it, looking north), radius r and height h above the ground
  // there, each from -> to over the shot. y: the height the lens aims at. All above the tree tops, so nothing is in the way.
  const D = Math.PI / 180;
  const SHOTS = ottawa.anchors.map((anchor, i) => {
    const at = ottawa.projection.toWorld(anchor.coordinates);
    return {
      n: anchor.name,
      s: "University of Ottawa",
      at: [at.x, at.z],
      y: i === 0 ? 14 : 9,
      r: [150, 120],
      h: [65, 50],
      a: [(205 + i * 45) * D, (265 + i * 45) * D],
      t: 12,
    };
  });
  let shot = -1,
    shotT = 0,
    cutting = 0,
    pendingCut = null,
    held = 0; // cutting: 0 idle, 1 the frame is being frozen, 2 changed behind it and holding
  const pos = () => ottawa.pos;
  const park = (x, z) => {
    const p = pos();
    p.set(x, ground(x, z), z);
    const pl = triton.player;
    if (pl?.vel) pl.vel.set(0, 0, 0);
    if (pl) pl.vy = 0;
  };
  const bikeShow = (on) => {
    const m = triton.player?.avatar?.bikeMesh;
    if (m) m.visible = on;
  };
  const caption = (s) => {
    placeEl.classList.add("out");
    setTimeout(() => {
      placeEl.textContent = "";
      if (s) {
        placeEl.append(s.n, " ", el("i", "", s.s ? "· " + s.s : ""));
        placeEl.classList.remove("out");
      }
    }, 450);
  };
  const startShot = (i) => {
    shot = i;
    shotT = 0;
    const s = SHOTS[i];
    park(s.at[0], s.at[1]);
    caption(s);
  };
  const flyCam = () => {
    const s = SHOTS[shot],
      k = Math.min(1, shotT / s.t),
      g = ground(s.at[0], s.at[1]);
    const a = s.a[0] + (s.a[1] - s.a[0]) * k,
      r = s.r[0] + (s.r[1] - s.r[0]) * k,
      h = s.h[0] + (s.h[1] - s.h[0]) * k;
    const x = s.at[0] + Math.sin(a) * r,
      z = s.at[1] + Math.cos(a) * r;
    triton.freeCam = {
      pos: [x, Math.max(g + h, ground(x, z) + 12), z],
      at: [s.at[0], g + s.y, s.at[1]],
    };
  };
  // a cut: fade to dark, do the change behind it, give the world a moment to bring its detail in, fade back
  // A cut is a crossfade: the frame on screen is frozen onto a canvas laid over the game, the change happens behind it (a new
  // place needs a moment to bring its detail in), and the frozen frame fades away over the live picture. Never through black.
  const still = Object.assign(document.createElement("canvas"), {
      className: "title-still",
    }),
    stillCtx = still.getContext("2d");
  still.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;z-index:9;pointer-events:none;opacity:0;"; // over the game and its HUD, under the title's words and the panels;
  const freeze = () => {
    // runs right after this frame is drawn (a microtask of the frame), while the drawing buffer still holds it
    const c = triton.renderer.domElement,
      k = Math.min(1, 1920 / c.width);
    still.width = Math.round(c.width * k);
    still.height = Math.round(c.height * k);
    try {
      stillCtx.drawImage(c, 0, 0, still.width, still.height);
    } catch {}
    still.style.transition = "none";
    still.style.opacity = "1";
  };
  const cutTo = (fn) => {
    pendingCut = fn;
  };

  // ------------------------------------------------------------------ the character editor camera
  const orbit = { a: 0, pitch: 0.1, d: 3.5, drag: null };
  const lookCam = () => {
    const p = pos(),
      f = (triton.player?.facing ?? 0) + orbit.a,
      portrait = innerWidth < 700 || innerHeight > innerWidth * 1.15;
    const d = orbit.d * (portrait ? 1.25 : 1),
      cx = Math.sin(f),
      cz = Math.cos(f),
      rx = cz,
      rz = -cx; // camera stands in front of the character; r: the camera's right
    const side = portrait ? 0 : -Math.min(0.9, innerWidth / 1800),
      lift = portrait ? -0.75 : 0; // the character stands clear of the panel: right of it, or above it
    const at = [p.x + rx * side, p.y + 1.0 + lift, p.z + rz * side];
    triton.freeCam = {
      pos: [
        at[0] + cx * d * Math.cos(orbit.pitch),
        at[1] + d * Math.sin(orbit.pitch) + 0.15,
        at[2] + cz * d * Math.cos(orbit.pitch),
      ],
      at,
    };
  };

  // ------------------------------------------------------------------ modes
  let mode = "title",
    from = "title",
    panel = null,
    home = null,
    started = false; // home: where the player really is (the flyover borrows them)
  const lock = () => {
    if (!touch()) triton.requestLock?.();
  };
  const hud = (on) => body.classList.toggle("in-game", on);
  function toTitle(first = false) {
    mode = "title";
    triton.title = "title";
    hud(false);
    triton.hideAvatar = true;
    bikeShow(false);
    if (document.pointerLockElement) document.exitPointerLock();
    title.classList.remove("off", "sub", "look");
    startShot(first ? 0 : (shot + 1) % SHOTS.length);
    flyCam();
  }
  function toGame() {
    mode = "play";
    panel = null;
    if (home) {
      pos().copy(home);
      const pl = triton.player;
      if (pl?.vel) pl.vel.set(0, 0, 0);
    }
    triton.freeCam = null;
    triton.hideAvatar = false;
    bikeShow(true);
    triton.title = false;
    hud(true);
    ottawa.area?.banner?.classList.remove("show"); // (areas.js stands still on the title screen; whatever it last announced is over)
    title.classList.add("off");
    caption(null);
    started = true;
    triton.touch?.sync?.(); // (touch.js: the Chat button appears once the room is up)
  }
  function toLook() {
    mode = "look";
    triton.title = "look";
    hud(false);
    triton.hideAvatar = false;
    bikeShow(false);
    if (home) pos().copy(home);
    orbit.a = 0;
    orbit.pitch = 0.1;
    lookCam();
    title.classList.remove("off");
    title.classList.add("sub", "look");
    caption(null);
  }
  const play = () => {
    lock();
    if (mode === "title") cutTo(toGame);
    else toGame();
  };
  const show = (which) => {
    panel = which;
    lookSheet.classList.toggle("hidden", which !== "look");
    drag.classList.toggle("hidden", which !== "look");
    title.classList.toggle("sub", !!which || mode === "look");
  };
  const openLook = () => {
    from = mode === "play" ? "play" : "title";
    if (from === "play") home = pos().clone();
    renderLook();
    cutTo(() => {
      toLook();
      show("look");
    });
  };
  const closeLook = () => {
    show(null);
    if (from === "play") {
      lock();
      cutTo(toGame);
    } else cutTo(() => toTitle());
  };
  // ------------------------------------------------------------------ character editor
  let look = character.look,
    name = character.name;
  const parts = () => ({
    sex: look[0],
    top: look[1],
    hair: look.slice(2, 8),
    cloth: look.slice(8, 14),
  });
  const applyLook = (p) => {
    look = p.sex + p.top + p.hair + p.cloth;
    store.set("triton.look", look);
    triton.player?.avatar?.setLook?.(look);
    character.setLook(look);
    renderLook();
  };
  const lookSheet = el("div", "sheet glass look-sheet hidden"),
    drag = el("div", "look-drag hidden");
  lookSheet.setAttribute("role", "dialog");
  lookSheet.setAttribute("aria-label", "Customize character");
  const seg = (label, key, options) => {
    const row = el("div", "row"),
      s = el("div", "seg");
    row.append(el("div", "label", label), s);
    for (const [v, n] of options) {
      const b = el("button", "btn", n);
      b.dataset.k = key;
      b.dataset.v = v;
      s.append(b);
    }
    return row;
  };
  const swatches = (label, key, list, cls = "") => {
    const row = el("div", "row"),
      s = el("div", "swatches " + cls);
    row.append(el("div", "label", label), s);
    for (const c of list) {
      const b = el("button", "swatch");
      b.style.backgroundColor = "#" + c;
      b.dataset.k = key;
      b.dataset.v = c;
      b.setAttribute("aria-label", `${label} #${c}`);
      s.append(b);
    }
    return row;
  };
  const nameField = Object.assign(el("input", "field"), {
    type: "text",
    maxLength: 24,
    placeholder: "Name for fountain times",
    autocomplete: "off",
    spellcheck: false,
    enterKeyHint: "done",
  });
  nameField.setAttribute("aria-label", "Name for fountain times");
  {
    const foot = el("div", "foot"),
      reset = el("button", "btn", "Reset"),
      done = el("button", "btn solid", "Done");
    reset.dataset.reset = "";
    done.dataset.done = "";
    foot.append(reset, done);
    const nameRow = el("div", "row");
    nameRow.append(el("div", "label", "Leaderboard name"), nameField);
    lookSheet.append(
      el("h2", "", "Character"),
      nameRow,
      seg("Body", "sex", [
        ["m", "Male"],
        ["f", "Female"],
      ]),
      seg("Top", "top", [
        ["h", "Hoodie"],
        ["t", "T-shirt"],
      ]),
      swatches("Hair", "hair", HAIR),
      swatches("Clothing", "cloth", CLOTH, "cloth"),
      foot,
    );
  }
  function renderLook() {
    const p = parts();
    if (document.activeElement !== nameField) nameField.value = name;
    for (const b of lookSheet.querySelectorAll("[data-k]"))
      b.classList.toggle("on", p[b.dataset.k] === b.dataset.v);
  }
  const saveName = () => {
    name = nameField.value
      .replace(/[\p{C}<>&"]/gu, "")
      .trim()
      .slice(0, 24);
    store.set("triton.name", name);
    character.setName(name);
  };
  nameField.addEventListener("change", saveName);
  nameField.addEventListener("keydown", (e) => {
    if (e.code === "Enter") nameField.blur();
  });
  lookSheet.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.k) applyLook({ ...parts(), [b.dataset.k]: b.dataset.v });
    else if (b.dataset.reset !== undefined)
      applyLook({
        sex: DEFAULT_LOOK[0],
        top: DEFAULT_LOOK[1],
        hair: DEFAULT_LOOK.slice(2, 8),
        cloth: DEFAULT_LOOK.slice(8),
      });
    else if (b.dataset.done !== undefined) {
      saveName();
      closeLook();
    }
  });
  drag.addEventListener("pointerdown", (e) => {
    orbit.drag = [e.clientX, e.clientY];
    drag.setPointerCapture(e.pointerId);
  });
  drag.addEventListener("pointermove", (e) => {
    if (!orbit.drag) return;
    orbit.a -= (e.clientX - orbit.drag[0]) * 0.008;
    orbit.pitch = Math.min(
      0.5,
      Math.max(-0.12, orbit.pitch + (e.clientY - orbit.drag[1]) * 0.004),
    );
    orbit.drag = [e.clientX, e.clientY];
  });
  for (const ev of ["pointerup", "pointercancel"])
    drag.addEventListener(ev, () => {
      orbit.drag = null;
    });
  drag.addEventListener(
    "wheel",
    (e) => {
      orbit.d = Math.min(5.5, Math.max(2.2, orbit.d * (1 + e.deltaY * 0.001)));
    },
    { passive: true },
  );

  // ------------------------------------------------------------------ wiring
  cut?.remove();
  body.append(still, drag, lookSheet);
  renderLook();
  for (const s of [lookSheet])
    for (const ev of ["mousedown", "pointerdown", "wheel"])
      s.addEventListener(ev, (e) => e.stopPropagation());
  title.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]");
    if (!b || mode !== "title" || panel) return;
    if (b.dataset.act === "play") play();
    else if (b.dataset.act === "look") openLook();
  });
  addEventListener("keydown", (e) => {
    if (e.code === "Escape") {
      if (panel === "look") closeLook();
      return;
    }
    if (
      (e.code === "Enter" || e.code === "NumpadEnter") &&
      mode === "title" &&
      !panel &&
      !e.repeat &&
      title.classList.contains("live") &&
      !e.target?.matches?.("input,button")
    )
      play();
  });
  set.action?.("Character", openLook);
  set.action?.("Main menu", () => {
    home = pos().clone();
    cutTo(() => toTitle());
  });

  let countT = 0;
  triton.onFrame((dt) => {
    if (!pos()) return;
    if (!home) {
      home = pos().clone();
      toTitle(true);
      title.classList.add("live");
    } // first frame: the world is up
    if (cutting === 0 && pendingCut) {
      cutting = 1;
      queueMicrotask(freeze);
    } // this frame is the one that stays up
    else if (cutting === 1) {
      const fn = pendingCut;
      pendingCut = null;
      cutting = 2;
      held = 0;
      fn?.();
    } // the frozen frame covers the screen: change places behind it
    else if (cutting === 2 && (held += Math.min(dt, 0.05)) >= 0.4) {
      cutting = 0;
      still.style.transition = "opacity 1.2s ease";
      still.style.opacity = "0";
    }
    if (mode === "title") {
      shotT += dt;
      flyCam();
      if (shotT >= SHOTS[shot].t && !cutting && !pendingCut && SHOTS.length > 1)
        cutTo(() => {
          if (mode === "title") startShot((shot + 1) % SHOTS.length);
        });
      if ((countT -= dt) <= 0) {
        countT = 2;
        const n = triton.net?.count ?? 0;
        countEl.textContent = n > 1 ? `${n} on campus now` : "";
      }
    } else if (mode === "look") lookCam();
  });
  triton.ui = {
    get mode() {
      return mode;
    },
    play,
    openLook,
    toTitle,
    shots: SHOTS,
    get shot() {
      return shot;
    },
    set shot(i) {
      startShot(i);
    },
  }; // console handle
  addEventListener("pagehide", () => {
    if (document.activeElement === nameField) saveName();
  });
}
