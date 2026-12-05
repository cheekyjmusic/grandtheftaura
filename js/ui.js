import * as THREE from 'three';
import { AO, MAX_HOTDOG_AMMO, ahRz, aura, gameState, hooks, inputState, manholes, mapShapes, meteorDrop, npcs, player, pushFeed, riverX, roadC, sausageRefillZones, under } from './state.js';
import { applyGraphicsTier, canvas, meteorGroup, meteorReticle, renderer, scene, skyGroup } from './engine.js';
import { clampRenderDistance, withoutRenderFade } from './renderDistance.js';
import { sfx } from './audio.js';
import { LEFT_ITEMS, RIGHT_WEAPONS, dropLeftSlot, useLeftHandItem } from './items.js';
import { GEAR_CAPS_MPH, GEAR_LABELS, exitCurrentCar, vehicles } from './vehicles.js';
import { CLAN_DEFS, activeClanAlertText } from './npcs.js';
import { syncEquippedMeshes, triggerCinematicRespawn, triggerMeteorLanding } from './player.js';

export let hudClock = 0;
const _elCache = new Map();
function getEl(id) {
  let el = _elCache.get(id);
  if (!el || !el.isConnected) {
    el = document.getElementById(id);
    if (el) _elCache.set(id, el);
  }
  return el;
}

const _txt = new WeakMap(), _html = new WeakMap(), _cls = new WeakMap(), _disp = new WeakMap(), _attr = new WeakMap();
// When true (the updateHUD force pass), every setter writes through and refreshes
// its cache so a forced refresh is byte-for-byte identical to a cold render.
let _hudForce = false;
function setText(el, v) { if (el && (_hudForce || _txt.get(el) !== v)) { _txt.set(el, v); el.textContent = v; } }
function setHTML(el, v) { if (el && (_hudForce || _html.get(el) !== v)) { _html.set(el, v); el.innerHTML = v; } }
function setClass(el, v) { if (el && (_hudForce || _cls.get(el) !== v)) { _cls.set(el, v); el.className = v; } }
function setDisp(el, v) { if (el && (_hudForce || _disp.get(el) !== v)) { _disp.set(el, v); el.style.display = v; } }
function setAttr(el, k, v) { if (!el) return; const m = _attr.get(el) || {}; if (_hudForce || m[k] !== v) { m[k] = v; _attr.set(el, m); el.setAttribute(k, v); } }
function setWidth(el, v) { if (el && (_hudForce || el.__w !== v)) { el.__w = v; el.style.width = v; } }

// Parse each distinct SVG markup string into DOM nodes exactly once, then swap the
// node list only when the icon changes. Keeps innerHTML out of the per-frame path.
const _svgTpl = new Map();
function setSvgIcon(el, svg) {
  if (!el || (!_hudForce && el.__svg === svg)) return;
  el.__svg = svg;
  let tpl = _svgTpl.get(svg);
  if (!tpl) {
    tpl = document.createElement('template');
    tpl.innerHTML = svg;
    _svgTpl.set(svg, tpl);
  }
  el.replaceChildren(tpl.content.cloneNode(true));
}

let satelliteMapCanvas = null;
let _snapshotScheduled = false;
// Rasterize the static mapShapes once in world space so the per-frame minimap only
// blits this layer instead of re-filling hundreds of rects every frame.
let staticShapesCanvas = null;
function getStaticShapesCanvas() {
  if (staticShapesCanvas) return staticShapesCanvas;
  const spanX = MAP_WORLD.maxX - MAP_WORLD.minX;
  const spanZ = MAP_WORLD.maxZ - MAP_WORLD.minZ;
  const w = 768;
  const h = Math.max(256, Math.round(w * spanZ / spanX));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  const sx = w / spanX, sz = h / spanZ;
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < mapShapes.length; i++) {
    const s = mapShapes[i];
    ctx.fillStyle = s.color;
    ctx.fillRect((s.x - s.w / 2 - MAP_WORLD.minX) * sx, (s.z - s.d / 2 - MAP_WORLD.minZ) * sz, s.w * sx, s.d * sz);
  }
  staticShapesCanvas = cv;
  return cv;
}
let weaponWheelOpen = false;
let weaponWheelSelectedIndex = 0;
let weaponWheelHideTimer = null;
let weaponWheelCaptureMovement = true;
let lastWeaponCycleAt = 0;

const WHEEL_CARD_H = 64;
const WHEEL_GAP = 8;
const WHEEL_STEP = WHEEL_CARD_H + WHEEL_GAP;
const WHEEL_VIEW_H = 148;
const WHEEL_REST_Y = -30;

const MAP_WORLD = { minX: -720, maxX: 1560, minZ: -600, maxZ: 1060 };

function getFullMapTransform(W, H) {
  const spanX = MAP_WORLD.maxX - MAP_WORLD.minX;
  const spanZ = MAP_WORLD.maxZ - MAP_WORLD.minZ;
  const scale = Math.min((W - 24) / spanX, (H - 24) / spanZ);
  const refX = (MAP_WORLD.minX + MAP_WORLD.maxX) / 2;
  const refZ = (MAP_WORLD.minZ + MAP_WORLD.maxZ) / 2;
  return { scale, refX, refZ };
}

export function captureSatelliteSnapshot() {
  if (satelliteMapCanvas || !renderer || !scene) return;
  const oldFog = scene.fog;
  const oldBg = scene.background;
  const hideList = [];
  let renderTarget = null;
  let canvasOut = null;
  // Declared OUTSIDE the try: the finally block reads it. (Declared inside, it threw a
  // ReferenceError mid-finally, so scene.fog was never restored and stayed null, which then
  // crashed auraFrame every frame in the sewers and in the z < -175 neighborhood.)
  const prevShadows = renderer.shadowMap.enabled;
  try {
    const bounds = MAP_WORLD;
    const spanX = bounds.maxX - bounds.minX;
    const spanZ = bounds.maxZ - bounds.minZ;
    // Lower resolution keeps the one-shot readback/render cheap; the cached 2D
    // mapShapes layer is shown until this finishes in idle time.
    const w = 512;
    const h = Math.max(256, Math.round(w * spanZ / spanX));
    canvasOut = document.createElement('canvas');
    canvasOut.width = w;
    canvasOut.height = h;
    const ctx = canvasOut.getContext('2d');

    renderer.shadowMap.enabled = false;
    scene.fog = null;
    for (const o of [meteorGroup, meteorReticle, skyGroup]) {
      if (o) { hideList.push({ obj: o, vis: o.visible }); o.visible = false; }
    }

    const halfW = spanX / 2;
    const halfH = spanZ / 2;
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerZ = (bounds.minZ + bounds.maxZ) / 2;

    const orthoCam = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 1, 2500);
    orthoCam.position.set(centerX, 900, centerZ);
    orthoCam.up.set(0, 0, -1);
    orthoCam.lookAt(centerX, 0, centerZ);
    orthoCam.updateProjectionMatrix();

    renderTarget = new THREE.WebGLRenderTarget(w, h);
    const currentTarget = renderer.getRenderTarget();
    withoutRenderFade(() => {
      renderer.setRenderTarget(renderTarget);
      renderer.render(scene, orthoCam);
      renderer.setRenderTarget(currentTarget);
    });

    const pixels = new Uint8Array(w * h * 4);
    renderer.readRenderTargetPixels(renderTarget, 0, 0, w, h, pixels);

    const imgData = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const srcRow = (h - 1 - y) * w * 4;
      const destRow = y * w * 4;
      imgData.data.set(pixels.subarray(srcRow, srcRow + w * 4), destRow);
    }
    ctx.putImageData(imgData, 0, 0);
    satelliteMapCanvas = canvasOut;
  } catch (err) {
    console.warn('Satellite snapshot capture failed (minimap falls back to flat shapes):', err);
  } finally {
    // Restore everything defensively: one failing line must never leave the scene fogless.
    try { if (renderTarget) renderTarget.dispose(); } catch (_) {}
    try { renderer.setRenderTarget(null); } catch (_) {}
    renderer.shadowMap.enabled = prevShadows;
    scene.fog = oldFog;
    scene.background = oldBg;
    for (const item of hideList) item.obj.visible = item.vis;
  }
}

export function scheduleSatelliteSnapshot() {
  if (satelliteMapCanvas || _snapshotScheduled) return;
  _snapshotScheduled = true;
  const run = () => captureSatelliteSnapshot();
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(run, { timeout: 1500 });
  } else {
    setTimeout(run, 250);
  }
}

export function triggerHitmarker(isKill = false) {
  let hm = getEl('crosshair-hitmarker');
  if (!hm) {
    const ch = getEl('crosshair');
    if (ch) {
      hm = document.createElement('div');
      hm.id = 'crosshair-hitmarker';
      hm.style.cssText = 'position:absolute;inset:-10px;pointer-events:none;display:flex;align-items:center;justify-content:center;opacity:0;transition:opacity 0.04s ease-out, transform 0.04s ease-out;';
      hm.innerHTML = `
        <svg width="28" height="28" viewBox="0 0 28 28" fill="none" style="filter: drop-shadow(0 0 4px rgba(0,0,0,0.8));">
          <line x1="5" y1="5" x2="10" y2="10" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
          <line x1="23" y1="5" x2="18" y2="10" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
          <line x1="5" y1="23" x2="10" y2="18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
          <line x1="23" y1="23" x2="18" y2="18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
        </svg>
      `;
      ch.appendChild(hm);
      _elCache.set('crosshair-hitmarker', hm);
    }
  }
  if (hm) {
    hm.style.color = isKill ? '#ef4444' : '#ffffff';
    hm.style.opacity = '1';
    hm.style.transform = 'scale(1.25)';
    clearTimeout(hm._t);
    hm._t = setTimeout(() => {
      hm.style.opacity = '0';
      hm.style.transform = 'scale(1.0)';
    }, 140);
  }
}
hooks.triggerHitmarker = triggerHitmarker;

let lastCashVal = null;
function checkCashDelta() {
  const currentCash = Math.floor(gameState.cash);
  if (lastCashVal !== null && currentCash !== lastCashVal) {
    spawnCashPopup(currentCash - lastCashVal);
  }
  lastCashVal = currentCash;
}

function spawnCashPopup(diff) {
  const cashEl = getEl('hud-cash');
  if (!cashEl) return;
  const parent = cashEl.parentElement;
  if (parent) {
    if (!parent._relPositioned) {
      if (getComputedStyle(parent).position === 'static') {
        parent.style.position = 'relative';
      }
      parent._relPositioned = true;
    }
    const pop = document.createElement('div');
    const isPos = diff > 0;
    pop.className = `cash-popup-item ${isPos ? 'text-emerald-400' : 'text-rose-400'}`;
    pop.textContent = `${isPos ? '+' : '-'}$${Math.abs(diff).toLocaleString()}`;
    parent.appendChild(pop);
    setTimeout(() => pop.remove(), 1100);
  }
}

let lastZoneName = null;
function checkZoneChange() {
  const currentZone = gameState.zoneName;
  if (currentZone && currentZone !== lastZoneName) {
    if (lastZoneName !== null) {
      showDistrictBanner(currentZone);
    }
    lastZoneName = currentZone;
  }
}

