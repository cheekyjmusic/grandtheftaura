// Long waves supplement the short, periodic FFT tile. Neighbouring headings
// drift in and out of phase to form sets, with a smaller crossing wind sea.
// Each frequency stays constant across the map (6.6 m offshore shelf).
const shelf = 6.6;
export const swellBands = [
  // kx, kz (rad/m), amplitude (m), start/end of geometric fade (m)
  [0.18, 0.12, 0.64, 110, 172],
  [0.106, 0.095, 0.37, 126, 180],
  [0.245, 0.227, 0.26, 80, 116],
  [0.47, -0.31, 0.19, 54, 80],
  // Long ocean rollers, deep water only.
  [0.052, 0.031, 0.95, 140, 178, true],
  [-0.028, 0.083, 0.55, 140, 178, true]
].map(([kx, kz, amplitude, near, far, deep = false]) => {
  const k = Math.hypot(kx, kz);
  const sigma = Math.tanh(k * shelf);
  const omega = Math.sqrt(9.81 * k * sigma);
  // Finite-depth second-order Stokes harmonic, expressed as sin² - 1/2.
  const harmonic = k * (3 - sigma * sigma) / (2 * sigma ** 3);
  return {kx, kz, k, amplitude, omega, harmonic, near, far, deep};
});

export const gerstnerBands = [
  { dx: 0.8384, dz: 0.5450, k: 0.26, amp: 0.210, q: 0.26, spd: 1.45 },
  { dx: -0.4226, dz: 0.9063, k: 0.39, amp: 0.150, q: 0.20, spd: 1.78 },
  { dx: 0.6820, dz: -0.7314, k: 0.66, amp: 0.088, q: 0.15, spd: 2.28 },
  { dx: -0.8829, dz: -0.4695, k: 1.12, amp: 0.044, q: 0.10, spd: 2.92 },
  { dx: 0.2756, dz: -0.9613, k: 1.70, amp: 0.022, q: 0.07, spd: 3.55 }
];

function smoothstep(lo, hi, value) {
  const t = Math.min(1, Math.max(0, (value - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

// Solve for the base point that the fallback vertex waves move to (x,z).
// The bound on q keeps the summed horizontal derivative below one.
export function gerstnerHeight(x, z, time, strength, swell) {
  let px = x, pz = z;
  for (let step = 0; step < 3; step++) {
    let ox = 0, oz = 0;
    for (let i = 0; i < gerstnerBands.length; i++) {
      const b = gerstnerBands[i];
      const q = b.q * Math.min(1.15, strength * (i < 2 ? swell : 1));
      const offset = q / b.k * Math.cos((px*b.dx + pz*b.dz)*b.k - time*b.spd);
      ox += b.dx * offset;
      oz += b.dz * offset;
    }
    px = x - ox;
    pz = z - oz;
  }
  let height = 0;
  for (let i = 0; i < gerstnerBands.length; i++) {
    const b = gerstnerBands[i];
    height += b.amp * (i < 2 ? swell : 1) * Math.sin((px*b.dx + pz*b.dz)*b.k - time*b.spd);
  }
  return height * strength;
}

export function swellHeight(x, z, time, depth, scale, viewDistance = 0) {
  let height = 0;
  if (depth < 1.6) {
    const envelope = smoothstep(-0.55, -0.12, depth) * (1 - smoothstep(0.35, 1.6, depth));
    const a = swellBands[0];
    const phase = x * a.kx + z * a.kz - a.omega * time;
    height = scale * envelope * (1 - smoothstep(65, 92, viewDistance)) * (0.24 * Math.sin(phase - 2.8 * depth)
      + 0.09 * Math.sin(phase + 2.8 * depth - 0.65)
      + 0.12 * Math.sin(-0.35 * x + 0.24 * z - 3.9 * depth - swellBands[3].omega * time));
  }
  if (depth > 0.35) {
    const shoal = 1 - smoothstep(2, 5.8, depth);
    const strength = scale * smoothstep(0.35, 2.8, depth) * (1 + 0.18 * shoal);
    for (const b of swellBands) {
      const a = b.amplitude * strength * (b.deep ? smoothstep(3, 12, depth) : 1) * (1 - smoothstep(b.near, b.far, viewDistance));
      const s = Math.sin(x * b.kx + z * b.kz - b.omega * time);
      const shape = Math.min(0.36, a * b.harmonic * (1 + shoal));
      height += a * (s + shape * (s*s - 0.5));
    }
  }
  return height;
}
