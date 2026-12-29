import * as THREE from 'three';

// A single reflection target serves the most prominent visible bathroom mirror.
// Registration occurs alongside normal mesh batching; the inactive surfaces
// retain their regular metal material and have no separate scene objects.
const surfaces = new Set();
const reflectionCamera = new THREE.PerspectiveCamera();
const frontMaterial = new THREE.MeshStandardMaterial({
  color: 0xcadbe6, roughness: 0.06, metalness: 0.9
});
frontMaterial.userData.shared = true;
frontMaterial.userData.authoredPBR = true;
frontMaterial.userData.mirrorSurface = 'front';

let target = null;
let overlay = null;
let selected = null;
let valid = false;
let poseNeeded = false;
let lastRender = -Infinity;
let retryAfter = -Infinity;
const lastEye = new THREE.Vector3();
const lastView = new THREE.Quaternion();
const lastPlane = new THREE.Matrix4();
const view = new THREE.Frustum();
const viewProjection = new THREE.Matrix4();
const eye = new THREE.Vector3();
const localSize = new THREE.Vector3();
const localCenter = new THREE.Vector3();
const matrix = new THREE.Matrix4();
const instance = new THREE.Matrix4();
const sphere = new THREE.Sphere();
const point = new THREE.Vector3();
const orientation = new THREE.Matrix4();
const basisX = new THREE.Vector3();
const basisY = new THREE.Vector3();
const basisZ = new THREE.Vector3();
const candidate = {
  center: new THREE.Vector3(), normal: new THREE.Vector3(), up: new THREE.Vector3(),
  right: new THREE.Vector3(), width: 0, height: 0
};
const winner = {
  center: new THREE.Vector3(), normal: new THREE.Vector3(), up: new THREE.Vector3(),
  right: new THREE.Vector3(), width: 0, height: 0
};
const savedViewport = new THREE.Vector4();
const savedScissor = new THREE.Vector4();
const visibilitySamples = [[0,0],[-.4,0],[.4,0],[0,.4],[0,-.4]];

export function bathroomMirrorMaterial() {
  return frontMaterial;
}

export function registerMirrorSurface(mesh) {
  if (!mesh.material?.userData?.mirrorSurface) return;
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
  surfaces.add(mesh);
}

export function unregisterMirrorSurface(mesh) {
  surfaces.delete(mesh);
}

export function mirrorNeedsPlayerPose() {
  return poseNeeded;
}

export function resetBathroomMirrors() {
  surfaces.clear();
  selected = null;
  poseNeeded = false;
  valid = false;
  lastRender = -Infinity;
  retryAfter = -Infinity;
  if (overlay) {
    overlay.removeFromParent();
    overlay.geometry.dispose();
    overlay.material.dispose();
    overlay = null;
  }
  target?.dispose();
  target = null;
}

function visibleInScene(mesh, scene) {
  for (let node = mesh; node; node = node.parent) {
    if (!node.visible) return false;
    if (node === scene) return true;
  }
  return false;
}

function getSurface(mesh, world, position, out) {
  const bounds = mesh.geometry.boundingBox;
  bounds.getCenter(localCenter);
  bounds.getSize(localSize);
  basisX.setFromMatrixColumn(world, 0);
  basisY.setFromMatrixColumn(world, 1);
  basisZ.setFromMatrixColumn(world, 2);
  const widthX = localSize.x * basisX.length();
  const height = localSize.y * basisY.length();
  const widthZ = localSize.z * basisZ.length();
  const front = mesh.material.userData.mirrorSurface === 'front';
  const xFacing = !front && widthX < widthZ;
  const thickness = xFacing ? widthX : widthZ;
  out.center.copy(localCenter).applyMatrix4(world);
  out.normal.copy(xFacing ? basisX : basisZ).normalize();
  out.up.copy(basisY).normalize();
  if (!front && point.copy(position).sub(out.center).dot(out.normal) < 0) out.normal.negate();
  out.right.crossVectors(out.up, out.normal).normalize();
  out.center.addScaledVector(out.normal, thickness * 0.5);
  out.width = (xFacing ? widthZ : widthX) * 0.985;
  out.height = height * 0.985;
  return out;
}

function unobstructed(cameraPosition, mirror, trace) {
  if (!trace) return true;
  // The centre and edges allow partial views through an open doorway.
  for (const offset of visibilitySamples) {
    point.copy(mirror.center)
      .addScaledVector(mirror.right, mirror.width * offset[0])
      .addScaledVector(mirror.up, mirror.height * offset[1])
      .addScaledVector(mirror.normal, .025);
    const hit = trace(cameraPosition.x, cameraPosition.y, cameraPosition.z, point.x, point.y, point.z);
    if (hit.nearestT >= .99) return true;
  }
  return false;
}

