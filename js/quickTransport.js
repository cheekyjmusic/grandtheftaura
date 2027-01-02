import * as THREE from 'three';
import { AIRFIELD, climb, gameState, hooks, meteorDrop, player, pushFeed, terrainH } from './state.js';
import { camera, invalidateShadows, renderer, scene, skyGroup, renderScale, worldRoot } from './engine.js';
import { STARTER_HOME, LOS_AURA_DZ, canyonZ } from './worldPlan.js';
import { isAircraftFlying, transportPlayer } from './aircraft.js';
import { inPrisonMission } from './worldSystems/raid.js';
import { onMoon } from './moonBase.js';
import { clearSwimPosture, fpRoot, tpRig } from './player.js';
import { primeArrivalCells } from './worldStream.js';
import { beginWorldView, endWorldView, updateDetailCull } from './perfCull.js';
import { renderThumbnail } from './renderCapture.js';

const price = 50;
const west = Math.PI / 2;
const east = -west;
const south = Math.PI;
const canyon = canyonZ(2800);
// Each shot gives the camera and look-at point relative to the arrival point.
const landmarks = [
  { name: 'Home', x: STARTER_HOME.x + 3.5, z: STARTER_HOME.z, yaw: west,
    shot: [5, 2.8, 3, -3.5, 1.2, 0] },
  { name: 'Airport', x: 305, z: 565 + LOS_AURA_DZ, yaw: east,
    shot: [-48, 16, 32, 18, 9, 0] },
  { name: 'Japan', x: 2562, z: 1014, yaw: south,
    shot: [0, 3.2, 3, 0, 3.6, 20] },
  { name: 'Military Base', x: AIRFIELD.spawnX + 12, z: AIRFIELD.rz, yaw: west,
    shot: [5, 4, 8, -12, 2, 0] },
  { name: 'Dealership', x: -36, z: 511 + LOS_AURA_DZ, yaw: 0,
    shot: [15, 7, 34, 0, 4, -3] },
  { name: 'Little Ceasers', x: -2821, z: 160, yaw: south - .25,
    shot: [3, 2.5, -10, -1, 3, 4] },
  { name: 'Pawn Shop', x: 12, z: 592 + LOS_AURA_DZ, yaw: 0,
    shot: [5, 4, 12, 0, 3, -2] },
  { name: 'Grand Canyon', x: 2800, z: canyon + 145, yaw: 0,
    shot: [0, 65, -40, 0, -60, -145] },
  { name: 'Los Aura Mansion Neighborhood', x: -288, z: 1000 + LOS_AURA_DZ, yaw: 0,
    shot: [12, 9, 13, 0, 4, -20] }
];

let dialog, grid, preview, title, status, selected;

function updatePreview() {
  const ctx = preview.getContext('2d');
  ctx.clearRect(0, 0, preview.width, preview.height);
  ctx.drawImage(selected.image, 0, 0);
}

function selectLandmark(landmark) {
  selected = landmark;
  for (const item of landmarks) item.button.setAttribute('aria-pressed', item === selected);
  title.textContent = selected.name;
  updatePreview();
  status.textContent = gameState.cash < price ? 'You need $50 to travel.' : '';
}

function close() {
  if (!gameState.quickTransportOpen) return;
  gameState.quickTransportOpen = false;
  dialog.close();
  hooks.focusGame?.();
}

function canTransport() {
  if (gameState.screen !== 'playing' || hooks.inArena?.()) return false;
  if (inPrisonMission()) {
    pushFeed("Can't quick transport during the prison mission");
    return false;
  }
  return !gameState.inventoryOpen && !gameState.mapOpen && !gameState.settingsOpen &&
    !gameState.weaponWheelOpen && !gameState.kingpinDialogueActive && !gameState.templeActive &&
    !gameState.introActive && !meteorDrop.active && !onMoon() && !isAircraftFlying() &&
    gameState.hp > 0 && !player.ragdoll && !player.mantle.active;
}

export function toggleQuickTransport() {
  if (gameState.quickTransportOpen) return close();
  if (!canTransport()) return;
  hooks.releaseControls?.();
  if (document.pointerLockElement) document.exitPointerLock();
  gameState.quickTransportOpen = true;
  selectLandmark(landmarks[0]);
  grid.scrollTop = 0;
  dialog.showModal();
  selected.button.focus();
}

function travel() {
  if (!gameState.quickTransportOpen) return;
  if (!canTransport()) return close();
  if (gameState.cash < price) {
    status.textContent = 'You need $50 to travel.';
    return;
  }
  const { x, z, yaw, name } = selected;
  const release = primeArrivalCells({ x, y: terrainH(x, z), z });
  if (!transportPlayer(x, z, yaw)) {
    release();
    status.textContent = 'Arrival point blocked. Choose another landmark.';
    return;
  }
  climb.on = false;
  player.crouching = false;
  player.slideTimer = 0;
  clearSwimPosture();
  gameState.cash -= price;
  invalidateShadows();
  hooks.updateHUD(true);
  close();
  pushFeed(name + ' · −$50', 'border-l-sky-400');
}