function showDistrictBanner(zoneName) {
  let banner = getEl('district-banner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'district-banner';
    banner.style.cssText = `
      position: fixed;
      right: 28px;
      bottom: 42px;
      z-index: 24;
      pointer-events: none;
      opacity: 0;
      transform: translateX(20px);
      transition: opacity 0.4s ease, transform 0.4s ease;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
    `;
    banner.innerHTML = `
      <div style="font-size:10px; font-family:'Chakra Petch',sans-serif; font-weight:700; letter-spacing:0.25em; color:#f59e0b; text-transform:uppercase;">DISTRICT DISCOVERED</div>
      <div id="district-banner-name" style="font-size:26px; font-family:'Archivo Narrow',sans-serif; font-weight:700; letter-spacing:0.08em; color:#f8fafc; text-transform:uppercase; text-shadow:0 3px 12px rgba(0,0,0,0.9); line-height:1.1;"></div>
      <div style="width:100%; height:2px; background:linear-gradient(90deg, transparent, #f59e0b); margin-top:4px;"></div>
    `;
    document.body.appendChild(banner);
    _elCache.set('district-banner', banner);
  }
  const nameEl = getEl('district-banner-name');
  if (nameEl) nameEl.textContent = zoneName;

  banner.style.opacity = '1';
  banner.style.transform = 'translateX(0)';

  clearTimeout(banner._t);
  banner._t = setTimeout(() => {
    banner.style.opacity = '0';
    banner.style.transform = 'translateX(20px)';
  }, 2500);
}

let hotbarEls = null;
function buildHotbar() {
  const hb = getEl('hotbar-container');
  if (!hb) return;
  hb.innerHTML = '';
  hotbarEls = [];
  for (let i = 0; i < 5; i++) {
    const div = document.createElement('div');
    div.className = 'hotbar-slot w-14 h-14 p-1.5 flex flex-col justify-between cursor-pointer';
    div.innerHTML = `
      <div class="flex justify-between items-center text-[9px] font-tactical font-bold leading-none">
        <span data-num class="text-slate-400">${i + 1}</span>
        <span data-count class="text-slate-300"></span>
      </div>
      <div data-icon class="flex items-center justify-center my-auto"></div>
      <div data-name class="text-[8px] font-tactical uppercase text-center truncate text-slate-200 leading-none"></div>
    `;
    div.onclick = () => { gameState.activeLeftSlot = i; syncEquippedMeshes(); updateHUD(true); };
    hb.appendChild(div);
    hotbarEls.push({
      root: div,
      num: div.querySelector('[data-num]'),
      count: div.querySelector('[data-count]'),
      icon: div.querySelector('[data-icon]'),
      name: div.querySelector('[data-name]'),
      active: null
    });
  }
}

function updateHotbar() {
  if (!hotbarEls) buildHotbar();
  if (!hotbarEls) return;
  for (let i = 0; i < 5; i++) {
    const slot = gameState.leftHotbar[i];
    const item = slot ? LEFT_ITEMS[slot.id] : null;
    const active = i === gameState.activeLeftSlot;
    const el = hotbarEls[i];
    if (el.active !== active) {
      el.active = active;
      el.root.classList.toggle('active', active);
    }
    setClass(el.num, active ? 'text-sky-300' : 'text-slate-400');
    setText(el.count, slot && slot.count > 1 ? 'x' + slot.count : '');
    setSvgIcon(el.icon, item ? item.svg : '<span class="text-[10px]">-</span>');
    const color = item ? item.color : '#475569';
    if (el.icon.__c !== color) { el.icon.__c = color; el.icon.style.color = color; }
    setText(el.name, item ? item.name.split(' ')[0] : 'EMPTY');
  }
}

export function updateHUD(force) {
  const hn = performance.now();
  if (!force && hn - hudClock < 50) return;
  hudClock = hn;
  _hudForce = Boolean(force);

  if (weaponWheelOpen && gameState.wheelTimer <= 0) {
    hideWeaponWheel();
  }

  checkCashDelta();
  checkZoneChange();

  setText(getEl('hud-cash'), Math.floor(gameState.cash).toLocaleString());
  setText(getEl('hud-zone'), gameState.zoneName);
  setText(getEl('hud-pov'), gameState.inCar
    ? (gameState.thirdPerson ? 'AERIAL 3RD' : 'DRIVER CAB')
    : (gameState.thirdPerson ? '3RD PERSON' : '1ST PERSON'));

  const clanBadge = getEl('clan-alert-badge');
  if (activeClanAlertText && !meteorDrop.active) {
    setText(clanBadge, activeClanAlertText);
    setClass(clanBadge, activeClanAlertText.startsWith('⚠')
      ? 'glass-panel px-3 py-1.5 text-[11px] font-tactical font-bold uppercase border-l-2 border-l-rose-500 text-rose-300 animate-pulse'
      : 'glass-panel px-3 py-1.5 text-[11px] font-tactical font-bold uppercase border-l-2 border-l-amber-400 text-amber-300');
  } else {
    setClass(clanBadge, 'hidden');
  }

  const hpPct = Math.max(0, Math.min(100, (gameState.hp / gameState.maxHp) * 100));
  const stPct = Math.max(0, Math.min(100, gameState.stamina));
  const hpBar = getEl('hud-hp-bar');
  const stamBar = getEl('hud-stam-bar');
  if (hpBar) {
    setWidth(hpBar, `${hpPct.toFixed(1)}%`);
    const col = hpPct > 50 ? '#10b981' : hpPct > 25 ? '#38bdf8' : '#ef4444';
    if (hpBar.__col !== col) { hpBar.__col = col; hpBar.style.backgroundColor = col; }
  }
  if (stamBar) {
    setWidth(stamBar, `${stPct.toFixed(1)}%`);
  }
  setText(getEl('hud-hp-val'), String(Math.ceil(gameState.hp)));
  setText(getEl('hud-stam-val'), `${Math.round(stPct)}%`);

  const rw = RIGHT_WEAPONS[gameState.activeRightWeapon] || RIGHT_WEAPONS.fists;
  setSvgIcon(getEl('hud-rhand-icon'), rw.svg);
  setText(getEl('hud-rhand-name'), rw.name);

  const lSlot = gameState.leftHotbar[gameState.activeLeftSlot];
  const lItem = lSlot ? LEFT_ITEMS[lSlot.id] : null;
  setSvgIcon(getEl('hud-lhand-icon'), lItem ? lItem.svg : '<span class="text-[10px] text-slate-500">&mdash;</span>');
  setText(getEl('hud-lhand-name'), lItem ? `${lItem.name}${lSlot.count > 1 ? ' x' + lSlot.count : ''}` : 'EMPTY');

  const ammoCard = getEl('ammo-hud-card');
  if (gameState.activeRightWeapon === 'hotdog_shooter' && !gameState.inCar) {
    setDisp(ammoCard, 'flex');
    const countEl = getEl('hud-ammo-count');
    const hintEl = getEl('hud-ammo-hint');
    const barEl = getEl('hud-sausage-bar');
    setText(countEl, `${gameState.hotdogAmmo} / ${MAX_HOTDOG_AMMO}`);
    setClass(countEl, gameState.hotdogAmmo === 0
      ? 'font-display text-sm text-rose-400 animate-pulse'
      : gameState.hotdogAmmo <= 12 ? 'font-display text-sm text-amber-400' : 'font-display text-sm text-white');
    setWidth(barEl, `${Math.round((gameState.hotdogAmmo / MAX_HOTDOG_AMMO) * 100)}%`);
    setHTML(hintEl, gameState.hotdogAmmo === 0
      ? '<span class="text-rose-400 font-bold">EMPTY! REFILL AT HOTDOG CART/STORE</span>'
      : '<span>[RMB] AIM</span><span class="text-amber-400">[LMB] FIRE</span>');
  } else {
    setDisp(ammoCard, 'none');
  }

  setDisp(getEl('vehicle-hud'), gameState.inCar ? 'flex' : 'none');
  setDisp(getEl('onfoot-hotbar'), gameState.inCar ? 'none' : 'block');
  const isScoped = gameState.isAiming && gameState.activeRightWeapon === 'hotdog_shooter' && !gameState.inCar;
  setDisp(getEl('sniper-scope'), isScoped ? 'flex' : 'none');
  setDisp(getEl('crosshair'), isScoped ? 'none' : 'flex');

  if (gameState.inCar) {
    const v = vehicles[gameState.activeCarIndex];
    if (v) {
      setText(getEl('veh-name'), v.name);
      const gLabel = GEAR_LABELS[v.gearIndex];
      const gearCap = GEAR_CAPS_MPH[v.gearIndex];
      setText(getEl('veh-gear'), gLabel);
      setText(getEl('veh-gear-cap'), v.gearIndex === 1 ? 'NEUTRAL' : `MAX ${gearCap}`);
      const mph = Math.round(Math.abs(v.speed) * 2.237);
      setText(getEl('veh-mph-text'), String(mph));
      setText(getEl('veh-rpm-text'), String(Math.round(v.rpm)));
      const rpmDeg = -125 + Math.min(1, v.rpm / 8000) * 250;
      const mphDeg = -125 + Math.min(1, mph / 200) * 250;
      setAttr(getEl('veh-rpm-needle'), 'transform', `rotate(${rpmDeg.toFixed(1)} 60 60)`);
      setAttr(getEl('veh-mph-needle'), 'transform', `rotate(${mphDeg.toFixed(1)} 60 60)`);
      const normRpm = v.rpm / 8000;
      const torqueEff = v.gearIndex === 1 ? 0 : Math.max(0.28, 1 - Math.pow((normRpm - 0.62) / 0.65, 2));
      setWidth(getEl('veh-torque-bar'), `${Math.round(torqueEff * 100)}%`);
      const shiftLight = getEl('veh-shift-light');
      if (v.rpm >= 7150 && v.gearIndex >= 2 && v.gearIndex < 7) {
        setText(shiftLight, 'SHIFT UP [I]');
        setClass(shiftLight, 'px-2 py-0.5 text-[9px] font-tactical font-bold uppercase bg-rose-500 text-white animate-pulse');
      } else if (v.gearIndex > 2 && mph < GEAR_CAPS_MPH[v.gearIndex - 1] * 0.58) {
        setText(shiftLight, 'DOWNSHIFT [K]');
        setClass(shiftLight, 'px-2 py-0.5 text-[9px] font-tactical font-bold uppercase bg-amber-500/30 text-amber-300');
      } else {
        setText(shiftLight, v.isSupercar ? 'SUPERCHARGED' : 'MANUAL');
        setClass(shiftLight, v.isSupercar
          ? 'px-2 py-0.5 text-[9px] font-tactical font-bold uppercase bg-amber-500/20 text-amber-300'
          : 'px-2 py-0.5 text-[9px] font-tactical font-bold uppercase bg-slate-800 text-slate-300');
      }
    }
  } else {
    updateHotbar();
  }
  _hudForce = false;
}

function getOwnedWeaponsList() {
  const owned = Array.isArray(gameState.rightWeapons)
    ? gameState.rightWeapons.map((id) => RIGHT_WEAPONS[id]).filter(Boolean)
    : [];
  if (owned.length > 0) return owned;
  return RIGHT_WEAPONS.fists ? [RIGHT_WEAPONS.fists] : Object.values(RIGHT_WEAPONS).slice(0, 1);
}

function getWeaponWheelBadge(w) {
  if (w.id === 'ak47') {
    const mag = Number.isFinite(gameState.ak47Ammo) ? gameState.ak47Ammo : 30;
    const res = Number.isFinite(gameState.ak47Reserve) ? gameState.ak47Reserve : 270;
    return `${mag}/${res}`;
  }
  if (w.id === 'hotdog_shooter') {
    return `${gameState.hotdogAmmo}/${MAX_HOTDOG_AMMO}`;
  }
  return `DMG ${w.damage}`;
}