function findMirror(scene, camera, trace) {
  camera.updateWorldMatrix(true, false);
  camera.getWorldPosition(eye);
  view.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
  let best = null;
  let bestScore = 0;

  for (const mesh of surfaces) {
    if (!visibleInScene(mesh, scene)) continue;
    mesh.updateWorldMatrix(true, false);
    // Reject entire instanced chunks before checking any individual mirror.
    if (mesh.isInstancedMesh && mesh.boundingSphere) {
      sphere.copy(mesh.boundingSphere).applyMatrix4(mesh.matrixWorld);
      if (sphere.distanceToPoint(eye) > 18 || !view.intersectsSphere(sphere)) continue;
    }
    const count = mesh.isInstancedMesh ? mesh.count : 1;
    for (let index = 0; index < count; index++) {
      if (mesh.isInstancedMesh) {
        mesh.getMatrixAt(index, instance);
        matrix.multiplyMatrices(mesh.matrixWorld, instance);
      } else matrix.copy(mesh.matrixWorld);
      const mirror = getSurface(mesh, matrix, eye, candidate);
      point.copy(eye).sub(mirror.center);
      const depth = point.dot(mirror.normal);
      const distance = point.length();
      const maxDistance = Math.min(18, 9 + mirror.width + mirror.height);
      if (depth < .12 || distance > maxDistance) continue;
      sphere.center.copy(mirror.center);
      sphere.radius = Math.hypot(mirror.width, mirror.height) * .5;
      if (!view.intersectsSphere(sphere)) continue;
      const current = selected?.mesh === mesh && selected.index === index;
      const score = mirror.width * mirror.height * depth / Math.pow(distance, 3) * (current ? 1.15 : 1);
      if (score <= bestScore || score < .0006 || !unobstructed(eye, mirror, trace)) continue;
      bestScore = score;
      best = { mesh, index };
      winner.center.copy(mirror.center);
      winner.normal.copy(mirror.normal);
      winner.right.copy(mirror.right);
      winner.up.copy(mirror.up);
      winner.width = mirror.width;
      winner.height = mirror.height;
    }
  }
  return best;
}

/**
 * A real planar mirror is an off-axis window viewed from the reflected eye.
 * Its near plane coincides with the glass, clipping all geometry behind it.
 * The camera's horizontal axis points opposite the mirror's local right;
 * the display mesh reverses its U coordinates to match.
 */
export function setupMirrorCamera(camera, viewer, mirror, far = 35) {
  const depth = point.copy(viewer).sub(mirror.center).dot(mirror.normal);
  if (depth < .12) return false;
  camera.position.copy(viewer).addScaledVector(mirror.normal, -2 * depth);
  camera.up.copy(mirror.up);
  point.copy(camera.position).add(mirror.normal);
  camera.lookAt(point);
  camera.updateMatrixWorld(true);
  point.copy(mirror.center).sub(camera.position);
  const x = -point.dot(mirror.right);
  const y = point.dot(mirror.up);
  const near = depth + .003;
  const scale = near / depth;
  camera.near = near;
  camera.far = Math.max(near + 1, far);
  camera.projectionMatrix.makePerspective(
    (x - mirror.width / 2) * scale, (x + mirror.width / 2) * scale,
    (y + mirror.height / 2) * scale, (y - mirror.height / 2) * scale,
    near, camera.far, camera.coordinateSystem
  );
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  return true;
}

function ensureTarget(renderer, scene, tier, mirror) {
  const size = tier === 'low' ? 256 : tier === 'medium' ? 512 : 768;
  const aspect = mirror.width / mirror.height;
  const w = Math.max(64, Math.round(size * Math.min(1, aspect) / 32) * 32);
  const h = Math.max(64, Math.round(size * Math.min(1, 1 / aspect) / 32) * 32);
  if (!target) {
    const type = renderer.isWebGPURenderer || renderer.extensions.has('EXT_color_buffer_float') ? THREE.HalfFloatType : THREE.UnsignedByteType;
    target = new THREE.WebGLRenderTarget(w, h, {
      type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false
    });
    const geometry = new THREE.PlaneGeometry(1, 1);
    const uv = geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
    const material = new THREE.MeshBasicMaterial({ map: target.texture, color: 0xf7f8fa, fog: false });
    material.userData.authoredPBR = true;
    overlay = new THREE.Mesh(geometry, material);
    overlay.name = 'Live bathroom reflection';
    overlay.userData.noDetailCull = true;
    overlay.visible = false;
    overlay.matrixAutoUpdate = false;
    scene.add(overlay);
  }
  if (target.width !== w || target.height !== h) {
    target.setSize(w, h);
    valid = false;
  }
}

