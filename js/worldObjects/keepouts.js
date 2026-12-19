// =============================================================================
// worldObjects/keepouts.js — SCATTER EXCLUSION VOLUMES
//
// Leaf module: ZERO imports. This is deliberate — worldTerrain, worldRoads and
// worldObjects/index all need to publish keep-outs, and index.js transitively
// imports worldTerrain. Putting the list here breaks that cycle.
//
// Publishers: road_loop / road_ribbon / road_run / river_system / pullout.
// Consumer:   expandScatters({ filter:{ avoid:'keepouts' } }).
// =============================================================================
const keepouts = [];
const buckets = new Map();
const cell = 32;
function visitBounds(x, z, r, visit) {
  const right = Math.floor((x + r) / cell), bottom = Math.floor((z + r) / cell);
  for (let i = Math.floor((x - r) / cell); i <= right; i++) {
    for (let j = Math.floor((z - r) / cell); j <= bottom; j++) {
      if (visit(i * 65536 + j)) return true;
    }
  }
  return false;
}

export function addKeepout(x, z, r, tag = '') {
  if (!Number.isFinite(x) || !Number.isFinite(z) || !(r > 0)) return keepouts.length;
  if (!Number.isFinite(r)) return keepouts.length;
  const entry = { x, z, r, tag };
  keepouts.push(entry);
  visitBounds(x, z, r, key => {
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(entry);
  });
  return keepouts.length;
}

/** Publish a keep-out every `step` metres along a polyline. */
export function addKeepoutPath(pts, r, tag = '', step = 1) {
  const n = Math.max(1, Math.round(step));
  for (let i = 0; i < pts.length; i += n) addKeepout(pts[i].x, pts[i].z, r, tag);
  return keepouts.length;
}

export function clearKeepouts() { keepouts.length = 0; buckets.clear(); }

export function keepoutClear(x, z, r = 0) {
  return !visitBounds(x, z, r, key => {
    const nearby = buckets.get(key);
    if (!nearby) return false;
    for (const k of nearby) {
      const dx = x - k.x, dz = z - k.z, rr = k.r + r;
      if (dx * dx + dz * dz < rr * rr) return true;
    }
    return false;
  });
}

export function allKeepouts() { return keepouts; }
export function keepoutCount() { return keepouts.length; }

export default { addKeepout, addKeepoutPath, clearKeepouts, keepoutClear, allKeepouts, keepoutCount };