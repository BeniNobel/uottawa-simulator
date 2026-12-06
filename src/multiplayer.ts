import * as THREE from "three";
import { character } from "./character";
import { remoteStudent, remoteBike } from "./engine/player.js";
import "./multiplayer.css";

type Position = {
  x: number;
  y: number;
  z: number;
};

type RemoteRig = {
  group: THREE.Group;
  student: ReturnType<typeof remoteStudent>;
  bike: ReturnType<typeof remoteBike>;
  tag: HTMLDivElement;
  setProfile: (look: string, name: string) => void;
  disposeProfile: () => void;
};

type RemotePlayer = RemoteRig & {
  wireId: number;
  inRange: boolean;
  target: THREE.Vector3;
  bubble: THREE.Sprite | null;
  bubbleUntil: number;
  speed: number;
  yaw: number;
  mode: number;
  riding: boolean;
  stride: number;
  lastMoveAt: number;
};

const ROOMS = [
  "campus",
  "campus-2",
  "campus-3",
  "campus-4",
  "campus-5",
  "campus-6",
  "campus-7",
  "campus-8",
];

const MULTIPLAYER_KEY = "uottawa.multiplayer";
const DEFAULT_LOOK = "mh2a1f199a1a1f";
const LOOK = /^[mf][ht][0-9a-f]{12}$/;
const EMOJIS = ["👋", "😊", "😂", "❤️", "🔥", "🎓", "📍", "👍", "🙌", "✨"];
const POSITION_BYTES = 17;

function publishOnline(
  state: "offline" | "connecting" | "online" | "reconnecting" | "full",
  room: string | null,
  count: number,
  capacity: number,
) {
  window.dispatchEvent(
    new CustomEvent("uottawa:online", {
      detail: { state, room, count, capacity },
    }),
  );
}

function safeLook(value: unknown) {
  return typeof value === "string" && LOOK.test(value) ? value : DEFAULT_LOOK;
}

function safeName(value: unknown) {
  return typeof value === "string" ? value.slice(0, 24) : "";
}

function makeRemotePlayer(
  scene: THREE.Scene,
  labelLayer: HTMLElement,
  lookValue: unknown,
  nameValue: unknown,
): RemoteRig {
  const group = new THREE.Group();
  const student = remoteStudent(
    scene,
    Math.floor(Math.random() * 65536),
    safeLook(lookValue),
  );
  const bike = remoteBike(scene);
  scene.remove(student.mesh);
  scene.remove(bike.mesh);
  group.add(student.mesh);
  group.add(bike.mesh);
  bike.mesh.visible = false;
  const tag = document.createElement("div");
  tag.className = "multiplayer-labels__tag";
  labelLayer.append(tag);

  function disposeProfile() {
    tag.remove();
  }

  function setProfile(look: string, name: string) {
    student.setLook(safeLook(look));
    tag.textContent = safeName(name);
  }

  setProfile(safeLook(lookValue), safeName(nameValue));
  return { group, student, bike, tag, setProfile, disposeProfile };
}

function makeEmojiBubble(emojis: string[]) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;

  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Could not create emoji bubble");
  }

  context.fillStyle = "rgba(31, 40, 45, 0.9)";
  context.fillRect(8, 8, 496, 104);

  context.fillStyle = "#ffffff";
  context.font = "58px Arial";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(emojis.join(""), 256, 62, 470);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;

  const bubble = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
    }),
  );
  bubble.scale.set(7, 1.75, 1);

  return bubble;
}

function disposeBubble(bubble: THREE.Sprite) {
  bubble.material.map?.dispose();
  bubble.material.dispose();
}