function updateWeaponWheelStats(w) {
  const statsEl = getEl('weapon-wheel-stats');
  if (!statsEl || !w) return;

  statsEl.style.cssText = `
    margin-top: 10px;
    width: 100%;
    height: 118px;
    box-sizing: border-box;
    overflow: hidden;
    padding: 12px 14px;
    background: rgba(15, 23, 42, 0.36);
    backdrop-filter: blur(14px) saturate(140%);
    -webkit-backdrop-filter: blur(14px) saturate(140%);
    border: 1px solid rgba(255, 255, 255, 0.16);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.12);
    border-radius: 0;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  `;

  const dmgPct = Math.min(100, Math.round((w.damage / 75) * 100));
  const ratePct = Math.min(100, Math.round((0.1 / Math.max(0.095, w.cooldown)) * 100));
  const rangePct = Math.min(100, Math.round((w.range || 50) / 100 * 100));

  let ammoInfo = '';
  if (w.id === 'hotdog_shooter') {
    ammoInfo = `<div style="display:flex;align-items:center;gap:8px;height:16px;font-size:11px;color:#fcd34d;">
      <span class="font-tactical">AMMO</span>
      <span class="font-display">${gameState.hotdogAmmo}/${MAX_HOTDOG_AMMO}</span>
      <div style="flex:1;height:4px;background:rgba(255,255,255,0.12);overflow:hidden;">
        <div style="height:100%;background:linear-gradient(90deg,#f43f5e,#fbbf24,#fde047);width:${(gameState.hotdogAmmo / MAX_HOTDOG_AMMO) * 100}%"></div>
      </div>
    </div>`;
  } else if (w.id === 'ak47') {
    const mag = Number.isFinite(gameState.ak47Ammo) ? gameState.ak47Ammo : 30;
    const res = Number.isFinite(gameState.ak47Reserve) ? gameState.ak47Reserve : 270;
    ammoInfo = `<div style="display:flex;align-items:center;gap:8px;height:16px;font-size:11px;color:#7dd3fc;">
      <span class="font-tactical">7.62MM</span>
      <span class="font-display">${mag}/${res}</span>
    </div>`;
  } else {
    const tagText = w.cleave
      ? 'CLEAVE'
      : w.pellets
        ? `${w.pellets}x PELLETS`
        : 'MELEE';
    const tagColor = w.cleave ? '#34d399' : w.pellets ? '#fb7185' : '#94a3b8';
    ammoInfo = `<div style="display:flex;align-items:center;height:16px;font-size:10px;color:${tagColor};letter-spacing:0.08em;" class="font-tactical uppercase">${tagText}</div>`;
  }

  statsEl.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;height:16px;">
      <span class="font-tactical text-[11px] uppercase tracking-wider text-amber-400 truncate">${w.name}</span>
      <span class="font-tactical text-[9px] uppercase tracking-widest text-slate-400 flex-shrink-0">[Q]</span>
    </div>
    ${ammoInfo}
    <div class="grid grid-cols-3 gap-3 text-center">
      <div>
        <div class="text-[9px] font-tactical uppercase text-slate-300/80">DAMAGE</div>
        <div class="font-display text-base text-white leading-tight">${w.damage}</div>
        <div class="h-1 bg-white/10 mt-1 overflow-hidden">
          <div class="h-full bg-emerald-400" style="width: ${dmgPct}%"></div>
        </div>
      </div>
      <div>
        <div class="text-[9px] font-tactical uppercase text-slate-300/80">FIRE RATE</div>
        <div class="font-display text-base text-white leading-tight">${(1000 / w.cooldown).toFixed(0)} RPM</div>
        <div class="h-1 bg-white/10 mt-1 overflow-hidden">
          <div class="h-full bg-cyan-400" style="width: ${ratePct}%"></div>
        </div>
      </div>
      <div>
        <div class="text-[9px] font-tactical uppercase text-slate-300/80">RANGE</div>
        <div class="font-display text-base text-white leading-tight">${w.range || 50}M</div>
        <div class="h-1 bg-white/10 mt-1 overflow-hidden">
          <div class="h-full bg-amber-400" style="width: ${rangePct}%"></div>
        </div>
      </div>
    </div>
  `;
}

function getSlotVisualStyles(position) {
  const isMiddle = position === 'middle';
  const isTop = position === 'top';
  const isBottom = position === 'bottom';

  const mask = isTop
    ? 'linear-gradient(to bottom, transparent 28%, rgba(0,0,0,0.45) 62%, #000 100%)'
    : isBottom
      ? 'linear-gradient(to top, transparent 28%, rgba(0,0,0,0.45) 62%, #000 100%)'
      : 'none';

  return {
    background: isMiddle ? 'rgba(15, 23, 42, 0.44)' : 'rgba(15, 23, 42, 0.26)',
    backdropFilter: isMiddle ? 'blur(14px) saturate(140%)' : 'blur(10px) saturate(140%)',
    border: isMiddle ? '1px solid rgba(251, 191, 36, 0.55)' : '1px solid rgba(255, 255, 255, 0.14)',
    borderLeft: isMiddle ? '3px solid #f59e0b' : '1px solid rgba(255, 255, 255, 0.14)',
    boxShadow: isMiddle
      ? '0 10px 28px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.18)'
      : 'inset 0 1px 0 rgba(255, 255, 255, 0.08)',
    opacity: isMiddle ? '1' : '0.82',
    transform: isMiddle ? 'scale(1)' : 'scale(0.97)',
    mask
  };
}

function applySlotVisualStyles(el, position) {
  const s = getSlotVisualStyles(position);
  el.style.background = s.background;
  el.style.backdropFilter = s.backdropFilter;
  el.style.webkitBackdropFilter = s.backdropFilter;
  el.style.border = s.border;
  el.style.borderLeft = s.borderLeft;
  el.style.boxShadow = s.boxShadow;
  el.style.opacity = s.opacity;
  el.style.transform = s.transform;
  el.style.webkitMaskImage = s.mask;
  el.style.maskImage = s.mask;
}

function createWeaponSlotCard(w, position, targetIndex) {
  if (!w) {
    const spacer = document.createElement('div');
    spacer.style.cssText = `height:${WHEEL_CARD_H}px;width:100%;flex-shrink:0;visibility:hidden;pointer-events:none;box-sizing:border-box;`;
    return spacer;
  }

  const isMiddle = position === 'middle';
  const isEquipped = w.id === gameState.activeRightWeapon;

  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'weapon-wheel-item flex items-center gap-3.5 px-3.5 text-left cursor-pointer';
  card.style.cssText = `
    width: 100%;
    height: ${WHEEL_CARD_H}px;
    box-sizing: border-box;
    flex-shrink: 0;
    border-radius: 0;
    transition: transform 0.19s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.19s ease, background-color 0.19s ease, border-color 0.19s ease, box-shadow 0.19s ease;
  `;
  applySlotVisualStyles(card, position);

  const badge = getWeaponWheelBadge(w);
  card.innerHTML = `
    <div style="width:36px;height:36px;flex-shrink:0;display:flex;align-items:center;justify-content:center;" class="${isMiddle ? 'text-amber-400' : 'text-slate-200'}">${w.svg}</div>
    <div style="flex:1;min-width:0;overflow:hidden;display:flex;align-items:center;">
      <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" class="font-display text-sm uppercase text-white tracking-wide">${w.name}</div>
    </div>
    <div style="width:82px;flex-shrink:0;display:flex;flex-direction:column;align-items:flex-end;justify-content:center;">
      <span style="display:inline-block;max-width:82px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" class="text-[11px] font-tactical font-bold uppercase px-2 py-0.5 ${
        isMiddle
          ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
          : 'bg-white/10 text-cyan-200 border border-white/10'
      }">${badge}</span>
      <div style="height:12px;line-height:12px;" class="text-[8px] font-tactical text-emerald-400 mt-0.5">${isEquipped && isMiddle ? 'EQUIPPED' : '&nbsp;'}</div>
    </div>
  `;

  card.onclick = () => {
    const ownedWeapons = getOwnedWeaponsList();
    const count = ownedWeapons.length;
    let clickDir = 0;
    if (count === 2) {
      clickDir = targetIndex > weaponWheelSelectedIndex ? 1 : targetIndex < weaponWheelSelectedIndex ? -1 : 0;
    } else if (count >= 3 && targetIndex !== weaponWheelSelectedIndex) {
      clickDir = targetIndex === (weaponWheelSelectedIndex + 1) % count ? 1 : -1;
    }
    selectAndEquipWheelIndex(targetIndex, clickDir);
  };

  return card;
}

function getWindowSlotsForIndex(ownedWeapons, idx) {
  const count = ownedWeapons.length;
  if (count === 1) {
    return [
      { weapon: null, index: 0 },
      { weapon: ownedWeapons[0], index: 0 },
      { weapon: null, index: 0 }
    ];
  }
  if (count === 2) {
    if (idx === 0) {
      return [
        { weapon: null, index: 0 },
        { weapon: ownedWeapons[0], index: 0 },
        { weapon: ownedWeapons[1], index: 1 }
      ];
    }
    return [
      { weapon: ownedWeapons[0], index: 0 },
      { weapon: ownedWeapons[1], index: 1 },
      { weapon: null, index: 1 }
    ];
  }
  const prevIdx = (idx - 1 + count) % count;
  const nextIdx = (idx + 1) % count;
  return [
    { weapon: ownedWeapons[prevIdx], index: prevIdx },
    { weapon: ownedWeapons[idx], index: idx },
    { weapon: ownedWeapons[nextIdx], index: nextIdx }
  ];
}

function renderWeaponWheelSlots(dir = 0, prevIndex = null) {
  const list = getEl('weapon-wheel-list');
  if (!list) return;

  const ownedWeapons = getOwnedWeaponsList();
  const count = ownedWeapons.length;
  weaponWheelSelectedIndex = Math.max(0, Math.min(count - 1, weaponWheelSelectedIndex));

  const newSlots = getWindowSlotsForIndex(ownedWeapons, weaponWheelSelectedIndex);

  list.style.cssText = `
    display: block;
    width: 100%;
    height: ${WHEEL_VIEW_H}px;
    box-sizing: border-box;
    overflow: hidden;
    background: transparent;
    border: none;
    box-shadow: none;
    padding: 0;
    margin: 0;
  `;

  list.innerHTML = '';
  const track = document.createElement('div');
  track.style.cssText = `
    display: flex;
    flex-direction: column;
    gap: ${WHEEL_GAP}px;
    width: 100%;
    will-change: transform;
  `;

  const canAnimate = dir !== 0 && count > 1 && prevIndex !== null && prevIndex !== weaponWheelSelectedIndex;

  if (canAnimate && dir > 0) {
    const oldSlots = getWindowSlotsForIndex(ownedWeapons, prevIndex);
    const outgoingTop = createWeaponSlotCard(oldSlots[0].weapon, 'top', oldSlots[0].index);
    const newTopCard = createWeaponSlotCard(newSlots[0].weapon, 'middle', newSlots[0].index);
    const newMidCard = createWeaponSlotCard(newSlots[1].weapon, 'bottom', newSlots[1].index);
    const newBotCard = createWeaponSlotCard(newSlots[2].weapon, 'bottom', newSlots[2].index);

    track.style.transform = `translateY(${WHEEL_REST_Y}px)`;
    track.appendChild(outgoingTop);
    track.appendChild(newTopCard);
    track.appendChild(newMidCard);
    track.appendChild(newBotCard);
    list.appendChild(track);

    void track.offsetHeight;
    requestAnimationFrame(() => {
      track.style.transition = 'transform 0.19s cubic-bezier(0.22, 1, 0.36, 1)';
      track.style.transform = `translateY(${WHEEL_REST_Y - WHEEL_STEP}px)`;
      if (newSlots[0].weapon) applySlotVisualStyles(newTopCard, 'top');
      if (newSlots[1].weapon) applySlotVisualStyles(newMidCard, 'middle');
    });
  } else if (canAnimate && dir < 0) {
    const oldSlots = getWindowSlotsForIndex(ownedWeapons, prevIndex);
    const newTopCard = createWeaponSlotCard(newSlots[0].weapon, 'top', newSlots[0].index);
    const newMidCard = createWeaponSlotCard(newSlots[1].weapon, 'top', newSlots[1].index);
    const newBotCard = createWeaponSlotCard(newSlots[2].weapon, 'middle', newSlots[2].index);
    const outgoingBot = createWeaponSlotCard(oldSlots[2].weapon, 'bottom', oldSlots[2].index);

    track.style.transform = `translateY(${WHEEL_REST_Y - WHEEL_STEP}px)`;
    track.appendChild(newTopCard);
    track.appendChild(newMidCard);
    track.appendChild(newBotCard);
    track.appendChild(outgoingBot);
    list.appendChild(track);

    void track.offsetHeight;
    requestAnimationFrame(() => {
      track.style.transition = 'transform 0.19s cubic-bezier(0.22, 1, 0.36, 1)';
      track.style.transform = `translateY(${WHEEL_REST_Y}px)`;
      if (newSlots[1].weapon) applySlotVisualStyles(newMidCard, 'middle');
      if (newSlots[2].weapon) applySlotVisualStyles(newBotCard, 'bottom');
    });
  } else {
    track.style.transform = `translateY(${WHEEL_REST_Y}px)`;
    track.appendChild(createWeaponSlotCard(newSlots[0].weapon, 'top', newSlots[0].index));
    track.appendChild(createWeaponSlotCard(newSlots[1].weapon, 'middle', newSlots[1].index));
    track.appendChild(createWeaponSlotCard(newSlots[2].weapon, 'bottom', newSlots[2].index));
    list.appendChild(track);
  }

  const selectedWeapon = ownedWeapons[weaponWheelSelectedIndex];
  updateWeaponWheelCenter(selectedWeapon);
  updateWeaponWheelStats(selectedWeapon);
}

function selectAndEquipWheelIndex(nextIndex, dir = 0) {
  const ownedWeapons = getOwnedWeaponsList();
  const count = ownedWeapons.length;
  if (count === 0) return;

  const prevIndex = weaponWheelSelectedIndex;
  weaponWheelSelectedIndex = Math.max(0, Math.min(count - 1, nextIndex));
  const w = ownedWeapons[weaponWheelSelectedIndex];
  if (w) {
    gameState.activeRightWeapon = w.id;
    if (w.id !== 'hotdog_shooter') gameState.isAiming = false;
    syncEquippedMeshes();
    updateHUD(true);
  }
  sfx.uiClick();
  gameState.wheelTimer = 1.65;
  renderWeaponWheelSlots(dir, prevIndex);
}

function stepWeaponWheel(dir = 1, { isQPress = false } = {}) {
  const ownedWeapons = getOwnedWeaponsList();
  const count = ownedWeapons.length;
  if (count <= 1) {
    gameState.wheelTimer = 1.65;
    renderWeaponWheelSlots(0, null);
    return;
  }

  let nextIdx;
  let actualDir = dir > 0 ? 1 : -1;
  if (count === 2) {
    if (isQPress) {
      nextIdx = weaponWheelSelectedIndex === 0 ? 1 : 0;
      actualDir = nextIdx > weaponWheelSelectedIndex ? 1 : -1;
    } else {
      nextIdx = Math.max(0, Math.min(1, weaponWheelSelectedIndex + actualDir));
      if (nextIdx === weaponWheelSelectedIndex) {
        gameState.wheelTimer = 1.65;
        return;
      }
    }
  } else {
    nextIdx = (weaponWheelSelectedIndex + actualDir + count) % count;
  }

  selectAndEquipWheelIndex(nextIdx, actualDir);
}

function onWeaponWheelScroll(e) {
  if (!weaponWheelOpen) return;
  const wheel = getEl('radial-menu');
  if (!wheel || wheel.style.display === 'none') {
    hideWeaponWheel();
    return;
  }
  e.preventDefault();
  if (Math.abs(e.deltaY) < 2) return;
  stepWeaponWheel(e.deltaY > 0 ? 1 : -1, { isQPress: false });
}

export function showWeaponWheel({ captureMovementKeys = true, dir = 0, prevIndex = null } = {}) {
  const wheel = getEl('radial-menu');
  const list = getEl('weapon-wheel-list');
  const panel = getEl('weapon-wheel-panel');
  const backdrop = getEl('weapon-wheel-backdrop');
  const closeBtn = getEl('weapon-wheel-close');
  const centerName = getEl('wheel-center-name');
  if (!wheel || !list || !panel) return;

  if (weaponWheelHideTimer) {
    clearTimeout(weaponWheelHideTimer);
    weaponWheelHideTimer = null;
  }

  const wasAlreadyOpen = weaponWheelOpen;
  weaponWheelOpen = true;
  weaponWheelCaptureMovement = captureMovementKeys;

  const ownedWeapons = getOwnedWeaponsList();
  const activeIndex = ownedWeapons.findIndex((w) => w.id === gameState.activeRightWeapon);
  weaponWheelSelectedIndex = activeIndex >= 0 ? activeIndex : 0;

  if (backdrop) {
    backdrop.style.display = 'none';
    backdrop.style.opacity = '0';
  }
  if (closeBtn) closeBtn.style.display = 'none';
  if (centerName) centerName.style.display = 'none';

  panel.style.cssText = `
    display: flex;
    flex-direction: column;
    align-items: stretch;
    width: 356px;
    max-width: 92vw;
    box-sizing: border-box;
    background: transparent;
    border: none;
    box-shadow: none;
    padding: 0;
    opacity: ${wasAlreadyOpen ? '1' : '0'};
    transform: scale(${wasAlreadyOpen ? '1' : '0.96'});
    transition: opacity 0.16s ease-out, transform 0.16s ease-out;
  `;

  wheel.style.display = 'flex';
  wheel.style.flexDirection = 'column';
  wheel.style.alignItems = 'center';
  wheel.style.justifyContent = 'flex-start';
  wheel.style.background = 'transparent';
  wheel.style.border = 'none';
  wheel.style.boxShadow = 'none';
  wheel.style.pointerEvents = 'auto';

  renderWeaponWheelSlots(dir, prevIndex);

  if (!wasAlreadyOpen) {
    requestAnimationFrame(() => {
      panel.style.opacity = '1';
      panel.style.transform = 'scale(1)';
    });
  }

  wheel.removeEventListener('wheel', onWeaponWheelScroll);
  wheel.addEventListener('wheel', onWeaponWheelScroll, { passive: false });

  document.removeEventListener('keydown', onWeaponWheelKeydown);
  document.addEventListener('keydown', onWeaponWheelKeydown);
  gameState.wheelTimer = 1.65;
}

function updateWeaponWheelCenter(w) {
  const nameEl = getEl('wheel-center-name');
  if (nameEl && w) nameEl.textContent = w.name;
}

function onWeaponWheelKeydown(e) {
  if (!weaponWheelOpen) return;
  const wheel = getEl('radial-menu');
  if (!wheel || wheel.style.display === 'none') {
    hideWeaponWheel();
    return;
  }

  if (e.key === 'q' || e.key === 'Q') {
    e.preventDefault();
    const now = performance.now();
    if (now - lastWeaponCycleAt < 40) return;
    lastWeaponCycleAt = now;
    stepWeaponWheel(1, { isQPress: true });
    return;
  }

  const isMoveNext = e.key === 'ArrowDown' || (weaponWheelCaptureMovement && (e.key === 's' || e.key === 'S'));
  const isMovePrev = e.key === 'ArrowUp' || (weaponWheelCaptureMovement && (e.key === 'w' || e.key === 'W'));
  const isConfirm = e.key === 'Enter' || (weaponWheelCaptureMovement && e.key === ' ');

  if (isMoveNext) {
    e.preventDefault();
    stepWeaponWheel(1, { isQPress: false });
  } else if (isMovePrev) {
    e.preventDefault();
    stepWeaponWheel(-1, { isQPress: false });
  } else if (isConfirm) {
    e.preventDefault();
    selectAndEquipWheelIndex(weaponWheelSelectedIndex, 0);
    hideWeaponWheel();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    hideWeaponWheel();
  }
}

export function hideWeaponWheel() {
  const wheel = getEl('radial-menu');
  const panel = getEl('weapon-wheel-panel');
  const backdrop = getEl('weapon-wheel-backdrop');

  if (wheel) wheel.removeEventListener('wheel', onWeaponWheelScroll);
  document.removeEventListener('keydown', onWeaponWheelKeydown);

  if (!weaponWheelOpen) {
    if (wheel && wheel.style.display !== 'none') {
      wheel.style.display = 'none';
      wheel.style.pointerEvents = 'none';
    }
    return;
  }
  weaponWheelOpen = false;

  if (panel) {
    panel.style.opacity = '0';
    panel.style.transform = 'scale(0.95)';
  }
  if (backdrop) {
    backdrop.style.opacity = '0';
  }

  if (weaponWheelHideTimer) clearTimeout(weaponWheelHideTimer);
  weaponWheelHideTimer = setTimeout(() => {
    weaponWheelHideTimer = null;
    if (wheel) {
      wheel.style.display = 'none';
      wheel.style.pointerEvents = 'none';
    }
  }, 180);
}

export function cycleRightWeapon(dir = 1) {
  if (gameState.inCar || meteorDrop.active) return;
  lastWeaponCycleAt = performance.now();

  const ownedWeapons = getOwnedWeaponsList();
  const count = ownedWeapons.length;
  const idx = ownedWeapons.findIndex((w) => w.id === gameState.activeRightWeapon);
  const currentIdx = idx >= 0 ? idx : 0;

  let nextIdx;
  let actualDir = dir > 0 ? 1 : -1;
  if (count <= 1) {
    nextIdx = 0;
    actualDir = 0;
  } else if (count === 2) {
    nextIdx = currentIdx === 0 ? 1 : 0;
    actualDir = nextIdx > currentIdx ? 1 : -1;
  } else {
    nextIdx = (currentIdx + actualDir + count) % count;
  }

  const nextWeapon = ownedWeapons[nextIdx];
  if (nextWeapon) {
    gameState.activeRightWeapon = nextWeapon.id;
    if (gameState.activeRightWeapon !== 'hotdog_shooter') {
      gameState.isAiming = false;
    }
  }
  sfx.uiClick();
  syncEquippedMeshes();
  updateHUD(true);
  showWeaponWheel({
    captureMovementKeys: false,
    dir: actualDir,
    prevIndex: currentIdx
  });
}

export function renderMapCanvasBase(canvasEl, centerOnPlayer) {
  if (!canvasEl) return;
  if (!satelliteMapCanvas) {
    scheduleSatelliteSnapshot();
  }

  const ctx = canvasEl.getContext('2d');
  const W = canvasEl.width;
  const H = canvasEl.height;
  const TWO_PI = Math.PI * 2;
  ctx.clearRect(0, 0, W, H);

  if (centerOnPlayer) {
    const scale = 0.65;
    const cx = W / 2;
    const cy = H / 2;
    const cullRadius = (Math.hypot(cx, cy) / scale) + 20;
    const cullRadiusSq = cullRadius * cullRadius;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-player.yaw);
    ctx.translate(-player.x * scale, -player.z * scale);

    if (satelliteMapCanvas) {
      const mapW = (MAP_WORLD.maxX - MAP_WORLD.minX) * scale;
      const mapH = (MAP_WORLD.maxZ - MAP_WORLD.minZ) * scale;
      ctx.drawImage(satelliteMapCanvas, MAP_WORLD.minX * scale, MAP_WORLD.minZ * scale, mapW, mapH);
    } else {
      const shapes = getStaticShapesCanvas();
      const mapW = (MAP_WORLD.maxX - MAP_WORLD.minX) * scale;
      const mapH = (MAP_WORLD.maxZ - MAP_WORLD.minZ) * scale;
      ctx.drawImage(shapes, MAP_WORLD.minX * scale, MAP_WORLD.minZ * scale, mapW, mapH);
    }

    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      const dx = v.x - player.x, dz = v.z - player.z;
      if (dx * dx + dz * dz > cullRadiusSq) continue;
      ctx.fillStyle = v.isSupercar ? '#f59e0b' : '#f43f5e';
      ctx.fillRect(v.x * scale - 3.5, v.z * scale - 3.5, 7, 7);
    }

    ctx.fillStyle = '#facc15';
    for (let i = 0; i < sausageRefillZones.length; i++) {
      const rz = sausageRefillZones[i];
      const dx = rz.x - player.x, dz = rz.z - player.z;
      if (dx * dx + dz * dz > cullRadiusSq) continue;
      ctx.beginPath();
      ctx.arc(rz.x * scale, rz.z * scale, 3.2, 0, TWO_PI);
      ctx.fill();
    }

    for (let i = 0; i < npcs.length; i++) {
      const npc = npcs[i];
      if (npc.aggro !== 'clan' || npc.asleep) continue;
      const dx = npc.x - player.x, dz = npc.z - player.z;
      if (dx * dx + dz * dz > cullRadiusSq) continue;
      const clan = CLAN_DEFS[npc.clanId];
      ctx.fillStyle = clan ? clan.hex : '#ef4444';
      ctx.beginPath();
      ctx.arc(npc.x * scale, npc.z * scale, 2.8, 0, TWO_PI);
      ctx.fill();
    }

    ctx.restore();

    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 22, -Math.PI / 2 - 0.42, -Math.PI / 2 + 0.42);
    ctx.closePath();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(0, 0, 4.5, 0, TWO_PI);
    ctx.fillStyle = '#38bdf8';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, W - 2, H - 2);

    ctx.restore();

    const half = W / 2 - 12;
    const nAngle = -Math.PI / 2 - player.yaw;
    const cos = Math.cos(nAngle);
    const sin = Math.sin(nAngle);
    const edgeScale = half / Math.max(Math.abs(cos), Math.abs(sin), 0.001);
    const nx = cx + cos * edgeScale;
    const ny = cy + sin * edgeScale;

    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1.5;
    ctx.fillRect(nx - 8, ny - 8, 16, 16);
    ctx.strokeRect(nx - 8, ny - 8, 16, 16);

    ctx.fillStyle = '#ef4444';
    ctx.font = 'bold 10px "Chakra Petch", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny);
    ctx.restore();

    const northEl = getEl('minimap-north');
    if (northEl) setDisp(northEl, 'none');
  } else {
    const cx = W / 2;
    const cy = H / 2;
    const { scale, refX, refZ } = getFullMapTransform(W, H);
    const toCanvasX = (wx) => cx + (wx - refX) * scale;
    const toCanvasY = (wz) => cy + (wz - refZ) * scale;

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, W, H);

    if (satelliteMapCanvas) {
      const mapW = (MAP_WORLD.maxX - MAP_WORLD.minX) * scale;
      const mapH = (MAP_WORLD.maxZ - MAP_WORLD.minZ) * scale;
      ctx.drawImage(satelliteMapCanvas, toCanvasX(MAP_WORLD.minX), toCanvasY(MAP_WORLD.minZ), mapW, mapH);
    } else {
      const shapes = getStaticShapesCanvas();
      const mapW = (MAP_WORLD.maxX - MAP_WORLD.minX) * scale;
      const mapH = (MAP_WORLD.maxZ - MAP_WORLD.minZ) * scale;
      ctx.drawImage(shapes, toCanvasX(MAP_WORLD.minX), toCanvasY(MAP_WORLD.minZ), mapW, mapH);
    }

    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      ctx.fillStyle = v.isSupercar ? '#f59e0b' : '#f43f5e';
      ctx.fillRect(toCanvasX(v.x) - 3.5, toCanvasY(v.z) - 3.5, 7, 7);
    }

    ctx.fillStyle = '#facc15';
    for (let i = 0; i < sausageRefillZones.length; i++) {
      const rz = sausageRefillZones[i];
      ctx.beginPath();
      ctx.arc(toCanvasX(rz.x), toCanvasY(rz.z), 3.2, 0, TWO_PI);
      ctx.fill();
    }

    for (let i = 0; i < npcs.length; i++) {
      const npc = npcs[i];
      if (npc.aggro !== 'clan' || npc.asleep) continue;
      const clan = CLAN_DEFS[npc.clanId];
      ctx.fillStyle = clan ? clan.hex : '#ef4444';
      ctx.beginPath();
      ctx.arc(toCanvasX(npc.x), toCanvasY(npc.z), 2.8, 0, TWO_PI);
      ctx.fill();
    }

    const px = toCanvasX(player.x);
    const py = toCanvasY(player.z);
    ctx.beginPath();
    ctx.arc(px, py, 5.5, 0, TWO_PI);
    ctx.fillStyle = '#38bdf8';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

export function setScreen(nextScreen) {
  gameState.screen = nextScreen;
  document.body.classList.toggle('menu-active', nextScreen === 'start');
  closeSubModals();
  hooks.setAircraftScreen(nextScreen);
  hooks.syncMobileControls(true);
  setDisp(getEl('start-menu'), nextScreen === 'start' ? 'flex' : 'none');
  setDisp(getEl('hud'), nextScreen === 'playing' ? 'block' : 'none');
  setDisp(getEl('pause-menu'), nextScreen === 'paused' ? 'flex' : 'none');

  if (nextScreen !== 'playing') {
    inputState.isPrimaryFireHeld = false;
    gameState.isAiming = false;
    hideWeaponWheel();
    sfx.updateEngine(false, 0, false);
    if (document.pointerLockElement === canvas) {
      document.exitPointerLock();
    }
  } else {
    updateHUD(true);
  }
}

export function closeSubModals() {
  gameState.inventoryOpen = false;
  gameState.mapOpen = false;
  gameState.settingsOpen = false;
  setDisp(getEl('inventory-menu'), 'none');
  setDisp(getEl('map-modal'), 'none');
  setDisp(getEl('settings-menu'), 'none');
}

export function openInventoryModal() {
  if (gameState.screen !== 'playing' || gameState.inCar || meteorDrop.active) return;
  closeSubModals();
  hideWeaponWheel();
  gameState.inventoryOpen = true;
  gameState.inspectedLeftSlot = gameState.activeLeftSlot;
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  renderInventoryModal();
  setDisp(getEl('inventory-menu'), 'flex');
  hooks.syncMobileControls(true);
}

export function closeInventoryModal() {
  gameState.inventoryOpen = false;
  setDisp(getEl('inventory-menu'), 'none');
  hooks.syncMobileControls(true);
}

export function renderInventoryModal() {
  const grid = getEl('inv-left-grid');
  if (!grid) return;
  grid.innerHTML = '';
  for (let i = 0; i < 5; i++) {
    const slot = gameState.leftHotbar[i];
    const item = slot ? LEFT_ITEMS[slot.id] : null;
    const equipped = i === gameState.activeLeftSlot;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'inv-glass-slot text-center flex flex-col items-center justify-between cursor-pointer';
    btn.style.cssText = `
      height: 88px;
      padding: 8px 6px;
      box-sizing: border-box;
      border-radius: 0;
      background: ${equipped ? 'rgba(15, 23, 42, 0.48)' : 'rgba(15, 23, 42, 0.28)'};
      backdrop-filter: blur(${equipped ? 14 : 10}px) saturate(140%);
      -webkit-backdrop-filter: blur(${equipped ? 14 : 10}px) saturate(140%);
      border: 1px solid ${equipped ? 'rgba(251, 191, 36, 0.55)' : 'rgba(255, 255, 255, 0.14)'};
      border-left: ${equipped ? '3px solid #f59e0b' : '1px solid rgba(255, 255, 255, 0.14)'};
      box-shadow: ${equipped
        ? '0 8px 22px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.18)'
        : 'inset 0 1px 0 rgba(255, 255, 255, 0.08)'};
      transition: background-color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
    `;
    btn.innerHTML = `
      <div class="w-full flex justify-between items-center text-[9px] font-tactical leading-none">
        <span class="${equipped ? 'text-amber-300 font-bold' : 'text-slate-400'}">${i + 1}</span>
        <span class="text-emerald-400 font-bold">${equipped ? 'ACTIVE' : '&nbsp;'}</span>
      </div>
      <div style="height:32px;display:flex;align-items:center;justify-content:center;color:${item ? item.color : '#64748b'}">${item ? item.svg : '<span class="text-slate-500 text-lg">&mdash;</span>'}</div>
      <div class="w-full flex items-center justify-between text-[9px] font-tactical uppercase leading-none">
        <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" class="text-slate-200 pr-1">${item ? item.name : 'EMPTY'}</span>
        <span class="text-amber-300 font-display flex-shrink-0">${slot && slot.count > 1 ? `x${slot.count}` : '&nbsp;'}</span>
      </div>
    `;
    btn.onclick = () => {
      gameState.inspectedLeftSlot = i;
      gameState.activeLeftSlot = i;
      sfx.uiClick();
      syncEquippedMeshes();
      updateHUD(true);
      renderInventoryModal();
    };
    grid.appendChild(btn);
  }

  const rawInsp = Number.isInteger(gameState.inspectedLeftSlot) ? gameState.inspectedLeftSlot : gameState.activeLeftSlot;
  const inspIndex = Math.max(0, Math.min(4, Number.isInteger(rawInsp) ? rawInsp : 0));
  const inspSlot = gameState.leftHotbar[inspIndex];
  const inspItem = inspSlot ? LEFT_ITEMS[inspSlot.id] : null;
  const inspBox = getEl('inv-left-inspector');

  if (inspBox) {
    inspBox.style.cssText = `
      height: 112px;
      box-sizing: border-box;
      overflow: hidden;
      padding: 14px 16px;
      border-radius: 0;
      background: rgba(15, 23, 42, 0.36);
      backdrop-filter: blur(14px) saturate(140%);
      -webkit-backdrop-filter: blur(14px) saturate(140%);
      border: 1px solid rgba(255, 255, 255, 0.16);
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.12);
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    `;
  }

  const useBtn = getEl('btn-inv-use');
  const dropBtn = getEl('btn-inv-drop');
  if (useBtn) {
    useBtn.disabled = !inspItem;
    useBtn.style.opacity = inspItem ? '1' : '0.35';
    useBtn.style.pointerEvents = inspItem ? 'auto' : 'none';
  }
  if (dropBtn) {
    dropBtn.disabled = !inspItem;
    dropBtn.style.opacity = inspItem ? '1' : '0.35';
    dropBtn.style.pointerEvents = inspItem ? 'auto' : 'none';
  }

  if (inspBox) {
    if (inspItem) {
      const effectColor = inspItem.id === 'medkit' ? 'text-emerald-400' :
                          inspItem.id === 'energy_drink' ? 'text-sky-400' :
                          inspItem.id === 'burger' ? 'text-amber-400' : 'text-rose-400';
      inspBox.innerHTML = `
        <div class="flex items-center justify-between gap-4">
          <div class="flex-1 min-w-0">
            <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" class="font-display text-base uppercase text-white flex items-center gap-2">
              <span>${inspItem.name}</span>
              <span class="text-xs text-amber-300 font-tactical">(x${inspSlot.count})</span>
            </div>
            <div class="text-xs font-tactical font-bold ${effectColor} mt-0.5">${inspItem.stat}</div>
          </div>
          <div style="width:40px;height:40px;flex-shrink:0;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);color:${inspItem.color}">${inspItem.svg}</div>
        </div>
        <div class="pt-2 border-t border-white/12 flex items-center justify-between gap-2 text-xs">
          <div class="flex items-center gap-2 min-w-0">
            <span class="text-[9px] font-tactical uppercase tracking-wider text-amber-400 flex-shrink-0">EFFECT</span>
            <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" class="text-white">${getItemEffectText(inspItem)}</span>
          </div>
          <span class="text-[9px] font-tactical uppercase text-slate-400 flex-shrink-0">SLOT ${inspIndex + 1}</span>
        </div>
      `;
    } else {
      inspBox.innerHTML = `
        <div class="flex items-center justify-center h-full text-center">
          <div class="font-display text-sm uppercase tracking-wider text-slate-400">EMPTY SLOT ${inspIndex + 1}</div>
        </div>
      `;
    }
  }

  const rList = getEl('inv-right-list');
  if (!rList) return;
  rList.style.cssText = `
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: transparent;
    border: none;
    box-shadow: none;
  `;
  rList.innerHTML = '';

  const ownedIds = Array.isArray(gameState.rightWeapons) ? gameState.rightWeapons : [];
  for (let i = 0; i < ownedIds.length; i++) {
    const wId = ownedIds[i];
    const w = RIGHT_WEAPONS[wId];
    if (!w) continue;
    const isEq = wId === gameState.activeRightWeapon;
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'inv-glass-weapon flex items-center gap-3.5 px-3.5 cursor-pointer w-full text-left';
    row.style.cssText = `
      width: 100%;
      height: 60px;
      box-sizing: border-box;
      flex-shrink: 0;
      border-radius: 0;
      background: ${isEq ? 'rgba(15, 23, 42, 0.46)' : 'rgba(15, 23, 42, 0.28)'};
      backdrop-filter: blur(${isEq ? 14 : 10}px) saturate(140%);
      -webkit-backdrop-filter: blur(${isEq ? 14 : 10}px) saturate(140%);
      border: 1px solid ${isEq ? 'rgba(251, 191, 36, 0.55)' : 'rgba(255, 255, 255, 0.14)'};
      border-left: ${isEq ? '3px solid #f59e0b' : '1px solid rgba(255, 255, 255, 0.14)'};
      box-shadow: ${isEq
        ? '0 10px 26px rgba(0, 0, 0, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.18)'
        : 'inset 0 1px 0 rgba(255, 255, 255, 0.08)'};
      transition: background-color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
    `;

    const badge = getWeaponWheelBadge(w);
    const subTag = w.cleave
      ? 'CLEAVE'
      : w.pellets
        ? `${w.pellets}x PELLETS`
        : w.id === 'hotdog_shooter'
          ? 'RAPID FIRE'
          : `${(1000 / w.cooldown).toFixed(0)} RPM`;

    row.innerHTML = `
      <div style="width:38px;height:38px;flex-shrink:0;display:flex;align-items:center;justify-content:center;background:${isEq ? 'rgba(245,158,11,0.16)' : 'rgba(255,255,255,0.05)'};border:1px solid ${isEq ? 'rgba(251,191,36,0.35)' : 'rgba(255,255,255,0.1)'};" class="${isEq ? 'text-amber-400' : 'text-slate-200'}">${w.svg}</div>
      <div style="flex:1;min-width:0;overflow:hidden;display:flex;align-items:center;gap:8px;">
        <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" class="font-display text-sm uppercase text-white leading-tight">${w.name}</span>
        <span class="text-[8px] font-tactical uppercase px-1.5 py-0.5 bg-white/8 text-slate-300 border border-white/10 flex-shrink-0">${subTag}</span>
      </div>
      <div style="width:94px;flex-shrink:0;display:flex;flex-direction:column;align-items:flex-end;justify-content:center;">
        <span style="display:inline-block;max-width:94px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" class="text-[11px] font-tactical font-bold uppercase px-2 py-0.5 ${
          isEq
            ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
            : 'bg-white/10 text-cyan-200 border border-white/10'
        }">${badge}</span>
        <div style="height:12px;line-height:12px;" class="text-[9px] font-tactical uppercase mt-1 ${isEq ? 'text-emerald-400 font-bold' : 'text-slate-400'}">${isEq ? 'EQUIPPED' : 'EQUIP'}</div>
      </div>
    `;
    row.onclick = () => {
      gameState.activeRightWeapon = wId;
      if (wId !== 'hotdog_shooter') gameState.isAiming = false;
      sfx.uiClick();
      syncEquippedMeshes();
      updateHUD(true);
      renderInventoryModal();
    };
    rList.appendChild(row);
  }
}

function getItemEffectText(item) {
  switch (item.id) {
    case 'medkit': return 'Restores 50 HP instantly';
    case 'energy_drink': return 'Restores 60 Stamina instantly';
    case 'burger': return 'Restores 35 HP over 5 seconds';
    case 'cash_bundle': return `Grants $${item.value || 500} cash`;
    default: return 'Unknown effect';
  }
}

// Keeps both render-distance sliders (start menu + in-game) and their labels in sync.
function syncRenderDistanceControls() {
  const v = clampRenderDistance(gameState.settings.renderDistance);
  gameState.settings.renderDistance = v;
  for (const [inp, lab] of [['setting-rd', 'setting-rd-val'], ['start-setting-rd', 'start-setting-rd-val'], ['pause-setting-rd', 'pause-setting-rd-val']]) {
    const el = getEl(inp);
    if (el) el.value = v;
    setText(getEl(lab), `${v} m`);
  }
}

export function openSettingsModal() {
  closeSubModals();
  gameState.settingsOpen = true;
  hooks.syncMobileControls(true);
  const sensSlider = getEl('setting-sens');
  if (sensSlider) sensSlider.value = gameState.settings.sensitivity;
  setText(getEl('setting-sens-val'), `${gameState.settings.sensitivity.toFixed(2)}x`);
  syncRenderDistanceControls();
  syncSettingsButtons();
  setDisp(getEl('settings-menu'), 'flex');
}

export function closeSettingsModal() {
  gameState.settingsOpen = false;
  setDisp(getEl('settings-menu'), 'none');
  hooks.syncMobileControls(true);
}

const GFX_DESC_MAP = {
  low: ['LOW • HIGH FPS', 'Flat low-poly shading without procedural textures or dynamic shadows for maximum frame rate.'],
  medium: ['MEDIUM • PBR TEXTURES', 'Procedural PBR textures with metallic clearcoat vehicles, real glass windows, proximity LODs, and 1024x1024 shadows.'],
  high: ['HIGH • ULTRA PBR & SKY', 'Full procedural bump maps, 2048x2048 soft shadows, architectural trim, and atmospheric sky dome.']
};

export function syncSettingsButtons() {
  const tier = gameState.settings.graphics;
  document.querySelectorAll('.gfx-choice').forEach((btn) => {
    const isMatch = btn.dataset.gfx === tier;
    btn.className = isMatch
      ? 'gfx-choice menu-btn-primary py-2.5 px-3 text-center font-display text-sm uppercase cursor-pointer'
      : 'gfx-choice menu-btn py-2.5 px-3 text-center font-display text-sm uppercase text-slate-200 cursor-pointer';
  });
  const desc = GFX_DESC_MAP[tier] || GFX_DESC_MAP.medium;
  setText(getEl('setting-gfx-desc'), desc[0]);
  setText(getEl('setting-gfx-detail'), desc[1]);

  const sfxBtn = getEl('btn-setting-sfx');
  if (sfxBtn) {
    setText(sfxBtn, gameState.settings.sfx ? 'ENABLED' : 'MUTED');
    setClass(sfxBtn, gameState.settings.sfx
      ? 'menu-btn px-4 py-2 font-display text-xs uppercase text-emerald-400 border-emerald-500/40 cursor-pointer'
      : 'menu-btn px-4 py-2 font-display text-xs uppercase text-rose-400 border-rose-500/40 cursor-pointer');
  }

  const startSfxBtn = getEl('btn-start-setting-sfx');
  if (startSfxBtn) {
    setText(startSfxBtn, gameState.settings.sfx ? 'ENABLED' : 'MUTED');
    setClass(startSfxBtn, gameState.settings.sfx
      ? 'menu-btn px-4 py-2 font-display text-xs uppercase text-emerald-400 border-emerald-500/40 cursor-pointer'
      : 'menu-btn px-4 py-2 font-display text-xs uppercase text-rose-400 border-rose-500/40 cursor-pointer');
  }

  const pauseSfxBtn = getEl('btn-pause-setting-sfx');
  if (pauseSfxBtn) {
    setText(pauseSfxBtn, gameState.settings.sfx ? 'ENABLED' : 'MUTED');
    setClass(pauseSfxBtn, gameState.settings.sfx
      ? 'menu-btn px-4 py-2 font-display text-xs uppercase text-emerald-400 border-emerald-500/40 cursor-pointer'
      : 'menu-btn px-4 py-2 font-display text-xs uppercase text-rose-400 border-rose-500/40 cursor-pointer');
  }

  const startGfxDesc = getEl('start-setting-gfx-desc');
  if (startGfxDesc) setText(startGfxDesc, (GFX_DESC_MAP[tier] || GFX_DESC_MAP.medium)[0]);

  const pauseGfxDesc = getEl('pause-setting-gfx-desc');
  if (pauseGfxDesc) setText(pauseGfxDesc, (GFX_DESC_MAP[tier] || GFX_DESC_MAP.medium)[0]);

  const mobileBtn = getEl('btn-setting-mobile');
  if (mobileBtn) {
    setText(mobileBtn, gameState.settings.mobileControls ? 'ENABLED' : 'DISABLED');
    setClass(mobileBtn, gameState.settings.mobileControls
      ? 'menu-btn px-4 py-2 font-display text-xs uppercase text-emerald-400 border-emerald-500/40 cursor-pointer'
      : 'menu-btn px-4 py-2 font-display text-xs uppercase text-rose-400 border-rose-500/40 cursor-pointer');
  }
}

export function openMapModal() {
  if (gameState.screen !== 'playing' || meteorDrop.active) return;
  closeSubModals();
  hideWeaponWheel();
  gameState.mapOpen = true;
  hooks.syncMobileControls(true);
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  renderMapCanvas(getEl('fullmap-canvas'), false);
  setDisp(getEl('map-modal'), 'flex');
}

export function closeMapModal() {
  gameState.mapOpen = false;
  setDisp(getEl('map-modal'), 'none');
  hooks.syncMobileControls(true);
}

export function exportSaveFile() {
  const payload = {
    title: 'Grand Theft Aura',
    version: 7,
    timestamp: new Date().toISOString(),
    player: { x: player.x, y: player.y, z: player.z, yaw: player.yaw, pitch: player.pitch },
    state: {
      hp: gameState.hp,
      stamina: gameState.stamina,
      cash: gameState.cash,
      hotdogAmmo: gameState.hotdogAmmo,
      ak47Ammo: Number.isFinite(gameState.ak47Ammo) ? gameState.ak47Ammo : 30,
      ak47Reserve: Number.isFinite(gameState.ak47Reserve) ? gameState.ak47Reserve : 270,
      rightWeapons: gameState.rightWeapons,
      activeRightWeapon: gameState.activeRightWeapon,
      leftHotbar: gameState.leftHotbar,
      activeLeftSlot: gameState.activeLeftSlot,
      thirdPerson: gameState.thirdPerson,
      settings: gameState.settings
    }
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `grand-theft-aura-save-${Date.now()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  sfx.pickup();
  pushFeed('GAME SAVED (.JSON EXPORTED)', 'border-l-emerald-400');
}

