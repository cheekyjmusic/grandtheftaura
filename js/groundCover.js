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
