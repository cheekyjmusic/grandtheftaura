import { tigers } from './verdant.js';
import { storeLayout, fridgeLayout } from './storeLayout.js';
import { itemModel, displayItemModel } from './itemModels.js';
import { createBurstPool } from './particles.js';
import { propMesh } from './propModels.js';
import { chargeEffects, updateCharges, shakeGround } from './blastEffects.js';
import { breachWalls } from './breach.js';
import { hitWindow, blastWindows } from './glass.js';
import * as THREE from 'three';
import {
  addWorldBox, climb, flashEdge, gameState, hazardBarrels, hooks, inputState, lampPosts,
  meteorDrop, npcs, player, projectileWieners, pushFeed, smashableCrates,
  sewerFloor, terrainH, uprightFootprint, worldBoxes, worldPickups
} from './state.js';
import { camera, makeMat, scene, worldRoot } from './engine.js';
import { isIndexedBox, querySolidBoxes, removeSolidBox } from './worldkit.js';
import { clearBulletMarks, markPropHit, markWorldHit, pruneWorldMarks } from './vehicleImpacts.js';
import { sfx } from './audio.js';
import { detonatePlacedProps } from './propPlacement.js';

export const RIGHT_WEAPONS = {
  rpg: {
    id: 'rpg', name: 'RPG', isRanged: true, cooldown: 1.3, reach: 240, damage: 0,
    desc: 'Fire an explosive rocket with [LMB]. Toggle zoom with [RMB].',
    svg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="m2 18 3 4 2-3 9-9 3-1 3-7-7 3-1 3-9 9zM9 18l3 3 2-2-3-3z"/></svg>'
  },
  dynamite: {
    id: 'dynamite', name: 'Dynamite', isRanged: false,
    desc: 'Place with [LMB]. Press [U] with the detonator equipped.',
    svg: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="7" y="3" width="10" height="18" rx="2"/><path d="M7 7h10M7 17h10" stroke="#252525" stroke-width="2"/></svg>'
  },
  fists: {
    id: 'fists',
    name: 'Fists',
    damage: 18,
    cooldown: 0.28,
    reach: 2.05,
    isRanged: false,
    desc: 'Alternating left/right hook punches.',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M7 4h3v6H7V4zm4-1h3v7h-3V3zm4 1h3v6h-3V4zM5 11h14v5a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4v-5z"/></svg>`
  },
  bat: {
    id: 'bat',
    name: 'Wooden Bat',
    damage: 45,
    cooldown: 0.46,
    reach: 2.55,
    isRanged: false,
    desc: 'Seasoned ash slugger. Shatters crates and topples lampposts.',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M18.7 3.3a2.4 2.4 0 0 1 3.4 3.4L10.5 18.3l-2.8-2.8L18.7 3.3zM6.3 16.9l2.8 2.8-3.2 2.2-1.8-1.8 2.2-3.2z"/></svg>`
  },
  crowbar: {
    id: 'crowbar',
    name: 'Steel Crowbar',
    damage: 60,
    cooldown: 0.52,
    reach: 2.45,
    isRanged: false,
    desc: 'Forged hex-steel prybar with heavy overhead impact.',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M18 4c-2-1.5-5-1-6.5 1L6 16l-2 4m14-16l2 2"/></svg>`
  },
  pipe: {
    id: 'pipe',
    name: 'Tactical Pipe',
    damage: 52,
    cooldown: 0.48,
    reach: 2.45,
    isRanged: false,
    desc: 'Galvanized iron pipe with threaded joint collar.',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M16 3h5v4h-2v12h2v2h-7v-2h2V7h-2V3h2z" transform="rotate(35 12 12)"/></svg>`
  },
  machete: {
    id: 'machete',
    name: 'Machete',
    damage: 72,
    cooldown: 0.42,
    reach: 2.75,
    isRanged: false,
    desc: '18" high-carbon cane blade. Sweeping diagonal strike with recoil on impact.',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M20.7 2.3c.6.6.6 1.6 0 2.2L10.2 15.1l-2.3-2.3L18.5 2.3c.6-.6 1.6-.6 2.2 0zM7.2 13.6l3.2 3.2-1.3 1.3-1.1-.4-1.7 1.7-2-2 1.7-1.7-.4-1.1 1.6-1z"/></svg>`
  },
  ak47: {
    id: 'ak47',
    name: 'AK-47',
    damage: 34,
    cooldown: 0.1,
    reach: 150.0,
    isRanged: true,
    desc: '7.62×39 assault rifle. 600 RPM full-auto, 30-round curved magazine. Click [RMB] to toggle aim, [R] to reload. Recoil climbs — fire in bursts.',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M2 8h19v2.3h-2.5l-.6 1.6h-2.2l-.6-1.6h-3.2l-.5 3.5c-.1.9-.9 1.6-1.8 1.6H8.1l.5-3.3H6.3L4.8 15H2.5l1.2-3.1H2V8zm3.4 4.1-.5 1.6h1.6l.3-1.6H5.4zM16 5.6h4.4v1.7H16V5.6z"/></svg>`
  },
  switchback: {
    id:'switchback',name:'Switchback',isRanged:false,reach:2.12,damage:24,cooldown:.30,
    desc:'Tap twice with a short delay for a return strike.',
    svg:'<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M2 19L17 4l3 3L5 22zM16 2l2-2 6 6-2 2zM8 10l6 6-2 2-6-6z"/></svg>'
  },
  relay: {
    id:'relay',name:'Relay',isRanged:true,reach:38,damage:16,cooldown:.84,magazineSize:4,reserveSize:16,
    desc:'Tap to wind up a traveling pulse. Interrupt an incoming attack. Four cells per pack, R to reload.',
    svg:'<svg viewBox="0 0 24 24" class="w-4 h-4" stroke="currentColor" stroke-width="2" fill="none"><circle cx="16" cy="10" r="6"/><circle cx="16" cy="10" r="2"/><path d="M10 7H2v6h3l-1 8h4l2-8"/></svg>'
  },
  pistol: {
    id: 'pistol', name: 'Service Pistol', damage: 26, cooldown: 0.28, reach: 90, isRanged: true,
    magazineSize: 12, reserveSize: 72,
    desc: 'Compact semi-automatic sidearm.',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M2 8h18v5h-7l-2 7H7l1-7H2z"/></svg>`
  },
  smg: {
    id: 'smg', name: 'Compact SMG', damage: 17, cooldown: 0.075, reach: 100, isRanged: true,
    magazineSize: 30, reserveSize: 180,
    desc: 'Lightweight automatic submachine gun.',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M2 8h20v4h-5l-1 2h-4l-1 5H8l1-5H5l-1 3H2z"/></svg>`
  },
  shotgun: {
    id: 'shotgun', name: 'Pump Shotgun', damage: 62, cooldown: 0.72, reach: 42, isRanged: true,
    magazineSize: 6, reserveSize: 36,
    desc: 'Hard-hitting close-range pump shotgun.',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M1 8h22v2H1zm2 3h12v2H3zm6 2h3v7H9z"/></svg>`
  },
  hotdog_shooter: {
    id: 'hotdog_shooter',
    name: 'Hotdog Shooter',
    damage: 55,
    cooldown: 0.095,
    reach: 85.0,
    isRanged: true,
    desc: 'Rapid-fire pneumatic launcher firing high-velocity wieners. Click [RMB] to toggle zoom. Refill sausages at Aura Hotdogs or Plaza Cart.',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M4 13c0-3 3-6 8-6h4c3 0 5 2 5 4.5S19 16 16 16H9c-3 0-5-1.5-5-3zm3-1.5c1.5 1 3.5-1 5 0s3.5-1 5 0" stroke="#ef4444" stroke-width="1.6"/></svg>`
  }
};

export const LEFT_ITEMS = {
  detonator: {
    id: 'detonator', name: 'Detonator', stat: 'DETONATE [U]', color: '#e5ab42',
    desc: 'Trigger placed dynamite from a safe distance.',
    svg: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="7" width="14" height="15" rx="2"/><path d="M8 2v6" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="14" r="4" fill="#c74436"/></svg>'
  },
  surfboard: {
    id: 'surfboard', name: 'High Tide Surfboard', stat: 'SURF [U]', color: '#22d3ee',
    desc: 'Ready on shore or mount in the water with [U]. Press [U] again to stow.',
    svg: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 21C2 13 12 2 22 2c0 10-11 20-19 19ZM6 18 19 5 5 16Z"/></svg>'
  },
  medkit: {
    id: 'medkit',
    name: 'Medkit',
    stat: '+40 HEALTH',
    desc: 'Trauma field kit. Press [U] to restore 40 HP.',
    color: '#ef4444',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M9 3h6v3h4a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4V3zm2 2v1h2V5h-2zm0 5v3H8v2h3v3h2v-3h3v-2h-3v-3h-2z"/></svg>`
  },
  soda: {
    id: 'soda',
    name: 'Energy Drink',
    stat: '+65 STAM & SPEED',
    desc: 'Electrolyte boost. Press [U] to refill stamina and boost sprint speed.',
    color: '#38bdf8',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M8 3h8l1 2v14l-1 2H8l-1-2V5l1-2zm1 5v6h6V8H9z"/></svg>`
  },
  burger: {
    id: 'burger',
    name: 'Street Burger',
    stat: '+20 HP & +20 STAM',
    desc: 'Double patty burger. Press [U] to restore health and stamina.',
    color: '#f59e0b',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M4 10a8 6 0 0 1 16 0H4zm-1 2h18v2H3v-2zm1 4h16v1a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-1z"/></svg>`
  },
  apple: {
    id: 'apple',
    name: 'Fresh Apple',
    stat: '+12 HP & +8 STAM',
    desc: 'Crisp produce from the grocery. Press [U] to eat it.',
    color: '#ef4444',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M12 7c-2.2-2.1-6-1.6-7.5.8-2.8 4.6 1.1 12.2 4.7 12.2 1.2 0 1.7-.7 2.8-.7s1.6.7 2.8.7c3.6 0 7.5-7.6 4.7-12.2C18 5.4 14.2 4.9 12 7zm.4-1.1c.2-2 1.5-3.1 3.8-3.6-.4 2.1-1.6 3.3-3.8 3.6z"/></svg>`
  },
  cereal: {
    id: 'cereal',
    name: 'Cereal Box',
    stat: '+24 HP & +14 STAM',
    desc: 'A box of crunchy breakfast cereal. Press [U] to eat it.',
    color: '#facc15',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M5 3h14v18H5zM8 6h8v2H8zm1 5 3-2 3 2-1 4H9z"/></svg>`
  },
  flashlight: {
    id: 'flashlight',
    name: 'Flashlight',
    stat: 'TOGGLE BEAM [U]',
    desc: 'Tactical LED torch. Press [U] to toggle a 3D spotlight beam.',
    color: '#facc15',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M14 3l7 7-3 3-2-2-8 8H4v-4l8-8-2-2 4-2z"/></svg>`
  },
  gas_can: {
    id: 'gas_can',
    name: 'Gas Can',
    stat: 'REFILL VEHICLE [U]',
    desc: 'Portable fuel can. Fill it at a gas station pump, then press [U] to top up your vehicle.',
    color: '#f97316',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M6 2h9l3 3v2h2v4h-2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm1 3v5h7V6l-2-2H8v1H7zm-1 8v6h10v-6H6z"/></svg>`
  },
  bear_meat: {
    id: 'bear_meat',
    name: 'Bear Meat',
    stat: '+35 HP & +15 STAM',
    desc: 'Rich, dark meat from a bear. Press [U] to consume.',
    color: '#8b4513',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-1-13h2v6h-2zm0 8h2v2h-2z"/></svg>`
  },
  bear_hide: {
    id: 'bear_hide',
    name: 'Bear Hide',
    stat: 'CRAFTING MATERIAL',
    desc: 'Thick fur hide from a bear. Used for crafting armor and bags.',
    color: '#5d4037',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-1 16H6V6h12v13z"/></svg>`
  },
  deer_meat: {
    id: 'deer_meat',
    name: 'Venison',
    stat: '+25 HP & +10 STAM',
    desc: 'Lean, tender deer meat. Press [U] to consume.',
    color: '#a0522d',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-1-13h2v6h-2zm0 8h2v2h-2z"/></svg>`
  },
  deer_hide: {
    id: 'deer_hide',
    name: 'Deer Hide',
    stat: 'CRAFTING MATERIAL',
    desc: 'Soft hide from a deer. Used for crafting clothing and bags.',
    color: '#8d6e63',
    svg: `<svg viewBox="0 0 24 24" class="w-4 h-4" fill="currentColor"><path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-1 16H6V6h12v13z"/></svg>`
  }
};

export const crateMat = makeMat(0xc2853e, { texType: 'wood', repeatX: 1, repeatY: 1, bumpScale: 0.02 });
export const barrelMat = makeMat(0xb91c1c, { texType: 'corrugated', repeatX: 3, repeatY: 1, metalness: 0.80, roughness: 0.32 });
crateMat.userData.shared = true;
barrelMat.userData.shared = true;

const bursts = createBurstPool(worldRoot);
export const spawnParticles = bursts.spawn;
export const updateBurstEffects = dt => { bursts.update(dt); updateCharges(dt); };

export function freeGeo(o) {
  if (!o) return;
  const seenGeo = new Set(), seenMat = new Set();
  o.traverse((c) => {
    if (c.geometry && !c.geometry.userData.shared && !seenGeo.has(c.geometry)) {
      seenGeo.add(c.geometry);
      c.geometry.dispose();
    }
    const mats = Array.isArray(c.material) ? c.material : (c.material ? [c.material] : []);
    for (const m of mats) {
      if (m && !m.userData.shared && !seenMat.has(m)) { seenMat.add(m); m.dispose(); }
    }
  });
}

const _geoCache = new Map();
function sharedGeo(key, make) {
  let g = _geoCache.get(key);
  if (!g) { g = make(); g.userData.shared = true; _geoCache.set(key, g); }
  return g;
}
const _matCache = new Map();
function weaponMat(key, hex, opts) {
  let m = _matCache.get(key);
  if (!m) { m = makeMat(hex, opts); m.userData.shared = true; _matCache.set(key, m); }
  return m;
}
function basicMat(key, hex, opts) {
  let m = _matCache.get(key);
  if (!m) {
    m = new THREE.MeshBasicMaterial(Object.assign({ color: hex }, opts || {}));
    m.userData.shared = true;
    _matCache.set(key, m);
  }
  return m;
}
const boxGeo = (w, h, d) => sharedGeo(`b${w}|${h}|${d}`, () => new THREE.BoxGeometry(w, h, d));
const cylGeo = (rt, rb, h, s) => sharedGeo(`c${rt}|${rb}|${h}|${s}`, () => new THREE.CylinderGeometry(rt, rb, h, s));
function part(group, geo, mat, x, y, z, rx = 0, ry = 0, rz = 0, cast = true) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (rx || ry || rz) m.rotation.set(rx, ry, rz);
  m.castShadow = cast;
  group.add(m);
  return m;
}

