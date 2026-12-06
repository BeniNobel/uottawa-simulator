// Introduce each material and vertex layout to the GPU over the first few frames.
export function createWarmup(scene, renderer, shadowMap) {
  const warm = {
    main: null,
    depth: null,
    queue: null,
    kinds: null,
    frame: 0,
    done: false,
  };
  scene.onBeforeRender = (r, s, cam, rt) => {
    if (s !== scene || !rt) return;
    if (scene.overrideMaterial) {
      warm.depth ??= { cam, rt, mat: scene.overrideMaterial };
      warm.shadowTexture = shadowMap.value;
    } else warm.main ??= { cam, rt };
  };
  const kindOf = (object) =>
    (object.isInstancedMesh ? 1 : 0) |
    (object.instanceColor ? 2 : 0) |
    (object.isSkinnedMesh ? 4 : 0);
  const standIn = (object) => {
    const copy = Object.create(object),
      geometry = Object.create(object.geometry);
    geometry.drawRange = { start: 0, count: 3 };
    copy.geometry = geometry;
    copy.visible = true;
    copy.frustumCulled = false;
    copy.children = [];
    if (object.isInstancedMesh) copy.count = 1;
    return copy;
  };
  const drawOnce = (target, objects, material) => {
    const stage = Object.create(scene),
      previous = renderer.getRenderTarget(),
      autoClear = renderer.autoClear;
    stage.children = objects;
    stage.overrideMaterial = material;
    target.rt.scissor.set(0, 0, 1, 1);
    target.rt.scissorTest = true;
    renderer.autoClear = false;
    renderer.setRenderTarget(target.rt);
    renderer.render(stage, target.cam);
    target.rt.scissorTest = false;
    target.rt.scissor.set(0, 0, target.rt.width, target.rt.height);
    renderer.autoClear = autoClear;
    renderer.setRenderTarget(previous);
  };
  return () => {
    if (warm.done || !warm.main || ++warm.frame < 4) return;
    if (warm.depth && shadowMap.value !== warm.shadowTexture) return;
    if (!warm.queue) {
      const byMaterial = new Map(),
        byKind = new Map();
      scene.traverse((object) => {
        if (
          !object.isMesh ||
          !object.geometry?.attributes?.position ||
          !object.material
        )
          return;
        const kind = kindOf(object);
        const key =
          [object.material]
            .flat()
            .map((material) => material.uuid)
            .join() +
          ":" +
          kind +
          ":" +
          Object.keys(object.geometry.attributes).sort().join();
        const count = object.geometry.attributes.position.count;
        if (!byMaterial.has(key) || count < byMaterial.get(key).count)
          byMaterial.set(key, { object, count });
        if (!byKind.has(kind) || count < byKind.get(kind).count)
          byKind.set(kind, { object, count });
      });
      warm.queue = [...byMaterial.values()].map((entry) => entry.object);
      warm.kinds = [...byKind.values()].map((entry) => entry.object);
    }
    if (warm.kinds && warm.depth) {
      drawOnce(warm.depth, warm.kinds.map(standIn), warm.depth.mat);
      warm.kinds = null;
      return;
    }
    if (warm.queue.length)
      drawOnce(warm.main, warm.queue.splice(0, 3).map(standIn), null);
    else {
      warm.done = true;
      scene.onBeforeRender = () => {};
    }
  };
}
