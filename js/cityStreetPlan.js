// Index the rendered triangles directly so pedestrians follow the curb ramps
// and broken panels without making the whole curb an obstacle to vehicles.
const groundCells = new Map();
const cell = v => Math.floor(v/4);
const key = (i,j) => i*65536+j;
export function clearWalks() { groundCells.clear(); }
export function indexWalk(geo) {
  const p = geo.attributes.position.array, idx = geo.index.array;
  for (let i=0;i<idx.length;i+=3) {
    const a=idx[i]*3, b=idx[i+1]*3, c=idx[i+2]*3;
    const ax=p[a], az=p[a+2], bx=p[b], bz=p[b+2], cx=p[c], cz=p[c+2];
    const det=(bx-ax)*(cz-az)-(cx-ax)*(bz-az);
    if (det>=-1e-8) continue;
    const tri={p,a,b,c,det};
    for (let x=cell(Math.min(ax,bx,cx)); x<=cell(Math.max(ax,bx,cx)); x++) {
      for (let z=cell(Math.min(az,bz,cz)); z<=cell(Math.max(az,bz,cz)); z++) {
        const k=key(x,z);
        if (!groundCells.has(k)) groundCells.set(k,[]);
        groundCells.get(k).push(tri);
      }
    }
  }
}
export function walkFloor(x,z) {
  const tris=groundCells.get(key(cell(x),cell(z)));
  if (!tris) return -Infinity;
  for (const {p,a,b,c,det} of tris) {
    const dx=x-p[a], dz=z-p[a+2];
    const u=(dx*(p[c+2]-p[a+2])-dz*(p[c]-p[a]))/det;
    if (u<0 || u>1) continue;
    const v=(dz*(p[b]-p[a])-dx*(p[b+2]-p[a+2]))/det;
    if (v>=0 && u+v<=1) return p[a+1]*(1-u-v)+p[b+1]*u+p[c+1]*v;
  }
  return -Infinity;
}

// Plan from the widened, relocated roads so trees, curb cuts and stripes share
// the same coordinates. The road renderer consumes one walk per block face.
export function planCityStreets(roads, placements, ground) {
  const obstacles = placements.filter(p => p.at && /^(sv|la)\//.test(p.id) && /^prop_|^vehicle/.test(p.prefab));
  for (const row of roads) {
    if (!/^rd\/(sv_grid|la_grid|la_west|la_port)$/.test(row.id)) continue;
    const {ns, ew} = row;
    const xs = [...ns.at].sort((a,b) => a-b), zs = [...ew.at].sort((a,b) => a-b);
    const sunny = row.id === 'rd/sv_grid';
    const walks = [];
    for (let i=1; i<xs.length; i++) for (let j=1; j<zs.length; j++) {
      const left=xs[i-1], right=xs[i], near=zs[j-1], far=zs[j];
      const seed = Math.abs(Math.round(left*127.1 + near*311.7));
      const from = near + ew.w/2, to = far - ew.w/2;
      const gap = x => ns.gaps?.some(g => g.x===x && from<g.to && to>g.from);
      for (const side of [1,-1]) {
        const x = side === 1 ? left : right;
        const z = side === 1 ? near : far;
        walks.push({alongZ:false, side, center:z, from:left+ns.w/2, to:right-ns.w/2,
          squareStart:gap(left), squareEnd:gap(right)});
        if (gap(x)) continue;
        const walk = {alongZ:true, side, center:x, from, to};
        walks.push(walk);
        // Keep walkways clear at middle entrances, utility poles and driveways.
        if (to-from<22 || (side !== (seed%2 ? 1 : -1) && seed%3!==0) || seed%7===0) continue;
        const tx = x + side*(ns.w/2 + 1);
        const tz = Math.round((from + (to-from)*(seed%3 ? .31 : .69))*10)/10;
        if (obstacles.some(p => Math.abs(p.at[0]-tx)<1.8 && Math.abs(p.at[1]-tz)<1.8)) continue;
        const y = row.graded || sunny || row.id==='rd/la_west' ? ground(tx,tz)+.085 : row.top;
        walk.tree = tz;
        walk.lift = seed%3 === 0 ? .14 : .035;
        placements.push({id:(sunny ? 'sv/' : 'la/')+'curb_tree_'+tx+'_'+tz,
          prefab:'prop_tree', at:[tx,tz], y:y+.135, s:.68 + (seed%8)*.05, variant:seed%4 ? 'oak' : 'birch', validate:false});
      }
    }
    row.walks = walks;
  }
}