function macheteBladeGeo() {
  return sharedGeo('macheteBlade', () => {
    const s = new THREE.Shape();
    s.moveTo(0.000, 0.000);
    s.lineTo(0.000, 0.795);
    s.lineTo(0.030, 0.868);     
    s.lineTo(0.074, 0.742);
    s.lineTo(0.099, 0.520);       
    s.lineTo(0.089, 0.205);
    s.lineTo(0.070, 0.020);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, {
      depth: 0.014, bevelEnabled: true, bevelThickness: 0.0035,
      bevelSize: 0.0035, bevelSegments: 1, curveSegments: 2
    });
    g.translate(0, 0, -0.007);
    g.rotateY(Math.PI / 2);           
    g.computeVertexNormals();
    return g;
  });
}
function macheteEdgeGeo() {
  return sharedGeo('macheteEdge', () => {
    const s = new THREE.Shape();
    s.moveTo(0.030, 0.868);
    s.lineTo(0.074, 0.742);
    s.lineTo(0.099, 0.520);
    s.lineTo(0.089, 0.205);
    s.lineTo(0.070, 0.020);
    s.lineTo(0.060, 0.024);
    s.lineTo(0.079, 0.208);
    s.lineTo(0.089, 0.518);
    s.lineTo(0.065, 0.736);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.016, bevelEnabled: false, curveSegments: 2 });
    g.translate(0, 0, -0.008);
    g.rotateY(Math.PI / 2);
    g.computeVertexNormals();
    return g;
  });
}
export function buildMacheteModel() {
  const g = new THREE.Group();
  const steel = weaponMat('mchSteel', 0x9fb0bd, { texType: 'brushedsteel', metalness: 0.94, roughness: 0.30, flatShading: false });
  const hone = weaponMat('mchHone', 0xeef4f8, { texType: 'brushedsteel', metalness: 0.98, roughness: 0.10, flatShading: false });
  const dark = weaponMat('mchDark', 0x3f4a55, { metalness: 0.80, roughness: 0.44 });
  const grip = weaponMat('mchGrip', 0x1c1917, { texType: 'fabric', repeatX: 2, repeatY: 4, roughness: 0.94 });
  const guard = weaponMat('mchGuard', 0x64748b, { metalness: 0.88, roughness: 0.32 });
  const brass = weaponMat('mchBrass', 0xd4a017, { metalness: 0.92, roughness: 0.26 });

  part(g, macheteBladeGeo(), steel, 0, 0, 0);
  part(g, macheteEdgeGeo(), hone, 0, 0, 0, 0, 0, 0, false);
  part(g, boxGeo(0.017, 0.60, 0.012), dark, 0, 0.40, -0.012, 0, 0, 0, false);
  part(g, boxGeo(0.016, 0.030, 0.020), brass, 0, 0.10, -0.038, 0, 0, 0, false);
  part(g, boxGeo(0.056, 0.026, 0.112), guard, 0, -0.008, -0.036);
  part(g, boxGeo(0.048, 0.020, 0.090), dark, 0, -0.028, -0.034, 0, 0, 0, false);
  part(g, boxGeo(0.044, 0.108, 0.078), grip, 0, -0.090, -0.032);
  part(g, boxGeo(0.049, 0.070, 0.082), grip, 0, -0.150, -0.030);
  part(g, boxGeo(0.044, 0.060, 0.074), grip, 0, -0.203, -0.028);
  for (const ry of [-0.062, -0.122, -0.182]) {
    part(g, cylGeo(0.008, 0.008, 0.052, 8), brass, 0, ry, -0.032, 0, 0, Math.PI / 2, false);
  }
  part(g, boxGeo(0.050, 0.026, 0.086), guard, 0, -0.238, -0.028);
  const eye = new THREE.Mesh(sharedGeo('mchEye', () => new THREE.TorusGeometry(0.014, 0.004, 6, 12)), guard);
  eye.position.set(0, -0.256, -0.028);
  eye.rotation.y = Math.PI / 2;
  g.add(eye);
  return g;
}

export function buildAK47Model() {
  const g = new THREE.Group();
  const steel = weaponMat('akSteel', 0x2b3138, { texType: 'brushedsteel', repeatX: 3, repeatY: 3, metalness: 0.90, roughness: 0.38, flatShading: false });
  const blued = weaponMat('akBlued', 0x14181d, { metalness: 0.86, roughness: 0.34 });
  const wood = weaponMat('akWood', 0x8a4b1e, { texType: 'wood', repeatX: 2, repeatY: 3, roughness: 0.52, clearcoat: 0.35, flatShading: false });
  const woodDark = weaponMat('akWoodDark', 0x5e3212, { texType: 'wood', repeatX: 2, repeatY: 2, roughness: 0.62 });
  const mag = weaponMat('akMag', 0x3a4048, { texType: 'corrugated', repeatX: 2, repeatY: 3, metalness: 0.72, roughness: 0.48 });
  const bright = weaponMat('akBright', 0xcbd5e1, { texType: 'brushedsteel', metalness: 0.95, roughness: 0.18, flatShading: false });

  part(g, boxGeo(0.076, 0.086, 0.300), steel, 0, 0.020, -0.020);
  part(g, boxGeo(0.070, 0.034, 0.262), blued, 0, 0.076, -0.024);
  part(g, boxGeo(0.074, 0.010, 0.262), bright, 0, 0.094, -0.024, 0, 0, 0, false);
  part(g, boxGeo(0.050, 0.024, 0.036), blued, 0, 0.100, 0.052);
  part(g, boxGeo(0.040, 0.010, 0.020), bright, 0, 0.114, 0.052, 0, 0, 0, false);
  part(g, boxGeo(0.030, 0.018, 0.048), bright, 0.050, 0.076, 0.014, 0, 0, 0, false);
  part(g, boxGeo(0.012, 0.052, 0.014), bright, 0.043, 0.034, 0.056, 0, 0, -0.30, false);
  part(g, boxGeo(0.062, 0.040, 0.086), blued, 0, -0.038, -0.056);

  for (let i = 0; i < 4; i++) {
    const t = i / 3;
    part(g, boxGeo(0.054, 0.072, 0.080 - t * 0.006), mag,
      0, -0.092 - i * 0.062, -0.058 - i * 0.030, -0.20 * i, 0, 0);
  }
  part(g, boxGeo(0.056, 0.014, 0.072), blued, 0, -0.316, -0.150, -0.60, 0, 0, false);
  for (let i = 0; i < 3; i++) {
    part(g, boxGeo(0.058, 0.008, 0.010), bright, 0, -0.116 - i * 0.062, -0.096 - i * 0.030, -0.20 * i, 0, 0, false);
  }

  part(g, boxGeo(0.050, 0.130, 0.056), woodDark, 0, -0.078, 0.058, 0.30, 0, 0);
  part(g, boxGeo(0.054, 0.018, 0.060), blued, 0, -0.140, 0.078, 0.30, 0, 0, false);
  part(g, boxGeo(0.040, 0.010, 0.070), blued, 0, -0.048, -0.004, 0, 0, 0, false);
  part(g, boxGeo(0.012, 0.036, 0.012), bright, 0, -0.030, 0.004, 0.25, 0, 0, false);
  part(g, boxGeo(0.040, 0.010, 0.014), blued, 0, -0.062, -0.030, 0, 0, 0, false);

  part(g, boxGeo(0.064, 0.056, 0.200), wood, 0, 0.018, -0.286);
  part(g, boxGeo(0.056, 0.040, 0.180), wood, 0, 0.076, -0.286);
  for (const gz of [-0.246, -0.300]) {
    part(g, boxGeo(0.068, 0.010, 0.014), woodDark, 0, 0.018, gz, 0, 0, 0, false);
  }
  part(g, boxGeo(0.070, 0.020, 0.024), blued, 0, 0.048, -0.196, 0, 0, 0, false);
  part(g, boxGeo(0.070, 0.020, 0.024), blued, 0, 0.048, -0.384, 0, 0, 0, false);

  part(g, cylGeo(0.017, 0.017, 0.430, 12), blued, 0, 0.046, -0.410, Math.PI / 2, 0, 0);
  part(g, cylGeo(0.013, 0.013, 0.210, 10), steel, 0, 0.086, -0.312, Math.PI / 2, 0, 0, false);
  part(g, boxGeo(0.046, 0.052, 0.050), steel, 0, 0.066, -0.398);
  part(g, cylGeo(0.008, 0.008, 0.300, 6), bright, 0, 0.014, -0.400, Math.PI / 2, 0, 0, false);

  part(g, boxGeo(0.038, 0.052, 0.032), blued, 0, 0.084, -0.556);
  part(g, cylGeo(0.006, 0.006, 0.030, 6), bright, 0, 0.110, -0.556, 0, 0, 0, false);
  part(g, cylGeo(0.024, 0.022, 0.062, 12), steel, 0, 0.046, -0.628, Math.PI / 2, 0, 0);
  part(g, cylGeo(0.019, 0.019, 0.010, 12), blued, 0, 0.046, -0.660, Math.PI / 2, 0, 0, false);

  part(g, boxGeo(0.050, 0.056, 0.070), steel, 0, 0.014, 0.152);
  part(g, boxGeo(0.056, 0.092, 0.230), wood, 0, -0.004, 0.290, -0.055, 0, 0);
  part(g, boxGeo(0.060, 0.108, 0.022), blued, 0, -0.018, 0.404, -0.055, 0, 0);
  part(g, boxGeo(0.050, 0.016, 0.060), woodDark, 0, 0.040, 0.250, -0.055, 0, 0, false);
  const sling = sharedGeo('akSling', () => new THREE.TorusGeometry(0.014, 0.0035, 6, 12));
  const s1 = new THREE.Mesh(sling, bright); s1.position.set(-0.032, 0.024, -0.196); s1.rotation.y = Math.PI / 2; g.add(s1);
  const s2 = new THREE.Mesh(sling, bright); s2.position.set(-0.030, -0.020, 0.230); s2.rotation.y = Math.PI / 2; g.add(s2);

  return g;
}

function buildFirearmModel(id) {
  const g = new THREE.Group();
  const steel = weaponMat(`${id}Steel`, 0x64748b, { metalness: 0.84, roughness: 0.34 });
  const dark = weaponMat(`${id}Dark`, 0x1e293b, { metalness: 0.55, roughness: 0.58 });
  const grip = weaponMat(`${id}Grip`, 0x292524, { roughness: 0.88 });
  const brass = weaponMat(`${id}Accent`, 0x9a6a32, { metalness: 0.7, roughness: 0.42 });
  if (id === 'pistol') {
    part(g, boxGeo(0.13, 0.13, 0.34), steel, 0, 0.04, -0.07);
    part(g, cylGeo(0.025, 0.025, 0.30, 8), dark, 0, 0.08, -0.37, Math.PI / 2);
    part(g, boxGeo(0.10, 0.20, 0.12), grip, 0, -0.11, 0.02, -0.18);
    part(g, boxGeo(0.08, 0.06, 0.12), dark, 0, -0.06, -0.18);
    part(g, boxGeo(0.035, 0.08, 0.025), brass, 0.055, 0.12, -0.06);
  } else if (id === 'smg') {
    part(g, boxGeo(0.16, 0.14, 0.42), dark, 0, 0.04, -0.02);
    part(g, cylGeo(0.026, 0.026, 0.42, 8), steel, 0, 0.07, -0.42, Math.PI / 2);
    part(g, boxGeo(0.09, 0.22, 0.12), grip, 0, -0.13, 0.08, -0.16);
    part(g, boxGeo(0.11, 0.22, 0.13), steel, 0, -0.16, -0.10);
    part(g, boxGeo(0.24, 0.04, 0.16), dark, 0, 0.13, 0.17);
    part(g, boxGeo(0.10, 0.035, 0.20), brass, 0, -0.10, -0.05);
  } else if (id === 'shotgun') {
    part(g, boxGeo(0.15, 0.14, 0.34), dark, 0, 0.04, 0.03);
    part(g, cylGeo(0.034, 0.034, 0.82, 10), steel, 0, 0.08, -0.47, Math.PI / 2);
    part(g, cylGeo(0.048, 0.048, 0.56, 10), brass, 0, -0.01, -0.39, Math.PI / 2);
    part(g, boxGeo(0.12, 0.13, 0.43), grip, 0, 0.03, 0.42);
    part(g, boxGeo(0.10, 0.25, 0.13), grip, 0, -0.13, 0.02, -0.16);
  }
  return g;
}

