// Index stacked lot layers by their actual footprint. A path or pond can
// cover part of a lawn without suppressing the grass in the rest of a cell.
const cells = new Map();
let highestLawn = -Infinity;
const key = (i,j) => i*4096+j;
export function clearCover() { cells.clear(); highestLawn = -Infinity; }
export function lawnCeiling() { return highestLawn; }

export function coverRect(x,z,w,d,y,grass=false,yaw=0) {
  if (grass) highestLawn = Math.max(highestLawn, y);
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const layer = {x,z,rx:w/2,rz:d/2,y,grass,c,s};
  const width = Math.abs(c*w)+Math.abs(s*d), depth = Math.abs(s*w)+Math.abs(c*d);
  w = width; d = depth;
  for(let i=Math.floor((x-w/2)/16);i<=Math.floor((x+w/2)/16);i++) {
    for(let j=Math.floor((z-d/2)/16);j<=Math.floor((z+d/2)/16);j++) {
      const k=key(i,j);
      if(!cells.has(k)) cells.set(k,[]);
      cells.get(k).push(layer);
    }
  }
}

export function coverAt(x,z) {
  const list=cells.get(key(Math.floor(x/16),Math.floor(z/16)));
  let top=null;
  if(list) for(const layer of list) {
    const dx = x-layer.x, dz = z-layer.z;
    if(Math.abs(dx*layer.c-dz*layer.s)<=layer.rx && Math.abs(dx*layer.s+dz*layer.c)<=layer.rz &&
        (!top || layer.y>=top.y)) top=layer;
  }
  return top;
}

// Project each road segment onto the same spatial grid as authored lawns.
export function coverRoad(points, halfWidth) {
  for (let i=1;i<points.length;i++) {
    const a=points[i-1], b=points[i], dx=b.x-a.x, dz=b.z-a.z;
    coverRect((a.x+b.x)/2,(a.z+b.z)/2,2*halfWidth,Math.hypot(dx,dz)+.5,
      Infinity,false,Math.atan2(dx,dz));
  }
}

// Independent of draw order and lawn height. Test props against the actual
// road alignment, including the space between widely spaced spline samples.
const roads = new Map();
export function resetRoadIndex() { roads.clear(); }
export function indexRoad(x,z,w,d,yaw=0,id) {
  const c=Math.cos(yaw), s=Math.sin(yaw);
  const rx=(Math.abs(c*w)+Math.abs(s*d))/2, rz=(Math.abs(s*w)+Math.abs(c*d))/2;
  const segment={x,z,c,s,w:w/2,d:d/2,id};
  for(let i=Math.floor((x-rx)/16);i<=Math.floor((x+rx)/16);i++) {
    for(let j=Math.floor((z-rz)/16);j<=Math.floor((z+rz)/16);j++) {
      const k=key(i,j);
      if(!roads.has(k)) roads.set(k,[]);
      roads.get(k).push(segment);
    }
  }
}
export function roadAt(x,z,pad=0,except) {
  for(let i=Math.floor((x-pad)/16);i<=Math.floor((x+pad)/16);i++) {
    for(let j=Math.floor((z-pad)/16);j<=Math.floor((z+pad)/16);j++) {
      const list=roads.get(key(i,j));
      if(!list) continue;
      for(const r of list) {
        if(r.id===except) continue;
        const dx=x-r.x, dz=z-r.z;
        if(Math.abs(dx*r.c-dz*r.s)<=r.w+pad && Math.abs(dx*r.s+dz*r.c)<=r.d+pad) return r.id;
      }
    }
  }
}

// Reserve the roadway before creating either meshes or collision boxes.
// Only decorative props and generated infill can be omitted. Authored
// destinations, vehicles, crossings and gates have their own placement rules.
const roadside = {
  prop_tree:.65, prop_palm:.55, prop_kapok:1, prop_pine:.85, prop_maple:.8,
  prop_cherry:.8, prop_heliconia:.5, prop_log:2.2, prop_lamppost:.25,
  prop_street_light:.3, prop_traffic_light:.3, prop_hydrant:.4, prop_hydrant_s:.4,
  prop_parkmeter:.25, prop_trashcan:.5, prop_newsbox:.5, prop_vending:.85,
  prop_bench:1.2, kit_street_bench:1.2, kit_sidewalk_planter:1, prop_planter:1, prop_camp:3, prop_silo:3,
  prop_water_tower:4, prop_solar_row:4, prop_wind_turbine:2, prop_stone_lantern:.5,
  prop_torii:3, prop_barrier:1.5, prop_bikerack:1, prop_cafe_set:1.5,
  prop_busstop:2, prop_picnic:2, prop_market_stall:2, prop_phonebooth:.7,
  prop_crate_stack:1.5, prop_food_cart:1.5
};
const infill = new Set(['bld_house','bld_block','bld_adobe','bld_stilt_hut','kominka','machiya','la_home']);
export function blocksRoad(row) {
  if (!row.at) return false;
  const [x,z]=row.at;
  let radius=roadside[row.prefab];
  if (row.prefab==='prop_boulder') {
    radius=row.kind==='log' ? 2.2 : (row.r??1.1)+((row.cluster??1)-1)*(row.spacing??1.6)/2;
  }
  if (radius) return !!roadAt(x,z,radius*(row.s??1)+.15);
  if (!infill.has(row.prefab)) return false;
  const c=Math.cos(row.ry||0), s=Math.sin(row.ry||0);
  const w=row.w??9, d=row.d??9;
  // Sample the footprint at intervals of at most 2 m in both directions.
  const nx=Math.ceil(w/2), nz=Math.ceil(d/2);
  for(let i=0;i<=nx;i++) for(let j=0;j<=nz;j++) {
    const u=w*(i/nx-.5), v=d*(j/nz-.5);
    if (roadAt(x+c*u+s*v,z+c*v-s*u)) return true;
  }
  return false;
}
