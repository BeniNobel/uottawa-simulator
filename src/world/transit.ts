import * as THREE from "three";
import type { CampusGeometry, LonLat } from "./schema";
import type { WalkSurface } from "./walkSurfaces";
import { createCampusProjection } from "./coordinates";

type Point = { x: number; z: number };
type Collider = { x: number; z: number; rot: number; hw: number; hd: number;
  bottom: number; top: number };
type RailSpan = {
  a: Point;
  b: Point;
  halfWidth: number;
  level: number;
  underside: number;
};
type TunnelWall = { a: Point; b: Point; floor: number; top: number };

// The route and platform outlines come from OSM. Station furniture, clearances,
// and the guideway structure are stylised around the measured terrain.
export function addTransit(
  scene: THREE.Scene,
  geometry: CampusGeometry,
  origin: LonLat,
  groundAt: (x: number, z: number) => number = () => 0,
  railGroundAt: (x: number, z: number) => number = groundAt,
) {
  const projection = createCampusProjection(origin);
  const solids: THREE.Object3D[] = [];
  const colliders: Collider[] = [];
  const platforms: WalkSurface[] = [];
  const raisedRailSpans: RailSpan[] = [];
  const tunnelWalls: TunnelWall[] = [];
  const stationRoofs: { outline: Point[]; height: number }[] = [];
  const canopyRoofs: { x: number; z: number; rot: number;
    hw: number; hd: number; underside: number }[] = [];
  const lights: number[][] = [];
  const gravel = new THREE.MeshStandardMaterial({
    color: "#52565a",
    roughness: 1,
    side: THREE.DoubleSide,
  });
  const steel = new THREE.MeshStandardMaterial({
    color: "#afb9b8",
    roughness: 0.7,
    side: THREE.DoubleSide,
  });
  const concrete = new THREE.MeshStandardMaterial({
    color: "#b8b6ac",
    roughness: 1,
    side: THREE.DoubleSide,
  });
  const tactile = new THREE.MeshStandardMaterial({
    color: "#d3ab47",
    roughness: 1,
    side: THREE.DoubleSide,
  });
  const darkMetal = new THREE.MeshStandardMaterial({
    color: "#454c50",
    roughness: 0.75,
  });
  const roof = new THREE.MeshStandardMaterial({
    color: "#c6cfcd",
    roughness: 0.8,
  });
  const glass = new THREE.MeshStandardMaterial({
    color: "#7c9a9e",
    roughness: 0.35,
    side: THREE.DoubleSide,
  });
  const red = new THREE.MeshStandardMaterial({
    color: "#a82035",
    roughness: 0.85,
  });
  const ballast: number[] = [],
    rails: number[] = [],
    edges: number[] = [],
    siteShoulder: number[] = [];
  const wire: number[] = [];

  function box(
    name: string,
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    depth: number,
    yaw: number,
    material: THREE.Material,
    solid = false,
  ) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(width, height, depth),
      material,
    );
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.rotation.y = yaw;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    if (solid) solids.push(mesh);
    return mesh;
  }
  function ribbon(
    target: number[],
    a: Point,
    b: Point,
    offset: number,
    width: number,
    lift: number,
    heightAt = railGroundAt,
  ) {
    const dx = b.x - a.x,
      dz = b.z - a.z,
      length = Math.hypot(dx, dz);
    if (length < 0.01) return;
    const nx = -dz / length,
      nz = dx / length;
    const left = offset + width / 2,
      right = offset - width / 2;
    const al = [
      a.x + nx * left,
      heightAt(a.x + nx * left, a.z + nz * left) + lift,
      a.z + nz * left,
    ];
    const bl = [
      b.x + nx * left,
      heightAt(b.x + nx * left, b.z + nz * left) + lift,
      b.z + nz * left,
    ];
    const ar = [
      a.x + nx * right,
      heightAt(a.x + nx * right, a.z + nz * right) + lift,
      a.z + nz * right,
    ];
    const br = [
      b.x + nx * right,
      heightAt(b.x + nx * right, b.z + nz * right) + lift,
      b.z + nz * right,
    ];
    target.push(...al, ...bl, ...ar, ...ar, ...bl, ...br);
  }
  function railShoulder(a: Point, b: Point, side: number) {
    const dx = b.x - a.x,
      dz = b.z - a.z,
      length = Math.hypot(dx, dz);
    if (length < 0.01) return;
    const nx = (-dz / length) * side,
      nz = (dx / length) * side;
    const crossSection = (p: Point) => {
      const inner = { x: p.x + nx * 1.4, z: p.z + nz * 1.4 };
      // The mapped footpath behind SITE runs about 5-7 m from the rail
      // centreline. Stop the ballast shoulder before its near edge.
      const outer = { x: p.x + nx * 3.0, z: p.z + nz * 3.0 };
      const middle = { x: p.x + nx * 2.2, z: p.z + nz * 2.2 };
      const innerY = railGroundAt(inner.x, inner.z) + 0.045;
      const outerY = groundAt(outer.x, outer.z) + 0.045;
      const middleY =
        Math.max(groundAt(middle.x, middle.z), (innerY + outerY) / 2) + 0.035;
      return [
        [inner.x, innerY, inner.z],
        [middle.x, middleY, middle.z],
        [outer.x, outerY, outer.z],
      ];
    };
    const first = crossSection(a),
      last = crossSection(b);
    for (let i = 0; i < 2; i++)
      siteShoulder.push(
        ...first[i],
        ...last[i],
        ...first[i + 1],
        ...first[i + 1],
        ...last[i],
        ...last[i + 1],
      );
  }
  function surface(
    name: string,
    vertices: number[],
    material: THREE.Material,
    shadow = false,
  ) {
    if (!vertices.length) return;
    const buffer = new THREE.BufferGeometry();
    buffer.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(vertices, 3),
    );
    buffer.computeVertexNormals();
    const mesh = new THREE.Mesh(buffer, material);
    mesh.name = name;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    scene.add(mesh);
    if (shadow) solids.push(mesh);
  }
  const overheadSegments = geometry.paths
    .filter((path) => path.bridge)
    .flatMap((path) =>
      path.points.slice(1).map((point, i) => ({
        a: projection.toWorld(path.points[i]),
        b: projection.toWorld(point),
        width: path.widthMeters,
      })),
    );
  const underMappedBridge = (x: number, z: number) =>
    overheadSegments.some(({ a, b, width }) => {
      const dx = b.x - a.x,
        dz = b.z - a.z;
      const lengthSquared = dx * dx + dz * dz;
      if (lengthSquared < 0.01) return false;
      const t = ((x - a.x) * dx + (z - a.z) * dz) / lengthSquared;
      if (t < 0.03 || t > 0.97) return false;
      return Math.hypot(x - a.x - t * dx, z - a.z - t * dz) < width / 2 + 0.5;
    });
  const mastCells = new Set<string>();
  for (const railway of geometry.railways ?? []) {
    // The downtown tunnel is outside the walkable underground world. DTM
    // samples its street above, so drawing it here would put rails on roads.
    if (railway.tunnel && railway.tunnelType !== "building_passage") continue;
    const bridgeStart = projection.toWorld(railway.points[0]);
    const bridgeEnd = projection.toWorld(
      railway.points[railway.points.length - 1],
    );
    const bridgeDx = bridgeEnd.x - bridgeStart.x,
      bridgeDz = bridgeEnd.z - bridgeStart.z;
    const bridgeLengthSquared = bridgeDx * bridgeDx + bridgeDz * bridgeDz;
    const bridgeA = railGroundAt(bridgeStart.x, bridgeStart.z);
    const bridgeB = railGroundAt(bridgeEnd.x, bridgeEnd.z);
    // A DTM samples the road beneath a rail bridge at the crossing. Interpolate
    // the two abutment heights so the bridge rails never dive into that road.
    const trackAt =
      railway.bridge && bridgeLengthSquared > 1
        ? (x: number, z: number) =>
            THREE.MathUtils.lerp(
              bridgeA,
              bridgeB,
              THREE.MathUtils.clamp(
                ((x - bridgeStart.x) * bridgeDx +
                  (z - bridgeStart.z) * bridgeDz) /
                  bridgeLengthSquared,
                0,
                1,
              ),
            )
        : railGroundAt;
    for (let i = 1; i < railway.points.length; i++) {
      const a = projection.toWorld(railway.points[i - 1]);
      const b = projection.toWorld(railway.points[i]);
      const dx = b.x - a.x,
        dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < 0.1) continue;
      const nx = -dz / length,
        nz = dx / length;
      const yaw = -Math.atan2(dz, dx);
      const count = Math.ceil(length / 3);
      for (let part = 0; part < count; part++) {
        const first = {
          x: a.x + (dx * part) / count,
          z: a.z + (dz * part) / count,
        };
        const last = {
          x: a.x + (dx * (part + 1)) / count,
          z: a.z + (dz * (part + 1)) / count,
        };
        ribbon(ballast, first, last, 0, 2.8, 0.055, trackAt);
        ribbon(rails, first, last, -0.72, 0.09, 0.085, trackAt);
        ribbon(rails, first, last, 0.72, 0.09, 0.085, trackAt);
        const midX = (first.x + last.x) / 2,
          midZ = (first.z + last.z) / 2;
        if (!underMappedBridge(midX, midZ))
          wire.push(
            first.x,
            trackAt(first.x, first.z) + 5.55,
            first.z,
            last.x,
            trackAt(last.x, last.z) + 5.55,
            last.z,
          );
        // At SITE the measured ground falls toward the building. The two
        // mapped tracks need one continuous shoulder on their outside edges.
        if (railway.osmId === "w637670298") railShoulder(first, last, 1);
        if (railway.osmId === "w637670302") railShoulder(first, last, -1);
        if (railway.bridge) {
          const mx = (first.x + last.x) / 2,
            mz = (first.z + last.z) / 2;
          const level = trackAt(mx, mz);
          platforms.push({
            x: mx,
            z: mz,
            rot: yaw,
            hw: length / count / 2 + 0.06,
            hd: 1.48,
            h: level + 0.055,
          });
          raisedRailSpans.push({
            a: first,
            b: last,
            halfWidth: 1.7,
            level,
            underside: level - 0.45,
          });
          box(
            "O-Train rail bridge deck",
            mx,
            level - 0.24,
            mz,
            length / count + 0.12,
            0.42,
            3.5,
            yaw,
            concrete,
            true,
          );
          for (const side of [-1, 1])
            box(
              "O-Train rail bridge parapet",
              mx + nx * side * 1.7,
              level + 0.34,
              mz + nz * side * 1.7,
              length / count + 0.1,
              0.7,
              0.18,
              yaw,
              concrete,
              true,
            );
          if (
            part === Math.floor(count * 0.12) ||
            part === Math.floor(count * 0.87)
          ) {
            const base = groundAt(mx, mz);
            if (level - base > 0.7)
              box(
                "O-Train rail bridge pier",
                mx,
                (level + base) / 2 - 0.2,
                mz,
                0.48,
                level - base - 0.4,
                1.25,
                yaw,
                concrete,
                true,
              );
          }
        }
        if (
          railway.tunnel &&
          (railway.osmId === "w724389629" || railway.osmId === "w724389631")
        ) {
          // The rail deck bridges the mapped pedestrian tunnel below uOttawa.
          // Supports run along the tunnel, never across its walking corridor.
          const mid = { x: (first.x + last.x) / 2, z: (first.z + last.z) / 2 };
          const gap = railGroundAt(mid.x, mid.z) - groundAt(mid.x, mid.z);
          if (gap > 0.45) {
            const level = railGroundAt(mid.x, mid.z);
            platforms.push({
              x: mid.x,
              z: mid.z,
              rot: yaw,
              hw: length / count / 2 + 0.04,
              hd: 1.48,
              h: level + 0.055,
            });
            raisedRailSpans.push({
              a: first,
              b: last,
              halfWidth: 1.58,
              level,
              underside: level - 0.34,
            });
            box(
              "uOttawa guideway deck",
              mid.x,
              railGroundAt(mid.x, mid.z) - 0.17,
              mid.z,
              length / count + 0.08,
              0.34,
              3.25,
              yaw,
              concrete,
              true,
            );
          }
        }
      }
      if (!railway.tunnel) {
        for (let m = 0; m < length; m += 28) {
          const t = (m + 12) / length;
          if (t > 1) continue;
          const px = a.x + dx * t + nx * 2.75,
            pz = a.z + dz * t + nz * 2.75;
          if (underMappedBridge(px, pz)) continue;
          const key = `${Math.round(px / 18)}:${Math.round(pz / 18)}`;
          if (mastCells.has(key)) continue;
          mastCells.add(key);
          const base = railway.bridge
            ? trackAt(px, pz) - 0.15
            : groundAt(px, pz);
          const top = trackAt(px, pz) + 5.55;
          if (top < base + 3) continue;
          box(
            "O-Train catenary mast",
            px,
            (base + top) / 2,
            pz,
            0.13,
            top - base,
            0.13,
            0,
            darkMetal,
            true,
          );
          box(
            "O-Train catenary arm",
            px - nx * 1.35,
            top - 0.07,
            pz - nz * 1.35,
            2.85,
            0.08,
            0.08,
            -Math.atan2(nz, nx),
            darkMetal,
            true,
          );
        }
      }
    }
  }
  surface("O-Train ballast", ballast, gravel);
  surface("SITE rail embankment shoulder", siteShoulder, gravel);
  surface("O-Train rails", rails, steel);
  if (wire.length) {
    const wireGeometry = new THREE.BufferGeometry();
    wireGeometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(wire, 3),
    );
    const wires = new THREE.LineSegments(
      wireGeometry,
      new THREE.LineBasicMaterial({
        color: "#4c5358",
        transparent: true,
        opacity: 0.82,
      }),
    );
    wires.name = "O-Train overhead contact wire";
    scene.add(wires);
  }

  const underpassSegments = geometry.paths
    .filter(
      (path) =>
        path.tunnel &&
        ["w27955871", "w1013581188", "w789366424"].includes(path.osmId ?? ""),
    )
    .flatMap((path) =>
      path.points.slice(1).map((point, index) => ({
        a: projection.toWorld(path.points[index]),
        b: projection.toWorld(point),
        halfWidth: path.widthMeters / 2,
      })),
    );
  const nearUnderpass = (point: Point, margin = 1) =>
    underpassSegments.some(({ a, b, halfWidth }) => {
      const dx = b.x - a.x,
        dz = b.z - a.z;
      const lengthSquared = dx * dx + dz * dz;
      if (lengthSquared < 0.01) return false;
      const t = THREE.MathUtils.clamp(
        ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSquared,
        0,
        1,
      );
      return (
        Math.hypot(point.x - a.x - t * dx, point.z - a.z - t * dz) <
        halfWidth + margin
      );
    });

  // The photo-lined underpass has clear travel space below the guideway. Run
  // its low concrete walls along the two outer sides of the mapped parallel
  // walking/cycling paths, rather than across the rail edges.
  const underpassPaths = geometry.paths.filter(
    (path) => path.osmId === "w27955871" || path.osmId === "w1013581188",
  );
  const artDark = new THREE.MeshStandardMaterial({
    color: "#53585a",
    roughness: 0.9,
  });
  const artLight = new THREE.MeshStandardMaterial({
    color: "#c2c4c1",
    roughness: 0.9,
  });
  const tunnelLight = new THREE.MeshStandardMaterial({
    color: "#d8dbd2",
    emissive: "#aeb7ae",
    emissiveIntensity: 0.5,
  });
  for (const path of underpassPaths) {
    const other = underpassPaths.find((candidate) => candidate !== path);
    if (!other) continue;
    const otherLine = other.points.map(projection.toWorld);
    const otherCenter = otherLine.reduce(
      (sum, point) => ({
        x: sum.x + point.x / otherLine.length,
        z: sum.z + point.z / otherLine.length,
      }),
      { x: 0, z: 0 },
    );
    const line = path.points.map(projection.toWorld);
    for (let i = 1; i < line.length; i++) {
      // Leave an opening where the underpass meets the station entrance.
      if (path.osmId === "w1013581188" && i <= 2) continue;
      const a = line[i - 1],
        b = line[i];
      const dx = b.x - a.x,
        dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < 1) continue;
      const nx = -dz / length,
        nz = dx / length;
      const center = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
      const towardOther =
        (otherCenter.x - center.x) * nx + (otherCenter.z - center.z) * nz;
      const side = towardOther >= 0 ? -1 : 1;
      const offset = path.widthMeters / 2 + 1.25;
      const wallA = {
        x: a.x + nx * side * offset,
        z: a.z + nz * side * offset,
      };
      const wallB = {
        x: b.x + nx * side * offset,
        z: b.z + nz * side * offset,
      };
      const wallCenter = {
        x: (wallA.x + wallB.x) / 2,
        z: (wallA.z + wallB.z) / 2,
      };
      const floor = groundAt(center.x, center.z);
      const top = railGroundAt(center.x, center.z) - 0.42;
      if (top - floor < 1.8) continue;
      const yaw = -Math.atan2(dz, dx);
      box(
        "uOttawa underpass side wall",
        wallCenter.x,
        (floor + top) / 2,
        wallCenter.z,
        length + 0.08,
        top - floor,
        0.24,
        yaw,
        concrete,
        true,
      );
      tunnelWalls.push({ a: wallA, b: wallB, floor, top });
      if (length > 4) {
        const inward = -side;
        box(
          "uOttawa underpass art panel",
          wallCenter.x + nx * inward * 0.15,
          floor + Math.min(1.35, (top - floor) / 2),
          wallCenter.z + nz * inward * 0.15,
          length - 0.7,
          Math.min(1.15, top - floor - 0.5),
          0.035,
          yaw,
          i % 2 ? artDark : artLight,
        );
        box(
          "uOttawa underpass linear light",
          wallCenter.x + nx * inward * 0.17,
          top - 0.24,
          wallCenter.z + nz * inward * 0.17,
          length - 0.5,
          0.055,
          0.055,
          yaw,
          tunnelLight,
        );
        lights.push([wallCenter.x, top - 0.35, wallCenter.z, 8, 3, 0.4]);
      }
    }
  }

  // OSM marks both station structures as building=train_station. A normal
  // extrusion would seal the tracks inside a solid block. Model each mapped
  // footprint as a raised shell with an open ground level instead.
  for (const building of geometry.buildings) {
    if (
      building.buildingType !== "train_station" ||
      building.outline.length < 3
    )
      continue;
    const outline = building.outline.map(projection.toWorld);
    const center = outline.reduce(
      (sum, point) => ({
        x: sum.x + point.x / outline.length,
        z: sum.z + point.z / outline.length,
      }),
      { x: 0, z: 0 },
    );
    const stationName =
      (geometry.stations ?? [])
        .map((station) => ({
          name: station.name,
          point: projection.toWorld(station.coordinates),
        }))
        .sort(
          (a, b) =>
            Math.hypot(a.point.x - center.x, a.point.z - center.z) -
            Math.hypot(b.point.x - center.x, b.point.z - center.z),
        )[0]?.name ?? "O-Train";
    const floor = building.groundMeters ?? groundAt(center.x, center.z);
    const roofY = floor + building.heightMeters;
    const shape = new THREE.Shape();
    shape.moveTo(outline[0].x, -outline[0].z);
    for (const point of outline.slice(1)) shape.lineTo(point.x, -point.z);
    shape.closePath();
    const flat = new THREE.ShapeGeometry(shape).toNonIndexed();
    const attr = flat.getAttribute("position");
    const roofFaces: number[] = [];
    for (let i = 0; i < attr.count; i++)
      roofFaces.push(attr.getX(i), roofY, -attr.getY(i));
    flat.dispose();
    surface(`${stationName} station open roof`, roofFaces, roof, true);
    stationRoofs.push({ outline, height: roofY });
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i],
        b = outline[(i + 1) % outline.length];
      const dx = b.x - a.x,
        dz = b.z - a.z,
        length = Math.hypot(dx, dz);
      if (length < 1.5) continue;
      const yaw = -Math.atan2(dz, dx);
      const x = (a.x + b.x) / 2,
        z = (a.z + b.z) / 2;
      box(
        `${stationName} station roof fascia`,
        x,
        roofY - 0.18,
        z,
        length + 0.06,
        0.38,
        0.32,
        yaw,
        concrete,
        true,
      );
      if (length > 4)
        box(
          `${stationName} station upper glazing`,
          x,
          roofY - 1.27,
          z,
          length - 0.25,
          1.75,
          0.06,
          yaw,
          glass,
          true,
        );
    }
    const nearRail = (p: Point) =>
      (geometry.railways ?? []).some((railway) => {
        const line = railway.points.map(projection.toWorld);
        for (let i = 1; i < line.length; i++) {
          const a = line[i - 1],
            b = line[i];
          const dx = b.x - a.x,
            dz = b.z - a.z;
          const lengthSquared = dx * dx + dz * dz;
          if (lengthSquared < 0.01) continue;
          const t = THREE.MathUtils.clamp(
            ((p.x - a.x) * dx + (p.z - a.z) * dz) / lengthSquared,
            0,
            1,
          );
          if (Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz) < 4)
            return true;
        }
        return false;
      });
    for (let i = 0; i < outline.length; i += 3) {
      const point = outline[i];
      if (
        nearRail(point) ||
        (stationName === "uOttawa" && nearUnderpass(point))
      )
        continue;
      const base = groundAt(point.x, point.z);
      if (roofY - base < 2.5) continue;
      box(
        `${stationName} station roof column`,
        point.x,
        (roofY + base) / 2,
        point.z,
        0.28,
        roofY - base,
        0.28,
        0,
        darkMetal,
        true,
      );
      colliders.push({ x: point.x, z: point.z, rot: 0, hw: 0.16, hd: 0.16,
        bottom: base, top: roofY });
    }
  }

  const stationPositions = (geometry.stations ?? []).map((station) => ({
    name: station.name,
    point: projection.toWorld(station.coordinates),
  }));
  for (const platform of geometry.platforms ?? []) {
    if (platform.outline.length < 3) continue;
    const points = platform.outline.map(projection.toWorld);
    const center = points.reduce(
      (sum, p) => ({
        x: sum.x + p.x / points.length,
        z: sum.z + p.z / points.length,
      }),
      { x: 0, z: 0 },
    );
    let longest = { a: points[0], b: points[1], length: 0 };
    for (let i = 0; i < points.length; i++) {
      const a = points[i],
        b = points[(i + 1) % points.length];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length > longest.length) longest = { a, b, length };
    }
    const ux = (longest.b.x - longest.a.x) / longest.length;
    const uz = (longest.b.z - longest.a.z) / longest.length;
    const nx = -uz,
      nz = ux,
      yaw = -Math.atan2(uz, ux);
    const station = stationPositions.reduce((best, item) =>
      Math.hypot(item.point.x - center.x, item.point.z - center.z) <
      Math.hypot(best.point.x - center.x, best.point.z - center.z)
        ? item
        : best,
    );
    const isLees = station.name === "Lees";
    // A platform follows the rail grade, not the cut pedestrian terrain below.
    const platformAt = (x: number, z: number) => railGroundAt(x, z) + 0.14;
    const outline = new THREE.Shape();
    outline.moveTo(points[0].x, -points[0].z);
    for (const p of points.slice(1)) outline.lineTo(p.x, -p.z);
    outline.closePath();
    const flat = new THREE.ShapeGeometry(outline).toNonIndexed();
    const source = flat.getAttribute("position");
    const slab: number[] = [];
    const emit = (a: number[], b: number[], c: number[], depth = 0) => {
      const ab = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const bc = Math.hypot(b[0] - c[0], b[1] - c[1]);
      const ca = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (Math.max(ab, bc, ca) > 2 && depth < 9) {
        const mid = (p: number[], q: number[]) => [
          (p[0] + q[0]) / 2,
          (p[1] + q[1]) / 2,
        ];
        if (ab >= bc && ab >= ca) {
          const m = mid(a, b);
          emit(a, m, c, depth + 1);
          emit(m, b, c, depth + 1);
        } else if (bc >= ca) {
          const m = mid(b, c);
          emit(a, b, m, depth + 1);
          emit(a, m, c, depth + 1);
        } else {
          const m = mid(c, a);
          emit(a, b, m, depth + 1);
          emit(m, b, c, depth + 1);
        }
        return;
      }
      for (const p of [a, b, c]) {
        const x = p[0],
          z = -p[1];
        slab.push(x, platformAt(x, z), z);
      }
    };
    for (let i = 0; i < source.count; i += 3)
      emit(
        [source.getX(i), source.getY(i)],
        [source.getX(i + 1), source.getY(i + 1)],
        [source.getX(i + 2), source.getY(i + 2)],
      );
    flat.dispose();
    surface(`${station.name} station platform`, slab, concrete, true);
    const along = points.map(
      (p) => (p.x - center.x) * ux + (p.z - center.z) * uz,
    );
    const across = points.map(
      (p) => (p.x - center.x) * nx + (p.z - center.z) * nz,
    );
    const minAlong = Math.min(...along),
      maxAlong = Math.max(...along);
    const minAcross = Math.min(...across),
      maxAcross = Math.max(...across);
    const width = maxAcross - minAcross;
    for (let d = minAlong + 2; d < maxAlong - 2; d += 4) {
      const mid = Math.min(d + 2, maxAlong - 2);
      const x = center.x + ux * d + (nx * (minAcross + maxAcross)) / 2;
      const z = center.z + uz * d + (nz * (minAcross + maxAcross)) / 2;
      platforms.push({
        x,
        z,
        rot: yaw,
        hw: Math.min(2.1, (maxAlong - d) / 2),
        hd: Math.max(0.8, width / 2 - 0.15),
        h: platformAt(x, z),
      });
      if (mid <= d) break;
    }
    // The longest mapped edge is the track-facing edge. Keep the warning band
    // and the supporting skirt in short sections so they follow the grade.
    const stripeCount = Math.ceil(longest.length / 2);
    for (let i = 0; i < stripeCount; i++) {
      const a = {
        x: longest.a.x + ((longest.b.x - longest.a.x) * i) / stripeCount,
        z: longest.a.z + ((longest.b.z - longest.a.z) * i) / stripeCount,
      };
      const b = {
        x: longest.a.x + ((longest.b.x - longest.a.x) * (i + 1)) / stripeCount,
        z: longest.a.z + ((longest.b.z - longest.a.z) * (i + 1)) / stripeCount,
      };
      ribbon(edges, a, b, 0, 0.32, 0.17);
      if (isLees && i % 2 === 0) {
        const mx = (a.x + b.x) / 2,
          mz = (a.z + b.z) / 2;
        const top = platformAt(mx, mz),
          base = Math.min(groundAt(mx, mz), top - 1.1);
        box(
          "Lees platform retaining wall",
          mx,
          (top + base) / 2,
          mz,
          Math.hypot(b.x - a.x, b.z - a.z) + 0.1,
          top - base,
          0.18,
          yaw,
          concrete,
          true,
        );
      }
    }
    const canopyLength = Math.min(38, longest.length * 0.52);
    const y = platformAt(center.x, center.z);
    box(
      `${station.name} canopy roof`,
      center.x,
      y + 3.2,
      center.z,
      canopyLength,
      0.2,
      Math.min(3.1, width * 0.75),
      yaw,
      roof,
      true,
    );
    canopyRoofs.push({ x: center.x, z: center.z, rot: yaw,
      hw: canopyLength / 2, hd: Math.min(3.1, width * 0.75) / 2,
      underside: y + 3.1 });
    for (const offset of [-0.42, 0.42]) {
      const px = center.x + ux * canopyLength * offset,
        pz = center.z + uz * canopyLength * offset;
      const level = platformAt(px, pz);
      box(
        `${station.name} canopy column`,
        px,
        level + 1.5,
        pz,
        0.15,
        3,
        0.15,
        0,
        darkMetal,
        true,
      );
      colliders.push({ x: px, z: pz, rot: 0, hw: 0.075, hd: 0.075,
        bottom: level, top: level + 3 });
      box(
        `${station.name} canopy crossbeam`,
        px,
        level + 2.98,
        pz,
        0.13,
        0.12,
        Math.min(3, width * 0.72),
        yaw,
        darkMetal,
        true,
      );
      lights.push([px, level + 2.8, pz, 9, 4, 0.5]);
    }
    // The platform windscreen and rail are physical barriers, including at
    // walking height. Register their visible meshes for collision.
    const back = maxAcross - 0.2;
    const gx = center.x + nx * back,
      gz = center.z + nz * back;
    box(
      `${station.name} platform windscreen`,
      gx,
      y + 1.15,
      gz,
      canopyLength * 0.7,
      1.8,
      0.08,
      yaw,
      glass,
      true,
    );
    box(
      `${station.name} windscreen top rail`,
      gx,
      y + 2.09,
      gz,
      canopyLength * 0.7,
      0.09,
      0.11,
      yaw,
      darkMetal,
      true,
    );
    if (isLees) {
      for (const side of [-1, 1]) {
        const fx = center.x + nx * side * (width / 2 + 0.25);
        const fz = center.z + nz * side * (width / 2 + 0.25);
        box(
          "Lees trench safety fence",
          fx,
          y + 1.0,
          fz,
          longest.length * 0.82,
          1.75,
          0.06,
          yaw,
          darkMetal,
          true,
        );
      }
    }
  }
  surface("Platform tactile edges", edges, tactile);

  for (const station of geometry.stations ?? []) {
    const p = projection.toWorld(station.coordinates);
    const level = railGroundAt(p.x, p.z);
    box(
      `${station.name} station sign`,
      p.x,
      level + 2.4,
      p.z,
      2.8,
      0.65,
      0.12,
      0,
      red,
      true,
    );
    box(
      `${station.name} sign post`,
      p.x,
      level + 1.1,
      p.z,
      0.12,
      2.2,
      0.12,
      0,
      darkMetal,
      true,
    );
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 128;
    const context = canvas.getContext("2d");
    if (!context) continue;
    context.fillStyle = "#a82035";
    context.fillRect(0, 0, 512, 128);
    context.fillStyle = "#ffffff";
    context.font = "bold 68px Arial";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(station.name, 256, 65);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(2.7, 0.6),
      new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide }),
    );
    sign.position.set(p.x, level + 2.4, p.z + 0.067);
    scene.add(sign);
  }
  function spanAt(span: { a: Point; b: Point }, x: number, z: number) {
    const dx = span.b.x - span.a.x,
      dz = span.b.z - span.a.z;
    const length = Math.hypot(dx, dz);
    const ux = dx / length,
      uz = dz / length;
    return {
      along: (x - span.a.x) * ux + (z - span.a.z) * uz,
      across: -(x - span.a.x) * uz + (z - span.a.z) * ux,
      length,
      ux,
      uz,
    };
  }
  function collide(position: THREE.Vector3, radius = 0.45) {
    for (const column of colliders) {
      if (position.y >= column.top || position.y + 1.8 <= column.bottom) continue;
      const dx = position.x - column.x, dz = position.z - column.z;
      const distance = Math.hypot(dx, dz);
      const limit = radius + Math.max(column.hw, column.hd);
      if (distance >= limit) continue;
      const nx = distance > 0.001 ? dx / distance : 1;
      const nz = distance > 0.001 ? dz / distance : 0;
      position.x += nx * (limit - distance);
      position.z += nz * (limit - distance);
      return { x: nx, z: nz, n: 1 };
    }
    for (const span of raisedRailSpans) {
      const { along, across, length, ux, uz } = spanAt(
        span,
        position.x,
        position.z,
      );
      if (
        along < 0 ||
        along > length ||
        position.y < span.level - 0.4 ||
        position.y > span.level + 1.8
      )
        continue;
      const limit = span.halfWidth - radius - 0.18;
      if (
        Math.abs(across) <= limit ||
        Math.abs(across) > span.halfWidth + radius
      )
        continue;
      const push = Math.sign(across) * (limit - Math.abs(across));
      position.x -= uz * push;
      position.z += ux * push;
      return { x: -uz * Math.sign(push), z: ux * Math.sign(push), n: 1 };
    }
    for (const wall of tunnelWalls) {
      if (position.y >= wall.top || position.y + 1.8 <= wall.floor) continue;
      const { along, across, length, ux, uz } = spanAt(
        wall,
        position.x,
        position.z,
      );
      if (along < 0 || along > length || Math.abs(across) >= radius + 0.12)
        continue;
      const side = Math.sign(across) || 1;
      const push = side * (radius + 0.12 - Math.abs(across));
      position.x -= uz * push;
      position.z += ux * push;
      return { x: -uz * side, z: ux * side, n: 1 };
    }
    return { x: 0, z: 0, n: 0 };
  }
  function ceiling(x: number, z: number, minY: number, maxY: number) {
    let hit: number | null = null;
    for (const roof of stationRoofs) {
      if (roof.height <= minY || roof.height >= maxY) continue;
      let inside = false;
      for (let i = 0, j = roof.outline.length - 1; i < roof.outline.length; j = i++) {
        const a = roof.outline[i], b = roof.outline[j];
        if ((a.z > z) !== (b.z > z) &&
          x < (b.x - a.x) * (z - a.z) / (b.z - a.z) + a.x)
          inside = !inside;
      }
      if (inside) hit = hit === null ? roof.height : Math.min(hit, roof.height);
    }
    for (const roof of canopyRoofs) {
      if (roof.underside <= minY || roof.underside >= maxY) continue;
      const dx = x - roof.x, dz = z - roof.z;
      const c = Math.cos(roof.rot), s = Math.sin(roof.rot);
      if (Math.abs(dx * c - dz * s) <= roof.hw &&
        Math.abs(dx * s + dz * c) <= roof.hd)
        hit = hit === null ? roof.underside : Math.min(hit, roof.underside);
    }
    for (const span of raisedRailSpans) {
      const { along, across, length } = spanAt(span, x, z);
      if (
        along < 0 ||
        along > length ||
        Math.abs(across) > span.halfWidth ||
        span.underside < minY ||
        span.underside > maxY
      )
        continue;
      hit = hit === null ? span.underside : Math.min(hit, span.underside);
    }
    return hit;
  }
  return { solids, colliders, platforms, lights, collide, ceiling };
}