export function buildPickupMesh(type, id) {
  const g = new THREE.Group();
  let color = 0xf59e0b;
  let mesh = id === 'detonator' ? buildLeftItemMesh(id) : displayItemModel(id, type === 'right' ? 1.05 : 0.48);
  if (mesh) {
    if (type === 'right') {
      color = { bat: 0xd97706, crowbar: 0xef4444, pipe: 0x94a3b8, machete: 0xcbd5e1,
        switchback: 0xffb84a, relay: 0x55e6dc, shotgun: 0x94a3b8, hotdog_shooter: 0xfacc15 }[id] ?? color;
      mesh.rotation.z = .45;
    } else {
      color = new THREE.Color(LEFT_ITEMS[id]?.color ?? '#10b981').getHex();
    }
  } else if (type === 'right') {
    if (id==='switchback'||id==='relay') {
      mesh=buildRightWeaponMesh(id);mesh.rotation.z=.42; color=id==='relay'?0x55e6dc:0xffb84a;
    } else if (id === 'pistol' || id === 'smg' || id === 'shotgun') {
      mesh = buildFirearmModel(id);
      mesh.scale.setScalar(1.25);
      mesh.rotation.set(0.22, 0.62, 0.3);
      color = id === 'shotgun' ? 0x94a3b8 : 0xf59e0b;
    } else if (id === 'bat') {
      mesh = new THREE.Mesh(cylGeo(0.055, 0.032, 0.9, 8), weaponMat('pkBat', 0xd97706, { texType: 'wood' }));
      mesh.rotation.z = 0.5;
      color = 0xd97706;
    } else if (id === 'crowbar') {
      mesh = new THREE.Mesh(boxGeo(0.08, 0.85, 0.08), weaponMat('pkCrow', 0xef4444, { metalness: 0.85 }));
      mesh.rotation.z = 0.45;
      color = 0xef4444;
    } else if (id === 'pipe') {
      mesh = new THREE.Mesh(cylGeo(0.05, 0.05, 0.85, 8), weaponMat('pkPipe', 0x94a3b8, { texType: 'brushedsteel', metalness: 0.9 }));
      mesh.rotation.z = 0.45;
      color = 0x94a3b8;
    } else if (id === 'machete') {
      const holder = new THREE.Group();
      const blade = buildMacheteModel();
      blade.position.y = -0.30;
      holder.add(blade);
      holder.scale.setScalar(1.28);
      holder.rotation.set(0.18, 0.55, 0.52);
      mesh = holder;
      color = 0xcbd5e1;
    } else if (id === 'ak47') {
      const holder = new THREE.Group();
      const rifle = buildAK47Model();
      rifle.position.set(0, 0.02, 0.10);
      holder.add(rifle);
      holder.scale.setScalar(1.32);
      holder.rotation.set(0.22, 0.70, 0.30);
      mesh = holder;
      color = 0xf59e0b;
    } else if (id === 'hotdog_shooter') {
      const hdGun = new THREE.Group();
      const bunBody = new THREE.Mesh(sharedGeo('pkBun', () => new THREE.CapsuleGeometry(0.11, 0.52, 6, 8)), weaponMat('pkBunM', 0xd97706));
      bunBody.rotation.x = Math.PI / 2;
      const barrel = new THREE.Mesh(cylGeo(0.07, 0.08, 0.65, 10), weaponMat('pkHDBarrel', 0xdc2626, { metalness: 0.7 }));
      barrel.rotation.x = Math.PI / 2;
      barrel.position.y = 0.06;
      const tip = new THREE.Mesh(sharedGeo('pkTip', () => new THREE.SphereGeometry(0.065, 8, 6)), weaponMat('pkTipM', 0xb91c1c));
      tip.position.set(0, 0.06, 0.34);
      hdGun.add(bunBody, barrel, tip);
      mesh = hdGun;
      color = 0xfacc15;
    }
  } else if (id === 'apple') {
    const apple = new THREE.Group();
    const red = weaponMat('storeApple', 0xdc2626, { roughness: 0.42 });
    const leaf = weaponMat('storeAppleLeaf', 0x16a34a, { roughness: 0.7 });
    part(apple, sharedGeo('storeAppleGeo', () => new THREE.SphereGeometry(0.19, 12, 10)), red, 0, 0.12, 0);
    part(apple, cylGeo(0.018, 0.024, 0.10, 6), weaponMat('storeAppleStem', 0x78350f), 0, 0.31, 0);
    part(apple, sharedGeo('storeAppleLeafGeo', () => new THREE.SphereGeometry(0.065, 8, 6)), leaf, 0.055, 0.29, 0, 0, 0, -0.35);
    mesh = apple;
    color = 0xdc2626;
  } else if (id === 'cereal') {
    color = 0xfacc15;
    mesh = propMesh('cereal');
    if (!mesh) {
      const cereal = new THREE.Group();
      part(cereal, boxGeo(0.34, 0.46, 0.14), weaponMat('storeCereal', 0xfacc15, { roughness: 0.72 }), 0, 0.23, 0);
      part(cereal, boxGeo(0.22, 0.16, 0.012), weaponMat('storeCerealArt', 0xef4444), 0, 0.22, 0.078, 0, 0, 0, false);
      part(cereal, boxGeo(0.24, 0.035, 0.014), weaponMat('storeCerealBand', 0x1d4ed8), 0, 0.38, 0.078, 0, 0, 0, false);
      mesh = cereal;
    }
  } else {
    color = new THREE.Color(LEFT_ITEMS[id]?.color ?? '#10b981').getHex();
    mesh = new THREE.Mesh(
      boxGeo(0.42, 0.28, 0.32),
      weaponMat('pkLeft' + color, color, { emissive: color, emissiveIntensity: 0.3 })
    );
  }
  const ring = new THREE.Mesh(
    sharedGeo('pkRing', () => new THREE.RingGeometry(0.45, 0.58, 16)),
    basicMat('pkRingM' + color, color, { side: THREE.DoubleSide })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = -0.50;
  g.add(mesh, ring);
  g.userData.pickupColor = color;
  return g;
}

const storeStock = [];
const storeFridges = [];
const STORE_PRODUCTS = ['apple', 'cereal', 'apple', 'cereal', 'apple', 'cereal', 'apple', 'cereal', 'apple', 'cereal', 'apple', 'cereal'];
const FRIDGE_PRODUCTS = ['soda', 'burger', 'soda', 'burger', 'soda'];

function fridgeDoorMaterials() {
  return {
    frame: weaponMat('storeFridgeFrame', 0xe2e8f0, { metalness: 0.76, roughness: 0.3 }),
    glass: weaponMat('storeFridgeGlass', 0x93d9f5, { transparent: true, opacity: 0.24, roughness: 0.12, metalness: 0.12, depthWrite: false }),
    handle: weaponMat('storeFridgeHandle', 0x64748b, { metalness: 0.9, roughness: 0.22 })
  };
}

function buildStoreProduct(id) {
  const display = displayItemModel(id, { apple: .35, cereal: .46, soda: .40, burger: .36 }[id] || .35);
  if (display) {
    const bounds = new THREE.Box3().setFromObject(display);
    display.position.y = -bounds.min.y;
    return display;
  }
  if (id === 'apple' || id === 'cereal') {
    const pickup = buildPickupMesh('left', id);
    const ring = pickup.children.find((child) => child.geometry?.type === 'RingGeometry');
    if (ring) ring.visible = false;
    pickup.rotation.set(0, 0, 0);
    return pickup;
  }
  const group = new THREE.Group();
  if (id === 'soda') {
    part(group, cylGeo(0.105, 0.105, 0.36, 12), weaponMat('storeSodaCan', 0x38bdf8, { metalness: 0.45, roughness: 0.3 }), 0, 0.19, 0);
    part(group, cylGeo(0.11, 0.11, 0.035, 12), weaponMat('storeSodaTop', 0xcbd5e1, { metalness: 0.9, roughness: 0.2 }), 0, 0.39, 0);
  } else {
    part(group, cylGeo(0.18, 0.18, 0.18, 12), weaponMat('storeBurgerBun', 0xd97706, { roughness: 0.72 }), 0, 0.14, 0);
    part(group, cylGeo(0.17, 0.17, 0.045, 12), weaponMat('storeBurgerPatty', 0x78350f, { roughness: 0.88 }), 0, 0.20, 0);
    part(group, cylGeo(0.18, 0.18, 0.035, 12), weaponMat('storeBurgerTop', 0xfbbf24, { roughness: 0.68 }), 0, 0.25, 0);
  }
  return group;
}

function storeLocalToWorld(xf, x, y, z) {
  const c = Math.cos(xf.ry || 0), s = Math.sin(xf.ry || 0), scale = xf.s || 1;
  return { x: xf.x + (c * x + s * z) * scale, y: xf.y + y * scale, z: xf.z + (-s * x + c * z) * scale };
}

function addStoreStock(id, position, fridge = null, scale = 1) {
  const group = buildStoreProduct(id);
  group.position.set(position.x, position.y, position.z);
  group.scale.setScalar(scale);
  group.userData.studioName = id === 'apple' ? 'Fresh apple' : id === 'cereal' ? 'Cereal box' : id === 'soda' ? 'Cold soda' : 'Chilled burger';
  group.userData.storeStock = true;
  worldRoot.add(group);
  const stock = { id, ...position, group, fridge, taken: false };
  storeStock.push(stock);
  if (fridge) fridge.stock.push(stock);
}

function createFridgeDoors(xf, { width, front }) {
  const materials = fridgeDoorMaterials();
  const count = FRIDGE_PRODUCTS.length;
  const bay = (width - .35) / count, doorWidth = bay / 2;
  const center = storeLocalToWorld(xf, 0, 0, front);
  const track = new THREE.Group();
  track.position.set(center.x, xf.y, center.z);
  track.rotation.y = xf.ry || 0;
  track.scale.setScalar(xf.s || 1);
  track.userData.studioName = 'Interactive refrigerator';
  const fridge = {
    ...center, track, open: false, slide: 0, stock: [], doors: [],
    halfWidth: width * track.scale.x / 2,
    ux: Math.cos(track.rotation.y), uz: -Math.sin(track.rotation.y)
  };
  // Two parallel tracks keep open doors clear of the shoppers and stock.
  for (let i = 0; i < count; i++) {
    const x = (i + .5 - count / 2) * bay;
    for (const side of [-1, 1]) {
      const leaf = new THREE.Group();
      leaf.position.set(x + side * doorWidth / 2, 1.38, side > 0 ? .105 : 0);
      track.add(leaf);
      const pane = new THREE.Mesh(boxGeo(doorWidth - .07, 1.88, .045), materials.glass);
      leaf.add(pane);
      for (const edge of [-1, 1]) {
        const post = new THREE.Mesh(boxGeo(.045, 1.96, .08), materials.frame);
        post.position.x = edge * (doorWidth / 2 - .023);
        leaf.add(post);
        const rail = new THREE.Mesh(boxGeo(doorWidth, .07, .08), materials.frame);
        rail.position.y = edge * .945;
        leaf.add(rail);
      }
      if (side > 0) {
        const handle = new THREE.Mesh(boxGeo(.045, .38, .10), materials.handle);
        handle.position.set(doorWidth * .41, 0, .07);
        leaf.add(handle);
        fridge.doors.push({ leaf, closedX: leaf.position.x, travel: doorWidth - .12 });
      }
    }
  }
  worldRoot.add(track);
  const doorStockIds = FRIDGE_PRODUCTS;
  for (let i = 0; i < doorStockIds.length; i++) {
    const x = (i + .75 - count / 2) * bay;
    const point = storeLocalToWorld(xf, x, .59 + (i % 2) * .72, front - .34);
    addStoreStock(doorStockIds[i], point, fridge, xf.s || 1);
  }
  storeFridges.push(fridge);
  return fridge;
}

export function registerStoreFixtures(placements) {
  resetStoreFixtures();
  for (const placement of placements) {
    const row = placement.row;
    if (!row || row.prefab !== 'bld_warehouse' || !row.store || !placement.xf) continue;
    const { xf } = placement;
    const width = Number(row.w) || 36, depth = Number(row.d) || 24;
    const layout = storeLayout(width, depth);
    createFridgeDoors(xf, fridgeLayout(width, depth));
    for (let aisle = 0; aisle < 4; aisle++) {
      const x = layout.aisles[aisle];
      for (let slot = 0; slot < 3; slot++) {
        const side = slot % 2 === 0 ? -1 : 1;
        const z = layout.productZ(slot * 2);
        const point = storeLocalToWorld(xf, x + side * 0.73, 0.68 + slot * 0.43, z);
        addStoreStock(STORE_PRODUCTS[aisle * 3 + slot], point, null, xf.s || 1);
      }
    }
  }
}

export function nearbyStock() {
  if (gameState.inCar || meteorDrop.active || hooks.mpIsGuest()) return false;
  const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
  let target = null, nearest = Infinity;
  for (const stock of storeStock) {
    if (stock.taken || (stock.fridge && !stock.fridge.open)) continue;
    const dx = stock.x - player.x, dz = stock.z - player.z;
    if (dx*dx + dz*dz > 2.45*2.45) continue;
    const distance = Math.hypot(dx, dz);
    if (distance > 2.45 || Math.abs(stock.y - player.y) > 1.75) continue;
    const dot = distance > 0.01 ? (dx * fx + dz * fz) / distance : 1;
    if (dot < 0.24 || distance >= nearest) continue;
    nearest = distance;
    target = stock;
  }
  return target;
}

export function tryCollectStoreStock() {
  const target = nearbyStock();
  if (!target) return false;
  if (!addLeftItemToBag(target.id, 1)) {
    pushFeed('INVENTORY FULL — MAKE ROOM FIRST', 'border-l-rose-400');
    return true;
  }
  target.taken = true;
  worldRoot.remove(target.group);
  freeGeo(target.group);
  sfx.pickup(target);
  hooks.syncEquippedMeshes();
  hooks.updateHUD();
  pushFeed(`COLLECTED ${LEFT_ITEMS[target.id].name.toUpperCase()}`, 'border-l-sky-400');
  return true;
}

export function nearbyFridge() {
  if (gameState.inCar || meteorDrop.active || gameState.weaponWheelOpen || gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen) return false;
  let target = null, nearest = 3.4;
  for (const fridge of storeFridges) {
    const dx = player.x - fridge.x, dz = player.z - fridge.z;
    const t = THREE.MathUtils.clamp(dx * fridge.ux + dz * fridge.uz, -fridge.halfWidth, fridge.halfWidth);
    const distance = Math.hypot(dx - fridge.ux * t, dz - fridge.uz * t);
    if (distance < nearest && Math.abs(player.y - fridge.y) < 2.0) {
      target = fridge;
      nearest = distance;
    }
  }
  return target;
}

export function tryToggleNearbyFridge() {
  const target = nearbyFridge();
  if (!target) return false;
  target.open = !target.open;
  sfx.playAt('gear', target, 0.3, target.open ? 1.15 : 0.9);
  pushFeed(target.open ? 'REFRIGERATOR DOORS OPENED' : 'REFRIGERATOR DOORS CLOSED', 'border-l-cyan-400');
  return true;
}

export function updateStoreFixtures(dt) {
  for (const fridge of storeFridges) {
    const wanted = fridge.open ? 1 : 0;
    if (fridge.slide === wanted) continue;
    fridge.slide = THREE.MathUtils.damp(fridge.slide, wanted, 9, dt);
    if (Math.abs(fridge.slide - wanted) < .001) fridge.slide = wanted;
    for (const { leaf, closedX, travel } of fridge.doors) leaf.position.x = closedX - travel * fridge.slide;
  }
}

export function resetStoreFixtures() {
  for (const stock of storeStock) {
    worldRoot.remove(stock.group);
    freeGeo(stock.group);
  }
  for (const fridge of storeFridges) {
    worldRoot.remove(fridge.track);
    freeGeo(fridge.track);
  }
  storeStock.length = 0;
  storeFridges.length = 0;
}

let netSeq = 0;
export function getNetSeq() { return netSeq; }
export function setNetSeq(v) { netSeq = Math.max(netSeq, v | 0); }

export function spawnWorldPickup(type, id, x, y, z, opts = {}) {
  // Older levels and network events use a left-hand pickup for money.
  if (id === 'cash') type = 'money';
  const g = buildPickupMesh(type, id);
  g.position.set(x, y + 0.55, z);
  if (opts.rot) g.rotation.set(opts.rot[0], opts.rot[1], opts.rot[2]);
  if (opts.scale) g.scale.set(opts.scale[0], opts.scale[1], opts.scale[2]);
  if (opts.decorate) opts.decorate(g);
  worldRoot.add(g);
  const rec = { type, id, x, y, z, group: g, baseY: y + 0.55, phase: Math.random() * 6, netId: opts.netId || ('n' + (netSeq++)) };
  worldPickups.push(rec);
  return rec;
}

export function grantRightWeapon(id, { equip = false, announce = true } = {}) {
  if (!RIGHT_WEAPONS[id]) return false;
  if (!gameState.rightWeapons.includes(id)) gameState.rightWeapons.push(id);
  if (id === 'ak47') ensureAK47State();
  if (id === 'hotdog_shooter') gameState.hotdogAmmo = Math.max(gameState.hotdogAmmo || 0, 60);
  if (equip) gameState.activeRightWeapon = id;
  if(RIGHT_WEAPONS[id].magazineSize && id!=='ak47')ensureFirearmAmmo(id);
  if (hooks.syncEquippedMeshes) hooks.syncEquippedMeshes();
  if (hooks.updateHUD) hooks.updateHUD();
  if (announce) pushFeed(`ACQUIRED ${RIGHT_WEAPONS[id].name.toUpperCase()}`, 'border-l-amber-400');
  return true;
}

export function spawnSmashCrate(x, y, z, loot = null, opts = {}) {
  const holder = new THREE.Group();
  holder.position.set(x, y, z);
  const mesh = new THREE.Mesh(boxGeo(1.05, 1.05, 1.05), crateMat);
  mesh.position.y = 0.525;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  holder.add(mesh);
  if (opts.rot) holder.rotation.set(opts.rot[0], opts.rot[1], opts.rot[2]);
  if (opts.scale) holder.scale.set(opts.scale[0], opts.scale[1], opts.scale[2]);
  if (opts.decorate) opts.decorate(holder);
  worldRoot.add(holder);
  const b = uprightFootprint(holder, 0.53, 0.53, 1.05);
  const box = addWorldBox(b.minX, b.maxX, y, y + b.height, b.minZ, b.maxZ, 'crate', true);
  const rec = { x, y, z, hp: 35, mesh: holder, box, loot, netId: 'n' + (netSeq++) };
  smashableCrates.push(rec);
  return rec;
}

export function spawnHazardBarrel(x, y, z, opts = {}) {
  const holder = new THREE.Group();
  holder.position.set(x, y, z);
  const mesh = new THREE.Mesh(cylGeo(0.42, 0.42, 1.15, 10), barrelMat);
  mesh.position.y = 0.575;
  mesh.castShadow = true;
  holder.add(mesh);
  if (opts.rot) holder.rotation.set(opts.rot[0], opts.rot[1], opts.rot[2]);
  if (opts.scale) holder.scale.set(opts.scale[0], opts.scale[1], opts.scale[2]);
  if (opts.decorate) opts.decorate(holder);
  worldRoot.add(holder);
  const b = uprightFootprint(holder, 0.44, 0.44, 1.15);
  const box = addWorldBox(b.minX, b.maxX, y, y + b.height, b.minZ, b.maxZ, 'barrel', true);
  const rec = { x, y, z, hp: 30, mesh: holder, box, netId: 'n' + (netSeq++) };
  hazardBarrels.push(rec);
  return rec;
}

export function destroyCrate(rec, spawnLoot) {
  const i = smashableCrates.indexOf(rec);
  if (i < 0) return null;
  clearBulletMarks(rec);
  worldRoot.remove(rec.mesh);
  freeGeo(rec.mesh);
  removeSolidBox(rec.box);
  smashableCrates.splice(i, 1);
  let lootRec = null;
  if (spawnLoot && rec.loot) lootRec = spawnWorldPickup(rec.loot.type, rec.loot.id, rec.x, rec.y, rec.z);
  return lootRec;
}

export function destroyBarrel(rec) {
  const i = hazardBarrels.indexOf(rec);
  if (i < 0) return false;
  clearBulletMarks(rec);
  worldRoot.remove(rec.mesh);
  freeGeo(rec.mesh);
  removeSolidBox(rec.box);
  hazardBarrels.splice(i, 1);
  return true;
}

export function removePickupByNetId(netId) {
  const i = worldPickups.findIndex((p) => p.netId === netId);
  if (i < 0) return null;
  const rec = worldPickups[i];
  worldRoot.remove(rec.group);
  freeGeo(rec.group);
  worldPickups.splice(i, 1);
  return rec;
}

function makeWienerMesh() {
  const wGroup = new THREE.Group();
  const wienerMesh = new THREE.Mesh(
    sharedGeo('wienBody', () => new THREE.CapsuleGeometry(0.068, 0.34, 5, 8)),
    weaponMat('wienM', 0xb91c1c, { roughness: 0.32 })
  );
  wienerMesh.rotation.x = Math.PI / 2;
  const mustardLine = new THREE.Mesh(boxGeo(0.024, 0.02, 0.32), weaponMat('wienMust', 0xfacc15));
  mustardLine.position.y = 0.068;
  wGroup.add(wienerMesh, mustardLine);
  return wGroup;
}
function makeTracerMesh() {
  const g = new THREE.Group();
  const core = new THREE.Mesh(boxGeo(0.028, 0.028, 0.72), basicMat('tracerCore', 0xfff3c4));
  const glow = new THREE.Mesh(boxGeo(0.062, 0.062, 1.05), basicMat('tracerGlow', 0xffa726, { transparent: true, opacity: 0.42, depthWrite: false }));
  glow.position.z = -0.14;
  const tip = new THREE.Mesh(sharedGeo('tracerTip', () => new THREE.SphereGeometry(0.045, 6, 5)), basicMat('tracerTipM', 0xffe08a));
  tip.position.z = 0.38;
  g.add(glow, core, tip);
  return g;
}

function makeGrenadeMesh() {
  // Was referenced by throwGrenade() but never defined (ReferenceError after the ammo was spent).
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    sharedGeo('grenBody', () => new THREE.SphereGeometry(0.075, 10, 8)),
    weaponMat('grenBodyM', 0x3f5f2a, { roughness: 0.55, metalness: 0.35 })
  );
  const cap = new THREE.Mesh(
    sharedGeo('grenCap', () => new THREE.CylinderGeometry(0.026, 0.026, 0.05, 8)),
    weaponMat('grenCapM', 0x94a3b8, { roughness: 0.3, metalness: 0.9 })
  );
  cap.position.y = 0.085;
  g.add(body, cap);
  return g;
}

