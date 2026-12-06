import type { LonLat } from "./schema";

export type WorldPoint = { x: number; z: number };

// Local tangent-plane projection at the campus origin.
// Units are metres. +x is east; +z is south.
export function createCampusProjection(origin: LonLat) {
  const degreesToRadians = Math.PI / 180;
  const latitude = origin[1] * degreesToRadians;
  const sinLatitude = Math.sin(latitude);

  // One degree of longitude shrinks by cos(latitude), while latitude follows
  // the meridian curvature. Compute both scales at the origin so nearby map
  // points become metres without projecting every vertex through a map library.
  // This tangent-plane approximation is intended for this small campus extent.
  const semiMajorAxis = 6_378_137;
  const eccentricitySquared = 0.00669437999014;
  const factor = 1 - eccentricitySquared * sinLatitude ** 2;

  const eastRadius = semiMajorAxis / Math.sqrt(factor);
  const northRadius =
    (semiMajorAxis * (1 - eccentricitySquared)) / factor ** 1.5;

  const metresPerDegreeLongitude =
    degreesToRadians * eastRadius * Math.cos(latitude);
  const metresPerDegreeLatitude = degreesToRadians * northRadius;

  function toWorld(point: LonLat): WorldPoint {
    return {
      x: (point[0] - origin[0]) * metresPerDegreeLongitude,
      z: (origin[1] - point[1]) * metresPerDegreeLatitude,
    };
  }

  function toLonLat(point: WorldPoint): LonLat {
    return [
      origin[0] + point.x / metresPerDegreeLongitude,
      origin[1] - point.z / metresPerDegreeLatitude,
    ];
  }

  function distanceMetres(a: LonLat, b: LonLat): number {
    const first = toWorld(a);
    const second = toWorld(b);
    return Math.hypot(second.x - first.x, second.z - first.z);
  }

  return { toWorld, toLonLat, distanceMetres };
}