export function importSaveFromFile(file) {
  if (!file) return;
  if (hooks.mpActive()) {
    pushFeed('SAVE IMPORT IS DISABLED WHILE ONLINE — EXIT THE ROOM FIRST', 'border-l-rose-500');
    return;
  }
  const reader = new FileReader();
  reader.onload = (ev) => {
    try {
      const data = JSON.parse(ev.target.result);
      if (!data || !data.player || !data.state) throw new Error('Invalid Grand Theft Aura save file.');
      if (gameState.inCar) exitCurrentCar(true);
      meteorDrop.active = false;
      meteorGroup.visible = false;
      meteorReticle.visible = false;
      setDisp(getEl('meteor-aim-banner'), 'none');

      const px = Number(data.player.x);
      const py = Number(data.player.y);
      const pz = Number(data.player.z);
      const pyaw = Number(data.player.yaw);
      const ppitch = Number(data.player.pitch);

      player.x = Number.isFinite(px) ? px : -11.5;
      player.y = Number.isFinite(py) ? Math.max(-50, Math.min(1000, py)) : 0.18;
      player.z = Number.isFinite(pz) ? pz : 18.5;
      player.yaw = Number.isFinite(pyaw) ? pyaw : 0;
      player.pitch = Number.isFinite(ppitch) ? ppitch : 0;
      player.vy = 0;
      player.pvx = 0;
      player.pvz = 0;
      player.grounded = true;
      player.peakAirY = player.y;

      const st = data.state;
      gameState.hp = Math.min(gameState.maxHp, Math.max(10, Number(st.hp) || gameState.maxHp));
      gameState.stamina = Math.min(100, Math.max(0, Number.isFinite(Number(st.stamina)) ? Number(st.stamina) : 100));
      gameState.cash = Math.max(0, Number.isFinite(Number(st.cash)) ? Number(st.cash) : 0);
      gameState.hotdogAmmo = st.hotdogAmmo !== undefined && Number.isFinite(Number(st.hotdogAmmo))
        ? Math.max(0, Math.min(MAX_HOTDOG_AMMO, Number(st.hotdogAmmo)))
        : MAX_HOTDOG_AMMO;
      if (Number.isFinite(Number(st.ak47Ammo))) {
        gameState.ak47Ammo = Math.max(0, Math.min(30, Math.floor(Number(st.ak47Ammo))));
      }
      if (Number.isFinite(Number(st.ak47Reserve))) {
        gameState.ak47Reserve = Math.max(0, Math.floor(Number(st.ak47Reserve)));
      }
      const validRightWeapons = Array.isArray(st.rightWeapons)
        ? st.rightWeapons.filter((id) => Boolean(RIGHT_WEAPONS[id]))
        : [];
      gameState.rightWeapons = validRightWeapons.length ? validRightWeapons : ['fists', 'bat'];
      gameState.activeRightWeapon = RIGHT_WEAPONS[st.activeRightWeapon] ? st.activeRightWeapon : 'fists';
      if (Array.isArray(st.leftHotbar) && st.leftHotbar.length === 5) {
        gameState.leftHotbar = st.leftHotbar.map((slot) => {
          if (!slot || typeof slot !== 'object' || !LEFT_ITEMS[slot.id]) return null;
          return {
            id: slot.id,
            count: Math.max(1, Math.floor(Number(slot.count) || 1))
          };
        });
      }
      gameState.activeLeftSlot = Math.min(4, Math.max(0, Number.isFinite(Number(st.activeLeftSlot)) ? Math.floor(Number(st.activeLeftSlot)) : 0));
      gameState.thirdPerson = typeof st.thirdPerson === 'number'
        ? Math.max(0, Math.min(2, Math.floor(st.thirdPerson)))
        : (st.thirdPerson ? 1 : 0);

      if (st.settings) {
        gameState.settings.sensitivity = Number(st.settings.sensitivity) || 1.0;
        gameState.settings.graphics = ['low', 'medium', 'high'].includes(st.settings.graphics) ? st.settings.graphics : 'medium';
        gameState.settings.sfx = st.settings.sfx !== false;
        gameState.settings.renderDistance = clampRenderDistance(st.settings.renderDistance);
        syncRenderDistanceControls();
        if (typeof st.settings.mobileControls === 'boolean') {
          gameState.settings.mobileControls = st.settings.mobileControls;
        }
        sfx.enabled = gameState.settings.sfx;
        applyGraphicsTier(gameState.settings.graphics);
        hooks.syncMobileControls(true);
      }

      syncEquippedMeshes();
      setScreen('playing');
      pushFeed('SAVE FILE LOADED SUCCESSFULLY', 'border-l-sky-400');
    } catch (err) {
      const banner = getEl('error-banner');
      if (banner) {
        banner.textContent = `Save Import Error: ${err.message}`;
        banner.style.display = 'block';
        clearTimeout(banner._t);
        banner._t = setTimeout(() => { banner.style.display = 'none'; }, 3500);
      }
    }
  };
  reader.readAsText(file);
}