export function spawnNetWiener(x, y, z, vx, vy, vz, by, kind = 'wiener', fuse, weaponId = 'ak47', damage = RIGHT_WEAPONS.ak47.damage, duration = 1.8) {
  const mesh = weaponId==='relay'?pulseMesh():kind === 'bullet' ? makeTracerMesh() : kind === 'grenade' ? makeGrenadeMesh() : makeWienerMesh();
  mesh.position.set(x, y, z);
  worldRoot.add(mesh);
  if (kind === 'bullet') playWeaponShot(weaponId, mesh.position);
  else if (kind === 'grenade') sfx.throw(mesh.position);
  else sfx.wienerShot(mesh.position);
  const life = kind === 'bullet' ? Math.min(1.8, Math.max(0.1, Number(duration) || 1.8))
    : kind === 'grenade' ? Math.min(6, Math.max(0.5, Number(fuse) || 4)) : 3.2;
  projectileWieners.push({ mesh, x, y, z, vx, vy, vz, life, by, kind, weaponId, damage, net: true });
}

export function buildRightWeaponMesh(id) {
  if (id === 'dynamite') return buildDynamiteMesh();
  const model = itemModel(id);
  if (model) {
    const gripPitch = { bat: -.32, crowbar: -.32, pipe: -.32, machete: -.30, switchback: -.36, ak47: .015, pistol: -.04, smg: -.04, shotgun: .02 };
    model.rotation.x = gripPitch[id] || 0;
    if (id === 'machete') model.rotation.z = .06;
    return model;
  }
  const g = new THREE.Group();
  if(id==='switchback'||id==='relay'){
    const graphite=weaponMat('grip21',0x222a36,{roughness:.61});
    const bronze=weaponMat('anod21',0xcb7338,{roughness:.44,metalness:.55});
    const band=basicMat('phosphor21',0x68f5e1);
    part(g,cylGeo(.033,.031,.245,10),graphite,0,.052,0);
    if(id==='switchback'){
      part(g,cylGeo(.032,.05,.54,10),bronze,0,.405,0);
      part(g,boxGeo(.186,.044,.068),graphite,.03,.166,0);
      for(const y of [.215,.57,.635])part(g,cylGeo(.047,.047,.026,12),band,0,y,0);
      part(g,cylGeo(.05,.05,.071,10),graphite,0,.70,0);g.rotation.x=-.36;
    }else{
      part(g,boxGeo(.142,.145,.36),graphite,0,.172,-.097);
      part(g,boxGeo(.155,.086,.21),bronze,0,.20,-.028);
      for(let j=0;j<3;j++)part(g,sharedGeo('coil21',()=>new THREE.TorusGeometry(.116,.019,6,18)),j===1?band:bronze,0,.17,-.305-j*.067);
      for(let j=0;j<4;j++)part(g,boxGeo(.021,.008,.056),band,.043-j*.029,.251,.01);
    }
  }else if (id === 'bat') {
    part(g, cylGeo(0.024, 0.032, 0.24, 8), weaponMat('hwBatGrip', 0x1e293b), 0, 0.08, 0);
    part(g, cylGeo(0.048, 0.026, 0.56, 8), weaponMat('pkBat', 0xd97706, { texType: 'wood' }), 0, 0.46, 0);
    g.rotation.x = -0.32;
  } else if (id === 'crowbar') {
    part(g, cylGeo(0.024, 0.024, 0.64, 6), weaponMat('hwCrow', 0xb91c1c, { metalness: 0.85 }), 0, 0.28, 0);
    part(g, boxGeo(0.05, 0.05, 0.18), weaponMat('hwCrowHook', 0xdbeafe, { metalness: 0.9 }), 0, 0.60, -0.07);
    g.rotation.x = -0.32;
  } else if (id === 'pipe') {
    part(g, cylGeo(0.034, 0.034, 0.66, 8), weaponMat('pkPipe', 0x94a3b8, { texType: 'brushedsteel', metalness: 0.92 }), 0, 0.30, 0);
    part(g, cylGeo(0.048, 0.048, 0.08, 8), weaponMat('hwFlange', 0x475569, { metalness: 0.9 }), 0, 0.60, 0);
    g.rotation.x = -0.32;
  } else if (id === 'machete') {
    const blade = buildMacheteModel();
    blade.position.set(0, 0.115, 0.028);
    g.add(blade);
    g.rotation.x = -0.30;
    g.rotation.z = 0.06;
  } else if (id === 'ak47') {
    const rifle = buildAK47Model();
    rifle.position.set(0.006, 0.072, -0.052);
    g.add(rifle);
    g.rotation.x = 0.015;
  } else if (id === 'pistol' || id === 'smg' || id === 'shotgun') {
    g.add(buildFirearmModel(id));
    g.rotation.x = id === 'shotgun' ? 0.02 : -0.04;
  } else if (id === 'hotdog_shooter') {
    const bunMat = weaponMat('hdBun', 0xd97706, { roughness: 0.58 });
    const redMat = weaponMat('hdRed', 0xdc2626, { metalness: 0.72, roughness: 0.26 });
    const yellowMat = weaponMat('hdYellow', 0xfacc15, { roughness: 0.35 });
    const steelMat = weaponMat('hdSteel', 0xe2e8f0, { metalness: 0.92, roughness: 0.18 });
    const bunGeo = sharedGeo('hdBunG', () => new THREE.CapsuleGeometry(0.068, 0.36, 6, 8));
    const bunL = new THREE.Mesh(bunGeo, bunMat);
    bunL.rotation.x = Math.PI / 2;
    bunL.position.set(-0.042, 0.02, -0.14);
    const bunR = bunL.clone();
    bunR.position.x = 0.042;
    const barrel = new THREE.Mesh(cylGeo(0.052, 0.062, 0.54, 10), redMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.055, -0.20);
    const mustardStripe = new THREE.Mesh(boxGeo(0.025, 0.018, 0.48), yellowMat);
    mustardStripe.position.set(0, 0.112, -0.20);
    const muzzle = new THREE.Mesh(cylGeo(0.064, 0.064, 0.06, 12), steelMat);
    muzzle.rotation.x = Math.PI / 2;
    muzzle.position.set(0, 0.055, -0.47);
    const loadedTip = new THREE.Mesh(sharedGeo('hdTip', () => new THREE.SphereGeometry(0.048, 8, 6)), weaponMat('hdTipM', 0xb91c1c));
    loadedTip.position.set(0, 0.055, -0.49);
    const scope = new THREE.Mesh(cylGeo(0.024, 0.024, 0.22, 8), weaponMat('hdScope', 0x0f172a, { metalness: 0.85 }));
    scope.rotation.x = Math.PI / 2;
    scope.position.set(0, 0.145, -0.14);
    g.add(bunL, bunR, barrel, mustardStripe, muzzle, loadedTip, scope);
  }
  return g;
}

export function buildSurfboard() {
  const model = itemModel('surfboard');
  if (model) return model;
  const board = new THREE.Group();
  const shape = new THREE.SphereGeometry(1, 24, 12);
  for (const [width, height, color] of [[0.365, 0.066, 0x07a7ae], [0.295, 0.07, 0xffefd1], [0.048, 0.073, 0xff6542]]) {
    const mesh = new THREE.Mesh(shape, new THREE.MeshStandardMaterial({ color, roughness: 0.52 }));
    mesh.scale.set(width, height, 1.32);
    board.add(mesh);
  }
  return board;
}

export function buySurfboard() {
  let slot = gameState.leftHotbar.findIndex(item => item?.id === 'surfboard');
  if (slot < 0) {
    if (gameState.cash < 10) return pushFeed('SURFBOARD COSTS $10', 'border-l-amber-400');
    if (!addLeftItemToBag('surfboard')) return pushFeed('FREE A LEFT-HAND SLOT FIRST', 'border-l-amber-400');
    gameState.cash -= 10;
    slot = gameState.leftHotbar.findIndex(item => item?.id === 'surfboard');
    sfx.pickup();
    pushFeed('HIGH TIDE SURFBOARD  -$10  |  [U] READY BOARD', 'border-l-cyan-400');
  } else {
    pushFeed('SURFBOARD EQUIPPED  |  [U] READY BOARD', 'border-l-cyan-400');
  }
  gameState.activeLeftSlot = slot;
  hooks.syncEquippedMeshes();
  hooks.updateHUD();
}

export function buildDynamiteMesh() {
  const model = itemModel('dynamite');
  if (model) return model;
  const g = new THREE.Group();
  part(g, cylGeo(.044, .044, .23, 12), weaponMat('liDynamite', 0xb1382c), 0, 0, 0, Math.PI / 2);
  part(g, cylGeo(.045, .045, .046, 12), weaponMat('liDynamiteLabel', 0xd7c09d), 0, 0, 0, Math.PI / 2);
  return g;
}

export function buildLeftItemMesh(id) {
  if (id === 'surfboard') {
    const board = buildSurfboard();
    board.scale.setScalar(0.36);
    board.rotation.z = Math.PI / 2;
    return board;
  }
  const model = itemModel(id);
  if (model) return model;
  const g = new THREE.Group();
  if (id === 'detonator') {
    const casing = weaponMat('detonatorCase', 0x292e33);
    part(g, boxGeo(.095, .15, .055), casing, 0, 0, 0);
    part(g, cylGeo(.006, .006, .08, 8), casing, -.033, .115, 0);
    part(g, boxGeo(.085, .045, .058), weaponMat('detonatorBand', 0xe5ab42), 0, .038, 0);
    part(g, cylGeo(.018, .018, .015, 12), weaponMat('detonatorSwitch', 0xd63025), 0, .038, .032, Math.PI / 2);
  } else if (id === 'medkit') {
    part(g, boxGeo(0.18, 0.14, 0.09), weaponMat('liWhite', 0xf8fafc), 0, 0, 0);
    part(g, boxGeo(0.08, 0.026, 0.10), weaponMat('liRed', 0xef4444), 0, 0, 0, 0, 0, 0, false);
    part(g, boxGeo(0.026, 0.08, 0.10), weaponMat('liRed', 0xef4444), 0, 0, 0, 0, 0, 0, false);
  } else if (id === 'soda') {
    part(g, cylGeo(0.042, 0.042, 0.14, 10), weaponMat('liCan', 0x0284c7, { metalness: 0.85 }), 0, 0, 0);
    part(g, cylGeo(0.044, 0.044, 0.02, 10), weaponMat('liRim', 0xe2e8f0, { metalness: 0.9 }), 0, 0.065, 0, 0, 0, 0, false);
  } else if (id === 'burger') {
    part(g, cylGeo(0.055, 0.072, 0.045, 10), weaponMat('liBun', 0xd97706), 0, 0.032, 0);
    part(g, cylGeo(0.074, 0.074, 0.028, 10), weaponMat('liPatty', 0x451a03), 0, 0, 0, 0, 0, 0, false);
    part(g, cylGeo(0.07, 0.065, 0.03, 10), weaponMat('liBun', 0xd97706), 0, -0.028, 0, 0, 0, 0, false);
  } else if (id === 'flashlight') {
    part(g, cylGeo(0.028, 0.028, 0.22, 8), weaponMat('liTorch', 0x1e293b, { metalness: 0.8 }), 0, 0, 0, Math.PI / 2);
    part(g, cylGeo(0.038, 0.032, 0.05, 8), weaponMat('liLens', 0xfef08a, { emissive: 0xfacc15, emissiveIntensity: 0.6 }), 0, 0, -0.12, Math.PI / 2, 0, 0, false);
  } else if (id === 'gas_can') {
    part(g, boxGeo(0.16, 0.20, 0.10), weaponMat('liGasCan', 0xf97316, { metalness: 0.4, roughness: 0.5 }), 0, 0, 0);
    part(g, boxGeo(0.05, 0.04, 0.06), weaponMat('liGasCap', 0x1e293b), 0.05, 0.12, 0, 0, 0, 0, false);
  }
  return g;
}

