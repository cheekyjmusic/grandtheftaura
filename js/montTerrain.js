import { elevation } from './montElevation.js';

// Blender's metre scale is shared with the game. Shift the local vertical
// datum by 60 m to meet the coast while preserving relief across the scan.
const clamp = (x, hi) => Math.max(0, Math.min(x, hi));
const mix = (a,b,t) => a + (b-a)*t;
function smooth(t) {
  t = clamp(t,1);
  return t*t*(3-2*t);
}
function sample(row, x) {
  const i = Math.min(Math.floor(x), row.length-2), t = x-i;
  const a = row[i], b = row[i+1];
  const m = (b-row[Math.max(0,i-1)])*.5, n = (row[Math.min(row.length-1,i+2)]-a)*.5;
  return mix(a,b,smooth(t)) + t*(1-t)*((1-t)*m-t*n);
}
function ground(x,z) {
  const u = clamp((x+3150)/25,54), v = clamp((z+1900)/25,90);
  const j = Math.min(89,Math.floor(v));
  const a = sample(elevation[j],u), b = sample(elevation[j+1],u);
  const m = (b-sample(elevation[Math.max(0,j-1)],u))*.5;
  const n = (sample(elevation[Math.min(90,j+2)],u)-a)*.5;
  const t = v-j;
  return mix(a,b,smooth(t)) + t*(1-t)*((1-t)*m-t*n) - 60;
}

export function montDistance(x,z) {
  return Math.min(x+3150,-1800-x,z+1900,350-z);
}

export function montHeight(x,z,original) {
  const margin = montDistance(x,z);
  if (margin >= -12) return ground(x,z);
  const approach = smooth((z+403)/73)*smooth((288-z)/108);
  if (margin <= -112 && (!approach || x <= -1800)) return original(x,z);
  const edge = ground(x,z);
  const coast = mix(original(x,z),edge,smooth((margin+112)/100));
  if (x <= -1800 || !approach) return coast;
  // Extend the graded eastern streets to the existing hillside road ends.
  const grade = mix(edge,original(-1060,z),smooth((x+1800)/740));
  return mix(coast,grade,approach);
}
