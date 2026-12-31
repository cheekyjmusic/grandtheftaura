// Upper city streets and buildings, using the same enterable prefabs as Sunnyvale.
import { planHeight as H, addZone } from './worldPlan.js';
import { HOUSE_PALETTE as P } from './worldObjects/cityKitData.js';
import { UPPER, RAMP_PTS, upperInside } from './upperCity.js';

export function genUpper() {
  const ROADS = [], PLACEMENTS = [];
  let n = 0;
  const road = (pts, name) => ROADS.push({ id: `rd/up_${ROADS.length}`, prefab: 'road_ribbon', at: [0, 0],
    halfW: 6, dy: .12, samples: pts.length * 4, uvScale: 8, color: 0x3a3f45, name, pts });
  const curve = i => x => UPPER.z - 165 + i * 82 + 17 * Math.sin(x * .012 + i * 1.7);
  const streets = [0, 1, 2, 3, 4].map(curve);
  streets.forEach(f => road(Array.from({ length: 55 }, (_, k) => [-1390 + k * 20, f(-1390 + k * 20)]), 'Upper City street'));
  road([...RAMP_PTS, [-1340, streets[3](-1340)]], 'Cliff Road');

  const walls = [0xd8c7a8, 0xc9d6df, 0xd9a58b, 0xb7c4a1, 0xece7de];
  streets.forEach((f, s) => {
    for (let x = -1360; x <= -340; x += 30) {
      for (const side of [-1, 1]) {
        const downtown = Math.abs(x - UPPER.x) < 230 && s > 0 && s < 4;
        const w = downtown ? 22 : 10 + (n % 3), d = downtown ? 14 : 9;
        const px = x + 7 * Math.sin(n * 2.4), z = f(px) + side * (17 + (n % 4));
        n++;
        if (upperInside(px, z) < 24 || (px < -1310 && s < 4)) continue;
        PLACEMENTS.push({ id: `up/n_${n}`, prefab: downtown ? 'bld_block' : 'bld_house',
          at: [px, z], y: H(px, z) + .15, validate: false, w, d, wall: walls[n % 5],
          floors: downtown ? 3 + (n % 5) : 2, ry: side > 0 ? Math.PI : 0,
          ...(downtown ? { style: 'stucco', awning: 0x2f6690 } : { roof: P.roofs[n % P.roofs.length] }) });
      }
      if (x % 90 === 0) PLACEMENTS.push({ id: `up/l_${n}`, prefab: 'prop_lamppost',
        at: [x + 15, f(x + 15) + 7.5], y: H(x + 15, f(x + 15) + 7.5), validate: false });
    }
  });
  addZone('UPPER CITY', UPPER.x - UPPER.rx, UPPER.x + UPPER.rx, UPPER.z - UPPER.rz, UPPER.z + UPPER.rz, 2);
  return { ROADS, PLACEMENTS };
}