export const AK47_MAG_SIZE = 30;
export const AK47_START_RESERVE = 270;
const AK47_RELOAD_TIME = 2.1;
const AK47_MUZZLE_SPEED = 205;

const ak = {
  cooldown: 0,
  reload: 0,
  kick: 0,
  heat: 0,
  fov: 72,
  fovActive: false,
  burst: 0,
  dryWarned: false,
  emptyWarned: false,
  equipped: false
};

function ensureAK47State() {
  if (!Number.isFinite(gameState.ak47Ammo)) gameState.ak47Ammo = AK47_MAG_SIZE;
  if (!Number.isFinite(gameState.ak47Reserve)) gameState.ak47Reserve = AK47_START_RESERVE;
  gameState.ak47Ammo = Math.max(0, Math.min(AK47_MAG_SIZE, Math.floor(gameState.ak47Ammo)));
  gameState.ak47Reserve = Math.max(0, Math.floor(gameState.ak47Reserve));
}

function pulseMesh(){
  const g=new THREE.Group();
  const ring=sharedGeo('relayWave',()=>new THREE.TorusGeometry(.33,.024,6,26));
  const a=basicMat('relayGlow',0x45f8ef,{toneMapped:false}),b=basicMat('relayCore',0xfff4cc,{toneMapped:false});
  part(g,ring,a,0,0,0,0,0,0,false);
  part(g,ring,b,0,0,-.18,0,0,0,false).scale.setScalar(.65);
  return g;
}
export function weaponReadout(id){
  const s=genericGuns[id], a=gameState.weaponAmmo?.[id];
  if(!s||!a)return '';
  return s.reload>0?'RELOADING':player.pulseCharge>0?'CHARGING':a.magazine+' / '+a.reserve+(a.magazine===0?(a.reserve?'  R':'  EMPTY'):'');
}
const genericGuns = {
  relay:{cooldown:0,reload:0},
  pistol: { cooldown: 0, reload: 0, dryWarned: false, emptyWarned: false },
  smg: { cooldown: 0, reload: 0, dryWarned: false, emptyWarned: false },
  shotgun: { cooldown: 0, reload: 0, dryWarned: false, emptyWarned: false }
};

hooks.resetWeapons=()=>{
  for(const gun of Object.values(genericGuns))gun.cooldown=gun.reload=0;
  ak.cooldown=ak.reload=0;
};
function ensureFirearmAmmo(id) {
  const weapon = RIGHT_WEAPONS[id];
  if (!weapon?.magazineSize) return null;
  if (!gameState.weaponAmmo || typeof gameState.weaponAmmo !== 'object') gameState.weaponAmmo = {};
  let ammo = gameState.weaponAmmo[id];
  if (!ammo || typeof ammo !== 'object') {
    ammo = gameState.weaponAmmo[id] = { magazine: weapon.magazineSize, reserve: weapon.reserveSize };
  }
  ammo.magazine = Math.max(0, Math.min(weapon.magazineSize, Math.floor(Number(ammo.magazine) || 0)));
  ammo.reserve = Math.max(0, Math.floor(Number(ammo.reserve) || 0));
  return ammo;
}

export function addAK47Ammo(rounds = 60) {
  ensureAK47State();
  gameState.ak47Reserve += Math.max(0, rounds | 0);
  if (hooks.updateHUD) hooks.updateHUD();
}

function weaponPosition() {
  if (!gameState.thirdPerson && hooks.getRightMountWorldPosition) {
    return hooks.getRightMountWorldPosition(new THREE.Vector3());
  }
  const sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
  return {
    x: player.x + 0.24 * cos - 0.48 * sin,
    y: player.y + (player.crouching ? 0.92 : 1.26),
    z: player.z - 0.24 * sin - 0.48 * cos
  };
}

function playWeaponShot(id, muzzle) {
  if (id === 'relay') return sfx.playAt('pulse', muzzle, 0.56);
  const pitch = id === 'shotgun' ? 0.74 : id === 'smg' ? 1.2 : id === 'pistol' ? 1.1 : 0.97;
  const level = id === 'shotgun' ? 0.78 : id === 'smg' ? 0.43 : 0.6;
  sfx.playAt('shot', muzzle, level, pitch * (0.97 + Math.random() * 0.06));
}

function startAK47Reload() {
  ensureAK47State();
  if (ak.reload > 0) return false;
  if (gameState.ak47Ammo >= AK47_MAG_SIZE) return false;
  if (gameState.ak47Reserve <= 0) {
    if (!ak.dryWarned) {
      ak.dryWarned = true;
      sfx.playAt('click', weaponPosition(), 0.26);
      pushFeed('AK-47 RESERVE EMPTY — NO SPARE 7.62', 'border-l-rose-500');
    }
    return false;
  }
  ak.reload = AK47_RELOAD_TIME;
  ak.dryWarned = false;
  ak.emptyWarned = false;
  sfx.playAt('gear', weaponPosition(), 0.38, 1.06);
  pushFeed('RELOADING AK-47…', 'border-l-amber-400');
  hooks.mpWorldEvent({ t: 'ak_reload' });
  return true;
}

function finishAK47Reload() {
  ensureAK47State();
  const need = AK47_MAG_SIZE - gameState.ak47Ammo;
  const take = Math.min(need, gameState.ak47Reserve);
  gameState.ak47Ammo += take;
  gameState.ak47Reserve -= take;
  ak.burst = 0;
  sfx.playAt('gear', weaponPosition(), 0.46, 1.3);
  if (hooks.updateHUD) hooks.updateHUD();
}

let muzzleRig = null, muzzleLight = null;
function ensureMuzzleRig() {
  if (!muzzleRig) {
    muzzleRig = new THREE.Group();
    muzzleRig.userData.persistentFX = true;
    muzzleRig.userData.studioSelectable = false;
    const petal = new THREE.Mesh(
      sharedGeo('mzCone', () => new THREE.ConeGeometry(0.10, 0.34, 7)),
      basicMat('mzOuter', 0xffb020, { transparent: true, opacity: 0.92, depthWrite: false, blending: THREE.AdditiveBlending })
    );
    petal.rotation.x = -Math.PI / 2;
    petal.position.z = -0.17;
    const core = new THREE.Mesh(
      sharedGeo('mzCore', () => new THREE.SphereGeometry(0.085, 8, 6)),
      basicMat('mzCore', 0xfff3c4, { transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending })
    );
    const side1 = new THREE.Mesh(boxGeo(0.30, 0.035, 0.035), basicMat('mzOuter', 0xffb020, { transparent: true, opacity: 0.92, depthWrite: false, blending: THREE.AdditiveBlending }));
    const side2 = new THREE.Mesh(boxGeo(0.035, 0.30, 0.035), basicMat('mzOuter', 0xffb020, { transparent: true, opacity: 0.92, depthWrite: false, blending: THREE.AdditiveBlending }));
    muzzleRig.add(petal, core, side1, side2);
    muzzleRig.userData.flashMeshes = [petal, core, side1, side2];
    for (const m of muzzleRig.userData.flashMeshes) m.visible = false;
    muzzleLight = new THREE.PointLight(0xffc46b, 0, 16, 2);
    muzzleRig.add(muzzleLight);
  }
  if (muzzleRig.parent !== worldRoot) worldRoot.add(muzzleRig);
  return muzzleRig;
}
function setMuzzleFlashVisible(on) {
  if (!muzzleRig) return;
  for (const m of muzzleRig.userData.flashMeshes) m.visible = on;
}
export function warmMuzzleRig() { ensureMuzzleRig(); }
let muzzleTimer = 0;

const brassPool = [];
function ejectBrass(x, y, z, yaw) {
  let c = brassPool.find((b) => b.life <= 0);
  if (!c) {
    if (brassPool.length >= 20) return;
    const mesh = new THREE.Mesh(
      cylGeo(0.017, 0.019, 0.052, 7),
      weaponMat('brass', 0xd9a441, { metalness: 0.95, roughness: 0.24 })
    );
    mesh.userData.persistentFX = true;
    c = { mesh, vx: 0, vy: 0, vz: 0, life: 0, sx: 0, sy: 0, sz: 0 };
    brassPool.push(c);
  }
  if (c.mesh.parent !== worldRoot) worldRoot.add(c.mesh);
  c.mesh.visible = true;
  c.mesh.position.set(x, y, z);
  const rx = Math.cos(yaw), rz = -Math.sin(yaw);
  c.vx = rx * (2.2 + Math.random() * 1.4) + (Math.random() - 0.5) * 0.6;
  c.vy = 2.0 + Math.random() * 1.3;
  c.vz = rz * (2.2 + Math.random() * 1.4) + (Math.random() - 0.5) * 0.6;
  c.sx = (Math.random() - 0.5) * 26;
  c.sy = (Math.random() - 0.5) * 26;
  c.sz = (Math.random() - 0.5) * 26;
  c.life = 1.5;
}
function stepBrass(dt) {
  for (const c of brassPool) {
    if (c.life <= 0) continue;
    c.life -= dt;
    c.vy -= 17 * dt;
    c.mesh.position.x += c.vx * dt;
    c.mesh.position.y += c.vy * dt;
    c.mesh.position.z += c.vz * dt;
    c.mesh.rotation.x += c.sx * dt;
    c.mesh.rotation.y += c.sy * dt;
    c.mesh.rotation.z += c.sz * dt;
    if (c.life <= 0) { c.mesh.visible = false; c.life = 0; }
  }
}

let akHud;
function updateAkHud() {
  const show = ak.equipped && gameState.screen === 'playing' && !gameState.inCar && !meteorDrop.active;
  if (!akHud) {
    if (!show) return;
    const get = id => document.getElementById('ak-' + id);
    akHud = {
      card: get('hud'), mag: get('mag'), res: get('res'), fill: get('fill'),
      hint: get('hint'), mode: get('mode'), reticle: get('reticle')
    };
    get('icon').innerHTML = RIGHT_WEAPONS.ak47.svg;
  }
  akHud.card.hidden = !show;
  akHud.reticle.hidden = !show || gameState.weaponWheelOpen || gameState.inventoryOpen
    || gameState.mapOpen || gameState.settingsOpen || ak.reload > 0;
  if (!show) return;

  const mag = gameState.ak47Ammo;
  const reserve = gameState.ak47Reserve;
  const aiming = gameState.isAiming;
  const reloading = ak.reload > 0;
  const state = reloading ? 'reload' : mag === 0 ? 'empty' : mag <= 6 ? 'low' : 'ready';
  if (mag !== akHud.lastMag || reserve !== akHud.lastReserve || state !== akHud.card.dataset.state || aiming !== akHud.aiming) {
    akHud.lastMag = mag;
    akHud.lastReserve = reserve;
    akHud.aiming = aiming;
    akHud.card.dataset.state = state;
    akHud.mag.textContent = String(mag).padStart(2, '0');
    akHud.res.textContent = reserve;
    akHud.mode.textContent = aiming ? 'AIMING' : 'AUTO';
    akHud.hint.textContent = reloading ? 'RELOADING…' : !reserve ? 'RESERVE EMPTY'
      : mag === 0 ? '[R] RELOAD' : '[R] RELOAD · [RMB] ' + (aiming ? 'EXIT AIM' : 'AIM');
  }
  const progress = reloading ? 1 - ak.reload / AK47_RELOAD_TIME : mag / AK47_MAG_SIZE;
  akHud.fill.style.transform = 'scaleX(' + progress + ')';
  const gap = aiming ? 4 + ak.heat * 3 : 8 + ak.heat * 8;
  akHud.reticle.style.setProperty('--gap', gap + 'px');
}

let akKeyBound = false;
function startGenericReload(id) {
  const weapon = RIGHT_WEAPONS[id];
  const ammo = ensureFirearmAmmo(id);
  const state = genericGuns[id];
  if (!weapon || !ammo || !state || state.reload > 0 || ammo.magazine >= weapon.magazineSize) return false;
  if (ammo.reserve <= 0) {
    if (!state.dryWarned) {
      state.dryWarned = true;
      sfx.playAt('click', weaponPosition(), 0.26);
      pushFeed(`${weapon.name.toUpperCase()} RESERVE EMPTY`, 'border-l-rose-500');
    }
    return false;
  }
  state.reload = id === 'shotgun' ? 1.9 : 1.45;
  state.dryWarned = false;
  state.emptyWarned = false;
  sfx.playAt('gear', weaponPosition(), 0.32, 1.12);
  pushFeed(`RELOADING ${weapon.name.toUpperCase()}…`, 'border-l-amber-400');
  return true;
}

function bindAK47Keys() {
  if (akKeyBound) return;
  akKeyBound = true;
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyR' || e.repeat) return;
    const tag = e.target && e.target.tagName;
    if (tag && /INPUT|TEXTAREA|SELECT/.test(tag)) return;
    if (gameState.screen !== 'playing' || gameState.inCar) return;
    if (gameState.weaponWheelOpen || gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen) return;
    const id = gameState.activeRightWeapon;
    if (id === 'ak47' && startAK47Reload()) e.preventDefault();
    else if (genericGuns[id] && startGenericReload(id)) e.preventDefault();
  });
}

const _akDir = new THREE.Vector3();
const _akMuzzle = new THREE.Vector3();

function fireGenericRound(weapon) {
  const ammo = ensureFirearmAmmo(weapon.id);
  const state = genericGuns[weapon.id];
  if (!ammo || !state || ammo.magazine <= 0) return false;
  ammo.magazine--;
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
  const pulse=weapon.id==='relay';
  const spread = pulse ? 0 : weapon.id === 'shotgun' ? 0.038 : weapon.id === 'smg' ? 0.012 : 0.004;
  dir.x += (Math.random() - 0.5) * spread;
  dir.y += (Math.random() - 0.5) * spread;
  dir.z += (Math.random() - 0.5) * spread;
  dir.normalize();
  const muzzle = new THREE.Vector3();
  if (gameState.thirdPerson || gameState.isAiming) muzzle.set(player.x, player.y + 1.44, player.z).addScaledVector(dir, 0.9);
  else {
    hooks.getRightMountWorldPosition(muzzle);
    muzzle.addScaledVector(dir, 0.62);
  }
  if(pulse){
    // Launch at the eye line, inside the player's collision footprint.
    muzzle.set(player.x,player.y+(player.crouching?1.02:1.46),player.z);
    player.attackTimer=player.attackDuration=.24;player.hitApplied=true;
  }
  const mesh = pulse?pulseMesh():makeTracerMesh();
  mesh.position.copy(muzzle);
  worldRoot.add(mesh);
  const speed = pulse?29:weapon.id === 'shotgun' ? 145 : weapon.id === 'pistol' ? 175 : 190;
  const vx = dir.x * speed, vy = dir.y * speed, vz = dir.z * speed;
  projectileWieners.push({
    mesh, kind: 'bullet', weaponId: weapon.id, damage: weapon.damage,
    x: muzzle.x, y: muzzle.y, z: muzzle.z, vx, vy, vz, life: weapon.reach / speed,
    by: hooks.mpLocalId()
  });
  hooks.mpWorldEvent({ t: 'wiener', kind: 'bullet', weaponId: weapon.id, damage: weapon.damage, life: weapon.reach / speed, x: muzzle.x, y: muzzle.y, z: muzzle.z, vx, vy, vz });
  playWeaponShot(weapon.id, pulse ? weaponPosition() : muzzle);
  hooks.updateHUD();
  return true;
}

