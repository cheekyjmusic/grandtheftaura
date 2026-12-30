import * as THREE from 'three';

// The import map selects the whole dependency graph, including loaders. Never
// mix node materials from the WebGPU build with objects from the GL build.
export const GPU = THREE.WebGPURenderer ? THREE : null;
export const TSL = GPU?.TSL ?? null;

let recovering = false;
export function recoverRenderer(error) {
  if (!GPU) return false;
  if (!recovering) {
    recovering = true;
    console.error('[graphics] WebGPU unavailable, restarting with WebGL', error);
    const url = new URL(location.href);
    url.searchParams.set('renderer', 'webgl');
    location.replace(url.href);
  }
  return true;
}

// Keep node callbacks off userData (Three serializes it on clone). An explicit
// variant key allows materials with the same graph to share a compiled shader.
const effects = new WeakMap();
const priority = ({key}) => key.startsWith('wet:') ? 2 : key.split(':')[0] === 'finish' ? 1 : 0;
export function addMaterialEffect(material, apply, key = apply.toString()) {
  if (!GPU) return;
  const chain = effects.get(material) ?? [];
  effects.set(material, [...chain, { apply, key }].sort((a,b) => priority(a) - priority(b)));
  material.gpuVariant = (material.gpuVariant || "") + "|" + key;
  material.needsUpdate = true;
}

if (GPU) {
  const proto = THREE.Material.prototype;
  const copy = proto.copy;
  proto.copy = function(source) {
    copy.call(this, source);
    if (effects.has(source)) effects.set(this, effects.get(source));
    else effects.delete(this);
    if (source.gpuVariant) this.gpuVariant = source.gpuVariant;
    else delete this.gpuVariant;
    return this;
  };
}

export function installGPUHooks(renderer, sun) {
  sun.shadow.camera.isShadowCamera = true;
  // Keep PCF's linear comparison sampler. One hardware-filtered lookup
  // replaces five rotated taps and avoids the noisy screen-space pattern.
  sun.shadow.filterNode = TSL.PCFSoftShadowFilter || TSL.BasicShadowFilter;
  const { library, drawingPipeline, shadowMap } = renderer;
  const convert = library.fromMaterial.bind(library);
  library.fromMaterial = material => {
    const node = convert(material);
    if (!node || material.isNodeMaterial) return node;
    if (node.isMeshStandardNodeMaterial) tuneReflections(node);
    const chain = effects.get(material);
    if (chain) {
      for (const { apply } of chain) apply(node, material, sun);
      // Finish uses tracked map/normalMap slots. Weather and fog live in
      // shared render uniforms, so these chains can use normal dirty checks.
      if (chain.every(({key}) => key.startsWith('finish:') || key.startsWith('wet:'))) return node;
      // Three observes the *source* material. Nodes attached during conversion
      // (terrain splats, wind, wall finishes) are otherwise invisible to it.
      // In particular an unchanged mesh can reuse a bind group after a 4x4
      // placeholder has been replaced, invalidating the entire command buffer.
      const makeObserver = node.setupObserver;
      node.setupObserver = function(builder) {
        const observer = makeObserver.call(this, builder);
        observer.hasNode = true;
        return observer;
      };
    }
    return node;
  };
  // The game schedules sun updates by distance and movement. Three's native
  // backend keeps the two update flags on the individual light.
  Object.defineProperties(shadowMap, {
    autoUpdate: { get: () => sun.shadow.autoUpdate, set: v => { sun.shadow.autoUpdate = v; } },
    needsUpdate: { get: () => sun.shadow.needsUpdate, set: v => { sun.shadow.needsUpdate = v; } }
  });
  const finish = drawingPipeline.finishRenderList.bind(drawingPipeline);
  drawingPipeline.finishRenderList = list => {
    finish(list);
    renderer.filterViewDraws?.(list.scene, list.camera, list);
    // Native Three calls Object3D.onBeforeRender only. Preserve material
    // visibility callbacks for screen-space car reflections.
    for (const draws of [list.opaque, list.transparent]) {
      for (const { material, geometry, object } of draws) {
        if (material.onBeforeRender !== GPU.Material.prototype.onBeforeRender) {
          material.onBeforeRender(renderer, list.scene, list.camera, geometry, object);
        }
      }
    }
  };
}

function tuneReflections(node) {
  const setup = node.setupLightingModel;
  node.setupLightingModel = function(builder) {
    const model = setup.call(this, builder);
    const indirect = model.indirect;
    model.indirect = function(b) {
      const { smoothstep, roughness, mix, metalness } = TSL;
      const polish = smoothstep(.18, .84, roughness).oneMinus();
      b.context.radiance.mulAssign(mix(mix(.16, 1.22, polish), polish.mul(.54).add(.88), metalness));
      if (this.clearcoat) this.clearcoatRadiance.mulAssign(1.16);
      indirect.call(this, b);
    };
    return model;
  };
}