export async function startMultiplayer(
  scene: THREE.Scene,
  getPosition: () => Position,
) {
  let enabled = true;

  try {
    enabled = localStorage.getItem(MULTIPLAYER_KEY) !== "0";
  } catch {
    enabled = true;
  }

  publishOnline(enabled ? "connecting" : "offline", null, 0, 120);

  const roomStatus = await fetch("/api/status")
    .then((response) => response.json())
    .catch(() => null);

  if (!roomStatus?.multiplayer) {
    publishOnline("offline", null, 0, 120);

    return {
      update: (_dt: number) => {},
      send: (_message: unknown) => {},
      on:
        (_type: string, _handler: (message: Record<string, unknown>) => void) =>
        () => {},
      get id() {
        return "";
      },
      get open() {
        return false;
      },
      others: new Map<string, RemotePlayer>(),
    };
  }

  const capacity =
    typeof roomStatus.roomCapacity === "number" ? roomStatus.roomCapacity : 120;

  const labelLayer = document.createElement("div");
  labelLayer.className = "multiplayer-labels";
  document.body.append(labelLayer);
  const camera = (
    window as unknown as { triton?: { camera?: THREE.PerspectiveCamera } }
  ).triton?.camera;
  const projectedTag = new THREE.Vector3();
  const others = new Map<string, RemotePlayer>();
  const wireIds = new Map<number, string>();
  const handlers = new Map<
    string,
    Set<(message: Record<string, unknown>) => void>
  >();
  function emit(type: string, message: Record<string, unknown>) {
    for (const handler of handlers.get(type) ?? []) handler(message);
  }
  const sentTimes: number[] = [];

  let socket: WebSocket | null = null;
  let welcomed = false;
  let roomIndex = 0;
  let retryDelay = 1000;
  let retryTimer = 0;
  let pingTimer = 0;

  let lastSent = 0;
  let lastX = Number.POSITIVE_INFINITY;
  let lastY = Number.POSITIVE_INFINITY;
  let lastZ = Number.POSITIVE_INFINITY;
  let lastYaw = Number.POSITIVE_INFINITY;
  let lastMode = -1;
  let lastRiding = false;
  let lastEmojiSent = 0;
  let lastProfileSent = 0;
  let sentLook = "";
  let sentName = "";

  let ownBubble: THREE.Sprite | null = null;
  let ownBubbleUntil = 0;
  let resumeLock = false;

  const worldCanvas = document.querySelector<HTMLCanvasElement>("#world");

  const chat = document.createElement("div");
  chat.className = "emoji-chat";

  const log = document.createElement("div");
  log.className = "emoji-chat__log";

  const toggle = document.createElement("button");
  toggle.className = "emoji-chat__toggle";
  toggle.type = "button";
  const toggleLabel = document.createElement("span");
  toggleLabel.textContent = "CAMPUS CHAT";
  const toggleKey = document.createElement("kbd");
  toggleKey.textContent = "Enter";
  toggle.append(toggleLabel, toggleKey);
  toggle.setAttribute("aria-label", "Open emoji chat");
  toggle.setAttribute("aria-expanded", "false");

  const panel = document.createElement("div");
  panel.className = "emoji-chat__panel";
  panel.hidden = true;

  const heading = document.createElement("div");
  heading.className = "emoji-chat__heading";
  heading.textContent = "EMOJI CHAT";

  const choices = document.createElement("div");
  choices.className = "emoji-chat__choices";

  const preview = document.createElement("div");
  preview.className = "emoji-chat__preview";
  preview.setAttribute("aria-live", "polite");

  const actions = document.createElement("div");
  actions.className = "emoji-chat__actions";

  const clear = document.createElement("button");
  clear.type = "button";
  clear.textContent = "CLEAR";

  const send = document.createElement("button");
  send.type = "button";
  send.textContent = "SEND";

  const feedback = document.createElement("div");
  feedback.className = "emoji-chat__feedback";
  feedback.setAttribute("role", "status");

  const selected: string[] = [];

  function renderSelection() {
    preview.textContent = selected.length ? selected.join("") : "···";
    send.disabled = selected.length === 0;
    clear.disabled = selected.length === 0;
  }

  function restorePointerLock() {
    if (!resumeLock || !worldCanvas) {
      return;
    }

    resumeLock = false;
    if (document.body.classList.contains("map-open")) {
      return;
    }

    try {
      const result = worldCanvas.requestPointerLock();
      if (result) {
        void result.catch(() => {});
      }
    } catch {
      // Clicking the world can restore pointer lock.
    }
  }

  function setOpen(open: boolean) {
    if (panel.hidden === !open) {
      return;
    }

    const game = (window as unknown as { triton?: { title: string | boolean } })
      .triton;

    if (open) {
      if (game && !game.title) game.title = "chat";
      resumeLock = document.pointerLockElement === worldCanvas;
      if (resumeLock) {
        document.exitPointerLock();
      }
    }

    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));

    if (!open) {
      if (game?.title === "chat") game.title = false;
      restorePointerLock();
    }
  }

  for (const emoji of EMOJIS) {
    const button = document.createElement("button");
    button.className = "emoji-chat__choice";
    button.type = "button";
    button.textContent = emoji;
    button.setAttribute("aria-label", `Add ${emoji}`);

    button.addEventListener("click", () => {
      if (selected.length >= 6) {
        return;
      }

      selected.push(emoji);
      renderSelection();
    });

    choices.append(button);
  }

  function clearOwnBubble() {
    if (!ownBubble) {
      return;
    }

    scene.remove(ownBubble);
    disposeBubble(ownBubble);
    ownBubble = null;
  }

  function showOwnBubble(emojis: string[]) {
    clearOwnBubble();

    ownBubble = makeEmojiBubble(emojis);
    ownBubbleUntil = performance.now() + 6000;
    scene.add(ownBubble);
  }

  function sendEmoji() {
    if (selected.length === 0) {
      return;
    }

    if (!enabled || !welcomed || socket?.readyState !== WebSocket.OPEN) {
      feedback.textContent = "OFFLINE";
      return;
    }

    const now = Date.now();

    while (sentTimes.length && now - sentTimes[0] >= 60000) {
      sentTimes.shift();
    }

    if (now - lastEmojiSent < 250 || sentTimes.length >= 30) {
      feedback.textContent = "WAIT";
      return;
    }

    const emojis = [...selected];

    socket.send(
      JSON.stringify({
        type: "emoji",
        emojis,
      }),
    );

    lastEmojiSent = now;
    sentTimes.push(now);
    showOwnBubble(emojis);

    feedback.textContent = emojis.join("");
    selected.length = 0;
    renderSelection();
    setOpen(false);
  }

  clear.addEventListener("click", () => {
    selected.length = 0;
    renderSelection();
  });

  send.addEventListener("click", sendEmoji);
  toggle.addEventListener("click", () => setOpen(panel.hidden));

  window.addEventListener(
    "keydown",
    (event) => {
      if (
        (event.code === "Slash" || event.code === "Enter") &&
        !event.repeat &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        document.body.classList.contains("in-game") &&
        !document.body.classList.contains("map-open") &&
        !document.querySelector(
          ".fun-panel:not(.hidden), .fountain-hop__backdrop:not([hidden])",
        ) &&
        !(
          event.target instanceof HTMLElement &&
          event.target.matches("input, textarea, select, [contenteditable]")
        )
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.code === "Enter" && !panel.hidden) sendEmoji();
        else setOpen(true);
      }

      if (event.code === "Escape" && !panel.hidden) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setOpen(false);
      }
    },
    true,
  );

  actions.append(clear, send);
  panel.append(heading, choices, preview, actions);
  chat.append(toggle, panel, feedback, log);
  document.body.append(chat);
  renderSelection();

  function publishCount() {
    if (welcomed) {
      publishOnline("online", ROOMS[roomIndex], others.size + 1, capacity);
    }
  }

  let myId = "";
  let myDisplayName = "You";

  function addLine(id: string, emojis: string[]) {
    const line = document.createElement("div");
    line.className = "emoji-chat__line peek";
    const who = document.createElement("b");
    who.textContent =
      id === myId
        ? myDisplayName
        : others.get(id)?.group.userData.name || "Guest";
    line.append(who, document.createTextNode(emojis.join("")));
    log.append(line);
    while (log.childElementCount > 30) log.firstElementChild?.remove();
    window.setTimeout(() => line.classList.remove("peek"), 9000);
  }

  function clearRemoteBubble(remote: RemotePlayer) {
    if (!remote.bubble) {
      return;
    }

    remote.group.remove(remote.bubble);
    disposeBubble(remote.bubble);
    remote.bubble = null;
  }

  function remove(id: string) {
    const remote = others.get(id);
    if (!remote) {
      return;
    }

    clearRemoteBubble(remote);
    remote.disposeProfile();
    scene.remove(remote.group);

    remote.student.mesh.geometry.dispose();
    remote.bike.mesh.geometry.dispose();

    wireIds.delete(remote.wireId);
    others.delete(id);
    publishCount();
  }

  function clearOthers() {
    for (const id of [...others.keys()]) {
      remove(id);
    }
  }

  function add(
    id: string,
    x: number,
    z: number,
    look: unknown,
    name: unknown,
    y = 0,
    yaw = 0,
    mode = 0,
    riding = false,
    wireId = 0,
  ) {
    if (others.has(id)) {
      return;
    }

    const rig = makeRemotePlayer(scene, labelLayer, look, name);
    rig.group.position.set(x, y, z);
    rig.group.userData.name = safeName(name);
    scene.add(rig.group);

    others.set(id, {
      ...rig,
      wireId,
      inRange: true,
      target: new THREE.Vector3(x, y, z),
      bubble: null,
      bubbleUntil: 0,
      speed: 0,
      yaw,
      mode,
      riding,
      stride: 0,
      lastMoveAt: performance.now(),
    });

    if (wireId) wireIds.set(wireId, id);

    publishCount();
  }

  function showRemoteBubble(id: string, emojis: string[]) {
    const remote = others.get(id);
    if (!remote) {
      return;
    }

    const here = getPosition();
    const distance = Math.hypot(
      remote.target.x - here.x,
      remote.target.z - here.z,
    );
    if (distance > 150) {
      return;
    }

    clearRemoteBubble(remote);

    remote.bubble = makeEmojiBubble(emojis);
    remote.bubble.position.set(0, 4, 0);
    remote.bubbleUntil = performance.now() + 6000;
    remote.group.add(remote.bubble);
  }

  function handle(message: unknown) {
    if (!message || typeof message !== "object") {
      return;
    }

    const data = message as Record<string, unknown>;

    if (data.type === "welcome") {
      myId = typeof data.id === "string" ? data.id : "";
      myDisplayName = safeName(data.name) || "You";
      welcomed = true;
      feedback.textContent = "";
      retryDelay = 1000;
      lastSent = 0;
      lastX = Number.POSITIVE_INFINITY;
      lastY = Number.POSITIVE_INFINITY;
      lastZ = Number.POSITIVE_INFINITY;
      lastYaw = Number.POSITIVE_INFINITY;
      lastMode = -1;
      lastRiding = false;

      if (Array.isArray(data.players)) {
        for (const entry of data.players) {
          if (
            entry &&
            typeof entry.id === "string" &&
            typeof entry.x === "number" &&
            typeof entry.z === "number"
          ) {
            add(
              entry.id,
              entry.x,
              entry.z,
              entry.look,
              entry.name,
              typeof entry.y === "number" ? entry.y : 0,
              typeof entry.yaw === "number" ? entry.yaw : 0,
              typeof entry.mode === "number" ? entry.mode : 0,
              entry.riding === true,
              typeof entry.wireId === "number" ? entry.wireId : 0,
            );
          }
        }
      }

      publishCount();
      emit("welcome", data);
      console.info(
        `Multiplayer connected to ${ROOMS[roomIndex]}: ${others.size + 1} online`,
      );
      return;
    }

    if (
      data.type === "join" &&
      typeof data.id === "string" &&
      typeof data.x === "number" &&
      typeof data.z === "number"
    ) {
      add(
        data.id,
        data.x,
        data.z,
        data.look,
        data.name,
        typeof data.y === "number" ? data.y : 0,
        typeof data.yaw === "number" ? data.yaw : 0,
        typeof data.mode === "number" ? data.mode : 0,
        data.riding === true,
        typeof data.wireId === "number" ? data.wireId : 0,
      );
      emit("join", data);
      return;
    }

    if (data.type === "profile" && typeof data.id === "string") {
      const remote = others.get(data.id);
      remote?.setProfile(safeLook(data.look), safeName(data.name));
      if (remote) remote.group.userData.name = safeName(data.name);
      return;
    }

    if (
      data.type === "move" &&
      typeof data.id === "string" &&
      typeof data.x === "number" &&
      typeof data.z === "number"
    ) {
      const remote = others.get(data.id);

      if (!remote) {
        add(data.id, data.x, data.z, DEFAULT_LOOK, "");
        return;
      }

      remote.inRange = true;

      const now = performance.now();
      const dx = data.x - remote.target.x;
      const dz = data.z - remote.target.z;
      const distance = Math.hypot(dx, dz);
      const elapsed = Math.max(0.1, (now - remote.lastMoveAt) / 1000);

      if (distance > 25) {
        remote.group.position.set(
          data.x,
          typeof data.y === "number" ? data.y : 0,
          data.z,
        );
        remote.speed = 0;
      } else if (distance > 0.05) {
        remote.speed = Math.min(20, distance / elapsed);
        remote.yaw =
          typeof data.yaw === "number" ? data.yaw : Math.atan2(dx, dz);
      }

      remote.target.set(
        data.x,
        typeof data.y === "number" ? data.y : 0,
        data.z,
      );
      if (typeof data.yaw === "number") remote.yaw = data.yaw;
      if (typeof data.mode === "number") remote.mode = data.mode;
      if (typeof data.riding === "boolean") remote.riding = data.riding;
      remote.lastMoveAt = now;
      return;
    }

    if (data.type === "leave" && typeof data.id === "string") {
      remove(data.id);
      emit("leave", data);
      return;
    }

    if (
      data.type === "emoji" &&
      typeof data.id === "string" &&
      Array.isArray(data.emojis) &&
      data.emojis.length <= 6 &&
      data.emojis.every(
        (emoji) => typeof emoji === "string" && EMOJIS.includes(emoji),
      )
    ) {
      showRemoteBubble(data.id, data.emojis);
      addLine(data.id, data.emojis);
      return;
    }

    if (typeof data.type === "string" && data.type.startsWith("tag"))
      emit(data.type, data);
  }

  function handleSnapshot(buffer: ArrayBuffer) {
    if (buffer.byteLength < 4) return;
    const data = new DataView(buffer);
    if (data.getUint8(0) !== 2) return;
    const count = data.getUint16(2, true);
    if (buffer.byteLength !== 4 + count * POSITION_BYTES) return;
    for (let index = 0; index < count; index++) {
      const offset = 4 + index * POSITION_BYTES;
      const id = wireIds.get(data.getUint16(offset, true));
      if (!id) continue;
      const remote = others.get(id);
      if (!remote) continue;
      const flags = data.getUint8(offset + 4);
      if (flags & 128) {
        remote.inRange = false;
        remote.group.visible = false;
        continue;
      }
      handle({
        type: "move",
        id,
        yaw: (data.getUint16(offset + 2, true) * Math.PI * 2) / 65536,
        riding: !!(flags & 1),
        mode: (flags >> 1) & 7,
        x: data.getFloat32(offset + 5, true),
        y: data.getFloat32(offset + 9, true),
        z: data.getFloat32(offset + 13, true),
      });
    }
  }

  function connect() {
    if (!enabled || socket) {
      return;
    }

    publishOnline("connecting", ROOMS[roomIndex], 0, capacity);

    const url = new URL("/api/room", location.origin);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("room", ROOMS[roomIndex]);
    url.searchParams.set("look", character.look);
    url.searchParams.set("name", character.name);

    sentLook = character.look;
    sentName = character.name;
    lastProfileSent = 0;

    const current = new WebSocket(url.toString());
    current.binaryType = "arraybuffer";
    socket = current;
    welcomed = false;

    current.onopen = () => {
      window.clearInterval(pingTimer);
      pingTimer = window.setInterval(() => {
        if (socket === current && current.readyState === WebSocket.OPEN)
          current.send("ping");
      }, 30000);
    };

    let roomFull = false;

    current.onmessage = (event) => {
      if (socket !== current) {
        return;
      }

      if (event.data instanceof ArrayBuffer) {
        handleSnapshot(event.data);
        return;
      }
      if (typeof event.data !== "string") return;
      if (event.data === "pong") return;

      try {
        const message = JSON.parse(event.data);

        if (message?.type === "full") {
          roomFull = true;
          feedback.textContent = "TRYING ANOTHER ROOM";
          current.close();
          return;
        }

        handle(message);
      } catch {
        // Ignore malformed room messages.
      }
    };

    current.onclose = (event) => {
      if (socket !== current) {
        return;
      }

      welcomed = false;
      myDisplayName = "You";
      socket = null;
      window.clearInterval(pingTimer);
      clearOthers();
      emit("close", { type: "close" });
      window.clearTimeout(retryTimer);

      if (!enabled) {
        publishOnline("offline", null, 0, capacity);
        return;
      }

      const full = roomFull || event.reason === "Room full";

      if (full) {
        roomIndex++;

        if (roomIndex < ROOMS.length) {
          publishOnline("connecting", ROOMS[roomIndex], 0, capacity);
          retryTimer = window.setTimeout(connect, 200);
        } else {
          roomIndex = 0;
          feedback.textContent = "CAMPUS IS FULL";
          publishOnline("full", null, 0, capacity);
          retryTimer = window.setTimeout(connect, 30000);
        }

        return;
      }

      feedback.textContent = "RECONNECTING";
      publishOnline("reconnecting", ROOMS[roomIndex], 0, capacity);
      retryTimer = window.setTimeout(connect, retryDelay);
      retryDelay = Math.min(30000, retryDelay * 2);
    };
  }

  window.addEventListener("uottawa:online-toggle", (event) => {
    const detail = (event as CustomEvent<{ enabled: boolean }>).detail;
    if (!detail || detail.enabled === enabled) return;

    enabled = detail.enabled;
    window.clearTimeout(retryTimer);

    if (!enabled) {
      setOpen(false);
      welcomed = false;

      const previous = socket;
      socket = null;
      window.clearInterval(pingTimer);
      previous?.close();

      clearOthers();
      emit("close", { type: "close" });
      clearOwnBubble();
      feedback.textContent = "OFFLINE";
      publishOnline("offline", null, 0, capacity);
      return;
    }

    roomIndex = 0;
    retryDelay = 1000;
    feedback.textContent = "CONNECTING";
    connect();
  });

  if (enabled) {
    connect();
  }

  function update(dt: number) {
    const now = performance.now();
    const here = getPosition();

    for (const remote of others.values()) {
      if (remote.bubble && now >= remote.bubbleUntil) clearRemoteBubble(remote);
      const distance = Math.hypot(
        remote.target.x - here.x,
        remote.target.z - here.z,
      );
      remote.group.visible = remote.inRange && distance < 300;
      if (!remote.group.visible) {
        remote.tag.style.display = "none";
        continue;
      }
      remote.group.position.lerp(remote.target, Math.min(1, dt * 8));

      let showTag = false;
      if (camera && remote.tag.textContent && distance < 90) {
        projectedTag.set(
          remote.group.position.x,
          remote.group.position.y + 2.05,
          remote.group.position.z,
        ).project(camera);
        if (
          projectedTag.z < 1 &&
          Math.abs(projectedTag.x) < 1.1 &&
          Math.abs(projectedTag.y) < 1.1
        ) {
          const x = Math.round(((projectedTag.x + 1) / 2) * innerWidth);
          const y = Math.round(((1 - projectedTag.y) / 2) * innerHeight);
          remote.tag.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
          showTag = true;
        }
      }
      remote.tag.style.display = showTag ? "" : "none";

      remote.speed = Math.max(0, remote.speed - dt * 3);
      remote.stride += dt * remote.speed * 1.7;

      remote.group.rotation.y +=
        Math.atan2(
          Math.sin(remote.yaw - remote.group.rotation.y),
          Math.cos(remote.yaw - remote.group.rotation.y),
        ) * Math.min(1, dt * 10);
      remote.student.update(
        dt,
        performance.now() / 1000,
        0,
        0,
        0,
        0,
        remote.speed,
        remote.riding ? 6 : remote.mode,
      );
      remote.bike.mesh.visible = remote.riding;
      if (remote.riding) remote.bike.update(dt, remote.speed);
    }

    if (ownBubble) {
      ownBubble.position.set(here.x, 4, here.z);

      if (now >= ownBubbleUntil) {
        clearOwnBubble();
      }
    }

    if (!enabled || !welcomed || socket?.readyState !== WebSocket.OPEN) {
      return;
    }

    if (
      now - lastProfileSent >= 500 &&
      (character.look !== sentLook || character.name !== sentName)
    ) {
      socket.send(
        JSON.stringify({
          type: "profile",
          look: character.look,
          name: character.name,
        }),
      );

      sentLook = character.look;
      sentName = character.name;
      lastProfileSent = now;
    }

    const position = getPosition();
    const nearest = Math.min(
      Infinity,
      ...[...others.values()].map((remote) =>
        Math.hypot(remote.target.x - position.x, remote.target.z - position.z),
      ),
    );
    const sendEvery =
      nearest < 90
        ? others.size > 60
          ? 150
          : 100
        : nearest < 300
          ? 200
          : 1000;
    if (now - lastSent < sendEvery) return;
    const player = (
      window as unknown as {
        triton?: {
          player?: {
            facing?: number;
            mv?: { mode?: string };
            avatar?: { riding?: boolean };
          };
        };
      }
    ).triton?.player;
    const yaw = player?.facing ?? 0;
    const mode =
      (
        {
          air: 1,
          launch: 1,
          swing: 2,
          zip: 2,
          glide: 3,
          wall: 4,
          hang: 5,
          climb: 5,
        } as Record<string, number>
      )[player?.mv?.mode ?? "ground"] ?? 0;
    const riding = !!player?.avatar?.riding;
    if (
      Math.abs(position.x - lastX) +
        Math.abs(position.y - lastY) +
        Math.abs(position.z - lastZ) <
        0.05 &&
      Math.abs(Math.atan2(Math.sin(yaw - lastYaw), Math.cos(yaw - lastYaw))) <
        0.04 &&
      mode === lastMode &&
      riding === lastRiding
    ) {
      return;
    }

    const packet = new DataView(new ArrayBuffer(16));
    packet.setUint8(0, 1);
    packet.setUint8(1, (riding ? 1 : 0) | ((mode & 7) << 1));
    packet.setUint16(
      2,
      Math.round(
        ((((yaw % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) * 65536) /
          (Math.PI * 2),
      ) & 65535,
      true,
    );
    packet.setFloat32(4, position.x, true);
    packet.setFloat32(8, position.y, true);
    packet.setFloat32(12, position.z, true);
    socket.send(packet.buffer);

    lastX = position.x;
    lastY = position.y;
    lastZ = position.z;
    lastYaw = yaw;
    lastMode = mode;
    lastRiding = riding;
    lastSent = now;
  }

  return {
    update,
    send(message: unknown) {
      if (welcomed && socket?.readyState === WebSocket.OPEN)
        socket.send(JSON.stringify(message));
    },
    on(type: string, handler: (message: Record<string, unknown>) => void) {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type)!.add(handler);
      return () => handlers.get(type)?.delete(handler);
    },
    get id() {
      return myId;
    },
    get open() {
      return welcomed && socket?.readyState === WebSocket.OPEN;
    },
    others,
  };
}