function fireAK47Round() {
  ensureAK47State();
  if (gameState.ak47Ammo <= 0) return false;
  gameState.ak47Ammo--;

  _akDir.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
  const aiming = Boolean(gameState.isAiming);
  const bloom = (aiming ? 0.0035 : 0.016) + ak.heat * (aiming ? 0.010 : 0.030);
  _akDir.x += (Math.random() - 0.5) * bloom;
  _akDir.y += (Math.random() - 0.5) * bloom;
  _akDir.z += (Math.random() - 0.5) * bloom;
  _akDir.normalize();

  if (gameState.thirdPerson || aiming) {
    _akMuzzle.set(player.x, player.y + 1.44, player.z).addScaledVector(_akDir, 0.95);
  } else if (hooks.getRightMountWorldPosition) {
    hooks.getRightMountWorldPosition(_akMuzzle);
    _akMuzzle.addScaledVector(_akDir, 0.66);
  } else {
    _akMuzzle.set(player.x, player.y + 1.44, player.z).addScaledVector(_akDir, 0.95);
  }

  const mesh = makeTracerMesh();
  mesh.position.copy(_akMuzzle);
  worldRoot.add(mesh);
  projectileWieners.push({
    mesh, kind: 'bullet', weaponId: 'ak47', damage: RIGHT_WEAPONS.ak47.damage,
    x: _akMuzzle.x, y: _akMuzzle.y, z: _akMuzzle.z,
    vx: _akDir.x * AK47_MUZZLE_SPEED,
    vy: _akDir.y * AK47_MUZZLE_SPEED,
    vz: _akDir.z * AK47_MUZZLE_SPEED,
    life: 1.8, by: hooks.mpLocalId()
  });

  const rig = ensureMuzzleRig();
  setMuzzleFlashVisible(true);
  rig.position.copy(_akMuzzle);
  rig.lookAt(_akMuzzle.x + _akDir.x, _akMuzzle.y + _akDir.y, _akMuzzle.z + _akDir.z);
  const s = 0.75 + Math.random() * 0.55;
  rig.scale.set(s, s, s * (0.85 + Math.random() * 0.6));
  rig.rotation.z = Math.random() * Math.PI;
  muzzleLight.intensity = 9 + Math.random() * 5;
  muzzleTimer = 0.045;

  ejectBrass(_akMuzzle.x - _akDir.x * 0.55, _akMuzzle.y + 0.04, _akMuzzle.z - _akDir.z * 0.55, player.yaw);
  if (ak.burst % 6 === 0) spawnParticles(_akMuzzle.x, _akMuzzle.y, _akMuzzle.z, 0x9ca3af, 2, 1.4);

  ak.kick = Math.min(2.4, ak.kick + 0.62);
  ak.heat = Math.min(1, ak.heat + 0.11);
  ak.burst++;
  player.pitch = Math.min(1.35, player.pitch + (aiming ? 0.0032 : 0.0055));
  player.yaw += (Math.random() - 0.5) * (aiming ? 0.0022 : 0.0042);

  playWeaponShot('ak47', _akMuzzle);

  hooks.mpWorldEvent({
    t: 'wiener', kind: 'bullet', weaponId: 'ak47', damage: RIGHT_WEAPONS.ak47.damage,
    x: _akMuzzle.x, y: _akMuzzle.y, z: _akMuzzle.z,
    vx: _akDir.x * AK47_MUZZLE_SPEED, vy: _akDir.y * AK47_MUZZLE_SPEED, vz: _akDir.z * AK47_MUZZLE_SPEED
  });
  if (hooks.updateHUD) hooks.updateHUD();
  return true;
}

export function strikeWindow(reach, bat=false) {
  const origin = new THREE.Vector3(player.x, player.y + (player.crouching ? 1.02 : 1.46), player.z);
  const cosPitch = Math.cos(player.pitch);
  const dir = new THREE.Vector3(-Math.sin(player.yaw)*cosPitch, Math.sin(player.pitch), -Math.cos(player.yaw)*cosPitch);
  const end = origin.clone().addScaledVector(dir,reach);
  const {nearestT} = traceSolid(origin.x,origin.y,origin.z,end.x,end.y,end.z);
  // Facade colliders sit just outside the recessed glazing.
  return Number.isFinite(hitWindow(origin,dir,Math.min(reach,reach*nearestT+.3),bat));
}

export function detonateBarrel(b) {
  sfx.explosion({ x: b.x, y: b.y + 0.6, z: b.z });
  hooks.npcBlast?.({ x: b.x, y: b.y + 0.6, z: b.z });
  spawnParticles(b.x, b.y + 0.6, b.z, 0xf97316, 18, 9.0);
  spawnParticles(b.x, b.y + 0.6, b.z, 0xfacc15, 10, 7.0);
  destroyBarrel(b);
  hooks.mpWorldEvent({ t: 'barrel_dead', netId: b.netId, x: b.x, y: b.y, z: b.z });
  const dx = player.x - b.x, dz = player.z - b.z;
  if (dx * dx + dz * dz < 17.64 && hooks.applyPlayerDamage) hooks.applyPlayerDamage(24, 'EXPLOSIVE BARREL');
  pushFeed('HAZARD BARREL DETONATED!', 'border-l-orange-500');
}

let arsenalAnnounced = false;
function ensureArsenal() {
  if (gameState.screen !== 'playing') return;
  let added = false;
  for (const id of ['machete']) {
    if (!gameState.rightWeapons.includes(id)) { gameState.rightWeapons.push(id); added = true; }
  }
  if (added && !arsenalAnnounced) {
    arsenalAnnounced = true;
    pushFeed('FIELD CACHE — MACHETE ADDED TO YOUR ARSENAL', 'border-l-amber-400');
    if (hooks.updateHUD) hooks.updateHUD();
  }
}

function stepWeaponSystems(dt) {
  bindAK47Keys();
  ensureArsenal();

  const w = RIGHT_WEAPONS[gameState.activeRightWeapon] || RIGHT_WEAPONS.fists;
  const blocked = gameState.screen !== 'playing' || gameState.inCar
    || gameState.weaponWheelOpen || gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen
    || meteorDrop.active || player.mantle.active || climb.on;

  const wasEquipped = ak.equipped;
  ak.equipped = w.id === 'ak47';
  if (ak.equipped !== wasEquipped) {
    ak.reload = 0;
    ak.cooldown = 0;
    ak.heat = 0;
    ak.burst = 0;
    ak.kick = 0;
    ak.fov = camera.fov;
    ak.dryWarned = false;
    ak.emptyWarned = false;
    if (ak.equipped) ensureAK47State();
  }

  if (ak.cooldown > 0) ak.cooldown = Math.max(0, ak.cooldown - dt);
  ak.heat = Math.max(0, ak.heat - dt * 1.35);
  ak.kick *= Math.exp(-dt * 9);

  if (ak.equipped) {
    ensureAK47State();
    if (ak.reload > 0) {
      ak.reload -= dt;
      if (ak.reload <= 0) { ak.reload = 0; finishAK47Reload(); }
    } else if (!blocked && inputState.isPrimaryFireHeld) {
      if (gameState.ak47Ammo <= 0) {
        if (!startAK47Reload() && !ak.emptyWarned) {
          ak.emptyWarned = true;
          pushFeed('AK-47 DRY — [R] RELOAD', 'border-l-rose-500');
        }
      } else if (ak.cooldown <= 0) {
        if (fireAK47Round()) ak.cooldown = w.cooldown;
      }
    }
    if (!inputState.isPrimaryFireHeld) ak.burst = 0;

    if (!gameState.inCar && !meteorDrop.active) {
      const wantFov = gameState.isAiming ? 46 : 72;
      ak.fov += (wantFov - ak.fov) * Math.min(1, dt * 12);
      if (Math.abs(camera.fov - ak.fov) > 0.01) {
        camera.fov = ak.fov;
        camera.updateProjectionMatrix();
      }
      ak.fovActive = true;
    }
    if (ak.kick > 0.002) {
      camera.rotation.x += ak.kick * 0.016;
      camera.rotation.z += (Math.random() - 0.5) * ak.kick * 0.008;
    }
  } else if (ak.fovActive) {
    ak.fovActive = false;
    ak.fov = 72;
  }

  const tap=inputState.fireTap;
  inputState.fireTap=null;
  if(blocked || w.id!=='relay' || genericGuns.relay.reload>0)player.pulseCharge=0;
  if(player.pulseCharge>0){
    player.pulseCharge=Math.max(0,player.pulseCharge-dt);
    if(!player.pulseCharge && fireGenericRound(w))genericGuns.relay.cooldown=w.cooldown;
  }
  for (const [id, state] of Object.entries(genericGuns)) {
    if(id!==w.id || gameState.inCar || meteorDrop.active)state.reload=0;
    const weapon = RIGHT_WEAPONS[id];
    const ammo = ensureFirearmAmmo(id);
    state.cooldown = Math.max(0, state.cooldown - dt);
    if (state.reload > 0) {
      state.reload = Math.max(0, state.reload - dt);
      if (state.reload === 0 && ammo) {
        const amount = Math.min(weapon.magazineSize - ammo.magazine, ammo.reserve);
        ammo.magazine += amount;
        ammo.reserve -= amount;
        state.dryWarned = false;
        state.emptyWarned = false;
        sfx.playAt('gear', weaponPosition(), 0.4, 1.35);
        hooks.updateHUD();
      }
    } else if (id===w.id && !blocked && (tap===id || (id!=='relay' && id!=='pistol' && inputState.isPrimaryFireHeld)) && state.cooldown<=0) {
      if (ammo.magazine <= 0) {
        if (!startGenericReload(id) && ammo.reserve > 0 && !state.emptyWarned) {
          state.emptyWarned = true;
          pushFeed(`${weapon.name.toUpperCase()} EMPTY — [R] RELOAD`, 'border-l-rose-500');
        }
      } else if(id==='relay'){
        if(!player.pulseCharge){player.pulseCharge=.21;sfx.playAt('charge', weaponPosition(), 0.36);}
      } else if (fireGenericRound(weapon)) {
        state.cooldown = weapon.cooldown;
      }
    }
  }

  if (muzzleTimer > 0) {
    muzzleTimer -= dt;
    if (muzzleLight) muzzleLight.intensity *= Math.max(0, 1 - dt * 22);
    if (muzzleTimer <= 0) {
      setMuzzleFlashVisible(false);
      if (muzzleLight) muzzleLight.intensity = 0;
    }
  }
  stepBrass(dt);
  updateAkHud();
}

function chargeBlast(position, vehicle, shooter) {
  hooks.arenaBlast?.(position,shooter);
  hooks.vehicleBlast?.(position,vehicle);
  hooks.npcBlast?.(position);
  hooks.bankBlast?.(position);
  hooks.tigerBlast?.(position);
  blastWindows(position,9);
  hooks.structureBlast?.(position);
  breachWalls(position);
  chargeEffects(position);
}

let rocketSequence = 0;
export function fireRocket() {
  const dir = camera.getWorldDirection(new THREE.Vector3());
  const origin = new THREE.Vector3(player.x, player.y + 1.48, player.z);
  const event = { t: 'rocket', by: hooks.mpLocalId(), seq: ++rocketSequence,
    x: origin.x, y: origin.y, z: origin.z, vx: dir.x*80, vy: dir.y*80, vz: dir.z*80 };
  spawnRocket(event);
  hooks.mpWorldEvent(event);
}

hooks.projectileRows = () => projectileWieners.map(({kind,x,y,z,vx,vy,vz,by,seq,life,weaponId,damage}) =>
  ({kind,x,y,z,vx,vy,vz,by,seq,life,weaponId,damage}));
hooks.restoreProjectiles = rows => {
  if (!Array.isArray(rows)) return;
  while (projectileWieners.length) removeProjectile(projectileWieners.length-1);
  for (const w of rows) {
    if (!(w.life > 0)) continue;
    if (w.kind === 'rocket') spawnRocket(w);
    else spawnNetWiener(w.x,w.y,w.z,w.vx,w.vy,w.vz,w.by,w.kind,w.life,w.weaponId,w.damage,w.life);
    projectileWieners.at(-1).life = w.life;
  }
};

export function spawnRocket(event) {
  const {x,y,z,vx,vy,vz,by,seq} = event;
  const mesh = new THREE.Group();
  part(mesh,cylGeo(.065,.05,.42,8),weaponMat('rocket',0x58643b),0,0,0,Math.PI/2);
  part(mesh,cylGeo(0,.065,.2,8),weaponMat('rocketTip',0x292e27),0,0,.31,Math.PI/2);
  part(mesh,cylGeo(.045,0,.35,8),basicMat('rocketFlame',0xffaa32),0,0,-.38,Math.PI/2);
  mesh.position.set(x,y,z);
  mesh.lookAt(x+vx,y+vy,z+vz);
  worldRoot.add(mesh);
  sfx.playAt('shot', mesh.position, .9, .58);
  projectileWieners.push({kind:'rocket',mesh,x,y,z,vx,vy,vz,by,seq,life:3});
}

function removeProjectile(index) {
  const w = projectileWieners[index];
  worldRoot.remove(w.mesh);
  freeGeo(w.mesh);
  projectileWieners.splice(index,1);
}

export function rocketImpact(event) {
  const {x,y,z,shooter,seq,car} = event;
  const index = projectileWieners.findIndex(w => w.kind === 'rocket' && w.by === shooter && w.seq === seq);
  if (index >= 0) removeProjectile(index);
  const point = new THREE.Vector3(x,y,z);
  chargeBlast(point, hooks.rocketTarget?.(car),shooter);
  shakeGround(Math.hypot(x-player.x,y-player.y-.8,z-player.z));
  sfx.explosion(point);
  hooks.blastKnockback?.(point);
}

export function fireBallisticWiener() {
  if (gameState.hotdogAmmo <= 0) {
    sfx.uiClick();
    pushFeed('OUT OF SAUSAGES! REFILL AT AURA HOTDOGS OR PLAZA CART', 'border-l-rose-500');
    return;
  }
  gameState.hotdogAmmo--;
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
  const muzzlePos = new THREE.Vector3();
  if (gameState.thirdPerson || gameState.isAiming) {
    muzzlePos.set(player.x, player.y + 1.48, player.z).addScaledVector(dir, 0.9);
  } else {
    hooks.getRightMountWorldPosition(muzzlePos);
    muzzlePos.addScaledVector(dir, 0.45);
  }
  sfx.wienerShot(muzzlePos);
  const wGroup = makeWienerMesh();
  wGroup.position.copy(muzzlePos);
  worldRoot.add(wGroup);
  const launchSpeed = gameState.isAiming ? 68.0 : 54.0;
  const vx = dir.x * launchSpeed;
  const vy = dir.y * launchSpeed + 2.8;
  const vz = dir.z * launchSpeed;
  projectileWieners.push({
    mesh: wGroup, kind: 'wiener',
    x: muzzlePos.x, y: muzzlePos.y, z: muzzlePos.z,
    vx, vy, vz, life: 3.2, by: hooks.mpLocalId()
  });
  hooks.mpWorldEvent({ t: 'wiener', x: muzzlePos.x, y: muzzlePos.y, z: muzzlePos.z, vx, vy, vz });
  hooks.updateHUD();
}

