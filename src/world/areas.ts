import type { CampusAnchor, CampusBuilding, LonLat } from "./schema";
import { createCampusProjection } from "./coordinates";
import "./areas.css";

type Position = { x: number; z: number };

type Area = {
  name: string;
  important: boolean;
  contains: (x: number, z: number, extra: number) => boolean;
};

type AreasOptions = {
  parent: HTMLElement;
  anchors: CampusAnchor[];
  buildings: CampusBuilding[];
  origin: LonLat;
  getPosition: () => Position;
};

const TICK_MS = 250;
const DWELL_MS = 500;
const COOLDOWN_MS = 90_000;
const TELEPORT_METRES = 60;
const BUILDING_PAD = 7;
const MARGIN = 6;

function edgeDistance(
  x: number,
  z: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
) {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSquared = dx * dx + dz * dz;
  const t =
    lengthSquared > 0
      ? Math.max(
          0,
          Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSquared),
        )
      : 0;

  return Math.hypot(x - (ax + t * dx), z - (az + t * dz));
}

function insidePolygon(
  points: Position[],
  x: number,
  z: number,
  padding: number,
) {
  let inside = false;

  for (
    let index = 0, previous = points.length - 1;
    index < points.length;
    previous = index++
  ) {
    const a = points[previous];
    const b = points[index];

    if (edgeDistance(x, z, a.x, a.z, b.x, b.z) <= padding) {
      return true;
    }

    if (
      a.z > z !== b.z > z &&
      x < a.x + ((z - a.z) * (b.x - a.x)) / (b.z - a.z)
    ) {
      inside = !inside;
    }
  }

  return inside;
}

export function createAreas({
  parent,
  anchors,
  buildings,
  origin,
  getPosition,
}: AreasOptions) {
  const projection = createCampusProjection(origin);

  const importantAreas: Area[] = anchors.map((anchor) => {
    const center = projection.toWorld(anchor.coordinates);
    const radius = 30;

    return {
      name: anchor.name,
      important: true,
      contains(x, z, extra) {
        return Math.hypot(x - center.x, z - center.z) <= radius + extra;
      },
    };
  });

  const buildingAreas: Area[] = buildings
    .filter((building) => building.name && building.outline.length >= 3)
    .map((building) => {
      const points = building.outline.map(projection.toWorld);

      return {
        name: building.name!,
        important: false,
        contains(x: number, z: number, extra: number) {
          return insidePolygon(points, x, z, BUILDING_PAD + extra);
        },
      };
    });

  const banner = document.createElement("div");
  banner.className = "area-banner";
  banner.setAttribute("role", "status");

  const bannerName = document.createElement("div");
  bannerName.className = "area-banner__name";
  banner.append(bannerName);

  const here = document.createElement("div");
  here.className = "area-here";
  here.hidden = true;

  const hereName = document.createElement("b");
  const hereRegion = document.createElement("span");
  here.append(hereName, hereRegion);

  parent.append(banner, here);

  const lastShown = new Map<string, number>();

  let current: Area | null = null;
  let candidate: Area | null = null;
  let candidateSince = 0;
  let previousPosition: Position | null = null;
  let lastTick = -Infinity;
  let pending: Area | null = null;

  function resolve(x: number, z: number) {
    for (const area of importantAreas) {
      if (area.contains(x, z, 0)) {
        return area;
      }
    }

    for (const area of buildingAreas) {
      if (area.contains(x, z, 0)) {
        return area;
      }
    }

    return null;
  }

  function writeHere() {
    hereName.textContent = current?.name ?? "University of Ottawa";
    hereRegion.textContent = current ? "UNIVERSITY OF OTTAWA" : "";
  }

  function announce(area: Area, now: number) {
    lastShown.set(area.name, now);
    bannerName.textContent = area.name;

    banner.classList.remove("show");
    void banner.offsetWidth;
    banner.classList.add("show");
  }

  banner.addEventListener("animationend", () => {
    banner.classList.remove("show");
  });

  function update(active: boolean, paused: boolean) {
    here.hidden = !active;
    banner.classList.toggle("paused", !active || paused);

    if (!active) return;

    const now = performance.now();
    if (now - lastTick < TICK_MS) {
      return;
    }
    lastTick = now;

    const position = getPosition();
    const teleported =
      previousPosition !== null &&
      Math.hypot(
        position.x - previousPosition.x,
        position.z - previousPosition.z,
      ) > TELEPORT_METRES;
    const first = previousPosition === null;

    previousPosition = {
      ...position,
    };

    const found = resolve(position.x, position.z);
    const sameName = found?.name === current?.name;

    if (!sameName) {
      if (
        !first &&
        !teleported &&
        current?.contains(position.x, position.z, MARGIN)
      ) {
        candidate = null;
      } else {
        if (candidate?.name !== found?.name) {
          candidate = found;
          candidateSince = now;
        }

        if (first || teleported || now - candidateSince >= DWELL_MS) {
          current = found;
          candidate = null;
          writeHere();

          if (current?.important) {
            const last = lastShown.get(current.name) ?? -Infinity;

            if (now - last >= COOLDOWN_MS) {
              pending = current;
            }
          } else {
            pending = null;

            if (teleported) {
              banner.classList.remove("show");
            }
          }
        }
      }
    } else {
      candidate = null;
    }

    if (pending && !paused) {
      announce(pending, now);
      pending = null;
    }
  }

  writeHere();

  return { update, at: (x: number, z: number) => resolve(x, z) };
}
