import * as THREE from 'three';

// Combine only the visible opaque instances, after occlusion and detail
// selection. Source meshes stay intact for shadows, hit testing and editing.
const pools = new WeakMap();
const active = [];
const proto = THREE.Object3D.prototype;
const frustum = new THREE.Frustum(), projection = new THREE.Matrix4();
const sphere = new THREE.Sphere(), world = new THREE.Matrix4();
const origin = new THREE.Vector3();
const sources = new WeakMap();

// Cache world-space transforms for translated building groups. Only rigid
// translations are folded in so scale, winding and normal transforms match.
function worldMatrices(o) {
  const attr = o.instanceMatrix, e = o.matrixWorld.elements;
  if (!e[12] && !e[13] && !e[14]) return attr;
  let cache = sources.get(o);
  if (!cache || cache.attr !== attr) {
    cache = { attr, array: new Float32Array(attr.array.length), version: 0 };
    sources.set(o, cache);
  }
  if (cache.revision !== attr.version || cache.x !== e[12] || cache.y !== e[13] || cache.z !== e[14]) {
    cache.x = e[12]; cache.y = e[13]; cache.z = e[14];
    cache.revision = attr.version;
    cache.version++;
    cache.array.set(attr.array);
    for (let j=12; j<cache.array.length; j+=16) {
      cache.array[j] += cache.x;
      cache.array[j+1] += cache.y;
      cache.array[j+2] += cache.z;
    }
  }
  return cache;
}

function poolFor(o, material) {
  let byGeometry = pools.get(material);
  if (!byGeometry) pools.set(material, byGeometry = new WeakMap());
  let variants = byGeometry.get(o.geometry);
  if (!variants) byGeometry.set(o.geometry, variants = []);
  const index = +o.receiveShadow;
  return variants[index] ??= { items: [], versions: [], inputs: [], counts: [], total: 0 };
}

function combine(pool, camera) {
  const { items, total } = pool;
  const first = items[0], source = first.object;
  let mesh = pool.mesh;
  if (!mesh || mesh.instanceMatrix.count < total) {
    mesh?.dispose();
    mesh = pool.mesh = new THREE.InstancedMesh(first.geometry, first.material, THREE.MathUtils.ceilPowerOfTwo(total));
    mesh.receiveShadow = source.receiveShadow;
    mesh.name = 'Visible city instances';
    pool.inputs.length = 0;
  }
  const dest = mesh.instanceMatrix;
  const trim = camera && total >= 64 && first.geometry.userData.solidUnitBox;
  // Only rebuild a stationary view when a source changed. A moving view
  // compacts the largest mixed batches before uploading their matrices.
  let offset = 0, dirty = -1;
  if (trim) {
    if (!pool.view || !pool.view.equals(projection)) dirty = 0;
    (pool.view ??= new THREE.Matrix4()).copy(projection);
  } else if (pool.view) {
    pool.view = null;
    dirty = 0;
  }
  for (let i = 0; i < items.length; i++) {
    const o = items[i].object, attr = worldMatrices(o);
    if (dirty < 0 && (pool.inputs[i] !== attr || pool.versions[i] !== attr.version || pool.counts[i] !== o.count)) dirty = offset;
    if (dirty >= 0) {
      const start = offset;
      if (trim) {
        const src = attr.array;
        for (let j=0; j<o.count*16; j+=16) {
          sphere.center.fromArray(src,j+12);
          const r2 = .25 * (src[j]**2 + src[j+1]**2 + src[j+2]**2 +
            src[j+4]**2 + src[j+5]**2 + src[j+6]**2 +
            src[j+8]**2 + src[j+9]**2 + src[j+10]**2);
          const d2 = sphere.center.distanceToSquared(origin);
          // Never retire a potential occlusion blocker inside 120 metres.
          if (d2 > 120**2 && r2 < d2 * .003**2) continue;
          sphere.radius = Math.sqrt(r2);
          if (!frustum.intersectsSphere(sphere)) continue;
          for (let k=0; k<16; k++) dest.array[offset++] = src[j+k];
        }
      } else {
        dest.array.set(attr.array.subarray(0, o.count * 16), offset);
        offset += o.count * 16;
      }
      pool.lengths ??= [];
      pool.lengths[i] = offset - start;
      pool.inputs[i] = attr;
      pool.versions[i] = attr.version;
      pool.counts[i] = o.count;
    } else offset += pool.lengths[i];
    if (i) items[i].object = null;
  }
  pool.inputs.length = items.length;
  if (dirty >= 0 && offset > dirty) {
    dest.clearUpdateRanges();
    dest.addUpdateRange(dirty, offset - dirty);
    dest.needsUpdate = true;
  }
  mesh.count = offset / 16;
  first.object = mesh.count ? mesh : null;
}

export function batchVisibleInstances(draws, camera) {
  if (camera) {
    origin.setFromMatrixPosition(camera.matrixWorld);
    projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projection,camera.coordinateSystem,camera.reversedDepth);
  }
  for (const item of draws) {
    const {object:o, material:m, geometry:g} = item;
    if (!o.isInstancedMesh || (!o.parent?._batchCache && o._trimVersion === undefined) || !o.count || o.instanceColor ||
        o.morphTexture || o.nearGeometry || item.group || o.renderOrder || item.groupOrder ||
        m.transparent || m.isShaderMaterial || m.isNodeMaterial || m.displacementMap ||
        g.isInstancedBufferGeometry || o.onBeforeRender !== proto.onBeforeRender ||
        o.onAfterRender !== proto.onAfterRender || m.onBeforeRender !== THREE.Material.prototype.onBeforeRender ||
        !o.matrixWorld.equals(world.copyPosition(o.matrixWorld))) continue;
    const pool = poolFor(o, m);
    if (!pool.items.length) active.push(pool);
    else if (pool.items[0].clippingContext !== item.clippingContext) continue;
    pool.items.push(item);
    pool.total += o.count;
  }
  for (const pool of active) {
    if (pool.items.length > 1 || (camera && pool.total >= 64 && pool.items[0].geometry.userData.solidUnitBox)) combine(pool, camera);
    pool.items.length = pool.total = 0;
  }
  active.length = 0;
  let kept = 0;
  for (let i = 0; i < draws.length; i++) if (draws[i].object) draws[kept++] = draws[i];
  draws.length = kept;
}
