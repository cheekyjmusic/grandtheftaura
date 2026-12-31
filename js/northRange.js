// Northern range: a long diagonal Sierra-style crest wrapped around Great Lake.
export const LAKE = { x: -330, z: -1450, rx: 330, rz: 180 };
export const NORTH_BOX = { x0: -1750, x1: 60, z0: -2050, z1: -850 };
const KEEP = [[-501, -1268], [-412, -1247], [-1141, -1527], [-1052, -1507]];  // existing mountain sites
const step = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export function northRange(x, z, h, fbm, landSDF) {
  const B = NORTH_BOX;
  if (x <= B.x0 || x >= B.x1 || z <= B.z0 || z >= B.z1) return h;
  const window = step(B.x0, B.x0 + 160, x) * (1 - step(B.x1 - 160, B.x1, x))
    * step(B.z0, B.z0 + 100, z) * (1 - step(B.z1 - 160, B.z1, z));
  let keep = 1;
  for (const [kx, kz] of KEEP) keep = Math.min(keep, step(60, 160, Math.hypot(x - kx, z - kz)));
  // Wobbled ellipse so the shoreline has bays and points.
  const e = Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz) + (fbm(x * .009, z * .009, 3) - .5) * .5;
  if (e < 1) return h + (Math.min(h, -1 - 7 * (1 - e)) - h) * keep;
  // Crest runs south-west to north-east, like the Sierra turned on the map.
  const ax = -1600, az = -950, bx = 0, bz = -1900;
  const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)));
  const off = Math.hypot(x - ax - (bx - ax) * t, z - az - (bz - az) * t) + (fbm(x * .004, z * .004, 3) - .5) * 160;
  const crest = 135 * Math.exp(-((off / 240) ** 2));
  const rim = 95 * Math.exp(-(((e - 1.75) / .55) ** 2));
  const ridged = .55 + .9 * (1 - Math.abs(fbm(x * .0085, z * .0085, 4) * 2 - 1));
  const rise = Math.max(crest, rim) * ridged * step(1, 1.45, e) * Math.max(step(0, 130, landSDF(x, z)), 1 - step(2, 2.4, e));   // the rim closes even over sea
  return h + Math.max(0, rise - h) * window * keep;
}
