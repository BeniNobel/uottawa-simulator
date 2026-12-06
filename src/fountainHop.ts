import * as THREE from "three";
import { character } from "./character";
import { createCampusProjection } from "./world/coordinates";
import type { LonLat } from "./world/schema";
import { FOUNTAIN_COURSE } from "./data/fountains";
import "./fountainHop.css";

type FountainHopOptions = {
  parent: HTMLElement;
  scene: THREE.Scene;
  camera: THREE.Camera;
  origin: LonLat;
  getPosition: () => THREE.Vector3;
  heightAt: (x: number, z: number) => number;
  getWaterBody: (
    x: number,
    z: number,
  ) => { x: number; z: number; y: number } | null;
  isClimbing: () => boolean;
  isPlaying: () => boolean;
  isPaused: () => boolean;
  isFun: () => boolean;
};

type Mode = "regular" | "fun";

type Fountain = {
  code: string;
  name: string;
  x: number;
  z: number;
  y: number;
  ring: THREE.MeshStandardMaterial;
  capturedAt: number;
};

type Score = {
  name: string;
  ms: number;
};

type Run = {
  startedAt: number;
  visited: Map<string, number>;
  fun: boolean;
};

const DEVICE_KEY = "uottawa.hop.device";
const BEST_KEY = "uottawa.hop.best";
const bestKey = (mode: Mode) => `${BEST_KEY}.${mode}`;
const HOLD_MS = 1100;

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function stored(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The current run still works.
  }
}

function formatTime(ms: number) {
  const total = Math.max(0, ms) / 1000;
  const minutes = Math.floor(total / 60);
  const seconds = total - minutes * 60;

  return `${minutes}:${seconds.toFixed(2).padStart(5, "0")}`;
}

function deviceId() {
  const previous = stored(DEVICE_KEY);
  if (previous && /^[0-9a-f]{32}$/.test(previous)) return previous;

  const id = [...crypto.getRandomValues(new Uint8Array(16))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

  save(DEVICE_KEY, id);
  return id;
}

function localBest(mode: Mode): Score | null {
  try {
    const score = JSON.parse(
      stored(bestKey(mode)) ??
        (mode === "regular" ? stored(BEST_KEY) : null) ??
        "null",
    );

    if (score && typeof score.name === "string" && Number.isFinite(score.ms)) {
      return { name: score.name, ms: score.ms };
    }
  } catch {
    // There is no saved score.
  }

  return null;
}

function makeFountain(
  scene: THREE.Scene,
  code: string,
  name: string,
  x: number,
  z: number,
  y: number,
): Fountain {
  const group = new THREE.Group();
  group.position.set(x, y, z);
  group.name = `Game fountain: ${name}`;

  const stone = new THREE.MeshStandardMaterial({
    color: "#c5bcae",
    roughness: 0.9,
  });

  const water = new THREE.MeshStandardMaterial({
    color: "#8bc7d1",
    emissive: "#174754",
    emissiveIntensity: 0.4,
    metalness: 0.15,
    roughness: 0.28,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
  });

  const ring = new THREE.MeshStandardMaterial({
    color: "#f7c86a",
    emissive: "#f4a52a",
    emissiveIntensity: 0.5,
    roughness: 0.45,
    transparent: true,
    opacity: 0,
  });

  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(2.6, 2.8, 0.36, 40),
    stone,
  );
  base.position.y = 0.18;
  base.castShadow = true;
  base.receiveShadow = true;
  group.add(base);

  const basin = new THREE.Mesh(
    new THREE.CylinderGeometry(2.25, 2.25, 0.1, 40),
    water,
  );
  basin.position.y = 0.38;
  basin.receiveShadow = true;
  basin.visible = false;
  group.add(basin);

  const centre = new THREE.Mesh(
    new THREE.CylinderGeometry(0.4, 0.55, 0.95, 24),
    stone,
  );
  centre.position.y = 0.85;
  centre.castShadow = true;
  group.add(centre);

  const spout = new THREE.Mesh(new THREE.SphereGeometry(0.25, 16, 12), water);
  spout.position.y = 1.42;
  group.add(spout);

  const outline = new THREE.Mesh(
    new THREE.TorusGeometry(2.72, 0.07, 8, 64),
    ring,
  );
  outline.rotation.x = Math.PI / 2;
  outline.position.y = 0.38;
  outline.renderOrder = 4;
  group.add(outline);

  scene.add(group);

  return {
    code,
    name,
    x,
    z,
    y,
    ring,
    capturedAt: -Infinity,
  };
}