export function throwGrenade(cookTime = 0) {
  if ((gameState.grenadeAmmo || 0) <= 0) {
    sfx.uiClick();
    pushFeed('OUT OF GRENADES!', 'border-l-rose-500');
    return;
  }
  gameState.grenadeAmmo--;
  const w = RIGHT_WEAPONS.grenade;
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
  const muzzlePos = new THREE.Vector3();
  if (gameState.thirdPerson || gameState.isAiming) {
    muzzlePos.set(player.x, player.y + 1.48, player.z).addScaledVector(dir, 0.9);
  } else {
    hooks.getRightMountWorldPosition(muzzlePos);
    muzzlePos.addScaledVector(dir, 0.45);
  }
  sfx.throw(muzzlePos);
  const gMesh = makeGrenadeMesh();
  gMesh.position.copy(muzzlePos);
  worldRoot.add(gMesh);
  const baseSpeed = 18.0;
  const vx = dir.x * baseSpeed;
  const vy = dir.y * baseSpeed + 6.5;
  const vz = dir.z * baseSpeed;
  const fuseTime = Math.max(0.5, 4.0 - cookTime);
  projectileWieners.push({
    mesh: gMesh, kind: 'grenade',
    x: muzzlePos.x, y: muzzlePos.y, z: muzzlePos.z,
    vx, vy, vz, life: fuseTime, by: hooks.mpLocalId(),
    fuse: fuseTime, cooked: cookTime > 0
  });
  hooks.mpWorldEvent({ t: 'wiener', kind: 'grenade', x: muzzlePos.x, y: muzzlePos.y, z: muzzlePos.z, vx, vy, vz, fuse: fuseTime });
  hooks.updateHUD();
}

export function traceSolid(x,y,z,X,Y,Z,source) {
  const candidates = source || querySolidBoxes(Math.min(x,X)-.01,Math.max(x,X)+.01,Math.min(z,Z)-.01,Math.max(z,Z)+.01);
  let nearestBox=null, nearestT=Infinity;
  for (const b of candidates) {
    if (b.dead) continue;
    const t=segmentBoxFraction(x,y,z,X,Y,Z,b);
    if(t!==null && (t<nearestT || (t===nearestT && b.order<nearestBox.order))) {
      nearestT=t; nearestBox=b;
    }
  }
  return {nearestBox,nearestT};
}
function segmentBoxFraction(x0, y0, z0, x1, y1, z1, box) {
  let enter = 0, exit = 1;
  for (const [start, end, min, max] of [[x0, x1, box.minX, box.maxX], [y0, y1, box.minY, box.maxY], [z0, z1, box.minZ, box.maxZ]]) {
    const delta = end - start;
    if (Math.abs(delta) < 1e-8) {
      if (start < min || start > max) return null;
      continue;
    }
    let a = (min - start) / delta, b = (max - start) / delta;
    if (a > b) [a, b] = [b, a];
    enter = Math.max(enter, a);
    exit = Math.min(exit, b);
    if (enter > exit) return null;
  }
  return enter >= 0 && enter <= 1 ? enter : null;
}

const glassOrigin = new THREE.Vector3(), glassDirection = new THREE.Vector3();

function groundHitFraction(x, y, z, end, floor) {
  if (end.y > floor(end.x, end.z)) return Infinity;
  let low = 0, high = 1;
  for (let i = 0; i < 10; i++) {
    const t = (low + high) / 2;
    if (y + (end.y - y) * t > floor(x + (end.x - x) * t, z + (end.z - z) * t)) low = t;
    else high = t;
  }
  return high;
}

function markSolidHit(point, box, floor) {
  const normal = new THREE.Vector3();
  if (box) {
    let closest = Infinity;
    for (const axis of ['X', 'Y', 'Z']) {
      const value = point[axis.toLowerCase()];
      for (const side of ['min', 'max']) {
        const distance = Math.abs(value - box[side + axis]);
        if (distance >= closest) continue;
        closest = distance;
        normal.set(0, 0, 0);
        normal[axis.toLowerCase()] = side === 'min' ? -1 : 1;
      }
    }
  } else {
    const {x, z} = point;
    point.y = floor(x, z);
    const dx = floor(x - .05, z) - floor(x + .05, z);
    const dz = floor(x, z - .05) - floor(x, z + .05);
    normal.set(dx, .1, dz).normalize();
  }
  markWorldHit(worldRoot, point, normal, box);
}

function hitProp(prop, mesh, start, projectile, fraction) {
  const end = projectile.mesh.position;
  if (projectile.weaponId !== 'relay') {
    const direction = glassDirection.subVectors(end, start);
    const length = direction.length();
    markPropHit(prop, mesh, start, direction.normalize(), length + .2);
  }
  end.lerpVectors(start, end, fraction);
  projectile.x = end.x;
  projectile.y = end.y;
  projectile.z = end.z;
}

export function updateProjectileWieners(dt) {
  pruneWorldMarks(isIndexedBox);
  stepWeaponSystems(dt);
  bursts.update(dt);
  updateCharges(dt);

  const authority = !hooks.mpIsGuest();
  const akDamage = RIGHT_WEAPONS.ak47.damage;

  for (let i = projectileWieners.length - 1; i >= 0; i--) {
    const w = projectileWieners[i];
    const x0 = w.x, y0 = w.y, z0 = w.z;
    const rocket = w.kind === 'rocket';
    const bullet = rocket || w.kind === 'bullet';
    const damage = Number.isFinite(w.damage) ? w.damage : akDamage;
    const weaponName = RIGHT_WEAPONS[w.weaponId]?.name || 'AK-47';
    const pulse=w.weaponId==='relay';
    const gravity = rocket || pulse ? 0 : bullet ? 9.2 : 15.8;
    w.life -= dt;
    w.vy -= gravity * dt;
    w.x += w.vx * dt;
    w.y += w.vy * dt;
    w.z += w.vz * dt;
    w.mesh.position.set(w.x, w.y, w.z);
    w.mesh.lookAt(w.x + w.vx, w.y + w.vy, w.z + w.vz);

    if (rocket && !authority) {
      // Guests only animate. The host sends the exact impact point.
      if (w.life < -1) removeProjectile(i);
      continue;
    }
    let impacted = false;
    let {nearestBox, nearestT} = traceSolid(x0,y0,z0,w.x,w.y,w.z);
    const floor = y0 < -1 ? sewerFloor : terrainH;
    if (bullet && !pulse) {
      const groundT = groundHitFraction(x0, y0, z0, w, floor);
      if (groundT < nearestT) {
        nearestT = groundT;
        nearestBox = null;
      }
    }
    const dxs=w.x-x0, dzs=w.z-z0, span=dxs*dxs+dzs*dzs;
    let first=null, firstT=nearestT;
    const kingpinTarget = hooks.kingpinTarget?.();
    const infected = hooks.arenaTargets?.();
    const projectileTargets = infected?.length || kingpinTarget
      ? [...npcs,...(infected || []),...(kingpinTarget?[kingpinTarget]:[])] : npcs;
    for (let n = 0; n < projectileTargets.length; n++) {
      const npc = projectileTargets[n];
      if (!npc.spawned || npc.asleep) continue;
      const t=span<1e-8?0:Math.min(1,Math.max(0,((npc.x-x0)*dxs+(npc.z-z0)*dzs)/span));
      if (t>=firstT) continue;
      const dx=x0+dxs*t-npc.x, dz=z0+dzs*t-npc.z;
      if(dx*dx+dz*dz>=.5184) continue;
      const ny=npc.y??npc.mesh?.position.y??.18, hitY=y0+(w.y-y0)*t;
      if(hitY<ny||hitY>ny+1.95) continue;
      first=npc; firstT=t;
    }
    // Sweep in each cat's local frame so a fast round cannot skip the body.
    if (!w.net) for (const a of tigers) {
      if (a.state==='dead') continue;
      const c=Math.cos(a.yaw),s=Math.sin(a.yaw);
      const x=x0-a.x,z=z0-a.z, X=w.x-a.x,Z=w.z-a.z;
      const t=segmentBoxFraction(x*c-z*s,y0,x*s+z*c,X*c-Z*s,w.y,X*s+Z*c,
        {minX:-.37,maxX:.37,minY:a.y,maxY:a.y+1.52,minZ:-.89,maxZ:1.48});
      if (t!==null && t<firstT) {first=a;firstT=t;}
    }
    if (bullet && !w.net) {
      for (const prop of hooks.lairExplosives?.() ?? []) {
        if (!prop.mesh.visible) continue;
        const t = segmentBoxFraction(x0,y0,z0,w.x,w.y,w.z,prop);
        if (t !== null && t < firstT) { first = prop; firstT = t; }
      }
    }
    // Use the same swept segment for all players, including the host when
    // receiving a guest round. A wall closer than the target blocks the hit.
    if (authority && hooks.inArena?.() && bullet && !rocket) {
      const targets = hooks.mpTargets();
      if (w.by !== hooks.mpLocalId()) targets.push({...player,id:hooks.mpLocalId()});
      for (const p of targets) {
        if (p.id === w.by || p.inCar) continue;
        const t = segmentBoxFraction(x0,y0,z0,w.x,w.y,w.z,{
          minX:p.x-.4,maxX:p.x+.4,minY:p.y,maxY:p.y+(p.height||1.85),
          minZ:p.z-.4,maxZ:p.z+.4
        });
        if (t!==null && t<firstT) { firstT=t; first={kind:'opponent',id:p.id}; }
      }
    }
    if (rocket) {
      const targets = hooks.mpTargets();
      if (w.by !== hooks.mpLocalId() && !gameState.inCar) targets.push(player);
      for (const target of targets) {
        if (target.inCar || target.id === w.by) continue;
        const t = segmentBoxFraction(x0,y0,z0,w.x,w.y,w.z,{
          minX:target.x-.4,maxX:target.x+.4,minY:target.y,maxY:target.y+(target.height || 1.85),
          minZ:target.z-.4,maxZ:target.z+.4
        });
        if (t !== null && t < firstT) firstT = t;
      }
      const hit = hooks.hitVehicleWithProjectile?.(x0,y0,z0,w.x,w.y,w.z,0,Math.min(1,firstT),true);
      const t = hit?.t ?? firstT;
      if (Number.isFinite(t) || w.life <= 0) {
        const f = Math.min(1,t);
        const event = { t:'rocket_impact', shooter:w.by, seq:w.seq, car:hit?.v.uid,
          x:x0+dxs*f, y:y0+(w.y-y0)*f, z:z0+dzs*f };
        rocketImpact(event);
        hooks.mpWorldEvent(event);
      }
      continue;
    }
    if (first?.explosive) {
      hooks.explodeLairProp(first);
      impacted = true;
    } else if(first){
      const npc=first;
      w.x=x0+dxs*firstT; w.z=z0+dzs*firstT; w.y=y0+(w.y-y0)*firstT;
      if (npc.kind==='opponent') hooks.mpHitPlayer(npc.id,damage,weaponName,w.by);
      else if (npc.kind==='infected') hooks.hitInfected(npc,bullet ? damage : 48);
      else if (npc.kind==='tiger') hooks.damageWildlife(npc,bullet ? damage : RIGHT_WEAPONS.hotdog_shooter.damage,Math.atan2(w.vx,w.vz));
      else if (npc.kingpin) hooks.damageKingpin?.(bullet ? damage : 48);
      else if (authority) {
        const wasAwake = !npc.asleep;
        const prevStun=npc.stunTimer || 0;
        hooks.damageNpc(npc, bullet ? damage : 48, Math.atan2(w.vx, w.vz));
        if(pulse && !npc.asleep){
          if(npc.relayLock>0)npc.stunTimer=prevStun;
          else {npc.punchTimer=0;npc.commit=null;npc.stunTimer=.76;npc.relayLock=2.5;}
        }
        if (bullet) {
          if (wasAwake && npc.asleep) pushFeed(`${npc.name} DOWN — ${weaponName.toUpperCase()}`, 'border-l-amber-400');
        } else if (!npc.asleep) {
          pushFeed(`WIENER HIT ${npc.name}!`, 'border-l-amber-400');
        }
      }
      if(pulse){
        spawnParticles(w.x,w.y,w.z,0x64e9e3,9,3);
        sfx.playAt('pulse', w, 0.32, 0.8);
      }else if (bullet) {
        spawnParticles(w.x, w.y, w.z, 0xb91c1c, 6, 5.0);
        spawnParticles(w.x, w.y, w.z, 0xf8fafc, 2, 3.2);
        sfx.playAt('thud', w, 0.23, 1.22);
      } else {
        sfx.wienerSplat(w);
        spawnParticles(w.x, w.y, w.z, 0xb91c1c, 8, 5.5);
        spawnParticles(w.x, w.y, w.z, 0xfacc15, 5, 4.5);
      }
      impacted = true;
    }

    if (!impacted) {
      for (let c = smashableCrates.length - 1; c >= 0; c--) {
        const cr = smashableCrates[c];
        if (bullet) {
          if (nearestBox !== cr.box) continue;
          hitProp(cr, cr.mesh, glassOrigin.set(x0, y0, z0), w, nearestT);
        } else {
          if (Math.abs(w.x - cr.x) >= 0.72 || Math.abs(w.z - cr.z) >= 0.72) continue;
          if (w.y < cr.y || w.y > cr.y + 1.15) continue;
        }
        if (authority) {
          if (bullet) {
            cr.hp -= damage;
            spawnParticles(w.x, w.y, w.z, 0xd97706, 5, 4.5);
            sfx.playAt('thud', w, 0.28, 1.35);
            if (cr.hp <= 0) {
              sfx.smash(w);
              spawnParticles(cr.x, cr.y + 0.55, cr.z, 0x92400e, 12, 6.5);
              const lootRec = destroyCrate(cr, true);
              hooks.mpWorldEvent({
                t: 'crate_dead', netId: cr.netId, x: cr.x, y: cr.y, z: cr.z,
                loot: lootRec ? { netId: lootRec.netId, type: lootRec.type, id: lootRec.id, x: lootRec.x, y: lootRec.y, z: lootRec.z } : null
              });
            }
          } else {
            sfx.smash(w);
            spawnParticles(cr.x, cr.y + 0.55, cr.z, 0xd97706, 12, 6.5);
            const lootRec = destroyCrate(cr, true);
            hooks.mpWorldEvent({
              t: 'crate_dead', netId: cr.netId, x: cr.x, y: cr.y, z: cr.z,
              loot: lootRec ? { netId: lootRec.netId, type: lootRec.type, id: lootRec.id, x: lootRec.x, y: lootRec.y, z: lootRec.z } : null
            });
            pushFeed('CRATE SMASHED BY WIENER!', 'border-l-amber-400');
          }
        } else {
          spawnParticles(w.x, w.y, w.z, 0xd97706, 6, 4.5);
        }
        impacted = true;
        break;
      }
    }

    if (!impacted) {
      for (let b = hazardBarrels.length - 1; b >= 0; b--) {
        const br = hazardBarrels[b];
        if (bullet) {
          if (nearestBox !== br.box) continue;
          hitProp(br, br.mesh, glassOrigin.set(x0, y0, z0), w, nearestT);
        } else {
          const dx = w.x - br.x, dz = w.z - br.z;
          if (dx * dx + dz * dz >= 0.4225) continue;
          if (w.y < br.y || w.y > br.y + 1.25) continue;
        }
        if (authority) {
          if (bullet) {
            br.hp -= damage;
            spawnParticles(w.x, w.y, w.z, 0xfbbf24, 5, 5.0);
            if (br.hp <= 0) detonateBarrel(br);
          } else {
            detonateBarrel(br);
          }
        } else {
          spawnParticles(w.x, w.y, w.z, 0xf97316, 8, 5);
        }
        impacted = true;
        break;
      }
    }

    if (!impacted) {
      for (const lp of lampPosts) {
        if (lp.state !== 'standing') continue;
        if (bullet) {
          if (nearestBox !== lp.boxRef) continue;
          hitProp(lp, lp.pivot, glassOrigin.set(x0, y0, z0), w, nearestT);
        } else {
          const dx = w.x - lp.x, dz = w.z - lp.z;
          if (dx * dx + dz * dz >= 0.2025) continue;
          const lpY = lp.pivot ? lp.pivot.position.y : 0.18;
          if (w.y < lpY || w.y > lpY + 4.42) continue;
        }
        if (authority) hooks.knockOverLamppost(lp, Math.atan2(w.vx, w.vz), 8.5);
        else hooks.mpWorldEvent({ t: 'lamp_hit', i: lampPosts.indexOf(lp), yaw: Math.atan2(w.vx, w.vz), speed: 8.5 });
        if (bullet) spawnParticles(w.x, w.y, w.z, 0xfbbf24, 5, 5.5);
        impacted = true;
        break;
      }
    }

    if (!impacted && authority && !hooks.inArena?.()) {
      for (const t of hooks.mpTargets()) {
        if (t.inCar || t.id===w.by || nearestT<=1) continue;
        const dx = w.x - t.x, dz = w.z - t.z;
        if (dx * dx + dz * dz >= 0.5625) continue;
        if (w.y < t.y || w.y > t.y + 1.95) continue;
        hooks.mpHitPlayer(t.id, bullet ? damage : 48, bullet ? `${weaponName.toUpperCase()} FIRE` : 'WIENER STRIKE');
        if (bullet) spawnParticles(w.x, w.y, w.z, 0xb91c1c, 6, 5.0);
        else { sfx.wienerSplat(w); spawnParticles(w.x, w.y, w.z, 0xb91c1c, 8, 5.5); }
        impacted = true;
        break;
      }
    }

    if (!impacted) {
      if ((!bullet || pulse) && w.y <= 0.18) {
        impacted = true;
        if (pulse) sfx.playAt('pulse', w, 0.32, 0.8);
        else sfx.wienerSplat(w);
        spawnParticles(w.x, 0.24, w.z, 0xb91c1c, 6, 4.2);
        spawnParticles(w.x, 0.24, w.z, 0xfacc15, 4, 3.5);
      } else {
        if (bullet && hooks.hitVehicleWithProjectile?.(x0, y0, z0, w.x, w.y, w.z, damage, nearestT)) {
          impacted = true;
        } else if (Number.isFinite(hitWindow(
          glassOrigin.set(x0,y0,z0), glassDirection.set(dxs,w.y-y0,dzs).normalize(),
          Math.hypot(dxs,w.y-y0,dzs)*Math.min(nearestT, 1)+(nearestBox ? .3 : 0), false, false))) {
          impacted = true;
        } else if (Number.isFinite(nearestT)) {
          w.x = x0 + (w.x - x0) * nearestT;
          w.y = y0 + (w.y - y0) * nearestT;
          w.z = z0 + (w.z - z0) * nearestT;
          w.mesh.position.set(w.x, w.y, w.z);
          impacted = true;
          if(pulse){
            spawnParticles(w.x,w.y,w.z,0x5be9e3,8,3.4);
            sfx.playAt('pulse', w, 0.32, 0.8);
          } else if (bullet) {
            markSolidHit(w.mesh.position, nearestBox, floor);
            if (!nearestBox) {
              spawnParticles(w.x, w.mesh.position.y, w.z, 0x9ca3af, 4, 2.6);
              sfx.playAt('hit', w.mesh.position, 0.22, 1.48);
            } else {
              const timber=/wood|tree|crate|bench|door/.test(nearestBox.tag);
              const metal=/lamp|hydrant|rail|metal|gate/.test(nearestBox.tag);
              spawnParticles(w.x,w.y,w.z,timber?0xbc8555:metal?0xffca5c:0xb6b2a8,metal?6:4,metal?5.5:2.7);
              sfx.playAt(metal ? 'metal' : timber ? 'thud' : 'hit', w, 0.29, metal ? 1.6 : timber ? 1.08 : 1.42);
            }
          } else {
            sfx.wienerSplat(w);
            spawnParticles(w.x, w.y, w.z, 0xb91c1c, 6, 4.2);
            spawnParticles(w.x, w.y, w.z, 0xfacc15, 4, 3.5);
          }
        }
      }
    }

    if (impacted || w.life <= 0) {
      worldRoot.remove(w.mesh);
      freeGeo(w.mesh);
      projectileWieners.splice(i, 1);
    }
  }
}