export function buildAuraUI() {
  if (getEl('ao-compass')) return;
  const st = document.createElement('style');
  st.textContent = `
    .glass-panel{background:rgba(10,11,15,.92)!important;border:1px solid rgba(255,255,255,.16)!important;border-top:1px solid rgba(245,158,11,.55)!important;border-radius:0!important;box-shadow:0 10px 26px rgba(0,0,0,.72),-1px 0 0 rgba(34,211,238,.18),1px 0 0 rgba(232,121,249,.18)!important}
    #minimap-box,#minimap-box canvas{border-radius:0!important}
    #minimap-box{border:1px solid rgba(255,255,255,.22)!important;border-top:2px solid rgba(245,158,11,.75)!important;box-shadow:0 10px 26px rgba(0,0,0,.75)!important;overflow:hidden!important}
    #radial-menu {
      position: fixed !important;
      top: 50% !important;
      left: 50% !important;
      right: auto !important;
      bottom: auto !important;
      margin: 0 !important;
      margin-top: -138px !important;
      transform: translateX(-50%) !important;
      width: 356px !important;
      max-width: 92vw !important;
      background: transparent !important;
      border: none !important;
      box-shadow: none !important;
      z-index: 40 !important;
      pointer-events: auto !important;
    }
    #weapon-wheel-backdrop,
    #weapon-wheel-close,
    #wheel-center-name {
      display: none !important;
    }
    #weapon-wheel-panel {
      width: 356px !important;
      max-width: 92vw !important;
      background: transparent !important;
      border: none !important;
      box-shadow: none !important;
      padding: 0 !important;
    }
    /* E Inventory: matching translucent frosted-glass design language */
    #inventory-menu {
      background: rgba(6, 10, 18, 0.38) !important;
      backdrop-filter: blur(6px) !important;
      -webkit-backdrop-filter: blur(6px) !important;
    }
    #inventory-menu > div,
    #inventory-menu .glass-panel {
      background: rgba(15, 23, 42, 0.30) !important;
      backdrop-filter: blur(16px) saturate(140%) !important;
      -webkit-backdrop-filter: blur(16px) saturate(140%) !important;
      border: 1px solid rgba(255, 255, 255, 0.16) !important;
      border-top: 2px solid rgba(245, 158, 11, 0.72) !important;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.14) !important;
      border-radius: 0 !important;
    }
    #inventory-menu .inv-glass-slot:hover,
    #inventory-menu .inv-glass-weapon:hover {
      background: rgba(15, 23, 42, 0.44) !important;
      border-color: rgba(255, 255, 255, 0.28) !important;
    }
    #btn-inv-use,
    #btn-inv-drop,
    #btn-inv-close {
      border-radius: 0 !important;
      backdrop-filter: blur(10px) saturate(140%) !important;
      -webkit-backdrop-filter: blur(10px) saturate(140%) !important;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12) !important;
      transition: background-color 0.15s ease, border-color 0.15s ease, opacity 0.15s ease !important;
    }
    #btn-inv-use {
      background: rgba(16, 185, 129, 0.22) !important;
      border: 1px solid rgba(52, 211, 153, 0.5) !important;
      color: #6ee7b7 !important;
    }
    #btn-inv-use:hover {
      background: rgba(16, 185, 129, 0.34) !important;
      border-color: rgba(52, 211, 153, 0.75) !important;
    }
    #btn-inv-drop {
      background: rgba(244, 63, 94, 0.18) !important;
      border: 1px solid rgba(251, 113, 133, 0.45) !important;
      color: #fda4af !important;
    }
    #btn-inv-drop:hover {
      background: rgba(244, 63, 94, 0.30) !important;
      border-color: rgba(251, 113, 133, 0.7) !important;
    }
    #btn-inv-close {
      background: rgba(15, 23, 42, 0.36) !important;
      border: 1px solid rgba(255, 255, 255, 0.18) !important;
      color: #e2e8f0 !important;
    }
    #btn-inv-close:hover {
      background: rgba(245, 158, 11, 0.22) !important;
      border-color: rgba(251, 191, 36, 0.55) !important;
      color: #fde68a !important;
    }
    #ao-stars{position:fixed;top:14px;left:50%;transform:translateX(-50%);display:none;gap:4px;font-size:30px;padding:4px 16px;border-radius:0;background:rgba(8,11,17,.82);border:1px solid rgba(255,255,255,.18);text-shadow:0 0 12px currentColor;z-index:25}
    #ao-compass{position:fixed;top:14px;right:208px;padding:6px 14px;font:700 12px 'Chakra Petch',sans-serif;letter-spacing:.15em;color:#e2e8f0;border-radius:0;background:rgba(8,11,17,.82);border:1px solid rgba(255,255,255,.16);z-index:25}
    #ao-vig{position:fixed;inset:0;pointer-events:none;z-index:5;background:radial-gradient(ellipse at center,transparent 58%,rgba(0,0,0,.42) 100%)}
    @keyframes cashFloat {
      0% { opacity: 1; transform: translateY(0) scale(1); }
      100% { opacity: 0; transform: translateY(-34px) scale(1.12); }
    }
    .cash-popup-item {
      position: absolute;
      right: 0;
      top: -6px;
      pointer-events: none;
      font-family: 'Archivo Narrow', sans-serif;
      font-size: 18px;
      font-weight: 700;
      text-shadow: 0 2px 8px rgba(0,0,0,0.9);
      animation: cashFloat 1.1s cubic-bezier(0.16, 1, 0.3, 1) forwards;
      z-index: 30;
    }
  `;
  document.head.appendChild(st);

  const hud = getEl('hud');
  if (!hud) return;
  const s = document.createElement('div'); s.id = 'ao-stars'; hud.appendChild(s);
  const c = document.createElement('div'); c.id = 'ao-compass'; hud.appendChild(c);
  const v = document.createElement('div'); v.id = 'ao-vig'; document.body.appendChild(v);
  const tip = document.createElement('div');
  tip.id = 'ao-tip';
  tip.style.cssText = 'position:fixed;bottom:150px;left:50%;transform:translateX(-50%);padding:6px 14px;border-radius:0;background:rgba(8,11,17,.88);border:1px solid #f59e0b;color:#f8fafc;font:700 13px "Chakra Petch",sans-serif;letter-spacing:.1em;display:none;z-index:25';
  hud.appendChild(tip);
}

