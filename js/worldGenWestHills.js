// Sunnyvale West Hills: winding streets that follow the natural terrain.
import { planHeight as H, addZone, HILLS_DX } from './worldPlan.js';
import { HOUSE_PALETTE as P } from './worldObjects/cityKitData.js';

export function genWestHills(taken, roads) {
  const ROADS = [], PLACEMENTS = [];
  let n = 0, seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = a => a[Math.floor(rnd() * a.length)];
  const r = v => Math.round(v * 100) / 100;
  const streets = [];
  for (let i = 0; i < 8; i++) {
    const pts = [];
    for (let x = -120; x >= -580; x -= 20) {
      const bend = Math.min(1, (-120 - x) / 80);    // leave Sunnyvale square-on
      pts.push([x+HILLS_DX, r([-456,-360,-270,-216,-120,-24,24,72][i] + bend * (24 * Math.sin(x * .017 + i * 1.9) + 10 * Math.sin(x * .047 + i)))]);
    }
    // Keep the through streets above the villas and the Ridgeline towers.
    for (const p of pts) {
      if (p[0] > -690 || p[0] < -910) continue;
      if (i === 4) p[1] = Math.max(p[1], -101);
      if (i === 5) p[1] = Math.max(p[1], -14);
    }
    streets.push(pts);
  }
  const avenue = [];
  for (let z = -440; z <= 140; z += 20) avenue.push([HILLS_DX+r(-355 + 38 * Math.sin(z * .013) + 12 * Math.sin(z * .041)), z]);
  for (const p of avenue) {
    if (p[1] >= -180 && p[1] <= -100) p[0] = -833;
    if (p[1] >= -80 && p[1] <= 0) p[0] = -858;
  }
  streets.push(avenue);

  const near = (pts, x, z, gap) => pts.some(p => Math.hypot(p[0] - x, p[1] - z) < gap);
  const oldRoads = roads.flatMap(row => row.pts ?? []);
  const lots = [];
  // Clear of existing buildings (by footprint), roads and the new houses.
  const free = (x, z, pad) =>
    !taken.some(p => Math.abs(p.at?.[0] - x) < (p.w ?? 3) / 2 + pad && Math.abs(p.at?.[1] - z) < (p.d ?? 3) / 2 + pad)
    && !near(oldRoads, x, z, pad + 8) && !near(lots, x, z, pad * 2);
  const ground = (x, z, w, d) => {
    const h = [];
    for (const i of [-.5, 0, .5]) for (const k of [-.5, 0, .5]) h.push(H(x + i * w, z + k * d));
    return { lo: Math.min(...h), hi: Math.max(...h) };
  };
  const add = (prefab, x, z, y, extra = {}) =>
    PLACEMENTS.push({ id: `wh/n_${n++}`, prefab, at: [r(x), r(z)], y: r(y), validate: false, ...extra });

  streets.forEach((pts, s) => {
    ROADS.push({ id: `rd/wh_${s}`, prefab: 'road_ribbon', at: [0, 0], halfW: 5, dy: .12,
      samples: pts.length * 4, uvScale: 8, color: 0x3a3f45, name: 'West Hills road', pts });
  });
  const sampled = streets.map(pts => pts.slice(1).flatMap((b, i) =>
    [0, .25, .5, .75].map(t => [pts[i][0] + (b[0] - pts[i][0]) * t, pts[i][1] + (b[1] - pts[i][1]) * t])));
  const all = sampled.flat();

  for (const pts of sampled) {
    for (let i = 2; i < pts.length - 2; i += 2) {
      const [ax, az] = pts[i - 1], [bx, bz] = pts[i + 1], len = Math.hypot(bx - ax, bz - az);
      for (const side of [-1, 1]) {
        const set = 13.5 + rnd() * 6;
        const nx = -(bz - az) / len * side, nz = (bx - ax) / len * side;
        const x = pts[i][0] + nx * set, z = pts[i][1] + nz * set;
        const w = r(9 + rnd() * 3), d = r(8.5 + rnd() * 2.5);
        const g = ground(x, z, w, d);
        if (g.lo < .1 || g.hi - g.lo > .7 || near(all, x, z, 11.5) || !free(x, z, 6.5)) continue;
        // Front door faces the street; quarter turns keep colliders aligned.
        const ry = Math.round(Math.atan2(-nx, -nz) / (Math.PI / 2)) * (Math.PI / 2);
        lots.push([x, z]);
        add('lot', x, z, g.hi + .02, { w: r(w + .6), d: r(d + .6), h: r(g.hi - g.lo + .25), color: 0x9a948a });
        add('bld_house', x, z, g.hi + .04, { w, d, district:'hills', variant:Math.sin(x) > 0 ? 'hip' : 'gable', floors: rnd() < .35 ? 3 : 2,
          wall: pick([0xe8dcc0, 0xc9d6df, 0xd9a58b, 0xb7c4a1, 0xf1ece2]), roof: pick(P.roofs), ry });
        const tx = x + nx * 9, tz = z + nz * 9;
        if (rnd() < .5 && !near(all, tx, tz, 7)) add('prop_tree', tx, tz, H(tx, tz));
      }
      if (i % 12 === 2) {
        const x = pts[i][0] - (bz - az) / len * 6.5, z = pts[i][1] + (bx - ax) / len * 6.5;
        if (!near(all, x, z, 5.8)) add('prop_lamppost', x, z, H(x, z));
      }
    }
  }
  addZone('WEST HILLS', -600+HILLS_DX, -135+HILLS_DX, -450, 150, 2);
  return { ROADS, PLACEMENTS, houses: lots.length };
}
