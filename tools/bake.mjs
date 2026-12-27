// Optional. Run from the project root with Node 22 after editing worldPlan.js.
// Build the same mathematical surface without initializing WebGL or gameplay.
import fs from 'node:fs';
import PLAN,{EXTENT,vnoise,LOS_AURA_DZ,EASTGATE_DRAINS} from '../js/worldPlan.js';
import {PlaneGeometry} from '../vendor/three.module.js';
const state=fs.readFileSync('js/state.js','utf8').replace(/^import .*$/gm,'').replace(/^export /gm,'');
const gen=fs.readFileSync('js/worldGen.js','utf8');
const tiles=Function('PLAN','EXTENT','LOS_AURA_DZ',gen.slice(gen.indexOf('const r1 ='),gen.indexOf('function seaRows()'))+';return terrainTiles()');
Function('PLAN','vnoise','LOS_AURA_DZ','EASTGATE_DRAINS',state)(PLAN,vnoise,LOS_AURA_DZ,EASTGATE_DRAINS);
const rows=new Map();
for(const r of tiles(PLAN,EXTENT,LOS_AURA_DZ))rows.set([r.id,...r.seg,...r.at,r.w,r.d].join('|'),r);
let offset=0;
const buffers=[],index={};
for (const [key,r] of rows){
 const g=new PlaneGeometry(r.w,r.d,...r.seg);
 g.rotateX(-Math.PI/2);
 const p=g.attributes.position, a=new Float32Array(p.count);
 for(let i=0;i<a.length;i++)a[i]=PLAN.planHeight(p.getX(i)+r.at[0],p.getZ(i)+r.at[2]);
 index[key]=[offset,p.count]; offset+=p.count;buffers.push(Buffer.from(a.buffer));
}
const hdr=Buffer.from(JSON.stringify(index));
const aligned=Buffer.alloc(4+Math.ceil(hdr.length/4)*4,32);
aligned.writeUInt32LE(aligned.length);hdr.copy(aligned,4);
fs.writeFileSync('assets/terrain.bin',Buffer.concat([aligned,...buffers]));
console.log('Baked',rows.size,'tiles,',offset,'samples');