let _miniLastT = 0;
export function renderMapCanvas(cv, center) {
  if (!cv) return;
  if (center) {
    // Skip the live minimap entirely while paused or in any full-screen menu:
    // it is not visible then, so re-rasterizing it is pure waste.
    if (gameState.screen !== 'playing' || gameState.inventoryOpen
      || gameState.mapOpen || gameState.settingsOpen) return;
    const now = performance.now();
    // Throttle the live minimap to ~12 Hz; the full map (center=false) still
    // renders immediately on open.
    if (cv.__miniReady && now - _miniLastT < 83) return;
    _miniLastT = now;
    cv.__miniReady = true;
  }
  renderMapCanvasBase(cv, center);
  const ctx = cv.getContext('2d');
  const full = center ? null : getFullMapTransform(cv.width, cv.height);
  const sc = center ? 0.65 : full.scale;
  const rx = center ? player.x : full.refX;
  const rz = center ? player.z : full.refZ;
  const X = (w) => cv.width / 2 + (w - rx) * sc;
  const Y = (w) => cv.height / 2 + (w - rz) * sc;
  const TWO_PI = Math.PI * 2;
  const sirenCol = Math.sin(performance.now() / 120) > 0 ? '#ef4444' : '#3b82f6';

  if (!center) {
    ctx.fillStyle = 'rgba(120,130,120,.55)'; ctx.fillRect(X(-138), Y(-170) - 420 * sc, 508 * sc, 420 * sc);
    ctx.fillStyle = 'rgba(139,125,86,.6)'; ctx.fillRect(X(-560), Y(-172), 364 * sc, 344 * sc);
    ctx.fillStyle = 'rgba(79,138,63,.85)'; ctx.beginPath(); ctx.arc(X(-480), Y(-45), 70 * sc, 0, TWO_PI); ctx.fill();
    ctx.strokeStyle = '#e9c33a'; ctx.lineWidth = 2; ctx.beginPath(); for (let q = 0; q <= 274; q += 6) { const x = -196 - q; q ? ctx.lineTo(X(x), Y(ahRz(x))) : ctx.moveTo(X(x), Y(ahRz(x))); } ctx.stroke();
    ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2; ctx.beginPath(); for (let z = -176; z > -584; z -= 8) { z === -176 ? ctx.moveTo(X(riverX(z)), Y(z)) : ctx.lineTo(X(riverX(z)), Y(z)); } ctx.stroke();
    if (aura.hospitalSpawn) { const hx = aura.hospitalSpawn.x + 14, hz = aura.hospitalSpawn.z + 7.4; ctx.fillStyle = '#fff'; ctx.fillRect(X(hx) - 5, Y(hz) - 5, 10, 10); ctx.fillStyle = '#dc2626'; ctx.fillRect(X(hx) - 4, Y(hz) - 1, 8, 2); ctx.fillRect(X(hx) - 1, Y(hz) - 4, 2, 8); }
    ctx.fillStyle = '#fff'; ctx.font = 'bold 10px sans-serif'; ctx.fillText('AURA HILLS', X(-470), Y(-150)); ctx.fillText('MOUNTAINS', X(60), Y(-400));
    ctx.strokeStyle = '#e9c33a'; ctx.lineWidth = 2; ctx.beginPath(); for (let z = -170; z > -584; z -= 8) { const px = X(roadC(z)), py = Y(z); z === -170 ? ctx.moveTo(px, py) : ctx.lineTo(px, py); } ctx.stroke();

    if (!under()) {
      ctx.fillStyle = '#3b82f6';
      for (let i = 0; i < AO.cops.length; i++) { const c = AO.cops[i]; ctx.beginPath(); ctx.arc(X(c.x), Y(c.z), 3, 0, TWO_PI); ctx.fill(); }
      ctx.fillStyle = sirenCol;
      for (let i = 0; i < AO.cars.length; i++) { const c = AO.cars[i]; ctx.beginPath(); ctx.arc(X(c.x), Y(c.z), 4.5, 0, TWO_PI); ctx.fill(); }
      ctx.fillStyle = '#34d399';
      for (let i = 0; i < manholes.length; i++) { const m = manholes[i]; ctx.beginPath(); ctx.arc(X(m[0]), Y(m[1]), 2, 0, TWO_PI); ctx.fill(); }
    }
  } else if (!under()) {
    const cullRadius = (Math.hypot(cv.width / 2, cv.height / 2) / sc) + 20;
    const cullRadiusSq = cullRadius * cullRadius;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, cv.width, cv.height);
    ctx.clip();
    ctx.translate(cv.width / 2, cv.height / 2);
    ctx.rotate(-player.yaw);
    ctx.translate(-player.x * sc, -player.z * sc);

    ctx.fillStyle = '#3b82f6';
    for (let i = 0; i < AO.cops.length; i++) {
      const c = AO.cops[i];
      const dx = c.x - player.x, dz = c.z - player.z;
      if (dx * dx + dz * dz > cullRadiusSq) continue;
      ctx.beginPath();
      ctx.arc(c.x * sc, c.z * sc, 2.8, 0, TWO_PI);
      ctx.fill();
    }
    ctx.fillStyle = sirenCol;
    for (let i = 0; i < AO.cars.length; i++) {
      const c = AO.cars[i];
      const dx = c.x - player.x, dz = c.z - player.z;
      if (dx * dx + dz * dz > cullRadiusSq) continue;
      ctx.beginPath();
      ctx.arc(c.x * sc, c.z * sc, 4, 0, TWO_PI);
      ctx.fill();
    }
    ctx.fillStyle = '#34d399';
    for (let i = 0; i < manholes.length; i++) {
      const m = manholes[i];
      const dx = m[0] - player.x, dz = m[1] - player.z;
      if (dx * dx + dz * dz > cullRadiusSq) continue;
      ctx.beginPath();
      ctx.arc(m[0] * sc, m[1] * sc, 2, 0, TWO_PI);
      ctx.fill();
    }
    ctx.restore();
  }

  hooks.drawMapOverlay(ctx, cv, center);
  hooks.drawAircraftMapOverlay(cv, center);
  hooks.mpDrawMap(ctx, X, Y);
}