export function showBathroomMirror() {
  if (overlay) overlay.visible = valid && Boolean(selected);
}

export function hideBathroomMirror() {
  if (overlay) overlay.visible = false;
}

/**
 * Call before the main-view culling pass so the limited mirror camera
 * gets its own frustum. The single overlay is revealed only for the main draw.
 */
export function updateBathroomMirror(renderer, scene, camera, options) {
  hideBathroomMirror();
  const { tier, now, trace, worldRoot, beginWorldView, endWorldView,
    cullRooms, restoreRooms, fpRoot, tpRig, player, firstPerson } = options;
  if (now < retryAfter) {
    poseNeeded = false;
    return;
  }
  const next = findMirror(scene, camera, trace);
  poseNeeded = Boolean(next && firstPerson);
  if (!next) {
    selected = null;
    valid = false;
    return;
  }
  const changed = !selected || selected.mesh !== next.mesh || selected.index !== next.index;
  selected = next;
  ensureTarget(renderer, scene, tier, winner);

  orientation.makeBasis(winner.right, winner.up, winner.normal);
  orientation.scale(point.set(winner.width, winner.height, 1));
  orientation.setPosition(point.copy(winner.center).addScaledVector(winner.normal, .002));
  overlay.matrix.copy(orientation);
  overlay.matrixWorldNeedsUpdate = true;
  camera.getWorldQuaternion(candidateQuaternion);
  const moved = lastEye.distanceToSquared(eye) > .0004 || Math.abs(lastView.dot(candidateQuaternion)) < .9997;
  const changedPlane = !lastPlane.equals(orientation);
  const interval = moved ? (tier === 'low' ? 50 : 33) : 83;
  if (valid && !changed && !changedPlane && now - lastRender < interval) return;

  reflectionCamera.coordinateSystem = camera.coordinateSystem;
  if (!setupMirrorCamera(reflectionCamera, eye, winner)) {
    valid = false;
    return;
  }
  const previousTarget = renderer.getRenderTarget();
  renderer.getViewport(savedViewport);
  renderer.getScissor(savedScissor);
  const previousScissorTest = renderer.getScissorTest();
  const previousAutoClear = renderer.autoClear;
  const shadowAuto = renderer.shadowMap.autoUpdate;
  const shadowNeeds = renderer.shadowMap.needsUpdate;
  const fpVisible = fpRoot?.visible;
  const tpVisible = tpRig?.visible;
  if (fpRoot) fpRoot.visible = false;
  // Use the same animated character rig as third-person mode. Its pose is
  // updated while a mirror is relevant, but visible only for this render.
  if (tpRig && firstPerson) {
    tpRig.visible = true;
    if (changed) {
      tpRig.position.set(player.x, player.y, player.z);
      tpRig.rotation.set(0, player.yaw, 0);
    }
  }
  let culled = false;
  let viewStarted = false;
  valid = false;
  try {
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = false;
    renderer.autoClear = true;
    cullRooms?.(reflectionCamera, false);
    culled = true;
    beginWorldView?.(worldRoot, reflectionCamera, null);
    viewStarted = true;
    renderer.setRenderTarget(target);
    renderer.render(scene, reflectionCamera);
    lastEye.copy(eye);
    lastView.copy(candidateQuaternion);
    lastPlane.copy(orientation);
    lastRender = now;
    valid = true;
  } catch (error) {
    retryAfter = now + 2000;
    selected = null;
    poseNeeded = false;
    throw error;
  } finally {
    if (viewStarted) endWorldView?.(worldRoot);
    if (culled) restoreRooms?.();
    if (fpRoot) fpRoot.visible = fpVisible;
    if (tpRig) tpRig.visible = tpVisible;
    renderer.setRenderTarget(previousTarget);
    renderer.setViewport(savedViewport);
    renderer.setScissor(savedScissor);
    renderer.setScissorTest(previousScissorTest);
    renderer.autoClear = previousAutoClear;
    renderer.shadowMap.autoUpdate = shadowAuto;
    renderer.shadowMap.needsUpdate = shadowNeeds;
  }
}
const candidateQuaternion = new THREE.Quaternion();
