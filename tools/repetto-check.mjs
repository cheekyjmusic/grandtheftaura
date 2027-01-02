import assert from 'node:assert/strict';
import {world} from './terrain-check.mjs';
await import('../js/worldObjects/montAura.js');
const {prefabs}=await import('../js/worldkit.js');
const roads=world.ROADS.filter(r=>r.name==='West Repetto Avenue');
assert.equal(roads.length,2);
for(const road of roads) {
  assert.equal(road.walkWidth,3.15);
  const props=world.PLACEMENTS.filter(p=>p.id.startsWith('mont/'+road.id+'/'));
  for(const type of ['prop_tree','prop_lamppost'])assert(props.some(p=>p.prefab===type));
}
let count=0,frontages=0,courts=0;
for(const row of world.PLACEMENTS) {
  if(!['mont_house','mont_shell'].includes(row.prefab))continue;
  const [x,z]=row.at;
  const {parts,solids,doors}=prefabs[row.prefab].build({...row,xf:{x,z,y:row.y,ry:row.ry}});
  count++;
  if(row.repetto)frontages++;
  for(const part of parts)assert([...(part.p||[]),...(part.s||[])].every(Number.isFinite),row.id);
  for(const solid of solids)assert(solid.b.every(Number.isFinite),row.id);
  if(row.prefab==='mont_house' && row.w>=5)
    assert(parts.some(p=>p.m?.glass && p.m.transparent),row.id);
  if(row.variant!=='courtyard')continue;
  courts++;
  assert.equal(doors.length,4);
  const arches=parts.filter(p=>p.geometry && p.m===0xad6149);
  assert.equal(arches.length,2);
  const [arch,right]=arches;
  assert(arch.p[0]<-1.5 && right.p[0]>1.5);
  const tree=world.PLACEMENTS.find(p=>p.id===row.id+'/shade');
  assert(tree.prefab==='prop_tree' && tree.s>=2);
  assert((tree.at[0]-x)*Math.cos(row.ry)-(tree.at[1]-z)*Math.sin(row.ry)>right.p[0]);
  for(const {p:[u,y,v]} of arches) {
    assert(!solids.some(({b})=>b[0]<u+.45 && b[1]>u-.45 && b[4]<v+.5 && b[5]>v-.5 &&
      b[2]<y+2.2 && b[3]>y+.15));
  }
  assert.equal(parts.filter(p=>p.m?.glass && p.p[2]>5).length,4);
  assert(Math.abs(x+Math.sin(row.ry)*arch.p[2]+2899)<.001);
  assert(Math.abs(z+Math.cos(row.ry)*arch.p[2]-9)<.001);
  let prev;
  for(let z=11.4;z>0;z-=.1) {
    const u=-.72*Math.min(1,Math.max(0,(9-z)/4));
    const path=solids.filter(({b})=>b[0]<u+.45 && b[1]>u-.45 && b[4]<=z && z<=b[5]);
    const y=Math.max(...path.filter(o=>o.tag==='building_floor' && o.b[3]<1).map(o=>o.b[3]));
    assert(Number.isFinite(y));
    if(prev!==undefined)assert(Math.abs(y-prev)<.2);
    assert(!path.some(({b})=>b[2]<y+2.2 && b[3]>y+.15));
    prev=y;
  }
}
assert.equal(courts,1);
assert(frontages>20);
console.log({count,frontages,courts});