let treatment = null;

export function stepTreatment(dt, cancel) {
  if (!treatment) return null;
  const use = treatment;
  const index = gameState.leftHotbar.indexOf(use.slot);
  if (cancel || gameState.hp <= 0 || (!use.done && (index < 0 || use.slot.count <= 0))) {
    treatment = null;
    return null;
  }
  use.time += dt;
  if (!use.done && use.time >= 1.94) {
    use.done = true;
    if (gameState.hp < gameState.maxHp) consumeLeftItem(index);
  }
  if (use.time >= 2.55) treatment = null;
  return treatment?.time ?? null;
}

export function useLeftHandItem(slotIndex = gameState.activeLeftSlot) {
  if (treatment) return;
  const slot = gameState.leftHotbar[slotIndex];
  if (slot?.id === 'medkit' && gameState.hp < gameState.maxHp && gameState.hp > 0 &&
      !gameState.inCar) {
    treatment = { slot, time: 0, done: false };
    return;
  }
  consumeLeftItem(slotIndex);
}

function consumeLeftItem(slotIndex) {
  const slot = gameState.leftHotbar[slotIndex];
  if (!slot) return;
  const item = LEFT_ITEMS[slot.id];
  if (!item) return;
  player.leftUseTimer = 0.32;
  if (item.id === 'detonator') {
    if (slotIndex !== gameState.activeLeftSlot || gameState.inventoryOpen) return;
    const trigger = () => {
      let nearest = null, distance = Infinity;
      function explode(position,vehicle) {
        const d = Math.hypot(position.x-player.x,position.y-player.y-.8,position.z-player.z);
        if (d < distance) { nearest = position; distance = d; }
        chargeBlast(position,vehicle);
      }
      const placed = detonatePlacedProps(explode);
      const mission = hooks.detonateMission?.(explode);
      if (nearest) {
        shakeGround(distance);
        sfx.explosion(nearest);
        hooks.blastKnockback?.(nearest);
      }
      return placed || mission;
    };
    if (hooks.squeezeDetonator) hooks.squeezeDetonator(trigger);
    else trigger();
    return;
  }
  if (item.id === 'surfboard') {
    gameState.activeLeftSlot = slotIndex;
    gameState.boardReady = !gameState.boardReady;
    hooks.syncEquippedMeshes();
    hooks.updateHUD();
    pushFeed(gameState.boardReady ? 'BOARD READY  |  [WASD] SURF IN WATER' : 'BOARD STOWED', 'border-l-cyan-400');
    return;
  }
  if (item.id === 'flashlight') {
    gameState.flashlightOn = !gameState.flashlightOn;
    sfx.uiClick();
    hooks.syncEquippedMeshes();
    pushFeed(`FLASHLIGHT ${gameState.flashlightOn ? 'ON' : 'OFF'}`, 'border-l-yellow-400');
    return;
  }
  if (item.id === 'gas_can') {
    // Filling the vehicle is handled by the input/main layer (needs the active
    // car + pump state); it returns true when the can was emptied into a car.
    if (hooks.useGasCan && hooks.useGasCan(slotIndex)) {
      player.leftUseTimer = 0.32;
      sfx.heal();
      flashEdge('rgba(249, 115, 22, 0.32)');
    }
    return;
  }
  if (item.id === 'medkit') {
    if (gameState.hp >= gameState.maxHp) {
      pushFeed('HEALTH ALREADY FULL', 'border-l-slate-400');
      return;
    }
    gameState.hp = Math.min(gameState.maxHp, gameState.hp + 40);
    sfx.heal();
    flashEdge('rgba(16, 185, 129, 0.35)');
    pushFeed('USED MEDKIT (+40 HEALTH)', 'border-l-emerald-400');
  } else if (item.id === 'soda') {
    gameState.stamina = Math.min(200, gameState.stamina + 65);
    gameState.speedBoostTimer = 7.5;
    sfx.heal();
    flashEdge('rgba(56, 189, 248, 0.35)');
    pushFeed('DRANK ENERGY DRINK (+STAMINA & SPEED)', 'border-l-sky-400');
  } else if (item.id === 'burger') {
    gameState.hp = Math.min(gameState.maxHp, gameState.hp + 20);
    gameState.stamina = Math.min(200, gameState.stamina + 20);
    sfx.heal();
    flashEdge('rgba(245, 158, 11, 0.32)');
    pushFeed('ATE STREET BURGER (+20 HP / +20 STAM)', 'border-l-amber-400');
  } else if (item.id === 'apple') {
    gameState.hp = Math.min(gameState.maxHp, gameState.hp + 12);
    gameState.stamina = Math.min(200, gameState.stamina + 8);
    sfx.heal();
    flashEdge('rgba(239, 68, 68, 0.28)');
    pushFeed('ATE FRESH APPLE (+12 HP / +8 STAM)', 'border-l-red-400');
  } else if (item.id === 'cereal') {
    gameState.hp = Math.min(gameState.maxHp, gameState.hp + 24);
    gameState.stamina = Math.min(200, gameState.stamina + 14);
    sfx.heal();
    flashEdge('rgba(250, 204, 21, 0.30)');
    pushFeed('ATE CEREAL (+24 HP / +14 STAM)', 'border-l-amber-400');
  } else if (item.id === 'bear_meat') {
    gameState.hp = Math.min(gameState.maxHp, gameState.hp + 35);
    gameState.stamina = Math.min(200, gameState.stamina + 15);
    sfx.heal();
    flashEdge('rgba(139, 69, 19, 0.35)');
    pushFeed('ATE BEAR MEAT (+35 HP / +15 STAM)', 'border-l-amber-400');
  } else if (item.id === 'deer_meat') {
    gameState.hp = Math.min(gameState.maxHp, gameState.hp + 25);
    gameState.stamina = Math.min(200, gameState.stamina + 10);
    sfx.heal();
    flashEdge('rgba(160, 82, 45, 0.35)');
    pushFeed('ATE VENISON (+25 HP / +10 STAM)', 'border-l-amber-400');
  } else if (item.id === 'bear_hide' || item.id === 'deer_hide') {
    pushFeed(`${item.name.toUpperCase()} IS A CRAFTING MATERIAL`, 'border-l-slate-400');
    return;       
  }
  slot.count -= 1;
  if (slot.count <= 0) {
    gameState.leftHotbar[slotIndex] = null;
  }
  hooks.syncEquippedMeshes();
  hooks.updateHUD();
  if (gameState.inventoryOpen) hooks.renderInventoryModal();
}

export function addDynamite(count) {
  gameState.dynamiteCount += count;
  if (!gameState.rightWeapons.includes('dynamite')) gameState.rightWeapons.push('dynamite');
}

export function addLeftItemToBag(id, qty = 1) {
  if (id === 'cash') {
    gameState.cash += 100 * qty;
    return true;
  }
  if (!Object.hasOwn(LEFT_ITEMS, id)) return false;
  for (let i = 0; i < gameState.leftHotbar.length; i++) {
    if (gameState.leftHotbar[i] && gameState.leftHotbar[i].id === id) {
      gameState.leftHotbar[i].count += qty;
      return true;
    }
  }
  for (let i = 0; i < gameState.leftHotbar.length; i++) {
    if (!gameState.leftHotbar[i]) {
      gameState.leftHotbar[i] = { id, count: qty };
      return true;
    }
  }
  return false;
}

export function collectPickup(pickup) {
  const { type, id } = pickup;
  if (type === 'right') {
    if (!grantRightWeapon(id, { equip: true, announce: false })) return false;
    pushFeed('EQUIPPED ' + RIGHT_WEAPONS[id].name.toUpperCase(), 'border-l-amber-400');
  } else {
    if (!addLeftItemToBag(id)) return false;
    if (id === 'cash') {
      pushFeed('+$100', 'border-l-emerald-400');
    } else {
      hooks.syncEquippedMeshes();
      pushFeed('COLLECTED ' + LEFT_ITEMS[id].name.toUpperCase(), 'border-l-sky-400');
    }
    hooks.updateHUD();
  }
  sfx.pickup(pickup.group?.position ?? pickup);
  return true;
}

export function dropLeftSlot(slotIndex) {
  const slot = gameState.leftHotbar[slotIndex];
  if (!slot || slot.id === 'detonator') return;
  const fwdX = -Math.sin(player.yaw);
  const fwdZ = -Math.cos(player.yaw);
  const dx = player.x + fwdX * 1.4, dz = player.z + fwdZ * 1.4;
  if (hooks.mpIsGuest()) {
    hooks.mpWorldEvent({ t: 'pickup_drop', type: 'left', id: slot.id, x: dx, y: player.y, z: dz });
  } else {
    const rec = spawnWorldPickup('left', slot.id, dx, player.y, dz);
    hooks.mpWorldEvent({ t: 'pickup_spawn', netId: rec.netId, type: 'left', id: slot.id, x: dx, y: player.y, z: dz });
  }
  slot.count -= 1;
  if (slot.count <= 0) gameState.leftHotbar[slotIndex] = null;
  sfx.playAt('thud', { x: dx, y: player.y, z: dz }, 0.23, 1.14);
  hooks.syncEquippedMeshes();
  hooks.updateHUD();
  if (gameState.inventoryOpen) hooks.renderInventoryModal();
}

export function buildCrateMesh() {
  const holder = new THREE.Group();
  const mesh = new THREE.Mesh(boxGeo(1.05, 1.05, 1.05), crateMat);
  mesh.position.y = 0.525;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  holder.add(mesh);
  return holder;
}

export function buildBarrelMesh() {
  const holder = new THREE.Group();
  const mesh = new THREE.Mesh(cylGeo(0.42, 0.42, 1.15, 10), barrelMat);
  mesh.position.y = 0.575;
  mesh.castShadow = true;
  holder.add(mesh);
  return holder;
}