export function initUI() {
  buildAuraUI();

  getEl('btn-start-play').onclick = () => {
    sfx.unlock();
    sfx.uiClick();
    setScreen('playing');
    triggerMeteorLanding();
    if (canvas.requestPointerLock) {
      try {
        if (!gameState.settings.mobileControls || navigator.maxTouchPoints === 0) {
          const p = canvas.requestPointerLock();
          if (p && p.catch) p.catch(() => {});
        }
      } catch (_) {}
    }
  };

  getEl('btn-start-settings').onclick = () => {
    sfx.unlock();
    sfx.uiClick();
    const panel = getEl('start-settings-panel');
    if (panel) panel.style.display = 'flex';
    syncSettingsButtons();
  };

  getEl('btn-start-settings-back').onclick = () => {
    sfx.uiClick();
    const panel = getEl('start-settings-panel');
    if (panel) panel.style.display = 'none';
  };

  getEl('btn-open-mp-panel').onclick = () => {
    sfx.unlock();
    sfx.uiClick();
    const panel = getEl('start-mp-panel');
    if (panel) panel.style.display = 'flex';
  };

  getEl('btn-start-mp-close').onclick = () => {
    sfx.uiClick();
    const panel = getEl('start-mp-panel');
    if (panel) panel.style.display = 'none';
  };

  const startSens = getEl('start-setting-sens');
  if (startSens) {
    startSens.value = gameState.settings.sensitivity;
    setText(getEl('start-setting-sens-val'), `${gameState.settings.sensitivity.toFixed(2)}x`);
    startSens.oninput = (e) => {
      gameState.settings.sensitivity = parseFloat(e.target.value);
      setText(getEl('start-setting-sens-val'), `${gameState.settings.sensitivity.toFixed(2)}x`);
    };
  }

  const pauseSens = getEl('pause-setting-sens');
  if (pauseSens) {
    pauseSens.value = gameState.settings.sensitivity;
    setText(getEl('pause-setting-sens-val'), `${gameState.settings.sensitivity.toFixed(2)}x`);
    pauseSens.oninput = (e) => {
      gameState.settings.sensitivity = parseFloat(e.target.value);
      setText(getEl('pause-setting-sens-val'), `${gameState.settings.sensitivity.toFixed(2)}x`);
    };
  }

  const startSfxBtn = getEl('btn-start-setting-sfx');
  if (startSfxBtn) {
    startSfxBtn.onclick = () => {
      gameState.settings.sfx = !gameState.settings.sfx;
      sfx.enabled = gameState.settings.sfx;
      sfx.uiClick();
      syncSettingsButtons();
    };
  }

  const pauseSfxBtn = getEl('btn-pause-setting-sfx');
  if (pauseSfxBtn) {
    pauseSfxBtn.onclick = () => {
      gameState.settings.sfx = !gameState.settings.sfx;
      sfx.enabled = gameState.settings.sfx;
      sfx.uiClick();
      syncSettingsButtons();
    };
  }

  getEl('btn-start-import').onclick = () => {
    sfx.unlock();
    sfx.uiClick();
    getEl('save-file-input').click();
  };

  getEl('btn-pause-resume').onclick = () => {
    sfx.uiClick();
    const settingsPanel = getEl('pause-settings-panel');
    if (settingsPanel) settingsPanel.style.display = 'none';
    setScreen('playing');
  };

  getEl('btn-pause-settings').onclick = () => {
    sfx.uiClick();
    syncSettingsButtons();
    syncRenderDistanceControls();
    const panel = getEl('pause-settings-panel');
    if (panel) panel.style.display = 'flex';
  };

  getEl('btn-pause-settings-back').onclick = () => {
    sfx.uiClick();
    const panel = getEl('pause-settings-panel');
    if (panel) panel.style.display = 'none';
  };

  getEl('btn-pause-save').onclick = () => { sfx.uiClick(); exportSaveFile(); };

  getEl('btn-pause-import').onclick = () => {
    sfx.uiClick();
    getEl('save-file-input').click();
  };

  getEl('btn-pause-respawn').onclick = () => {
    sfx.uiClick();
    setScreen('playing');
    triggerCinematicRespawn();
  };

  getEl('btn-pause-exit').onclick = () => {
    sfx.uiClick();
    if (gameState.inCar) exitCurrentCar(true);
    hooks.mpShutdown();
    meteorDrop.active = false;
    meteorGroup.visible = false;
    meteorReticle.visible = false;
    setDisp(getEl('meteor-aim-banner'), 'none');
    setScreen('start');
  };

  getEl('btn-settings-close').onclick = () => { sfx.uiClick(); closeSettingsModal(); };

  getEl('setting-sens').oninput = (e) => {
    gameState.settings.sensitivity = parseFloat(e.target.value);
    setText(getEl('setting-sens-val'), `${gameState.settings.sensitivity.toFixed(2)}x`);
  };

  for (const id of ['setting-rd', 'start-setting-rd', 'pause-setting-rd']) {
    const el = getEl(id);
    if (!el) continue;
    el.oninput = (e) => {
      gameState.settings.renderDistance = clampRenderDistance(e.target.value);
      syncRenderDistanceControls();
    };
  }
  syncRenderDistanceControls();

  document.querySelectorAll('.gfx-choice').forEach((btn) => {
    btn.onclick = () => {
      sfx.uiClick();
      applyGraphicsTier(btn.dataset.gfx);
      syncSettingsButtons();
    };
  });

  getEl('btn-setting-sfx').onclick = () => {
    gameState.settings.sfx = !gameState.settings.sfx;
    sfx.enabled = gameState.settings.sfx;
    sfx.uiClick();
    syncSettingsButtons();
  };

  const mobileBtn = getEl('btn-setting-mobile');
  if (mobileBtn) {
    mobileBtn.onclick = () => {
      gameState.settings.mobileControls = !gameState.settings.mobileControls;
      sfx.uiClick();
      syncSettingsButtons();
      hooks.persistMobilePreference();
    };
  }

  getEl('btn-inv-close').onclick = () => { sfx.uiClick(); closeInventoryModal(); };

  getEl('btn-inv-use').onclick = () => {
    const slotIdx = Number.isInteger(gameState.inspectedLeftSlot) ? gameState.inspectedLeftSlot : gameState.activeLeftSlot;
    useLeftHandItem(slotIdx);
  };

  getEl('btn-inv-drop').onclick = () => {
    const slotIdx = Number.isInteger(gameState.inspectedLeftSlot) ? gameState.inspectedLeftSlot : gameState.activeLeftSlot;
    dropLeftSlot(slotIdx);
  };

  getEl('btn-map-close').onclick = () => { sfx.uiClick(); closeMapModal(); };

  getEl('minimap-box').onclick = () => openMapModal();

  getEl('save-file-input').onchange = (e) => {
    if (e.target.files && e.target.files[0]) {
      importSaveFromFile(e.target.files[0]);
      e.target.value = '';
    }
  };
}

Object.assign(hooks, { updateHUD, cycleRightWeapon, setScreen, openInventoryModal, closeInventoryModal, renderInventoryModal, closeSettingsModal, openMapModal, closeMapModal, triggerHitmarker, showWeaponWheel, hideWeaponWheel, triggerCinematicRespawn });
