import * as THREE from "three";

// Keep large architectural surfaces visible and drop only small detail in
// the far view. These meshes remain in the solid index even
// when hidden from drawing, so distance never changes movement or camera hits.
export function createFarDetailLod(meshes: THREE.Mesh[]) {
  const fade = new THREE.Vector2(260, 320);
  const dither = (material: THREE.Material) => {
    if (!(material instanceof THREE.ShaderMaterial) ||
        !material.fragmentShader.includes("void main(){") ||
        !material.fragmentShader.includes("vWorld")) return material;
    // Share the live sky/light uniforms with the original material. A plain
    // ShaderMaterial.clone() would freeze those values at the time of cloning.
    const copy = material.clone();
    copy.uniforms = { ...material.uniforms, uDetailFade: { value: fade } };
    copy.fragmentShader = `uniform vec2 uDetailFade;\n${material.fragmentShader}`
      .replace("void main(){", `void main(){
        float detailDistance = distance(vWorld, cameraPosition);
        float coverage = 1.0 - smoothstep(uDetailFade.x, uDetailFade.y, detailDistance);
        float threshold = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453);
        if (threshold > coverage) discard;`);
    return copy;
  };
  const targets = meshes.map((mesh) => {
    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map(dither) : dither(mesh.material);
    mesh.updateWorldMatrix(true, false);
    mesh.geometry.computeBoundingSphere();
    const sphere = mesh.geometry.boundingSphere!.clone().applyMatrix4(mesh.matrixWorld);
    return { mesh, sphere };
  });
  let detail = 1;
  return {
    setDetail(value: number) { detail = THREE.MathUtils.clamp(value, 0, 1); },
    update(camera: THREE.PerspectiveCamera) {
      const lens = Math.max(1, 0.77 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
      const far = (260 + 90 * detail) * lens;
      fade.set(far - 60, far);
      for (const { mesh, sphere } of targets) {
        const distance = camera.position.distanceTo(sphere.center) - sphere.radius;
        // The 20 m hysteresis prevents flicker when the camera holds the edge.
        mesh.visible = distance < far + (mesh.visible ? 20 : 0);
      }
    },
  };
}
