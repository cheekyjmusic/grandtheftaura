import * as THREE from 'three';
import { AO, MAX_HOTDOG_AMMO, ahRz, aura, gameState, hooks, inputState, manholes, mapShapes, meteorDrop, npcs, player, pushFeed, riverX, roadC, sausageRefillZones, under } from './state.js';
import { applyGraphicsTier, canvas, meteorGroup, meteorReticle, renderer, scene, skyGroup } from './engine.js';
import { withoutDetailCull } from './perfCull.js';
import { sfx } from './audio.js';
import { LEFT_ITEMS, RIGHT_WEAPONS, dropLeftSlot, useLeftHandItem } from './items.js';
import { GEAR_CAPS_MPH, GEAR_LABELS, exitCurrentCar, vehicles } from './vehicles.js';
import { CLAN_DEFS, activeClanAlertText } from './npcs.js';
import { syncEquippedMeshes, triggerMeteorLanding } from './player.js';

export let hudClock = 0;
const _txt = new WeakMap(), _html = new WeakMap(), _cls = new WeakMap(), _disp = new WeakMap(), _attr = new WeakMap();
function setText(el, v) { if (el && _txt.get(el) !== v) { _txt.set(el, v); el.textContent = v; } }
function setHTML(el, v) { if (el && _html.get(el) !== v) { _html.set(el, v); el.innerHTML = v; } }
function setClass(el, v) { if (el && _cls.get(el) !== v) { _cls.set(el, v); el.className = v; } }
function setDisp(el, v) { if (el && _disp.get(el) !== v) { _disp.set(el, v); el.style.display = v; } }
function setAttr(el, k, v) { const m = _attr.get(el) || {}; if (m[k] !== v) { m[k] = v; _attr.set(el, m); el.setAttribute(k, v); } }
function setWidth(el, v) { if (el && el.__w !== v) { el.__w = v; el.style.width = v; } }

let satelliteMapCanvas = null;
let weaponWheelOpen = false;
let weaponWheelSelectedIndex = 0;
// Whole map incl. Los Aura, LAX and the Japan island (the old box ended at z = 340, so the
// whole southern half of the world was a black void on the minimap).
const MAP_WORLD = { minX: -720, maxX: 1560, minZ: -600, maxZ: 1060 };