export function initQuickTransport() {
  dialog = document.getElementById('quick-transport');
  grid = dialog.querySelector('.transport-grid');
  preview = dialog.querySelector('section canvas');
  title = dialog.querySelector('h3');
  status = dialog.querySelector('[role=status]');
  hooks.closeQuickTransport = close;
  dialog.querySelector('.transport-close').onclick = close;
  dialog.querySelector('.transport-go').onclick = travel;
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('keydown', event => {
    if (event.code === 'KeyT' || event.code === 'Escape') {
      event.preventDefault();
      if (!event.repeat) close();
    }
    event.stopPropagation();
  });
  for (const landmark of landmarks) {
    const button = document.createElement('button');
    button.type = 'button';
    const image = document.createElement('canvas');
    image.width = preview.width;
    image.height = preview.height;
    const label = document.createElement('span');
    label.textContent = landmark.name;
    button.append(image, label);
    button.onclick = () => selectLandmark(landmark);
    grid.append(button);
    landmark.button = button;
    landmark.image = image;
  }
}

// Only the GPU readback may overlap a game frame. Restore the shared scene
// and stream before yielding, even if the player is already travelling.
function captureLandmark(landmark, shot) {
  const { x, z, image, shot: offsets } = landmark;
  const y = terrainH(x, z);
  const [cx, cy, cz, tx, ty, tz] = offsets;
  const savedSky = skyGroup.position.clone();
  const savedFP = fpRoot.visible;
  const savedTP = tpRig.visible;
  const shadow = renderer.shadowMap;
  const needsUpdate = shadow.needsUpdate;
  const autoUpdate = shadow.autoUpdate;
  const release = primeArrivalCells({ x, y, z });
  try {
    fpRoot.visible = tpRig.visible = false;
    shadow.needsUpdate = shadow.autoUpdate = false;
    shot.position.set(x + cx, y + cy, z + cz);
    shot.lookAt(x + tx, y + ty, z + tz);
    skyGroup.position.copy(shot.position);
    updateDetailCull(shot);
    beginWorldView(worldRoot, shot, null);
    try {
      return renderThumbnail(renderer, scene, shot, image);
    } finally {
      endWorldView(worldRoot);
    }
  } finally {
    fpRoot.visible = savedFP;
    tpRig.visible = savedTP;
    shadow.needsUpdate = needsUpdate;
    shadow.autoUpdate = autoUpdate;
    skyGroup.position.copy(savedSky);
    updateDetailCull(camera, renderScale.dyn);
    release();
  }
}

// Each preview streams in a distant area and renders it, which can stall a frame.
// So they only run while the game is smooth, and back off after an expensive one.
// With the menu open they run right away, since the player is waiting for them.
const START_DELAY = 4000, CALM_FRAMES = 45;
const nextFrameTime = () => new Promise(resolve => requestAnimationFrame(resolve));

async function waitForHeadroom(notBefore) {
  const recent = [];
  let calm = 0, menuFrames = 0, last = await nextFrameTime();
  for (;;) {
    const now = await nextFrameTime();
    const dt = now - last;
    last = now;
    // Let the dialog paint before doing any work.
    if (gameState.quickTransportOpen) {
      if (++menuFrames >= 3) return;
      continue;
    }
    menuFrames = 0;
    recent.push(dt);
    if (recent.length > 60) recent.shift();
    const typical = [...recent].sort((a, b) => a - b)[recent.length >> 1];
    // "Laggy" is relative to this machine's usual frame time, within 22-40 ms.
    const limit = Math.min(40, Math.max(22, typical * 1.3));
    calm = dt <= limit && now >= notBefore ? calm + 1 : 0;
    if (calm >= CALM_FRAMES) return;
  }
}

export async function renderQuickTransportPreviews() {
  const shot = new THREE.PerspectiveCamera(62, preview.width / preview.height, .14, 520);
  shot.coordinateSystem = camera.coordinateSystem;
  shot.updateProjectionMatrix();
  const pending = [...landmarks];
  let notBefore = performance.now() + START_DELAY;
  while (pending.length) {
    await waitForHeadroom(notBefore);
    const wanted = gameState.quickTransportOpen ? pending.indexOf(selected) : -1;
    const [landmark] = pending.splice(Math.max(0, wanted), 1);
    try {
      const before = await nextFrameTime();
      const done = captureLandmark(landmark, shot);
      // The frame that follows shows how much this capture cost.
      const cost = (await nextFrameTime()) - before;
      notBefore = performance.now() + Math.min(8000, Math.max(500, cost * 15));
      await done;
      if (selected === landmark) updatePreview();
    } catch (error) {
      console.warn('[Quick Transport] Preview failed for ' + landmark.name, error);
    }
  }
}