export function createFountainHop({
  parent,
  scene,
  camera,
  origin,
  getPosition,
  heightAt,
  getWaterBody,
  isClimbing,
  isPlaying,
  isPaused,
  isFun,
}: FountainHopOptions) {
  const projection = createCampusProjection(origin);
  const fountains: Fountain[] = [];

  for (const item of FOUNTAIN_COURSE) {
    const site = projection.toWorld(item.coordinates);
    fountains.push(
      makeFountain(
        scene,
        item.code,
        item.name,
        site.x,
        site.z,
        heightAt(site.x, site.z),
      ),
    );
  }

  const root = element("div", "fountain-hop");
  const prompt = element("button", "fountain-hop__prompt");
  prompt.type = "button";
  prompt.hidden = true;

  const promptTitle = element("strong", "", "START FOUNTAIN HOPPING SPEEDRUN");
  const promptHint = element("span", "", "Press H or tap here");
  prompt.append(promptTitle, promptHint);

  const list = element("section", "fountain-hop__list");
  list.hidden = true;

  const listHead = element("div", "fountain-hop__list-head");
  const listTitle = element("span", "", "FOUNTAIN HOP");
  const clock = element("strong", "", "0:00.00");
  listHead.append(listTitle, clock);
  list.append(listHead);

  const rows = fountains.map((fountain) => {
    const row = element("div", "fountain-hop__row");
    const check = element("span", "fountain-hop__check", "○");
    const name = element("span", "", fountain.name);
    const distance = element("span", "fountain-hop__distance");
    row.append(check, name, distance);
    list.append(row);

    return { fountain, row, check, distance };
  });

  const listFoot = element("div", "fountain-hop__list-foot");
  const holdHint = element("span", "", "Hold H to give up");
  const giveUp = element("button", "", "GIVE UP");
  giveUp.type = "button";
  listFoot.append(holdHint, giveUp);
  list.append(listFoot);

  const guide = element("div", "fountain-hop__guide");
  guide.hidden = true;
  const guideArrow = element("span", "fountain-hop__guide-arrow", "↑");
  const guideText = element("span", "", "");
  guide.append(guideArrow, guideText);

  const flash = element("div", "fountain-hop__flash");
  flash.hidden = true;

  const backdrop = element("div", "fountain-hop__backdrop");
  backdrop.hidden = true;

  const board = element("section", "fountain-hop__board");
  board.setAttribute("role", "dialog");
  board.setAttribute("aria-modal", "true");
  board.setAttribute("aria-label", "Fountain hop leaderboard");

  const boardTop = element("div", "fountain-hop__board-top");
  const boardLabel = element("span", "", "FOUNTAIN HOP");
  const close = element("button", "", "×");
  close.type = "button";
  close.setAttribute("aria-label", "Close leaderboard");
  boardTop.append(boardLabel, close);

  const boardTitle = element("h2", "", "BEST TIMES");
  const tabs = element("div", "fountain-hop__tabs");
  const regularTab = element("button", "", "REGULAR");
  const funTab = element("button", "", "FUN");
  regularTab.type = funTab.type = "button";
  tabs.append(regularTab, funTab);
  const boardSubtitle = element(
    "p",
    "fountain-hop__board-subtitle",
    "Fastest runs across the campus",
  );

  const scoreList = element("ol", "fountain-hop__scores");
  const boardStatus = element("p", "fountain-hop__status");
  boardStatus.setAttribute("role", "status");

  const postForm = element("form", "fountain-hop__post");
  postForm.hidden = true;

  const nameLabel = element("label", "", "YOUR NAME");
  const nameInput = element("input", "");
  nameInput.type = "text";
  nameInput.maxLength = 24;
  nameInput.autocomplete = "off";
  nameInput.spellcheck = false;
  nameInput.value = character.name;
  nameLabel.append(nameInput);

  const postButton = element("button", "", "POST TIME");
  postButton.type = "submit";

  postForm.append(nameLabel, postButton);
  board.append(
    boardTop,
    boardTitle,
    tabs,
    boardSubtitle,
    scoreList,
    postForm,
    boardStatus,
  );
  backdrop.append(board);

  root.append(prompt, list, guide, flash, backdrop);
  parent.append(root);

  let run: Run | null = null;
  let inside: Fountain | null = null;
  let previousInside: Fountain | null = null;
  let finishedMs: number | null = null;
  let finishedMode: Mode = "regular";
  let viewMode: Mode = "regular";
  let flashUntil = 0;
  let holdStarted = 0;
  let holding = false;
  let boardOpen = false;
  let restoreLock = false;
  const remoteScores: Record<Mode, Score[] | null> = {
    regular: null,
    fun: null,
  };
  const loadingScores = new Set<Mode>();

  function flashMessage(message: string) {
    flash.textContent = message;
    flash.hidden = false;
    flashUntil = performance.now() + 2400;
  }

  function updateRows(position: THREE.Vector3) {
    if (!run) return;

    for (const { fountain, row, check, distance } of rows) {
      const visited = run.visited.get(fountain.code);
      const done = visited !== undefined;

      row.classList.toggle("is-done", done);
      check.textContent = done ? "✓" : "○";

      distance.textContent = done
        ? visited === 0
          ? "START"
          : formatTime(visited)
        : `${Math.round(
            Math.hypot(position.x - fountain.x, position.z - fountain.z),
          )} m`;
    }
  }

  function capture(fountain: Fountain) {
    fountain.capturedAt = performance.now();

    if (!run || run.visited.has(fountain.code)) return;

    const elapsed = performance.now() - run.startedAt;
    run.visited.set(fountain.code, elapsed);

    if (run.visited.size === fountains.length) {
      finish(elapsed);
      return;
    }

    flashMessage(
      `${fountain.name} · ${run.visited.size} / ${fountains.length}`,
    );
  }

  function start() {
    if (!inside || run || boardOpen || fountains.length < 2) return;

    run = {
      startedAt: performance.now(),
      visited: new Map([[inside.code, 0]]),
      fun: isFun(),
    };

    inside.capturedAt = performance.now();
    listTitle.textContent = run.fun ? "FOUNTAIN HOP · FUN" : "FOUNTAIN HOP";
    prompt.hidden = true;
    list.hidden = false;
    flashMessage(`GO · ${fountains.length - 1} TO GO`);
    updateRows(getPosition());
  }

  function cancel() {
    if (!run) return;

    run = null;
    holding = false;
    holdStarted = 0;
    list.hidden = true;
    guide.hidden = true;
    flashMessage("RUN ABANDONED");

    for (const fountain of fountains) {
      fountain.capturedAt = -Infinity;
    }
  }

  function scoreRows(scores: Score[]) {
    scoreList.replaceChildren();

    if (scores.length === 0) {
      const empty = element("li", "", "No times yet");
      scoreList.append(empty);
      return;
    }

    scores.slice(0, 10).forEach((score, index) => {
      const row = element("li", "");
      const rank = element("span", "", String(index + 1));
      const name = element("span", "", score.name);
      const time = element("strong", "", formatTime(score.ms));
      row.append(rank, name, time);
      scoreList.append(row);
    });
  }

  function shownScores() {
    if (remoteScores[viewMode]) return remoteScores[viewMode]!;

    const best = localBest(viewMode);
    return best ? [best] : [];
  }

  async function loadScores(mode: Mode) {
    if (loadingScores.has(mode)) return;
    loadingScores.add(mode);

    try {
      const response = await fetch(`/api/hop?mode=${mode}`, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error("Leaderboard unavailable");

      const result = await response.json();
      if (!Array.isArray(result?.times)) {
        throw new Error("Invalid leaderboard");
      }

      remoteScores[mode] = result.times
        .filter(
          (score: unknown): score is Score =>
            !!score &&
            typeof score === "object" &&
            typeof (score as Score).name === "string" &&
            Number.isFinite((score as Score).ms),
        )
        .slice(0, 10);

      if (boardOpen && viewMode === mode) {
        scoreRows(remoteScores[mode]!);
        if (finishedMs === null) boardStatus.textContent = "";
      }
    } catch {
      remoteScores[mode] = null;

      if (boardOpen && viewMode === mode) {
        scoreRows(shownScores());
        boardStatus.textContent = "Showing your saved time on this device.";
      }
    } finally {
      loadingScores.delete(mode);
    }
  }

  function openBoard() {
    if (boardOpen || !isPlaying()) return;

    boardOpen = true;
    viewMode = finishedMs === null ? viewMode : finishedMode;
    renderTabs();
    const game = (window as unknown as { triton?: { title: string | boolean } })
      .triton;
    if (game && !game.title) game.title = "hop";
    restoreLock = document.pointerLockElement !== null;
    if (restoreLock) document.exitPointerLock();

    backdrop.hidden = false;
    prompt.hidden = true;
    guide.hidden = true;
    postForm.hidden = finishedMs === null;
    boardTitle.textContent =
      finishedMs === null ? "BEST TIMES" : formatTime(finishedMs);
    boardSubtitle.textContent =
      finishedMs === null
        ? "Fastest runs across the campus"
        : "All fountains hopped";
    boardStatus.textContent = "Loading times…";

    if (finishedMs !== null) {
      nameInput.value = character.name || nameInput.value;
    }

    scoreRows(shownScores());
    void loadScores(viewMode);
  }

  function renderTabs() {
    regularTab.classList.toggle("is-active", viewMode === "regular");
    funTab.classList.toggle("is-active", viewMode === "fun");
  }

  function switchMode(mode: Mode) {
    if (!boardOpen || viewMode === mode) return;
    viewMode = mode;
    renderTabs();
    postForm.hidden = finishedMs === null || viewMode !== finishedMode;
    scoreRows(shownScores());
    boardStatus.textContent = remoteScores[mode] ? "" : "Loading times…";
    void loadScores(mode);
  }

  function closeBoard() {
    if (!boardOpen) return;

    boardOpen = false;
    const game = (window as unknown as { triton?: { title: string | boolean } })
      .triton;
    if (game?.title === "hop") game.title = false;
    backdrop.hidden = true;
    finishedMs = null;
    postForm.hidden = true;
    if (restoreLock && isPlaying() && !isPaused()) {
      const canvas = document.querySelector<HTMLCanvasElement>("#world");

      try {
        const result = canvas?.requestPointerLock();
        if (result) void result.catch(() => {});
      } catch {
        // Clicking the world can restore pointer lock.
      }
    }

    restoreLock = false;
  }

  function finish(ms: number) {
    finishedMode = run?.fun ? "fun" : "regular";
    run = null;
    finishedMs = Math.round(ms);
    list.hidden = true;
    guide.hidden = true;
    flashMessage(`ALL FOUNTAINS HOPPED · ${formatTime(ms)}`);

    const best = localBest(finishedMode);
    if (!best || ms < best.ms) {
      save(
        bestKey(finishedMode),
        JSON.stringify({
          name: character.name || "You",
          ms: Math.round(ms),
        }),
      );
    }

    window.setTimeout(openBoard, 350);
  }

  async function postScore() {
    if (finishedMs === null) return;

    const name = nameInput.value.replace(/\s+/g, " ").trim();
    if (!name) {
      boardStatus.textContent = "Enter a name to post your time.";
      return;
    }

    postButton.disabled = true;
    boardStatus.textContent = "Posting time…";

    try {
      const response = await fetch(`/api/hop?mode=${finishedMode}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name,
          ms: finishedMs,
          device: deviceId(),
          mode: finishedMode,
        }),
      });

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        boardStatus.textContent =
          result?.error === "name"
            ? "Choose a different name."
            : result?.error === "time"
              ? "That time could not be posted."
              : "Could not post right now.";
        return;
      }

      if (Array.isArray(result?.times)) {
        remoteScores[finishedMode] = result.times;
        if (viewMode === finishedMode)
          scoreRows(remoteScores[finishedMode] ?? []);
      }

      const best = localBest(finishedMode);
      if (!best || finishedMs < best.ms) {
        save(bestKey(finishedMode), JSON.stringify({ name, ms: finishedMs }));
      }

      postForm.hidden = true;
      boardStatus.textContent = "Time posted.";
    } catch {
      boardStatus.textContent =
        "Offline. Your best time remains saved on this device.";
    } finally {
      postButton.disabled = false;
    }
  }

  function updateGuide(position: THREE.Vector3) {
    if (!run || boardOpen) {
      guide.hidden = true;
      return;
    }

    const remaining = fountains
      .filter((fountain) => !run?.visited.has(fountain.code))
      .map((fountain) => ({
        fountain,
        distance: Math.hypot(fountain.x - position.x, fountain.z - position.z),
      }))
      .sort((a, b) => a.distance - b.distance);

    const nearest = remaining[0];
    if (!nearest) {
      guide.hidden = true;
      return;
    }

    const projected = new THREE.Vector3(
      nearest.fountain.x,
      2,
      nearest.fountain.z,
    ).project(camera);

    const screenX = ((projected.x + 1) / 2) * window.innerWidth;
    const screenY = ((1 - projected.y) / 2) * window.innerHeight;

    const x = THREE.MathUtils.clamp(screenX, 80, window.innerWidth - 80);
    const y = THREE.MathUtils.clamp(screenY, 70, window.innerHeight - 70);

    guide.style.left = `${x}px`;
    guide.style.top = `${y}px`;

    const angle = Math.atan2(
      screenX - window.innerWidth / 2,
      window.innerHeight / 2 - screenY,
    );
    guideArrow.style.transform = `rotate(${angle}rad)`;
    guideText.textContent = `${nearest.fountain.name} · ${Math.round(nearest.distance)} m`;
    guide.hidden = false;
  }

  function update(dt: number) {
    void dt;

    const now = performance.now();
    if (run && isFun() && !run.fun) {
      run.fun = true;
      listTitle.textContent = "FOUNTAIN HOP · FUN";
    }
    const playing = isPlaying();

    if (!playing) {
      prompt.hidden = true;
      list.hidden = true;
      guide.hidden = true;
      return;
    }

    if (flashUntil && now >= flashUntil) {
      flash.hidden = true;
      flashUntil = 0;
    }

    if (holding && run && now - holdStarted >= HOLD_MS) {
      cancel();
    }

    for (const fountain of fountains) {
      const recent = now - fountain.capturedAt < 2100;
      const visible = run !== null || inside !== null;
      fountain.ring.opacity = recent ? 1 : visible ? 0.65 : 0;
      fountain.ring.color.set(recent ? "#6aff86" : "#f7c86a");
      fountain.ring.emissive.set(recent ? "#28db62" : "#f4a52a");
    }

    if (isPaused() || boardOpen) {
      prompt.hidden = true;
      return;
    }

    const position = getPosition();
    const body = getWaterBody(position.x, position.z);
    inside =
      body && position.y < body.y - 0.03 && !isClimbing()
        ? (fountains.find(
            (fountain) =>
              Math.hypot(body.x - fountain.x, body.z - fountain.z) < 0.1,
          ) ?? null)
        : null;

    if (inside !== previousInside) {
      if (inside) capture(inside);
      previousInside = inside;
    }

    prompt.hidden = run !== null || inside === null;
    if (run) {
      clock.textContent = formatTime(now - run.startedAt);
      updateRows(position);
      updateGuide(position);
    }
  }

  prompt.addEventListener("click", start);
  regularTab.addEventListener("click", () => switchMode("regular"));
  funTab.addEventListener("click", () => switchMode("fun"));
  close.addEventListener("click", closeBoard);
  giveUp.addEventListener("click", cancel);

  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) closeBoard();
  });

  postForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void postScore();
  });

  window.addEventListener(
    "keydown",
    (event) => {
      if (boardOpen && event.code === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeBoard();
        return;
      }

      if (
        event.code !== "KeyH" ||
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        !isPlaying() ||
        isPaused() ||
        boardOpen ||
        (event.target instanceof HTMLElement &&
          event.target.closest("input, textarea, select, [contenteditable]"))
      ) {
        return;
      }

      event.preventDefault();
      event.stopImmediatePropagation();

      if (run) {
        holding = true;
        holdStarted = performance.now();
      } else {
        start();
      }
    },
    true,
  );

  window.addEventListener("keyup", (event) => {
    if (event.code === "KeyH") {
      holding = false;
      holdStarted = 0;
    }
  });

  window.addEventListener("blur", () => {
    holding = false;
    holdStarted = 0;
  });

  return {
    update,
    isBoardOpen: () => boardOpen,
    isRunning: () => run !== null,
    fountains: fountains.map(({ x, y, z }) => ({ x, y, z })),
  };
}
