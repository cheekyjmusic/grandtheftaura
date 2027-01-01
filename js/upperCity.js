// The upper city: a raised northern headland with sheer sea cliffs and one road up.
export const UPPER = { x: -850, z: -2350, rx: 650, rz: 270, y: 40 };
export const CATHEDRAL = { x: -970, z: -2572, y: 38 };
const RAMP = { ax: -1480, az: -1640, bx: -1340, bz: -2110, y0: 3 };
export const RAMP_PTS = Array.from({ length: 13 }, (_, i) =>
  [RAMP.ax + (RAMP.bx - RAMP.ax) * i / 12, RAMP.az + (RAMP.bz - RAMP.az) * i / 12]);

// Metres inside the headland's edge (negative outside), with a ragged coastline.
export function upperInside(x, z) {
  const u = (x - UPPER.x) / UPPER.rx, v = (z - UPPER.z) / UPPER.rz;
  if (Math.abs(u) > 1.3 || Math.abs(v) > 1.3) return -100;
  const rag = 18 * Math.sin(x * .031 + z * .017) + 11 * Math.sin(x * .083 - z * .059);
  return (1 - Math.pow(u ** 4 + v ** 4, .25)) * UPPER.rz + rag;
}

export function upperHeight(x, z, h) {
  const sd = upperInside(x, z);
  if (sd > -7) {
    const top = UPPER.y + 3 * Math.sin(x * .011) * Math.sin(z * .014);
    const t = Math.max(0, Math.min(1, (sd + 6) / 12));      // 12 m of run: a cliff
    h += (Math.max(h, top) - h) * t * t * (3 - 2 * t);
  }
  const dx = RAMP.bx - RAMP.ax, dz = RAMP.bz - RAMP.az;
  const k = Math.max(0, Math.min(1, ((x - RAMP.ax) * dx + (z - RAMP.az) * dz) / (dx * dx + dz * dz)));
  const off = Math.hypot(x - RAMP.ax - dx * k, z - RAMP.az - dz * k);
  if (off < 30) {
    const grade = RAMP.y0 + (UPPER.y - RAMP.y0) * k;
    h += (grade - h) * Math.min(1, (30 - off) / 18);
  }
  // Level the nave and entrance steps, blending back into the cliff top.
  const pad = Math.max(Math.abs(x - CATHEDRAL.x) - 25, Math.abs(z - CATHEDRAL.z) - 35);
  if (pad < 12) {
    const t = Math.max(0, pad / 12);
    h += (CATHEDRAL.y - h) * (1 - t * t * (3 - 2 * t));
  }
  return h;
}
