import { readFileSync,writeFileSync } from 'node:fs';
import {Quaternion,Euler,Vector3} from '../vendor/three.module.js';

// Bake rotations in the gorilla's rest axes while retaining Blender's joint rolls.
const path='assets/models/gorilla.glb', raw=readFileSync(path);
const end=20+raw.readUInt32LE(12), g=JSON.parse(raw.subarray(20,end));
if(g.animations?.length) throw Error('Run on the unanimated Blender export');
const chunks=[raw.subarray(end+8)];
let size=chunks[0].length;
function append(array,n) {
  const bytes=Buffer.from(new Float32Array(array).buffer);
  const bufferView=g.bufferViews.push({buffer:0,byteOffset:size,byteLength:bytes.length})-1;
  chunks.push(bytes);
  size+=bytes.length;
  const accessor={bufferView,count:array.length/n,type:n===1?'SCALAR':'VEC'+n,componentType:5126};
  if(n===1) Object.assign(accessor,{min:[0],max:[array.at(-1)]});
  return g.accessors.push(accessor)-1;
}
const rest=[];
function visit(i,parent) {
  const node=g.nodes[i], local=new Quaternion(...(node.rotation??[]));
  const world=parent.clone().multiply(local);
  rest[i]={world,parent,local};
  for(const child of node.children??[])visit(child,world);
}
visit(g.scenes[0].nodes[0],new Quaternion());
for(const mat of g.materials)if(mat.name.includes('Fur'))Object.assign(mat,{alphaMode:'MASK',alphaCutoff:.42});
g.animations=[];
for(const [name,duration] of Object.entries({Idle:2.4,Walk:.82,Run:.49,Jump:.86,Attack:.46,Hang:1.6,Swing:.76})) {
  const frames=Array.from({length:25},(_,i)=>i/24);
  const input=append(frames.map(t=>t*duration),1);
  const samplers=[],channels=[];
  g.animations.push({name,samplers,channels});
  function track(prefix,sample,path='rotation'){
    const node=g.nodes.findIndex(n=>n.name.startsWith(prefix+'_'));
    const {parent,world}=rest[node];
    const values=frames.flatMap(t=>{
      const xyz=sample(t);
      if(path==='translation')return new Vector3(...xyz).applyQuaternion(parent.clone().invert()).add(new Vector3(...(g.nodes[node].translation??[]))).toArray();
      return parent.clone().invert().multiply(new Quaternion().setFromEuler(new Euler(...xyz))).multiply(world).toArray();
    });
    channels.push({sampler:samplers.length,target:{node,path}});
    samplers.push({input,output:append(values,path==='rotation'?4:3)});
  }
  const run=name==='Run', gait=run?1:name==='Walk'?.63:0;
  const hang=name==='Hang'||name==='Swing', jump=name==='Jump';
  const wave=t=>Math.sin(t*2*Math.PI);
  const punch=t=>name==='Attack'?Math.sin(Math.PI*t)**4:0;
  const tuck=t=>jump?Math.sin(Math.PI*t):hang?.68:0;
  track('pelvis',t=>[0,.014*wave(t)+gait*(.096*Math.abs(wave(t))-.11)-.09*tuck(t),0],'translation');
  track('spine lower',t=>[.09+.47*gait+.03*wave(t)+.24*punch(t),.21*gait*wave(t)+.48*punch(t),hang?.13*wave(t):0]);
  track('head neck lower',t=>[-.38*gait-.12*punch(t),-.16*gait*wave(t),0]);
  for(const [side,s] of [['left',1],['right',-1]]){
    const swing=t=>s*wave(t)*gait;
    track('leg '+side+' thigh',t=>[-.13-.78*swing(t)-(.91+s*.23)*tuck(t)-.22*punch(t),0,s*.07]);
    track('leg '+side+' knee',t=>[.24+.86*Math.max(0,swing(t))+.87*tuck(t),0,0]);
    track('leg '+side+' ankle',t=>[-.11-.26*Math.max(0,swing(t)),0,0]);
    track('arm '+side+' shoulder 2',t=>hang?[-.18+s*.16*wave(t),0,s*2.2]:[
      -.08+.76*swing(t)-.72*tuck(t)-(s<0?1.14:-.54)*punch(t),-s*.23*punch(t),
      s*(-.47+.66*tuck(t)+.26*punch(t))]);
    track('arm '+side+' elbow',t=>[hang?.26:-.19-.38*Math.max(0,-swing(t))+(s<0?.64:-.84)*punch(t),0,-s*.14]);
  }
}
g.buffers[0].byteLength=size;
let json=JSON.stringify(g);
json+=' '.repeat((4-Buffer.byteLength(json)%4)%4);
const word=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b};
const j=Buffer.from(json);
writeFileSync(path,Buffer.concat([raw.subarray(0,8),word(28+j.length+size),word(j.length),Buffer.from('JSON'),j,word(size),Buffer.from('BIN\0'),...chunks]));
