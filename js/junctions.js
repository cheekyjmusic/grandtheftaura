// Signs and the traffic controller consume the same graded road approaches.
// Bucket by cross-street so a car only scans the intersections on its street.
const streets = new Map();
export const cityStopSetback = 5.2;
export function resetStops() { streets.clear(); }
const key = z => Math.floor(z / 24);
export function roadStops(row) {
  const stops = [];
  if (!row.ns || !row.ew) return stops;
  const { ns, ew } = row;
  for (const z of ew.at) for (const x of ns.at) {
    if (ns.gaps?.some(g => g.x === x && z > g.from && z < g.to)) continue;
    if (Math.abs(z - ns.c) > ns.d/2 + 1 || Math.abs(x - ew.c) > ew.d/2 + 1) continue;
    for (const dir of [-1,1]) {
      const line = x - dir * (ns.w/2 + (row.walks ? cityStopSetback : row.cross ? 4 : 2.2));
      if (Math.abs(line - ew.c) > ew.d/2 - 6) continue;
      const stop = { line, z, dir, width:ew.w/2 };
      stops.push(stop);
      for(let bin=key(z-stop.width);bin<=key(z+stop.width);bin++) {
        if(!streets.has(bin)) streets.set(bin, new Map());
        streets.get(bin).set(line + ',' + z + ',' + dir, stop);
      }
    }
  }
  return stops;
}

export function limitAtStop(car, speed, dt) {
  const bucket = streets.get(key(car.z));
  const forward = Math.sin(car.yaw);
  if (!bucket || Math.abs(forward) < .86) {
    car._lastStop = null;
    return speed;
  }
  const nose = car.isBus || car.isSemiTruck ? 5.8 : 2.6;
  let next = null, gap = 38;
  for (const s of bucket.values()) {
    if (forward * s.dir <= 0 || Math.abs(car.z-s.z) >= s.width) continue;
    const d = (s.line-car.x)*s.dir - nose;
    if (d >= -2 && d < gap) { next=s; gap=d; }
  }
  if(next !== car._lastStop) {
    car._lastStop=next;
    car._stopTime=0;
  }
  if (!next || car._stopTime >= .85) return speed;
  if (gap < .65) {
    if (Math.abs(car.speed) < .3) car._stopTime+=dt;
    return 0;
  }
  return Math.min(speed, Math.sqrt(11*gap), gap*2);
}
