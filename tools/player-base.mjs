import fs from 'node:fs';
import * as THREE from '../vendor/three.module.js';

// Use the same rest pose, garment patterns and weight solver as characterModels.
const src = fs.readFileSync('js/characterModels.js','utf8')
  .replace(/^import .*$/gm,'').replace(/^export /gm,'')
  .replace("lod === 'high' ? 76", "lod === 'high' ? 112")
  .replace("lod === 'high' ? .0026", "lod === 'high' ? .0016")
  .replace('stepList(hemY, topY, L.step)', 'stepList(hemY, topY, .019)')
  .replace('tube(acc, nodes, { seg: L.seg + 2, sq: 2.3, uvScale: uvs', 'tube(acc, nodes, { seg: 36, sq: 2.3, uvScale: uvs')
  .replace('sd * 0.075, 0.02, (P.torso(0.02, sec)[2]) + poff * 0.8 + 0.0025','sd * 0.075, -0.085, 0.093')
  .replace('const topY = 0.548','const topY = 0.517')
  .replace('[0.530, 0.540, 0.552, 0.562]', '[.510,.514,.518,.523]')
  .replace('y > 0.536 && y < 0.558','y > .512 && y < .520');
const api = new Function('THREE',src + '\nreturn {resolveBodyShape,makeBodyProfiles,resolveCoverage,createSkeletonRig,buildBodySkin,buildClothing,buildShoes,rgbOf,MeshAcc,scalpShell,hairlineFn,hairLock};')(THREE);
const S=api.resolveBodyShape({gender:'male',build:'athletic'},'adult');
const P=api.makeBodyProfiles(S), cover=api.resolveCoverage('tshirt','pants','sneakers');
const {bones,hip}=api.createSkeletonRig(S);
hip.position.y=0;
hip.updateMatrixWorld(true);
const rgb=api.rgbOf;
const hair=new api.MeshAcc(false);
const line=api.hairlineFn(.156,.135,.108,.126,.076,.044);
function wave(p,t){
  const flow=p+.13*Math.sin(10*t+3*p)+.48*t;
  return Math.sin(19*flow+2*Math.sin(5*p))+ .45*Math.cos(37*flow+7*t);
}
api.scalpShell(hair,S,{
  N:160,M:45,
  hl:p=>line(p)+.003*wave(p,0),
  thick:(p,t,y)=>{
    const crown=Math.min(1,Math.max(0,(y-.119)*16));
    const lift=.013+.012*Math.cos(p-.45);
    return .002+.005*t+crown*(lift+.004*wave(p,t))*Math.sin(Math.PI*t)**.55;
  },
  colFn:(p,t)=>rgb(0x33241e).map(c=>c*(.82+.29*wave(p,t))),
  lump:.003
});
const parts={
  Skin:api.buildBodySkin(S,P,cover,'high'),
  Outfit:api.buildClothing(S,P,{topStyle:'tshirt',bottomStyle:'pants',cover,
    bodyC:rgb(0x364956),undershirtC:rgb(0xe8dfcd),pantsC:rgb(0x29303b),cuffC:rgb(0x293845),
    beltC:rgb(0x34221b),buckleC:rgb(0xb3a58c),tieC:rgb(0)},'high'),
  Trainers:api.buildShoes(S,{shoeStyle:'sneakers',shoeC:rgb(0x483f39),soleC:rgb(0xe6dfcf)},'high'),Hair:hair
};
const data={bones:bones.map(b=>[b.name,b.parent?.name,b.matrixWorld.elements.slice(12,15)])};
for(const [name,acc] of Object.entries(parts)){
  const g=acc.build();
  data[name]={index:Array.from(g.index.array)};
  for(const [key,v] of Object.entries(g.attributes)) data[name][key]=Array.from(v.array);
  console.log(name,g.attributes.position.count);
}
fs.writeFileSync(process.argv[2], JSON.stringify(data));
