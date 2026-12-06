import type * as THREE from "three";

export function remoteStudent(
  scene: THREE.Scene,
  seed: number,
  look: string,
): {
  mesh: THREE.SkinnedMesh;
  setLook(look: string): unknown;
  update(
    dt: number,
    time: number,
    x: number,
    y: number,
    z: number,
    yaw: number,
    speed: number,
    mode?: number,
    vy?: number,
  ): void;
};

export function remoteBike(scene: THREE.Scene): {
  mesh: THREE.SkinnedMesh;
  update(dt: number, speed: number): void;
};
