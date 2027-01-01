// Upper city streets and buildings, using the same enterable prefabs as Sunnyvale.
import { planHeight as H, addZone } from './worldPlan.js';
import { HOUSE_PALETTE as P } from './worldObjects/cityKitData.js';
import { UPPER, RAMP_PTS, upperInside, CATHEDRAL } from './upperCity.js';

export function genUpper() {
  const ROADS = [], PLACEMENTS = [];
  let n = 0;
  const road = (pts, name) => ROADS.push({ id: `rd/up_${ROADS.length}`, prefab: 'road_ribbon', at: [0, 0],
    halfW: 6, dy: .12, samples: pts.length * 4, uvScale: 8, color: 0x3a3f45, name, pts });
  const curve = i => x => UPPER.z - 165 + i * 82 + 17 * Math.sin(x * .012 + i * 1.7);
  const streets = [0, 1, 2, 3, 4].map(curve);
  streets.forEach(f => road(Array.from({ length: 55 }, (_, k) => [-1390 + k * 20, f(-1390 + k * 20)]), 'Upper City street'));
  road([...RAMP_PTS, [-1340, streets[3](-1340)]], 'Cliff Road');
  const { x: cx, z: cz } = CATHEDRAL;
  PLACEMENTS.push({ id: 'up/cathedral', prefab: 'cathedral', at: [cx, cz], w: 38, d: 50,
    baseY: 'maxTerrain+0.12', name: 'ST. AURA CATHEDRAL', cullR: 150 });
  road([[cx, streets[0](cx)], [cx, cz + 50], [cx, cz + 28]], 'Cathedral Approach');

  const walls = [0xd8c7a8, 0xc9d6df, 0xd9a58b, 0xb7c4a1, 0xece7de];
  streets.forEach((f, s) => {
    for (let x = -1360; x <= -340; x += 30) {
      for (const side of [-1, 1]) {
        const downtown = Math.abs(x - UPPER.x) < 230 && s > 0 && s < 4;
        const w = downtown ? 22 : 10 + (n % 3), d = downtown ? 14 : 11;
        const px = x + 7 * Math.sin(n * 2.4), z = f(px) + side * (17 + (n % 4));
        n++;
        if (s === 0 && side < 0 && Math.abs(px - cx) < 18) continue;
        if (upperInside(px, z) < 24 || (px < -1310 && s < 4)) continue;
        PLACEMENTS.push({ id: `up/n_${n}`, prefab: downtown ? 'bld_block' : 'bld_house',
          at: [px, z], y: H(px, z) + .15, validate: false, w, d, wall: walls[n % 5],
          floors: downtown ? 3 + (n % 5) : 2, ry: side > 0 ? Math.PI : 0,
          ...(downtown ? { style: 'stucco', awning: 0x2f6690 } : { district:'garden', setback:5, variant:['gable','hip','flat'][n%3], roof: P.roofs[n % P.roofs.length] }) });
      }
      if (x % 90 === 0) PLACEMENTS.push({ id: `up/l_${n}`, prefab: 'prop_lamppost',
        at: [x + 15, f(x + 15) + 7.5], y: H(x + 15, f(x + 15) + 7.5), validate: false });
    }
  });
  // Plant shade trees beside residential yards, clear of the cliff road,
  // adjacent buildings and drives on the inside of street bends.
  for (const home of PLACEMENTS.filter(p=>p.prefab==='bld_house')) {
    const [px,pz]=home.at;
    if (px < -1310 || Math.sin(px*1.2+pz)<-.25) continue;
    const x=px+Math.cos(home.ry)*(home.w/2+2.8), z=pz+Math.sin(px)*3;
    if (upperInside(x,z)<14 || streets.some(f=>Math.abs(f(x)-z)<9)) continue;
    if (PLACEMENTS.some(p=>Math.abs(p.at[0]-x)<(p.w||3)/2+2.5 &&
        Math.abs(p.at[1]-z)<(p.d||3)/2+3)) continue;
    PLACEMENTS.push({id:home.id+'_shade',prefab:'prop_tree',at:[x,z],y:H(x,z),
      s:.92+.29*Math.sin(z*.4),variant:Math.cos(x)>.35?'birch':'oak',validate:false});
  }
  addZone('UPPER CITY', UPPER.x - UPPER.rx, UPPER.x + UPPER.rx, UPPER.z - UPPER.rz, UPPER.z + UPPER.rz, 2);
  return { ROADS, PLACEMENTS };
}
