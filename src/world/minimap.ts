import * as THREE from "three";
import type { CampusAnchor, CampusGeometry, LonLat } from "./schema";
import { createCampusProjection } from "./coordinates";

type Position = { x: number; z: number };

type MinimapOptions = {
  parent: HTMLElement;
  worldCanvas: HTMLCanvasElement;
  camera: THREE.Camera;
  geometry: CampusGeometry;
  anchors?: CampusAnchor[];
  origin: LonLat;
  getPosition: () => Position;
  isBlocked: (x: number, z: number) => boolean;
  teleport: (x: number, z: number) => void;
};

export function createMinimap({
  parent,
  worldCanvas,
  camera,
  geometry,
  origin,
  getPosition,
  isBlocked,
  teleport,
}: MinimapOptions) {
  const size = 1024;
  let miniSize = 160;
  let miniRatio = 1;
  const miniRange = 180;
  const projection = createCampusProjection(origin);

  const northwest = projection.toWorld([
    geometry.bounds.west,
    geometry.bounds.north,
  ]);
  const southeast = projection.toWorld([
    geometry.bounds.east,
    geometry.bounds.south,
  ]);

  const width = southeast.x - northwest.x;
  const depth = southeast.z - northwest.z;
  const scale = Math.min((size - 40) / width, (size - 40) / depth);
  const mapLeft = (size - width * scale) / 2;
  const mapTop = (size - depth * scale) / 2;

  function toBase(point: Position) {
    return {
      x: mapLeft + (point.x - northwest.x) * scale,
      y: mapTop + (point.z - northwest.z) * scale,
    };
  }

  function fromBase(x: number, y: number): Position {
    return {
      x: northwest.x + (x - mapLeft) / scale,
      z: northwest.z + (y - mapTop) / scale,
    };
  }

  const base = document.createElement("canvas");
  base.width = size;
  base.height = size;

  const baseContext = base.getContext("2d")!;
  if (!baseContext) throw new Error("Could not create campus map");

  baseContext.fillStyle = "#d8c48e";
  baseContext.fillRect(0, 0, size, size);

  function polygon(outline: LonLat[], color: string) {
    if (outline.length < 3) return;

    baseContext.beginPath();

    outline.forEach((coordinate, index) => {
      const point = toBase(projection.toWorld(coordinate));
      if (index === 0) {
        baseContext.moveTo(point.x, point.y);
      } else {
        baseContext.lineTo(point.x, point.y);
      }
    });

    baseContext.closePath();
    baseContext.fillStyle = color;
    baseContext.fill();
  }

  for (const lawn of geometry.lawns) {
    polygon(lawn.outline, "#8fb466");
  }

  for (const railway of geometry.railways ?? []) {
    if (railway.points.length < 2) continue;
    baseContext.beginPath();
    railway.points.forEach((coordinate, index) => {
      const point = toBase(projection.toWorld(coordinate));
      if (index === 0) baseContext.moveTo(point.x, point.y);
      else baseContext.lineTo(point.x, point.y);
    });
    baseContext.strokeStyle = "#4c5050";
    baseContext.lineWidth = Math.max(2, 2.2 * scale);
    baseContext.stroke();
  }

  for (const path of geometry.paths) {
    if (path.points.length < 2) continue;

    baseContext.beginPath();

    path.points.forEach((coordinate, index) => {
      const point = toBase(projection.toWorld(coordinate));
      if (index === 0) {
        baseContext.moveTo(point.x, point.y);
      } else {
        baseContext.lineTo(point.x, point.y);
      }
    });

    if (path.kind === "road") {
      baseContext.strokeStyle = "#8c8780";
      baseContext.lineWidth = Math.max(4, (path.widthMeters + 2.5) * scale);
      baseContext.lineCap = "round";
      baseContext.lineJoin = "round";
      baseContext.stroke();
    }
    baseContext.strokeStyle = path.kind === "road" ? "#a19c95" : "#f4eedf";
    baseContext.lineWidth = Math.max(2, path.widthMeters * scale);
    baseContext.lineCap = "round";
    baseContext.lineJoin = "round";
    baseContext.stroke();
  }

  for (const building of geometry.buildings) {
    polygon(building.outline, "#ead7b2");
  }

  for (const platform of geometry.platforms ?? []) {
    polygon(platform.outline, "#e6e0d2");
  }

  const mini = document.createElement("canvas");
  mini.className = "minimap";
  mini.setAttribute("aria-label", "Open campus map");

  const miniContext = mini.getContext("2d")!;
  if (!miniContext) throw new Error("Could not display minimap");

  function resizeMini() {
    const narrow = Math.min(innerWidth, innerHeight);
    miniSize = narrow < 520 ? 108 : narrow < 800 ? 132 : 160;
    miniRatio = Math.min(devicePixelRatio || 1, 2);
    mini.width = mini.height = Math.round(miniSize * miniRatio);
    mini.style.width = mini.style.height = `${miniSize}px`;
    document.documentElement.style.setProperty("--mm", `${miniSize}px`);
    document.documentElement.style.setProperty(
      "--mm-pad",
      `${miniSize < 160 ? 10 : 18}px`,
    );
  }
  resizeMini();
  window.addEventListener("resize", resizeMini);
  window.visualViewport?.addEventListener("resize", resizeMini);

  const overlay = document.createElement("div");
  overlay.className = "bigmap-back";
  overlay.hidden = true;

  const panel = document.createElement("div");
  panel.className = "bigmap";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Campus map");
  panel.setAttribute("aria-modal", "true");

  const fullCanvas = document.createElement("canvas");
  fullCanvas.className = "bigmap__canvas";
  fullCanvas.width = size;
  fullCanvas.height = size;
  fullCanvas.setAttribute("aria-label", "Click to place a map marker");

  const fullContext = fullCanvas.getContext("2d")!;
  if (!fullContext) throw new Error("Could not display full map");

  const footer = document.createElement("div");
  footer.className = "bigmap__footer";

  const status = document.createElement("div");
  status.className = "bigmap__status";
  status.textContent = "Click the map to place a marker";

  const actions = document.createElement("div");
  actions.className = "bigmap__actions";

  const go = document.createElement("button");
  go.type = "button";
  go.textContent = "TELEPORT";
  go.disabled = true;

  const closeButton = document.createElement("button");
  closeButton.type = "button";
  closeButton.textContent = "CLOSE";

  actions.append(go, closeButton);
  footer.append(status, actions);
  panel.append(fullCanvas, footer);
  overlay.append(panel);
  parent.append(mini, overlay);

  const headingVector = new THREE.Vector3();
  let northUp = false;
  let mapOpen = false;
  let wasLocked = false;
  let marker: Position | null = null;
  let zoom = 1;
  let offsetX = 0;
  let offsetY = 0;
  let pointerStart: { x: number; y: number } | null = null;
  let pointerLast: { x: number; y: number } | null = null;
  const pointers = new Map<number, { x: number; y: number }>();
  let pinchDistance = 0;
  let moved = false;

  try {
    northUp =
      localStorage.getItem("triton.minimap.north") === "1" ||
      localStorage.getItem("uottawa.minimap.north") === "1";
  } catch {
    northUp = false;
  }

  function setNorthUp(value: boolean) {
    northUp = value;
    try {
      localStorage.setItem("triton.minimap.north", value ? "1" : "");
    } catch {}
  }

  function heading() {
    camera.getWorldDirection(headingVector);
    return Math.atan2(headingVector.x, -headingVector.z);
  }

  function arrow(
    context: CanvasRenderingContext2D,
    x: number,
    y: number,
    angle: number,
    radius: number,
  ) {
    context.save();
    context.translate(x, y);
    context.rotate(angle);
    context.beginPath();
    context.moveTo(0, -radius);
    context.lineTo(radius * 0.7, radius * 0.75);
    context.lineTo(0, radius * 0.35);
    context.lineTo(-radius * 0.7, radius * 0.75);
    context.closePath();
    context.fillStyle = "#fffaf2";
    context.strokeStyle = "#8c2334";
    context.lineWidth = 2;
    context.fill();
    context.stroke();
    context.restore();
  }

  function drawMini() {
    const position = getPosition();
    const center = toBase(position);
    const angle = heading();
    const rotation = northUp ? 0 : -angle;
    const pixelsPerMetre = miniSize / (miniRange * 2);
    const imageScale = pixelsPerMetre / scale;
    const radius = miniSize / 2;

    miniContext.setTransform(miniRatio, 0, 0, miniRatio, 0, 0);
    miniContext.clearRect(0, 0, miniSize, miniSize);
    miniContext.save();
    miniContext.beginPath();
    miniContext.arc(radius, radius, radius - 2, 0, Math.PI * 2);
    miniContext.clip();

    miniContext.fillStyle = "#d8c48e";
    miniContext.fillRect(0, 0, miniSize, miniSize);

    miniContext.translate(radius, radius);
    miniContext.rotate(rotation);
    miniContext.scale(imageScale, imageScale);
    miniContext.translate(-center.x, -center.y);
    miniContext.drawImage(base, 0, 0);
    miniContext.restore();

    if (marker) {
      const dx = marker.x - position.x;
      const dz = marker.z - position.z;
      const cosine = Math.cos(rotation);
      const sine = Math.sin(rotation);
      let x = (dx * cosine - dz * sine) * pixelsPerMetre;
      let y = (dx * sine + dz * cosine) * pixelsPerMetre;
      const distance = Math.hypot(x, y);
      const limit = radius - 13;

      if (distance > limit) {
        x *= limit / distance;
        y *= limit / distance;
      }

      miniContext.beginPath();
      miniContext.arc(radius + x, radius + y, 5, 0, Math.PI * 2);
      miniContext.fillStyle = "#8c2334";
      miniContext.fill();
      miniContext.strokeStyle = "#ffffff";
      miniContext.lineWidth = 2;
      miniContext.stroke();

      if (Math.hypot(dx, dz) < 15) {
        marker = null;
        go.disabled = true;
      }
    }

    const game = (
      window as unknown as {
        triton?: {
          player?: { bike?: { x: number; z: number }; riding?: boolean };
        };
      }
    ).triton;
    const bike = game?.player?.bike;
    if (
      bike &&
      !game?.player?.riding &&
      Number.isFinite(bike.x) &&
      Number.isFinite(bike.z)
    ) {
      const dx = bike.x - position.x,
        dz = bike.z - position.z;
      const cosine = Math.cos(rotation),
        sine = Math.sin(rotation);
      let x = (dx * cosine - dz * sine) * pixelsPerMetre;
      let y = (dx * sine + dz * cosine) * pixelsPerMetre;
      const distance = Math.hypot(x, y),
        limit = radius - 12;
      if (distance > limit) {
        x *= limit / distance;
        y *= limit / distance;
      }
      miniContext.save();
      miniContext.translate(radius + x, radius + y);
      miniContext.fillStyle = "#fffaf2";
      miniContext.strokeStyle = "#8c2334";
      miniContext.lineWidth = 1.3;
      miniContext.beginPath();
      miniContext.arc(0, 0, 7, 0, Math.PI * 2);
      miniContext.fill();
      miniContext.beginPath();
      miniContext.arc(-3, 1.5, 2, 0, Math.PI * 2);
      miniContext.moveTo(5, 1.5);
      miniContext.arc(3, 1.5, 2, 0, Math.PI * 2);
      miniContext.moveTo(-3, 1.5);
      miniContext.lineTo(-1, -2);
      miniContext.lineTo(2, -2);
      miniContext.lineTo(3, 1.5);
      miniContext.stroke();
      miniContext.restore();
    }

    arrow(miniContext, radius, radius, northUp ? angle : 0, 9);

    const northX = radius + Math.sin(rotation) * (radius - 13);
    const northY = radius - Math.cos(rotation) * (radius - 13);

    miniContext.fillStyle = "#ffffff";
    miniContext.font = "300 12px Inter, system-ui, sans-serif";
    miniContext.textAlign = "center";
    miniContext.textBaseline = "middle";
    miniContext.fillText("N", northX, northY);

    miniContext.beginPath();
    miniContext.arc(radius, radius, radius - 2, 0, Math.PI * 2);
    miniContext.strokeStyle = "rgba(255, 255, 255, 0.85)";
    miniContext.lineWidth = 2;
    miniContext.stroke();
  }

  function clampView() {
    zoom = THREE.MathUtils.clamp(zoom, 1, 8);
    offsetX = THREE.MathUtils.clamp(offsetX, size - size * zoom, 0);
    offsetY = THREE.MathUtils.clamp(offsetY, size - size * zoom, 0);
  }

  function drawFull() {
    if (!mapOpen) return;

    fullContext.clearRect(0, 0, size, size);
    fullContext.drawImage(base, offsetX, offsetY, size * zoom, size * zoom);

    const game = (
      window as unknown as {
        triton?: {
          net?: {
            others?: Map<string, { target: Position; inRange: boolean }>;
          };
        };
      }
    ).triton;
    for (const remote of game?.net?.others?.values() ?? []) {
      if (!remote.inRange) continue;
      const point = toBase(remote.target);
      const x = offsetX + point.x * zoom,
        y = offsetY + point.y * zoom;
      if (x < 0 || y < 0 || x > size || y > size) continue;
      fullContext.beginPath();
      fullContext.arc(x, y, 3.5, 0, Math.PI * 2);
      fullContext.fillStyle = "#f6eef2";
      fullContext.strokeStyle = "#080c18";
      fullContext.lineWidth = 1;
      fullContext.fill();
      fullContext.stroke();
    }

    if (marker) {
      const point = toBase(marker);
      const x = offsetX + point.x * zoom;
      const y = offsetY + point.y * zoom;

      fullContext.beginPath();
      fullContext.arc(x, y, 10, 0, Math.PI * 2);
      fullContext.fillStyle = "#8c2334";
      fullContext.fill();
      fullContext.strokeStyle = "#ffffff";
      fullContext.lineWidth = 3;
      fullContext.stroke();
    }

    const player = toBase(getPosition());
    arrow(
      fullContext,
      offsetX + player.x * zoom,
      offsetY + player.y * zoom,
      heading(),
      13,
    );
  }

  function canvasPoint(event: PointerEvent | WheelEvent) {
    const rect = fullCanvas.getBoundingClientRect();

    return {
      x: ((event.clientX - rect.left) / rect.width) * size,
      y: ((event.clientY - rect.top) / rect.height) * size,
    };
  }

  function mark(x: number, y: number) {
    const baseX = (x - offsetX) / zoom;
    const baseY = (y - offsetY) / zoom;
    const point = fromBase(baseX, baseY);

    marker = {
      x: THREE.MathUtils.clamp(point.x, northwest.x, southeast.x),
      z: THREE.MathUtils.clamp(point.z, northwest.z, southeast.z),
    };

    const area = (
      window as unknown as {
        uottawa?: {
          area?: { at?: (x: number, z: number) => { name: string } | null };
        };
      }
    ).uottawa?.area?.at?.(marker.x, marker.z);
    status.textContent = area?.name ?? "Marker placed · Enter to teleport";
    go.disabled = false;
    drawFull();
  }

  function canStand(x: number, z: number) {
    const margin = 0.8;

    return (
      !isBlocked(x, z) &&
      !isBlocked(x + margin, z) &&
      !isBlocked(x - margin, z) &&
      !isBlocked(x, z + margin) &&
      !isBlocked(x, z - margin)
    );
  }

  function findLanding(point: Position) {
    if (canStand(point.x, point.z)) return point;

    for (let radius = 4; radius <= 120; radius += 4) {
      const count = Math.max(12, Math.round(radius / 2));

      for (let index = 0; index < count; index++) {
        const angle = (index / count) * Math.PI * 2;
        const x = point.x + Math.sin(angle) * radius;
        const z = point.z + Math.cos(angle) * radius;

        if (canStand(x, z)) return { x, z };
      }
    }

    return null;
  }

  function goToMarker() {
    if (!marker) return;
    const game = (
      window as unknown as { uottawa?: { hop?: { isRunning?: () => boolean } } }
    ).uottawa;
    if (game?.hop?.isRunning?.()) {
      status.textContent = "No teleporting during a fountain hop";
      return;
    }

    const landing = findLanding(marker);
    if (!landing) {
      status.textContent = "No walkable spot near marker";
      return;
    }

    teleport(landing.x, landing.z);
    marker = null;
    go.disabled = true;
    closeMap();
  }

  function openMap() {
    if (mapOpen) return;

    const game = (
      window as unknown as {
        triton?: {
          title: string | boolean;
          settings?: {
            isOpen?: boolean;
            capturing?: boolean;
            show?: (open: boolean) => void;
          };
        };
      }
    ).triton;
    if (
      game?.title ||
      game?.settings?.capturing ||
      !document.body.classList.contains("in-game")
    )
      return;
    if (game?.settings?.isOpen) game.settings.show?.(false);
    mapOpen = true;
    if (game && !game.title) game.title = "map";
    wasLocked = document.pointerLockElement === worldCanvas;

    if (wasLocked) document.exitPointerLock();

    zoom = 1;
    offsetX = 0;
    offsetY = 0;
    overlay.hidden = false;
    document.body.classList.add("map-open");
    status.textContent = marker
      ? "Marker placed · Enter to teleport"
      : "Click the map to place a marker";
    go.disabled = !marker;
    drawFull();
  }

  function closeMap() {
    if (!mapOpen) return;

    mapOpen = false;
    const game = (window as unknown as { triton?: { title: string | boolean } })
      .triton;
    if (game?.title === "map") game.title = false;
    overlay.hidden = true;
    document.body.classList.remove("map-open");

    if (wasLocked) {
      try {
        const result = worldCanvas.requestPointerLock();
        if (result) void result.catch(() => {});
      } catch {
        // A click on the world can restore pointer lock.
      }
    }

    wasLocked = false;
  }

  mini.addEventListener("click", openMap);
  closeButton.addEventListener("click", closeMap);
  go.addEventListener("click", goToMarker);

  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) closeMap();
  });

  fullCanvas.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;

    fullCanvas.setPointerCapture(event.pointerId);
    const point = canvasPoint(event);
    pointers.set(event.pointerId, point);
    if (pointers.size === 1) {
      pointerStart = point;
      pointerLast = point;
      moved = false;
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchDistance = Math.hypot(a.x - b.x, a.y - b.y);
      moved = true;
    }
  });

  fullCanvas.addEventListener("pointermove", (event) => {
    if (!pointers.has(event.pointerId)) return;

    const point = canvasPoint(event);
    const previous = pointers.get(event.pointerId)!;
    pointers.set(event.pointerId, point);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const centerX = (a.x + b.x) / 2,
        centerY = (a.y + b.y) / 2;
      if (pinchDistance > 0 && distance > 0) {
        const nextZoom = THREE.MathUtils.clamp(
          (zoom * distance) / pinchDistance,
          1,
          8,
        );
        offsetX = centerX - ((centerX - offsetX) * nextZoom) / zoom;
        offsetY = centerY - ((centerY - offsetY) * nextZoom) / zoom;
        zoom = nextZoom;
      }
      offsetX += (point.x - previous.x) / 2;
      offsetY += (point.y - previous.y) / 2;
      pinchDistance = distance;
      clampView();
      drawFull();
      return;
    }
    if (!pointerStart || !pointerLast) return;
    if (Math.hypot(point.x - pointerStart.x, point.y - pointerStart.y) > 6) {
      moved = true;
    }

    if (moved) {
      offsetX += point.x - pointerLast.x;
      offsetY += point.y - pointerLast.y;
      clampView();
      drawFull();
    }

    pointerLast = point;
  });

  fullCanvas.addEventListener("pointerup", (event) => {
    if (!pointers.has(event.pointerId)) return;

    const point = canvasPoint(event);
    if (pointers.size === 1 && pointerStart && !moved) mark(point.x, point.y);

    pointers.delete(event.pointerId);
    pinchDistance = 0;
    pointerStart = null;
    pointerLast = null;
    moved = true;
  });
  fullCanvas.addEventListener("pointercancel", (event) => {
    pointers.delete(event.pointerId);
    pinchDistance = 0;
    pointerStart = null;
    pointerLast = null;
    moved = true;
  });

  fullCanvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();

      const point = canvasPoint(event);
      const nextZoom = THREE.MathUtils.clamp(
        zoom * (event.deltaY > 0 ? 0.85 : 1.15),
        1,
        8,
      );

      offsetX = point.x - ((point.x - offsetX) * nextZoom) / zoom;
      offsetY = point.y - ((point.y - offsetY) * nextZoom) / zoom;
      zoom = nextZoom;
      clampView();
      drawFull();
    },
    { passive: false },
  );

  window.addEventListener(
    "keydown",
    (event) => {
      if (event.repeat) return;

      if (mapOpen) {
        const settings = (
          window as unknown as {
            triton?: {
              settings?: { is?: (action: string, code: string) => boolean };
            };
          }
        ).triton?.settings;
        if (settings?.is?.("map", event.code) || event.code === "Escape") {
          event.preventDefault();
          event.stopImmediatePropagation();
          closeMap();
        } else if (event.code === "Enter" || event.code === "NumpadEnter") {
          event.preventDefault();
          event.stopImmediatePropagation();
          goToMarker();
        }

        return;
      }

      if (
        event.target instanceof HTMLElement &&
        event.target.matches("input, textarea, select")
      ) {
        return;
      }

      const settings = (
        window as unknown as {
          triton?: {
            settings?: { is?: (action: string, code: string) => boolean };
          };
        }
      ).triton?.settings;
      if (settings?.is?.("map", event.code) ?? event.code === "KeyM") {
        if (!document.body.classList.contains("in-game")) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        openMap();
      } else if (
        settings?.is?.("minimap", event.code) ??
        event.code === "KeyY"
      ) {
        event.preventDefault();
        setNorthUp(!northUp);
      }
    },
    true,
  );

  function update() {
    drawMini();
    if (mapOpen) drawFull();
  }

  update();

  return {
    update,
    isOpen: () => mapOpen,
    get northUp() {
      return northUp;
    },
    set northUp(value: boolean) {
      setNorthUp(value);
    },
  };
}