export function captureSatelliteSnapshot() {
  if (satelliteMapCanvas || !renderer || !scene) return;
  // Snapshot state is restored in `finally`: this used to set scene.fog = null and only put it
  // back on the success path. Any failure (lost context, read-back error, mobile GPUs) left the
  // fog null for the rest of the session, which made worldSystems/atmosphere.js throw — and log a
  // stack trace — every single frame.
  const oldFog = scene.fog;
  const oldBg = scene.background;
  const hideList = [];
  let renderTarget = null;
  let canvasOut = null;
  try {
    const bounds = MAP_WORLD;
    const spanX = bounds.maxX - bounds.minX;
    const spanZ = bounds.maxZ - bounds.minZ;
    const w = 2048;
    const h = Math.max(512, Math.round(w * spanZ / spanX));
    canvasOut = document.createElement('canvas');
    canvasOut.width = w;
    canvasOut.height = h;
    const ctx = canvasOut.getContext('2d');

    scene.fog = null;
    for (const o of [meteorGroup, meteorReticle, skyGroup]) {
      if (o) { hideList.push({ obj: o, vis: o.visible }); o.visible = false; }
    }

    const halfW = spanX / 2;
    const halfH = spanZ / 2;
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerZ = (bounds.minZ + bounds.maxZ) / 2;

    const orthoCam = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 1, 1000);
    orthoCam.position.set(centerX, 450, centerZ);
    orthoCam.up.set(0, 0, -1);
    orthoCam.lookAt(centerX, 0, centerZ);
    orthoCam.updateProjectionMatrix();

    renderTarget = new THREE.WebGLRenderTarget(w, h);
    const currentTarget = renderer.getRenderTarget();
    withoutDetailCull(() => {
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
    if (renderTarget) renderTarget.dispose();
    scene.fog = oldFog;
    scene.background = oldBg;
    for (const item of hideList) item.obj.visible = item.vis;
  }
}

export function triggerHitmarker(isKill = false) {
  let hm = document.getElementById('crosshair-hitmarker');
  if (!hm) {
    const ch = document.getElementById('crosshair');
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
  const currentCash = gameState.cash;
  if (lastCashVal !== null && Math.floor(currentCash) !== Math.floor(lastCashVal)) {
    const diff = Math.floor(currentCash) - Math.floor(lastCashVal);
    spawnCashPopup(diff);
  }
  lastCashVal = currentCash;
}

function spawnCashPopup(diff) {
  const cashEl = document.getElementById('hud-cash');
  if (!cashEl) return;
  const parent = cashEl.parentElement;
  if (parent) {
    if (getComputedStyle(parent).position === 'static') {
      parent.style.position = 'relative';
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
  let banner = document.getElementById('district-banner');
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
  }
  const nameEl = document.getElementById('district-banner-name');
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
  const hb = document.getElementById('hotbar-container');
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
    hotbarEls.push({ root: div, num: div.querySelector('[data-num]'), count: div.querySelector('[data-count]'), icon: div.querySelector('[data-icon]'), name: div.querySelector('[data-name]') });
  }
}

function updateHotbar() {
  if (!hotbarEls) buildHotbar();
  for (let i = 0; i < 5; i++) {
    const slot = gameState.leftHotbar[i];
    const item = slot ? LEFT_ITEMS[slot.id] : null;
    const active = i === gameState.activeLeftSlot;
    const el = hotbarEls[i];
    el.root.classList.toggle('active', active);
    setClass(el.num, active ? 'text-sky-300' : 'text-slate-400');
    setText(el.count, slot && slot.count > 1 ? 'x' + slot.count : '');
    setHTML(el.icon, item ? item.svg : '<span class="text-[10px]">-</span>');
    const color = item ? item.color : '#475569';
    if (el.icon.__c !== color) { el.icon.__c = color; el.icon.style.color = color; }
    setText(el.name, item ? item.name.split(' ')[0] : 'EMPTY');
  }
}

export function updateHUD(force) {
  const hn = performance.now();
  if (!force && hn - hudClock < 50) return;
  hudClock = hn;

  checkCashDelta();
  checkZoneChange();

  setText(document.getElementById('hud-cash'), Math.floor(gameState.cash).toLocaleString());
  setText(document.getElementById('hud-zone'), gameState.zoneName);
  setText(document.getElementById('hud-pov'), gameState.inCar
    ? (gameState.thirdPerson ? 'AERIAL 3RD' : 'DRIVER CAB')
    : (gameState.thirdPerson ? '3RD PERSON' : '1ST PERSON'));

  const clanBadge = document.getElementById('clan-alert-badge');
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
  const hpBar = document.getElementById('hud-hp-bar');
  const stamBar = document.getElementById('hud-stam-bar');
  if (hpBar) {
    setWidth(hpBar, `${hpPct.toFixed(1)}%`);
    const col = hpPct > 50 ? '#10b981' : hpPct > 25 ? '#f59e0b' : '#ef4444';
    if (hpBar.__col !== col) { hpBar.__col = col; hpBar.style.backgroundColor = col; }
  }
  if (stamBar) {
    setWidth(stamBar, `${stPct.toFixed(1)}%`);
  }
  setText(document.getElementById('hud-hp-val'), String(Math.ceil(gameState.hp)));
  setText(document.getElementById('hud-stam-val'), `${Math.round(stPct)}%`);

  const rw = RIGHT_WEAPONS[gameState.activeRightWeapon] || RIGHT_WEAPONS.fists;
  setHTML(document.getElementById('hud-rhand-icon'), rw.svg);
  setText(document.getElementById('hud-rhand-name'), rw.name);

  const lSlot = gameState.leftHotbar[gameState.activeLeftSlot];
  const lItem = lSlot ? LEFT_ITEMS[lSlot.id] : null;
  setHTML(document.getElementById('hud-lhand-icon'), lItem ? lItem.svg : '<span class="text-[10px] text-slate-500">&mdash;</span>');
  setText(document.getElementById('hud-lhand-name'), lItem ? `${lItem.name}${lSlot.count > 1 ? ' x' + lSlot.count : ''}` : 'EMPTY');

  const ammoCard = document.getElementById('ammo-hud-card');
  if (gameState.activeRightWeapon === 'hotdog_shooter' && !gameState.inCar) {
    setDisp(ammoCard, 'flex');
    const countEl = document.getElementById('hud-ammo-count');
    const hintEl = document.getElementById('hud-ammo-hint');
    const barEl = document.getElementById('hud-sausage-bar');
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

  setDisp(document.getElementById('vehicle-hud'), gameState.inCar ? 'flex' : 'none');
  setDisp(document.getElementById('onfoot-hotbar'), gameState.inCar ? 'none' : 'block');
  const isScoped = gameState.isAiming && gameState.activeRightWeapon === 'hotdog_shooter' && !gameState.inCar;
  setDisp(document.getElementById('sniper-scope'), isScoped ? 'flex' : 'none');
  setDisp(document.getElementById('crosshair'), isScoped ? 'none' : 'flex');

  if (gameState.inCar) {
    const v = vehicles[gameState.activeCarIndex];
    if (v) {
      setText(document.getElementById('veh-name'), v.name);
      const gLabel = GEAR_LABELS[v.gearIndex];
      const gearCap = GEAR_CAPS_MPH[v.gearIndex];
      setText(document.getElementById('veh-gear'), gLabel);
      setText(document.getElementById('veh-gear-cap'), v.gearIndex === 1 ? 'NEUTRAL' : `MAX ${gearCap}`);
      const mph = Math.round(Math.abs(v.speed) * 2.237);
      setText(document.getElementById('veh-mph-text'), String(mph));
      setText(document.getElementById('veh-rpm-text'), String(Math.round(v.rpm)));
      const rpmDeg = -125 + Math.min(1, v.rpm / 8000) * 250;
      const mphDeg = -125 + Math.min(1, mph / 200) * 250;
      setAttr(document.getElementById('veh-rpm-needle'), 'transform', `rotate(${rpmDeg.toFixed(1)} 60 60)`);
      setAttr(document.getElementById('veh-mph-needle'), 'transform', `rotate(${mphDeg.toFixed(1)} 60 60)`);
      const normRpm = v.rpm / 8000;
      const torqueEff = v.gearIndex === 1 ? 0 : Math.max(0.28, 1 - Math.pow((normRpm - 0.62) / 0.65, 2));
      setWidth(document.getElementById('veh-torque-bar'), `${Math.round(torqueEff * 100)}%`);
      const shiftLight = document.getElementById('veh-shift-light');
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
  }
  updateHotbar();
}

function getWeaponWheelBadge(w, owned) {
  if (!owned) return 'LOCKED';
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

function updateWheelCenterReadout(w, owned) {
  const nameEl = document.getElementById('wheel-center-name');
  const dmgEl = document.getElementById('wheel-center-dmg');
  if (nameEl) nameEl.textContent = w.name;
  if (dmgEl) {
    dmgEl.textContent = !owned
      ? 'NOT IN ARSENAL'
      : w.id === 'hotdog_shooter'
        ? `AMMO ${gameState.hotdogAmmo}/${MAX_HOTDOG_AMMO}`
        : w.id === 'ak47'
          ? `7.62MM • ${gameState.ak47Ammo ?? 30}/${gameState.ak47Reserve ?? 270}`
          : `DMG ${w.damage} • ${w.cleave ? 'CLEAVE' : 'MELEE'}`;
  }

  let statsEl = document.getElementById('wheel-center-stats');
  if (!statsEl && dmgEl && dmgEl.parentElement) {
    statsEl = document.createElement('div');
    statsEl.id = 'wheel-center-stats';
    statsEl.style.cssText = 'width:96px;margin-top:6px;display:flex;flex-direction:column;gap:4px;';
    dmgEl.parentElement.appendChild(statsEl);
  }
  if (statsEl) {
    const dmgPct = Math.min(100, Math.round((w.damage / 75) * 100));
    const ratePct = Math.min(100, Math.round((0.1 / Math.max(0.095, w.cooldown)) * 100));
    statsEl.innerHTML = `
      <div style="display:flex;align-items:center;gap:4px;font:700 8px 'Chakra Petch',sans-serif;color:#94a3b8;letter-spacing:.08em">
        <span style="width:24px;text-align:left">DMG</span>
        <div style="flex:1;height:3px;background:rgba(255,255,255,.14);overflow:hidden">
          <div style="height:100%;width:${dmgPct}%;background:linear-gradient(90deg,#f59e0b,#fbbf24)"></div>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:4px;font:700 8px 'Chakra Petch',sans-serif;color:#94a3b8;letter-spacing:.08em">
        <span style="width:24px;text-align:left">SPD</span>
        <div style="flex:1;height:3px;background:rgba(255,255,255,.14);overflow:hidden">
          <div style="height:100%;width:${ratePct}%;background:linear-gradient(90deg,#22d3ee,#38bdf8)"></div>
        </div>
      </div>
    `;
  }
}

function getWeaponWheelBadge(w, owned) {
  if (!owned) return 'LOCKED';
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

function updateWeaponWheelStats(w, owned) {
  const statsEl = document.getElementById('weapon-wheel-stats');
  if (!statsEl) return;
  
  if (!owned) {
    statsEl.innerHTML = `
      <div class="text-center text-slate-500 py-8">
        <div class="font-display text-lg uppercase text-rose-400 mb-2">NOT IN ARSENAL</div>
        <div class="text-sm">Find or unlock this weapon to equip it</div>
      </div>
    `;
    return;
  }

  const dmgPct = Math.min(100, Math.round((w.damage / 75) * 100));
  const ratePct = Math.min(100, Math.round((0.1 / Math.max(0.095, w.cooldown)) * 100));
  const rangePct = Math.min(100, Math.round((w.range || 50) / 100 * 100));
  
  let ammoInfo = '';
  if (w.id === 'hotdog_shooter') {
    ammoInfo = `<div class="flex items-center gap-2 text-sm text-amber-300 mb-2">
      <span class="font-tactical">AMMO:</span>
      <span class="font-display">${gameState.hotdogAmmo}/${MAX_HOTDOG_AMMO}</span>
      <div class="w-32 h-1.5 bg-slate-800 rounded overflow-hidden">
        <div class="h-full bg-gradient-to-r from-rose-500 via-amber-400 to-yellow-300" style="width: ${(gameState.hotdogAmmo/MAX_HOTDOG_AMMO)*100}%"></div>
      </div>
    </div>`;
  } else if (w.id === 'ak47') {
    const mag = Number.isFinite(gameState.ak47Ammo) ? gameState.ak47Ammo : 30;
    const res = Number.isFinite(gameState.ak47Reserve) ? gameState.ak47Reserve : 270;
    ammoInfo = `<div class="flex items-center gap-2 text-sm text-sky-300 mb-2">
      <span class="font-tactical">7.62MM:</span>
      <span class="font-display">${mag}/${res}</span>
    </div>`;
  }

  statsEl.innerHTML = `
    <div class="font-tactical text-xs uppercase text-amber-400 mb-3">${w.name} STATS</div>
    ${ammoInfo}
    <div class="grid grid-cols-3 gap-4 text-center">
      <div>
        <div class="text-[10px] font-tactical uppercase text-slate-400">DAMAGE</div>
        <div class="font-display text-lg text-white">${w.damage}</div>
        <div class="h-1.5 bg-slate-800 mt-1 overflow-hidden">
          <div class="h-full bg-emerald-400" style="width: ${dmgPct}%"></div>
        </div>
      </div>
      <div>
        <div class="text-[10px] font-tactical uppercase text-slate-400">FIRE RATE</div>
        <div class="font-display text-lg text-white">${(1000/w.cooldown).toFixed(0)} RPM</div>
        <div class="h-1.5 bg-slate-800 mt-1 overflow-hidden">
          <div class="h-full bg-cyan-400" style="width: ${ratePct}%"></div>
        </div>
      </div>
      <div>
        <div class="text-[10px] font-tactical uppercase text-slate-400">RANGE</div>
        <div class="font-display text-lg text-white">${w.range || 50}M</div>
        <div class="h-1.5 bg-slate-800 mt-1 overflow-hidden">
          <div class="h-full bg-amber-400" style="width: ${rangePct}%"></div>
        </div>
      </div>
    </div>
    <div class="mt-3 text-xs text-slate-300">${w.desc}</div>
    ${w.cleave ? '<div class="mt-2 text-xs font-tactical text-emerald-400">CLEAVE: Hits multiple targets</div>' : ''}
    ${w.pellets ? `<div class="mt-2 text-xs font-tactical text-rose-400">SHOTGUN: ${w.pellets} pellets per shot</div>` : ''}
  `;
}

export function showWeaponWheel() {
  const wheel = document.getElementById('radial-menu');
  const list = document.getElementById('weapon-wheel-list');
  const panel = document.getElementById('weapon-wheel-panel');
  const backdrop = document.getElementById('weapon-wheel-backdrop');
  const closeBtn = document.getElementById('weapon-wheel-close');
  if (!wheel || !list || !panel) return;

  weaponWheelOpen = true;
  const allWeapons = Object.values(RIGHT_WEAPONS);
  const ownedWeapons = allWeapons.filter(w => gameState.rightWeapons.includes(w.id));
  const activeIndex = allWeapons.findIndex(w => w.id === gameState.activeRightWeapon);
  weaponWheelSelectedIndex = Math.max(0, activeIndex);

  // Build list
  list.innerHTML = '';
  allWeapons.forEach((w, idx) => {
    const owned = gameState.rightWeapons.includes(w.id);
    const isActive = w.id === gameState.activeRightWeapon;
    const isSelected = idx === weaponWheelSelectedIndex;

    const item = document.createElement('button');
    item.type = 'button';
    item.className = `weapon-wheel-item w-full flex items-center gap-4 p-3 rounded-0 transition-all duration-100 ${
      isSelected
        ? 'bg-amber-500/20 border-l-4 border-l-amber-400'
        : owned
          ? 'bg-white/5 hover:bg-white/10 cursor-pointer'
          : 'bg-white/3 opacity-50 cursor-not-allowed'
    }`;
    item.style.borderLeft = isSelected ? '4px solid #f59e0b' : '4px solid transparent';
    
    const badge = getWeaponWheelBadge(w, owned);
    item.innerHTML = `
      <div class="w-10 h-10 flex items-center justify-center flex-shrink-0 ${isActive ? 'text-amber-400' : owned ? 'text-white' : 'text-slate-500'}">${w.svg}</div>
      <div class="flex-1 min-w-0">
        <div class="font-display text-sm uppercase text-white truncate">${w.name}</div>
        <div class="text-[10px] font-tactical uppercase text-slate-400">${w.desc}</div>
      </div>
      <div class="text-right flex-shrink-0">
        <span class="text-xs font-tactical font-bold uppercase px-2 py-0.5 rounded ${
          isActive
            ? 'bg-emerald-500/30 text-emerald-300 border border-emerald-500/50'
            : owned
              ? 'bg-slate-800 text-cyan-300 border border-white/10'
              : 'bg-slate-900 text-slate-500'
        }">${badge}</span>
        ${isActive ? '<div class="text-[9px] font-tactical text-emerald-400 mt-1">EQUIPPED</div>' : ''}
      </div>
    `;

    item.onmouseenter = () => {
      weaponWheelSelectedIndex = idx;
      updateWeaponWheelSelection();
      updateWeaponWheelStats(w, owned);
    };
    item.onclick = () => {
      if (!owned) return;
      gameState.activeRightWeapon = w.id;
      if (w.id !== 'hotdog_shooter') gameState.isAiming = false;
      sfx.uiClick();
      syncEquippedMeshes();
      updateHUD();
      showWeaponWheel();
    };
    list.appendChild(item);
  });

  // Initial stats
  const activeW = allWeapons[weaponWheelSelectedIndex] || RIGHT_WEAPONS.fists;
  const activeOwned = gameState.rightWeapons.includes(activeW.id);
  updateWeaponWheelStats(activeW, activeOwned);
  updateWeaponWheelCenter(activeW, activeOwned);

  // Show with animation
  wheel.style.display = 'flex';
  wheel.style.pointerEvents = 'auto';
  requestAnimationFrame(() => {
    backdrop.style.opacity = '1';
    panel.style.opacity = '1';
    panel.style.transform = 'scale(1)';
  });

  // Scroll selected into view
  requestAnimationFrame(() => {
    const selectedEl = list.querySelector('.weapon-wheel-item[style*="border-l-4"]') || list.children[weaponWheelSelectedIndex];
    if (selectedEl) {
      selectedEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });

  // Close button
  closeBtn.onclick = () => hideWeaponWheel();

  // Keyboard navigation
  document.addEventListener('keydown', onWeaponWheelKeydown);
  gameState.wheelTimer = 1.65;
}

function updateWeaponWheelSelection() {
  const list = document.getElementById('weapon-wheel-list');
  if (!list) return;
  const items = list.querySelectorAll('.weapon-wheel-item');
  items.forEach((item, idx) => {
    const isSelected = idx === weaponWheelSelectedIndex;
    item.style.borderLeft = isSelected ? '4px solid #f59e0b' : '4px solid transparent';
    item.classList.toggle('bg-amber-500/20', isSelected);
    item.classList.toggle('border-l-4', isSelected);
    item.classList.toggle('border-l-amber-400', isSelected);
    if (isSelected) {
      item.classList.remove('bg-white/5', 'hover:bg-white/10');
    } else {
      const w = Object.values(RIGHT_WEAPONS)[idx];
      const owned = gameState.rightWeapons.includes(w.id);
      if (owned) {
        item.classList.add('bg-white/5', 'hover:bg-white/10');
      }
    }
  });
  
  // Update center name
  const w = Object.values(RIGHT_WEAPONS)[weaponWheelSelectedIndex];
  const owned = gameState.rightWeapons.includes(w.id);
  updateWeaponWheelCenter(w, owned);
  updateWeaponWheelStats(w, owned);
  
  // Scroll into view
  const selectedEl = items[weaponWheelSelectedIndex];
  if (selectedEl) {
    selectedEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function updateWeaponWheelCenter(w, owned) {
  const nameEl = document.getElementById('wheel-center-name');
  if (nameEl) nameEl.textContent = w.name;
}

function onWeaponWheelKeydown(e) {
  if (!weaponWheelOpen) return;
  const allWeapons = Object.values(RIGHT_WEAPONS);
  const count = allWeapons.length;
  
  if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
    e.preventDefault();
    weaponWheelSelectedIndex = (weaponWheelSelectedIndex + 1) % count;
    updateWeaponWheelSelection();
    sfx.uiClick();
  } else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
    e.preventDefault();
    weaponWheelSelectedIndex = (weaponWheelSelectedIndex - 1 + count) % count;
    updateWeaponWheelSelection();
    sfx.uiClick();
  } else if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    const w = allWeapons[weaponWheelSelectedIndex];
    if (gameState.rightWeapons.includes(w.id)) {
      gameState.activeRightWeapon = w.id;
      if (w.id !== 'hotdog_shooter') gameState.isAiming = false;
      sfx.uiClick();
      syncEquippedMeshes();
      updateHUD();
      showWeaponWheel();
    }
  } else if (e.key === 'Escape' || e.key === 'q' || e.key === 'Q') {
    e.preventDefault();
    hideWeaponWheel();
  }
}

export function hideWeaponWheel() {
  if (!weaponWheelOpen) return;
  weaponWheelOpen = false;
  
  const wheel = document.getElementById('radial-menu');
  const panel = document.getElementById('weapon-wheel-panel');
  const backdrop = document.getElementById('weapon-wheel-backdrop');
  
  if (panel) {
    panel.style.opacity = '0';
    panel.style.transform = 'scale(0.95)';
  }
  if (backdrop) {
    backdrop.style.opacity = '0';
  }
  
  setTimeout(() => {
    if (wheel) wheel.style.display = 'none';
    wheel.style.pointerEvents = 'none';
  }, 200);
  
  document.removeEventListener('keydown', onWeaponWheelKeydown);
}

export function cycleRightWeapon(dir = 1) {
  if (gameState.inCar || meteorDrop.active) return;
  const list = gameState.rightWeapons;
  const idx = list.indexOf(gameState.activeRightWeapon);
  const nextIdx = (idx + dir + list.length) % list.length;
  gameState.activeRightWeapon = list[nextIdx];
  if (gameState.activeRightWeapon !== 'hotdog_shooter') {
    gameState.isAiming = false;
  }
  sfx.uiClick();
  syncEquippedMeshes();
  updateHUD();
  showWeaponWheel();
}

export function renderMapCanvasBase(canvasEl, centerOnPlayer) {
  if (!satelliteMapCanvas && renderer && scene) {
    captureSatelliteSnapshot();
  }

  const ctx = canvasEl.getContext('2d');
  const W = canvasEl.width;
  const H = canvasEl.height;
  ctx.clearRect(0, 0, W, H);

  const scale = centerOnPlayer ? 0.65 : 0.38;

  if (centerOnPlayer) {
    const cx = W / 2;
    const cy = H / 2;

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
      mapShapes.forEach((s) => {
        ctx.fillStyle = s.color;
        ctx.fillRect((s.x - s.w / 2) * scale, (s.z - s.d / 2) * scale, s.w * scale, s.d * scale);
      });
    }

    vehicles.forEach((v) => {
      ctx.fillStyle = v.isSupercar ? '#f59e0b' : '#f43f5e';
      ctx.fillRect(v.x * scale - 3.5, v.z * scale - 3.5, 7, 7);
    });

    sausageRefillZones.forEach((rz) => {
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(rz.x * scale, rz.z * scale, 3.2, 0, Math.PI * 2);
      ctx.fill();
    });

    npcs.forEach((npc) => {
      if (npc.aggro === 'clan' && !npc.asleep) {
        const clan = CLAN_DEFS[npc.clanId];
        ctx.fillStyle = clan ? clan.hex : '#ef4444';
        ctx.beginPath();
        ctx.arc(npc.x * scale, npc.z * scale, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    });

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
    ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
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

    const northEl = document.getElementById('minimap-north');
    if (northEl) northEl.style.display = 'none';

  } else {
    const cx = W / 2;
    const cy = H / 2;
    const refX = -29;
    const refZ = -190;
    const toCanvasX = (wx) => cx + (wx - refX) * scale;
    const toCanvasY = (wz) => cy + (wz - refZ) * scale;

    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, W, H);

    if (satelliteMapCanvas) {
      const mapW = (MAP_WORLD.maxX - MAP_WORLD.minX) * scale;
      const mapH = (MAP_WORLD.maxZ - MAP_WORLD.minZ) * scale;
      ctx.drawImage(satelliteMapCanvas, toCanvasX(MAP_WORLD.minX), toCanvasY(MAP_WORLD.minZ), mapW, mapH);
    } else {
      mapShapes.forEach((s) => {
        ctx.fillStyle = s.color;
        ctx.fillRect(toCanvasX(s.x - s.w / 2), toCanvasY(s.z - s.d / 2), s.w * scale, s.d * scale);
      });
    }

    vehicles.forEach((v) => {
      ctx.fillStyle = v.isSupercar ? '#f59e0b' : '#f43f5e';
      ctx.fillRect(toCanvasX(v.x) - 3.5, toCanvasY(v.z) - 3.5, 7, 7);
    });

    sausageRefillZones.forEach((rz) => {
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(toCanvasX(rz.x), toCanvasY(rz.z), 3.2, 0, Math.PI * 2);
      ctx.fill();
    });

    npcs.forEach((npc) => {
      if (npc.aggro === 'clan' && !npc.asleep) {
        const clan = CLAN_DEFS[npc.clanId];
        ctx.fillStyle = clan ? clan.hex : '#ef4444';
        ctx.beginPath();
        ctx.arc(toCanvasX(npc.x), toCanvasY(npc.z), 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    const px = toCanvasX(player.x);
    const py = toCanvasY(player.z);
    ctx.beginPath();
    ctx.arc(px, py, 5.5, 0, Math.PI * 2);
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
  hooks.setAircraftScreen(nextScreen);
  hooks.syncMobileControls(true);
  document.getElementById('start-menu').style.display = nextScreen === 'start' ? 'flex' : 'none';
  document.getElementById('hud').style.display = nextScreen === 'playing' ? 'block' : 'none';
  document.getElementById('pause-menu').style.display = nextScreen === 'paused' ? 'flex' : 'none';

  if (nextScreen !== 'playing') {
    inputState.isPrimaryFireHeld = false;
    gameState.isAiming = false;
    closeSubModals();
    sfx.updateEngine(false, 0, false);
    if (document.pointerLockElement === canvas) {
      document.exitPointerLock();
    }
  } else {
    updateHUD();
  }
}

export function closeSubModals() {
  gameState.inventoryOpen = false;
  gameState.mapOpen = false;
  gameState.settingsOpen = false;
  document.getElementById('inventory-menu').style.display = 'none';
  document.getElementById('map-modal').style.display = 'none';
  document.getElementById('settings-menu').style.display = 'none';
}

export function openInventoryModal() {
  if (gameState.screen !== 'playing' || gameState.inCar || meteorDrop.active) return;
  closeSubModals();
  gameState.inventoryOpen = true;
  gameState.inspectedLeftSlot = gameState.activeLeftSlot;
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  renderInventoryModal();
  document.getElementById('inventory-menu').style.display = 'flex';
  hooks.syncMobileControls(true);
}

export function closeInventoryModal() {
  gameState.inventoryOpen = false;
  document.getElementById('inventory-menu').style.display = 'none';
  hooks.syncMobileControls(true);
}

export function renderInventoryModal() {
  const grid = document.getElementById('inv-left-grid');
  grid.innerHTML = '';
  for (let i = 0; i < 5; i++) {
    const slot = gameState.leftHotbar[i];
    const item = slot ? LEFT_ITEMS[slot.id] : null;
    const selected = i === gameState.inspectedLeftSlot;
    const equipped = i === gameState.activeLeftSlot;
    const btn = document.createElement('button');
    btn.className = `p-3 border-2 text-center flex flex-col items-center justify-between h-24 cursor-pointer transition-all duration-100 ${
      selected ? 'border-sky-400 bg-sky-950/60 shadow-lg shadow-sky-500/10' : 
      equipped ? 'border-emerald-400/50 bg-emerald-500/10' : 
      'border-white/15 bg-slate-900/80 hover:border-white/30 hover:bg-white/5'
    }`;
    btn.innerHTML = `
      <div class="w-full flex justify-between text-[9px] font-tactical">
        <span class="text-slate-400">${i + 1}</span>
        <span class="text-sky-300 font-bold">${equipped ? 'EQUIPPED' : ''}</span>
      </div>
      <div class="flex-1 flex items-center justify-center" style="color:${item ? item.color : '#475569'}">${item ? item.svg : '<span class="text-slate-500 text-xl">—</span>'}</div>
      <div class="w-full flex items-center justify-between text-[9px] font-tactical uppercase">
        <span class="text-slate-200 truncate pr-1">${item ? item.name : 'EMPTY'}</span>
        ${slot && slot.count > 1 ? `<span class="text-amber-300 font-display">x${slot.count}</span>` : ''}
      </div>
    `;
    btn.onclick = () => {
      gameState.inspectedLeftSlot = i;
      gameState.activeLeftSlot = i;
      sfx.uiClick();
      syncEquippedMeshes();
      updateHUD();
      renderInventoryModal();
    };
    grid.appendChild(btn);
  }

  const inspSlot = gameState.leftHotbar[gameState.inspectedLeftSlot];
  const inspItem = inspSlot ? LEFT_ITEMS[inspSlot.id] : null;
  const inspBox = document.getElementById('inv-left-inspector');
  if (inspItem) {
    const effectColor = inspItem.id === 'medkit' ? 'text-emerald-400' : 
                        inspItem.id === 'energy_drink' ? 'text-sky-400' :
                        inspItem.id === 'burger' ? 'text-amber-400' : 'text-rose-400';
    inspBox.innerHTML = `
      <div class="flex items-start justify-between gap-4">
        <div class="flex-1 min-w-0">
          <div class="font-display text-lg uppercase text-white flex items-center gap-2">
            ${inspItem.name}
            <span class="text-xs text-slate-400 font-normal">(x${inspSlot.count})</span>
          </div>
          <div class="text-xs font-tactical font-bold ${effectColor} mt-1">${inspItem.stat}</div>
        </div>
        <div class="w-12 h-12 flex items-center justify-center flex-shrink-0" style="color:${inspItem.color}">${inspItem.svg}</div>
      </div>
      <p class="text-xs text-slate-300 mt-2 leading-relaxed">${inspItem.desc}</p>
      <div class="mt-3 pt-3 border-t border-white/10 flex items-center gap-2">
        <span class="text-[9px] font-tactical uppercase text-slate-400">EFFECT:</span>
        <span class="text-xs text-white">${getItemEffectText(inspItem)}</span>
      </div>
      ${inspItem.id === 'cash_bundle' ? `
        <div class="mt-3 pt-3 border-t border-white/10 text-xs text-amber-300">
          Instantly adds $${inspItem.value || 500} to your wallet.
        </div>
      ` : ''}
    `;
  } else {
    inspBox.innerHTML = `
      <div class="flex flex-col items-center justify-center h-full text-center">
        <div class="w-16 h-16 flex items-center justify-center bg-white/5 rounded-lg mb-3">
          <span class="text-2xl">🎒</span>
        </div>
        <div class="font-display text-base uppercase text-slate-500">EMPTY UTILITY SLOT</div>
        <p class="text-xs text-slate-400 mt-1 max-w-xs">Smash crates or explore walk-in buildings to collect Medkits, Energy Drinks, Burgers, and Cash Bundles.</p>
      </div>
    `;
  }

  const rList = document.getElementById('inv-right-list');
  rList.innerHTML = '';
  gameState.rightWeapons.forEach((wId) => {
    const w = RIGHT_WEAPONS[wId];
    if (!w) return;
    const isEq = wId === gameState.activeRightWeapon;
    const row = document.createElement('button');
    row.className = `p-4 border-2 flex items-center gap-4 cursor-pointer transition-all duration-100 w-full text-left ${
      isEq ? 'border-amber-400 bg-amber-500/15 shadow-lg shadow-amber-500/10' : 'border-white/10 bg-slate-900/75 hover:border-white/30 hover:bg-white/5'
    }`;
    
    let statContent = '';
    if (w.id === 'hotdog_shooter') {
      const pct = Math.round((gameState.hotdogAmmo / MAX_HOTDOG_AMMO) * 100);
      statContent = `
        <div class="flex items-center gap-2 w-40">
          <span class="text-xs font-tactical text-amber-300">AMMO</span>
          <div class="flex-1 h-1.5 bg-slate-800 rounded overflow-hidden">
            <div class="h-full bg-gradient-to-r from-rose-500 via-amber-400 to-yellow-300" style="width: ${pct}%"></div>
          </div>
          <span class="text-xs font-display text-white w-14 text-right">${gameState.hotdogAmmo}/${MAX_HOTDOG_AMMO}</span>
        </div>
      `;
    } else if (w.id === 'ak47') {
      const mag = Number.isFinite(gameState.ak47Ammo) ? gameState.ak47Ammo : 30;
      const res = Number.isFinite(gameState.ak47Reserve) ? gameState.ak47Reserve : 270;
      statContent = `
        <div class="text-right">
          <div class="text-xs font-tactical text-sky-300">7.62MM</div>
          <div class="font-display text-lg text-white">${mag}/${res}</div>
        </div>
      `;
    } else {
      statContent = `
        <div class="text-right">
          <div class="text-xs font-tactical text-slate-400">DAMAGE</div>
          <div class="font-display text-xl text-white">${w.damage}</div>
        </div>
      `;
    }

    row.innerHTML = `
      <div class="w-12 h-12 flex items-center justify-center flex-shrink-0 ${isEq ? 'bg-amber-500/20' : 'bg-white/5'}">${w.svg}</div>
      <div class="flex-1 min-w-0">
        <div class="font-display text-sm uppercase text-white">${w.name}</div>
        <div class="text-[11px] text-slate-400">${w.desc}</div>
        <div class="flex items-center gap-2 mt-1">
          ${w.cleave ? '<span class="text-[9px] font-tactical text-emerald-400 px-1.5 py-0.5 bg-emerald-500/10 border border-emerald-500/20">CLEAVE</span>' : ''}
          ${w.pellets ? `<span class="text-[9px] font-tactical text-rose-400 px-1.5 py-0.5 bg-rose-500/10 border border-rose-500/20">${w.pellets}x PELLETS</span>` : ''}
          ${w.id === 'hotdog_shooter' ? '<span class="text-[9px] font-tactical text-amber-400 px-1.5 py-0.5 bg-amber-500/10 border border-amber-500/20">RAPID FIRE</span>' : ''}
        </div>
      </div>
      <div class="flex-shrink-0">
        ${statContent}
        <div class="text-[10px] font-tactical uppercase mt-1 ${isEq ? 'text-emerald-400' : 'text-slate-400'}">${isEq ? 'EQUIPPED' : 'CLICK TO EQUIP'}</div>
      </div>
    `;
    row.onclick = () => {
      gameState.activeRightWeapon = wId;
      if (wId !== 'hotdog_shooter') gameState.isAiming = false;
      sfx.uiClick();
      syncEquippedMeshes();
      updateHUD();
      renderInventoryModal();
    };
    rList.appendChild(row);
  });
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

export function openSettingsModal() {
  gameState.settingsOpen = true;
  hooks.syncMobileControls(true);
  const sensSlider = document.getElementById('setting-sens');
  sensSlider.value = gameState.settings.sensitivity;
  document.getElementById('setting-sens-val').textContent = `${gameState.settings.sensitivity.toFixed(2)}x`;
  syncSettingsButtons();
  document.getElementById('settings-menu').style.display = 'flex';
}

export function closeSettingsModal() {
  gameState.settingsOpen = false;
  document.getElementById('settings-menu').style.display = 'none';
  hooks.syncMobileControls(true);
}

export function syncSettingsButtons() {
  const tier = gameState.settings.graphics;
  document.querySelectorAll('.gfx-choice').forEach((btn) => {
    const isMatch = btn.dataset.gfx === tier;
    btn.className = isMatch
      ? 'gfx-choice menu-btn-primary py-2.5 px-3 text-center font-display text-sm uppercase cursor-pointer'
      : 'gfx-choice menu-btn py-2.5 px-3 text-center font-display text-sm uppercase text-slate-200 cursor-pointer';
  });
  const descMap = {
    low: ['LOW • HIGH FPS', 'Flat low-poly shading without procedural textures or dynamic shadows for maximum frame rate.'],
    medium: ['MEDIUM • PBR TEXTURES', 'Procedural PBR textures with metallic clearcoat vehicles, real glass windows, proximity LODs, and 1024x1024 shadows.'],
    high: ['HIGH • ULTRA PBR & SKY', 'Full procedural bump maps, 2048x2048 soft shadows, architectural trim, and atmospheric sky dome.']
  };
  document.getElementById('setting-gfx-desc').textContent = descMap[tier][0];
  document.getElementById('setting-gfx-detail').textContent = descMap[tier][1];

  const sfxBtn = document.getElementById('btn-setting-sfx');
  sfxBtn.textContent = gameState.settings.sfx ? 'ENABLED' : 'MUTED';
  sfxBtn.className = gameState.settings.sfx
    ? 'menu-btn px-4 py-2 font-display text-xs uppercase text-emerald-400 border-emerald-500/40 cursor-pointer'
    : 'menu-btn px-4 py-2 font-display text-xs uppercase text-rose-400 border-rose-500/40 cursor-pointer';

  const mobileBtn = document.getElementById('btn-setting-mobile');
  if (mobileBtn) {
    mobileBtn.textContent = gameState.settings.mobileControls ? 'ENABLED' : 'DISABLED';
    mobileBtn.className = gameState.settings.mobileControls
      ? 'menu-btn px-4 py-2 font-display text-xs uppercase text-emerald-400 border-emerald-500/40 cursor-pointer'
      : 'menu-btn px-4 py-2 font-display text-xs uppercase text-rose-400 border-rose-500/40 cursor-pointer';
  }
}

export function openMapModal() {
  if (gameState.screen !== 'playing' || meteorDrop.active) return;
  closeSubModals();
  hooks.syncMobileControls(true);
  gameState.mapOpen = true;
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  renderMapCanvas(document.getElementById('fullmap-canvas'), false);
  document.getElementById('map-modal').style.display = 'flex';
}

export function closeMapModal() {
  gameState.mapOpen = false;
  document.getElementById('map-modal').style.display = 'none';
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
      document.getElementById('meteor-aim-banner').style.display = 'none';

      player.x = Number(data.player.x) || -11.5;
      player.y = Math.max(0.18, Number(data.player.y) || 0.18);
      player.z = Number(data.player.z) || 18.5;
      player.yaw = Number(data.player.yaw) || 0;
      player.pitch = Number(data.player.pitch) || 0;
      player.vy = 0;
      player.grounded = true;
      player.peakAirY = player.y;

      const st = data.state;
      gameState.hp = Math.min(gameState.maxHp, Math.max(10, Number(st.hp) || gameState.maxHp));
      gameState.stamina = Math.min(100, Math.max(0, Number(st.stamina) || 100));
      gameState.cash = Math.max(0, Number(st.cash) || 0);
      gameState.hotdogAmmo = st.hotdogAmmo !== undefined ? Math.max(0, Math.min(MAX_HOTDOG_AMMO, Number(st.hotdogAmmo))) : MAX_HOTDOG_AMMO;
      gameState.rightWeapons = Array.isArray(st.rightWeapons) && st.rightWeapons.length ? st.rightWeapons : ['fists', 'bat'];
      gameState.activeRightWeapon = RIGHT_WEAPONS[st.activeRightWeapon] ? st.activeRightWeapon : 'fists';
      gameState.leftHotbar = Array.isArray(st.leftHotbar) && st.leftHotbar.length === 5 ? st.leftHotbar : gameState.leftHotbar;
      gameState.activeLeftSlot = Math.min(4, Math.max(0, Number(st.activeLeftSlot) || 0));
      gameState.thirdPerson = Boolean(st.thirdPerson);

      if (st.settings) {
        gameState.settings.sensitivity = Number(st.settings.sensitivity) || 1.0;
        gameState.settings.graphics = ['low', 'medium', 'high'].includes(st.settings.graphics) ? st.settings.graphics : 'medium';
        gameState.settings.sfx = st.settings.sfx !== false;
        sfx.enabled = gameState.settings.sfx;
        applyGraphicsTier(gameState.settings.graphics);
      }

      syncEquippedMeshes();
      setScreen('playing');
      pushFeed('SAVE FILE LOADED SUCCESSFULLY', 'border-l-sky-400');
    } catch (err) {
      const banner = document.getElementById('error-banner');
      banner.textContent = `Save Import Error: ${err.message}`;
      banner.style.display = 'block';
      setTimeout(() => { banner.style.display = 'none'; }, 3500);
    }
  };
  reader.readAsText(file);
}

export function buildAuraUI() {
  const st = document.createElement('style');
  st.textContent = `
    .glass-panel{background:rgba(10,11,15,.92)!important;border:1px solid rgba(255,255,255,.16)!important;border-top:1px solid rgba(245,158,11,.55)!important;border-radius:0!important;box-shadow:0 10px 26px rgba(0,0,0,.72),-1px 0 0 rgba(34,211,238,.18),1px 0 0 rgba(232,121,249,.18)!important}
    #minimap-box,#minimap-box canvas{border-radius:0!important}
    #minimap-box{border:1px solid rgba(255,255,255,.22)!important;border-top:2px solid rgba(245,158,11,.75)!important;box-shadow:0 10px 26px rgba(0,0,0,.75)!important;overflow:hidden!important}
    @keyframes gtaWheelPop {
      0% { opacity: 0; transform: translate(-50%, -50%) scale(0.52); }
      70% { opacity: 1; transform: translate(-50%, -50%) scale(1.03); }
      100% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
    }
    #radial-menu {
      position: fixed !important;
      top: 50% !important;
      left: 50% !important;
      right: auto !important;
      bottom: auto !important;
      margin: 0 !important;
      transform: translate(-50%, -50%) scale(1);
      transform-origin: center center !important;
      z-index: 40 !important;
      pointer-events: auto !important;
    }
    #radial-menu.gta-wheel-open {
      animation: gtaWheelPop 0.2s cubic-bezier(0.16, 1, 0.3, 1) forwards;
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

  const hud = document.getElementById('hud');
  const s = document.createElement('div'); s.id = 'ao-stars'; hud.appendChild(s);
  const c = document.createElement('div'); c.id = 'ao-compass'; hud.appendChild(c);
  const v = document.createElement('div'); v.id = 'ao-vig'; document.body.appendChild(v);
  const tip = document.createElement('div'); tip.id = 'ao-tip'; tip.style.cssText = 'position:fixed;bottom:150px;left:50%;transform:translateX(-50%);padding:6px 14px;border-radius:0;background:rgba(8,11,17,.88);border:1px solid #f59e0b;font:700 13px "Chakra Petch",sans-serif;letter-spacing:.1em;display:none;z-index:25'; hud.appendChild(tip);
}

export function renderMapCanvas(cv, center) {
  renderMapCanvasBase(cv, center);
  const ctx = cv.getContext('2d');
  const sc = center ? 0.65 : 0.38;
  const rx = center ? player.x : -29;
  const rz = center ? player.z : -190;
  const X = (w) => cv.width / 2 + (w - rx) * sc;
  const Y = (w) => cv.height / 2 + (w - rz) * sc;

  if (!center) {
    ctx.fillStyle = 'rgba(120,130,120,.55)'; ctx.fillRect(X(-138), Y(-170) - 420 * sc, 508 * sc, 420 * sc);
    ctx.fillStyle = 'rgba(139,125,86,.6)'; ctx.fillRect(X(-560), Y(-172), 364 * sc, 344 * sc);
    ctx.fillStyle = 'rgba(79,138,63,.85)'; ctx.beginPath(); ctx.arc(X(-480), Y(-45), 70 * sc, 0, 6.3); ctx.fill();
    ctx.strokeStyle = '#e9c33a'; ctx.lineWidth = 2; ctx.beginPath(); for (let q = 0; q <= 274; q += 6) { const x = -196 - q; q ? ctx.lineTo(X(x), Y(ahRz(x))) : ctx.moveTo(X(x), Y(ahRz(x))); } ctx.stroke();
    ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2; ctx.beginPath(); for (let z = -176; z > -584; z -= 8) { z === -176 ? ctx.moveTo(X(riverX(z)), Y(z)) : ctx.lineTo(X(riverX(z)), Y(z)); } ctx.stroke();
    if (aura.hospitalSpawn) { const hx = aura.hospitalSpawn.x + 14, hz = aura.hospitalSpawn.z + 7.4; ctx.fillStyle = '#fff'; ctx.fillRect(X(hx) - 5, Y(hz) - 5, 10, 10); ctx.fillStyle = '#dc2626'; ctx.fillRect(X(hx) - 4, Y(hz) - 1, 8, 2); ctx.fillRect(X(hx) - 1, Y(hz) - 4, 2, 8); }
    ctx.fillStyle = '#fff'; ctx.font = 'bold 10px sans-serif'; ctx.fillText('AURA HILLS', X(-470), Y(-150)); ctx.fillText('MOUNTAINS', X(60), Y(-400));
    ctx.strokeStyle = '#e9c33a'; ctx.lineWidth = 2; ctx.beginPath(); for (let z = -170; z > -584; z -= 8) { const px = X(roadC(z)), py = Y(z); z === -170 ? ctx.moveTo(px, py) : ctx.lineTo(px, py); } ctx.stroke();

    const f = (x, z, col, r) => { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(X(x), Y(z), r, 0, 6.3); ctx.fill(); };
    if (!under()) {
      AO.cops.forEach((c) => f(c.x, c.z, '#3b82f6', 3));
      AO.cars.forEach((c) => f(c.x, c.z, Math.sin(performance.now() / 120) > 0 ? '#ef4444' : '#3b82f6', 4.5));
      manholes.forEach((m) => f(m[0], m[1], '#34d399', 2));
    }
  }

  hooks.drawMapOverlay(ctx, cv, center);
  hooks.drawAircraftMapOverlay(cv, center);
  hooks.mpDrawMap(ctx, X, Y);
}

export function initUI() {
  buildAuraUI();

  document.getElementById('btn-start-play').onclick = () => {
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

  document.getElementById('btn-start-settings').onclick = () => {
    sfx.unlock();
    sfx.uiClick();
    openSettingsModal();
  };

  document.getElementById('btn-start-import').onclick = () => {
    sfx.unlock();
    sfx.uiClick();
    document.getElementById('save-file-input').click();
  };

  document.getElementById('btn-pause-resume').onclick = () => { sfx.uiClick(); setScreen('playing'); };

  document.getElementById('btn-pause-settings').onclick = () => { sfx.uiClick(); openSettingsModal(); };

  document.getElementById('btn-pause-save').onclick = () => { sfx.uiClick(); exportSaveFile(); };

  document.getElementById('btn-pause-import').onclick = () => {
    sfx.uiClick();
    document.getElementById('save-file-input').click();
  };

  document.getElementById('btn-pause-exit').onclick = () => {
    sfx.uiClick();
    if (gameState.inCar) exitCurrentCar(true);
    hooks.mpShutdown();
    meteorDrop.active = false;
    meteorGroup.visible = false;
    meteorReticle.visible = false;
    document.getElementById('meteor-aim-banner').style.display = 'none';
    setScreen('start');
  };

  document.getElementById('btn-settings-close').onclick = () => { sfx.uiClick(); closeSettingsModal(); };

  document.getElementById('setting-sens').oninput = (e) => {
    gameState.settings.sensitivity = parseFloat(e.target.value);
    document.getElementById('setting-sens-val').textContent = `${gameState.settings.sensitivity.toFixed(2)}x`;
  };

  document.querySelectorAll('.gfx-choice').forEach((btn) => {
    btn.onclick = () => {
      sfx.uiClick();
      applyGraphicsTier(btn.dataset.gfx);
      syncSettingsButtons();
    };
  });

  document.getElementById('btn-setting-sfx').onclick = () => {
    gameState.settings.sfx = !gameState.settings.sfx;
    sfx.enabled = gameState.settings.sfx;
    sfx.uiClick();
    syncSettingsButtons();
  };

  document.getElementById('btn-setting-mobile').onclick = () => {
    gameState.settings.mobileControls = !gameState.settings.mobileControls;
    sfx.uiClick();
    syncSettingsButtons();
    hooks.persistMobilePreference();
  };

  document.getElementById('btn-inv-close').onclick = () => { sfx.uiClick(); closeInventoryModal(); };

  document.getElementById('btn-inv-use').onclick = () => useLeftHandItem(gameState.inspectedLeftSlot);

  document.getElementById('btn-inv-drop').onclick = () => dropLeftSlot(gameState.inspectedLeftSlot);

  document.getElementById('btn-map-close').onclick = () => { sfx.uiClick(); closeMapModal(); };

  document.getElementById('minimap-box').onclick = () => openMapModal();

  document.getElementById('save-file-input').onchange = (e) => {
    if (e.target.files && e.target.files[0]) {
      importSaveFromFile(e.target.files[0]);
      e.target.value = '';
    }
  };
}

Object.assign(hooks, { updateHUD, cycleRightWeapon, setScreen, openInventoryModal, closeInventoryModal, renderInventoryModal, closeSettingsModal, openMapModal, closeMapModal, triggerHitmarker, showWeaponWheel, hideWeaponWheel });
