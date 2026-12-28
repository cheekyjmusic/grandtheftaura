import { gameState } from './state.js';
import { forceChunkUpdateAt } from './physics.js';
import { vehicles, placeVehicle, resumeDriving, refitPanels, repairVehicle } from './vehicles.js';
import { canCustomize, customize, refreshLevels, setupCar } from './mechanicParts.js';
import { resetTrafficDriver } from './traffic.js';
import { restoreDispatchedAmbulance } from './ambulanceRespawn.js';

// World slots share the live fleet. Keep the spawn poses and original drivers
// so switching slots can put the previous world's cars back into circulation.
const spawns = new WeakMap();
const touched = new Set();

export function rememberVehicleSpawns() {
  for (const v of vehicles) {
    const { x, y, z, yaw, isTraffic, driver, trafficProgress } = v;
    spawns.set(v, { x, y, z, yaw, isTraffic, driver, trafficProgress });
  }
}

export function saveVehicles() {
  const active = gameState.inCar && !gameState.isPassenger ? vehicles[gameState.activeCarIndex] : null;
  const cars = [];
  let driving = null;
  for (const v of vehicles) {
    if (v.destroyed || v.despawned || (!v.serviced && v !== active)) continue;
    touched.add(v);
    const { x, y, z, yaw } = v.shopExit || v;
    cars.push({
      id: v.saveId, x, y, z, yaw, serviced: !!v.serviced,
      hp: v.shopExit ? v.maxHp : v.hp, fuel: v.fuel,
      custom: v.custom ? { ...v.custom.values } : undefined
    });
    if (v === active && v.entryAnim?.type !== 'exit') driving = v.saveId;
  }
  return { driving, cars };
}

function applyCustom(v, values) {
  if (!values || !canCustomize(v)) return;
  const custom = setupCar(v);
  for (const key of ['paint', 'exhaust']) {
    const value = values[key];
    if (typeof value === 'string' && (/^#[0-9a-f]{6}$/i.test(value) || (key === 'exhaust' && value === ''))) {
      customize(v, key, value);
    }
  }
  for (const [key, min, max] of [['tint', 0, 100], ['size', 92, 108], ['rim', 0, 3], ['wing', 0, 5], ['nitro', 0, 1]]) {
    const value = key === 'nitro' ? values[key] ?? 0 : values[key];
    if (Number.isInteger(value) && value >= min && value <= max && (key !== 'wing' || value || custom.factory.length)) {
      customize(v, key, value);
    }
  }
  refreshLevels(v);
}

function resetPreviousWorld() {
  for (const v of touched) {
    const spawn = spawns.get(v);
    if (!spawn || v.destroyed || v.despawned) continue;
    v.serviced = false;
    v.claimed = false;
    refitPanels(v);
    repairVehicle(v);
    v.fuel = v.maxFuel;
    if (v.custom) applyCustom(v, v.custom.original);
    placeVehicle(v, spawn.x, spawn.y, spawn.z, spawn.yaw);
    v.isTraffic = spawn.isTraffic;
    if (spawn.isTraffic) {
      v.trafficProgress = spawn.trafficProgress;
      v.speed = v.trafficSpeed;
      if (spawn.driver && !v.driver) resetTrafficDriver(v, spawn.driver);
    }
  }
  touched.clear();
}

export function restoreVehicles(saved) {
  resetPreviousWorld();
  if (!Array.isArray(saved?.cars)) return;
  const fleet = new Map(vehicles.map(v => [v.saveId, v]));
  let active;
  for (const data of saved.cars) {
    if (!data || ![data.x, data.y, data.z, data.yaw].every(Number.isFinite)) continue;
    const v = fleet.get(data.id) || restoreDispatchedAmbulance(data.id);
    if (!v || v.destroyed || v.despawned || touched.has(v)) continue;
    fleet.set(data.id, v);
    touched.add(v);
    v.serviced = data.serviced === true;
    v.isTraffic = false;
    v._routeOnly = false;
    if (v.driver) {
      v.driver.mesh.removeFromParent();
      v.driver = null;
    }
    refitPanels(v);
    repairVehicle(v);
    if (Number.isFinite(data.hp)) v.hp = Math.max(1, Math.min(data.hp, v.maxHp));
    if (Number.isFinite(data.fuel)) v.fuel = Math.max(0, Math.min(data.fuel, v.maxFuel));
    placeVehicle(v, data.x, data.y, data.z, data.yaw);
    applyCustom(v, data.custom);
    if (data.id === saved.driving) active = v;
  }
  if (active) {
    forceChunkUpdateAt(active.x, active.z);
    resumeDriving(active);
  }
}
