import { trackTrees, clearTreeDamage } from './treeDamage.js';
import { addMaterialEffect, GPU } from '../gpu.js';
import { leaves, roots, seatedPosition } from '../gpuWorld/vegetation.js';
import * as THREE from 'three';
import { buildTreeGeometry, buildShrubGeometry } from './treeGeometry.js';
import { projectCrown } from './treeCrown.js';

const variants = new Map(), materials = new Map(), shrubs = new Map();
const crowns = new Map();
export const treeTime = { value: 0 };
let bark=null, depth;
const atlases = new Map();

export function setTreeBark(map, bump) {
  bark = map;
  for(const key of ['wood','birch']){
    const m=material(key);
    if(m.map!==map || m.bumpMap!==bump){
      m.map=map;
      m.bumpMap=bump;
      m.needsUpdate=true;
    }
  }
}

// Rasterize paired albedo and normal atlases. A single stroke is a tapered
// lamina with a folded midrib, tilted independently of the supporting spray.
function sprigMap(pine) {
  const W=1024, H=512;
  const rgb=new Uint8Array(W*H*4), normals=new Uint8Array(rgb.length);
  let state=7123;
  const rand=()=> (state=Math.imul(1664525,state)+1013904223>>>0)/4294967296;
  function stroke(x,y,angle,length,width,stem=false) {
    const c=Math.cos(angle), s=Math.sin(angle);
    const tilt=rand()-.5, roll=rand()-.5, tint=.75+.41*rand();
    const xmin=Math.max(0,Math.floor(x+Math.min(0,c*length)-width));
    const xmax=Math.min(W-1,x+Math.max(0,c*length)+width);
    const ymin=Math.max(0,Math.floor(y+Math.min(0,s*length)-width));
    const ymax=Math.min(H-1,y+Math.max(0,s*length)+width);
    for(let j=ymin;j<=ymax;j++) for(let i=xmin;i<=xmax;i++) {
      const u=((i-x)*c+(j-y)*s)/length;
      if(u<0 || u>1) continue;
      const v=((j-y)*c-(i-x)*s)/width;
      const profile=stem ? 1 : Math.sin(Math.PI*u)**.72*(1.1-.25*u);
      if(Math.abs(v)>profile) continue;
      const k=4*(j*W+i);
      // Fade side veins across the leaf width rather than aliasing a thin
      // line into dotted highlights. Give paired blades different maturity.
      const rib = (19*u-2.8*Math.abs(v))/Math.PI;
      const vein = pine ? (Math.abs(v)<.052 ? 1 : 0) :
        Math.max(0,1-8*Math.abs(v),(.85-Math.abs(v))*Math.max(0,1-9*Math.abs(rib-Math.round(rib))));
      const gain=tint*(.79+.26*u+.11*v+.16*vein);
      rgb[k]=(stem?101:pine?109:120+52*tilt)*gain;
      rgb[k+1]=(stem?81:pine?157:173)*gain;
      rgb[k+2]=(stem?48:pine?83:71-29*tilt)*gain;
      rgb[k+3]=255;
      const fold=roll+.31*v+.19*(pine ? Math.sign(v) : Math.max(-1,Math.min(1,6*v)));
      normals[k]=128+92*(c*tilt-s*fold);
      normals[k+1]=128-92*(s*tilt+c*fold);
      normals[k+2]=224; normals[k+3]=255;
    }
  }
  for(let tile=0;tile<2;tile++) {
    const x=256+tile*512;
    stroke(x,507,-Math.PI/2,460,3,true);
    for(let j=0;j<15;j++) {
      const sign=j%2?1:-1, y=470-j*26;
      const a=-Math.PI/2+sign*(1.16-.045*j+.26*rand());
      const length=Math.min(201/Math.abs(Math.sin(a+Math.PI/2)),(y-48)/-Math.sin(a))*(.76+.24*rand());
      stroke(x,y,a,length,1.8,true);
      const count=Math.ceil(length/(pine?5:19));
      for(let k=1;k<=count;k++) for(const side of [-1,1]) {
        const t=(k-.46*rand())/count;
        stroke(x+Math.cos(a)*length*t,y+Math.sin(a)*length*t,
          a+side*(.45+rand()*.78), (pine?34:40)*(1.22-.45*rand()),pine?2.15:8+5*rand());
      }
    }
  }
  // Preserve straight RGB and normals up to eight texels beyond cutouts.
  const filled=new Uint8Array(W*H);
  for(let i=0;i<filled.length;i++) filled[i]=rgb[i*4+3]?1:0;
  const offsets=[-W,W,-1,1];
  for(let pass=1;pass<=8;pass++) for(let i=0;i<filled.length;i++) {
    if(filled[i]) continue;
    for(const offset of offsets) {
      const j=i+offset;
      if(!filled[j] || filled[j]>pass || (i%W>>9)!==(j%W>>9)) continue;
      rgb.copyWithin(4*i,4*j,4*j+3);
      normals.copyWithin(4*i,4*j,4*j+4);
      filled[i]=pass+1;
      break;
    }
  }
  function atlas(bytes) {
    const map=new THREE.DataTexture(bytes,W,H);
    map.flipY=map.generateMipmaps=map.needsUpdate=true;
    map.minFilter=THREE.LinearMipmapLinearFilter;
    map.magFilter=THREE.LinearFilter;
    return map;
  }
  const map=atlas(rgb);
  map.colorSpace=THREE.SRGBColorSpace;
  return {map,normalMap:atlas(normals)};
}

// The batch's otherwise unused RGB stores five signed offsets as pairs of
// 12-bit values. This keeps all vertex buffers shared across terrain slopes.
function fitRoots(mesh, roots, heightAt) {
  const matrix = new THREE.Matrix4(), point = new THREE.Vector3();
  const data = new Float32Array(mesh.count*3);
  for (let i=0;i<mesh.count;i++) {
    mesh.getMatrixAt(i,matrix);
    for (let j=0;j<roots.length;j++) {
      point.copy(roots[j]).applyMatrix4(matrix);
      const delta = ((heightAt ? heightAt(point.x,point.z) : matrix.elements[13])-.09-point.y)/matrix.elements[5];
      const value = THREE.MathUtils.clamp(Math.round(delta*128)+2048,0,4095);
      data[i*3+(j>>1)] += value*(j%2 ? 4096 : 1);
    }
  }
  mesh.instanceColor = new THREE.InstancedBufferAttribute(data,3);
  mesh.customDepthMaterial = depth;
}

function seatShader(shader) {
  shader.vertexShader = 'attribute vec2 rootSeat;\n' + shader.vertexShader
    .replace('#include <color_vertex>', '#ifdef USE_INSTANCING_COLOR\n vColor = instanceColor.z < 0. ? vec3(.065,.052,.045) : vec3(1.0);\n#endif')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING_COLOR
        if (rootSeat.y > 0.) {
          float pairValue = instanceColor[int(rootSeat.x * .5)];
          if(pairValue<0.) pairValue=-pairValue-1.;
          float code = mod(rootSeat.x,2.) > .5 ? floor(pairValue/4096.) : mod(pairValue,4096.);
          transformed.y += rootSeat.y * (code-2048.) / 128.;
        }
      #endif`);
}

function leafShader(shader) {
  shader.uniforms.treeTime = treeTime;
  shader.vertexShader = 'varying float vExposure, vLeafTint; uniform float treeTime;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
    float phase = 0.;
    #ifdef USE_INSTANCING
      phase += dot(instanceMatrix[3].xz,vec2(.19,.12));
    #endif
    #ifdef SHRUB
      phase += dot(modelMatrix[3].xz,vec2(.19,.12));
      float tip = uv.y * uv.y;
      float gust = sin(.93 * treeTime + phase);
      float branch = dot(position,vec3(7.,5.,11.));
      float flutter = sin(3.1 * treeTime + phase + branch);
      float rake = sin(phase*12.2+branch);
      transformed += tip * vec3(.011*gust+.007*flutter+.032*rake,
        .005*flutter+.014*rake, .017*gust-.011*flutter-.035*rake);
      vExposure = .22 + .36*uv.y + .27*clamp(position.y+.5,0.,1.)
        + .25*smoothstep(.1,.5,abs(position.z)) + .08*rake;
    #else
      float outer = smoothstep(.64,1.8,length(position.xz));
      vExposure = .43 + .33*outer + .24*smoothstep(2.,4.8,position.y);
      float sway = sin(treeTime*.93 + phase) * smoothstep(1.5,5.,position.y);
      transformed.xz += vec2(.035,.018)*sway + vec2(.041,-.014)*outer*uv.y*
        sin(2.45*treeTime + phase + position.y*1.8 + position.x);
    #endif
    vLeafTint = .5 + .5*sin(phase + 1.8*sin(phase*.33));`);
  shader.fragmentShader = 'varying float vExposure, vLeafTint;\n' + shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
    #ifdef SEASONAL
      diffuseColor.rgb = diffuse * dot(texture2D(map,vMapUv).rgb,vec3(.6,1.8,.2));
    #endif
    diffuseColor.rgb *= vExposure * mix(vec3(.84,.93,.91), vec3(1.18,1.04,.81), vLeafTint);
    diffuseColor.a *= 1. + .58*smoothstep(14.,54.,vViewPosition.z);
    #ifdef SNOW_CAP
      diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.84,.89,.94),smoothstep(.38,.73,vMapUv.y));
    #endif`).replace('#include <normal_fragment_begin>',
    '#include <normal_fragment_begin>\n normal = normalize(vNormal);')
    .replace('#include <normal_fragment_maps>', `
      // Both faces share a canopy normal. Perturb it only in the tangent
      // directions so the underside of a crossed card cannot invert it.
      vec2 slope = texture2D(normalMap,vNormalMapUv).xy*2.-1.;
      normal = normalize(normal + mat2x3(tbn[0],tbn[1]) * (slope*normalScale) * faceDirection);
    `);
  transmit(shader);
}

export function transmit(shader) {
  shader.fragmentShader=shader.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
    #if NUM_DIR_LIGHTS > 0
      vec3 sunDir = directionalLights[0].direction;
      float backLight = smoothstep(-.28, .92, -dot(normal, sunDir));
      float through = max(0., -dot(normalize(vViewPosition),sunDir));
      reflectedLight.directDiffuse += diffuseColor.rgb * directionalLights[0].color
        * (.08*backLight + .21*pow(through,5.)*(.36+.64*backLight)) * vec3(1.12,1.,.49);
    #endif`);

}

function material(kind) {
  if (materials.has(kind)) return materials.get(kind);
  const wood = kind === 'wood' || kind === 'birch';
  let m;
  if (wood) {

    depth ??= new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking});
    depth.onBeforeCompile = seatShader;
    m = new THREE.MeshStandardMaterial({map:bark, bumpScale:.16, roughness:.89});
    if (kind === 'birch') m.color.setRGB(1.6,2.3,3);
    m.onBeforeCompile = shader=>{
      seatShader(shader);
      shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
        roughnessFactor = clamp(1. - .48*dot(diffuseColor.rgb,vec3(.21,.72,.07)),.68,1.);`);
    };
  } else if(kind==='fan'){
    m=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.77,side:THREE.DoubleSide});
    m.onBeforeCompile=shader=>{
      transmit(shader);
      shader.uniforms.treeTime=treeTime;
      shader.vertexShader='uniform float treeTime;\n'+shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
        float phase=treeTime*1.6+position.x*.9+position.z;
        #ifdef USE_INSTANCING
          phase+=dot(instanceMatrix[3].xz,vec2(.19,.12));
        #endif
        float flex=smoothstep(.5,2.4,length(position-vec3(0.,11.,0.)));
        transformed+=flex*vec3(.084*sin(phase),.058*sin(phase*1.65),.04*cos(phase));
      `);
    };
  } else {
    const pine = kind === 'pine' || kind === 'snow';
    if (!atlases.has(pine)) atlases.set(pine,sprigMap(pine));
    m = new THREE.MeshStandardMaterial({...atlases.get(pine),alphaTest:.39,
      side:THREE.DoubleSide,roughness:.72,normalScale:new THREE.Vector2(.85,.85)});
    if (kind === 'snow') m.defines = {...m.defines, SNOW_CAP: 1};
    if (kind === 'shrub') {
      m.defines = {...m.defines, SHRUB: 1};
      m.color.setHex(0xa2c1a9);
      m.userData.authoredPBR = true;
    }
    if(typeof kind==='number'){
      m.color.setHex(kind);
      m.defines={...m.defines,SEASONAL:1};
    }
    m.onBeforeCompile = leafShader;
  }
  if (wood) {
    // WebGPU takes shadow overrides directly from the original material.
    if (GPU) m.castShadowPositionNode = seatedPosition();
    addMaterialEffect(m, roots, 'tree:roots');
  } else {
    addMaterialEffect(m, (node, source, sun) => leaves(node, kind, treeTime, sun),
      'tree:' + (typeof kind === 'number' ? 'seasonal' : kind));
    if (GPU && kind !== 'shrub') {
      // At stand scale normal-map detail is subpixel. Retain both sides,
      // the cutout, wind, per-instance fire damage and seasonal coloring.
      const foliage = m.distantFoliage = new THREE.MeshLambertMaterial({
        color:m.color, map:m.map, vertexColors:m.vertexColors, alphaTest:m.alphaTest, side:m.side
      });
      foliage.userData.shared = foliage.userData.authoredPBR = true;
      addMaterialEffect(foliage, (node, source, sun) => leaves(node, kind, treeTime, sun),
        'stand:' + (typeof kind === 'number' ? 'seasonal' : kind));
    }
  }
  m.userData.shared = true;
  materials.set(kind,m);
  return m;
}

export function treeParts(id, width, height, heightAt, birch=false, snow=false, kapok=false) {
  const foliage = material(id>=4 ? 'fan' : snow ? 'snow' : id>=2 ? 'pine' : 'leaf');
  const key=kapok ? id+20 : heightAt ? id : id+10;
  if (!variants.has(key)) {
    const near = buildTreeGeometry(id), mid = buildTreeGeometry(id,1), far = buildTreeGeometry(id,2);
    if (GPU && id < 4) {
      if (!crowns.has(id)) crowns.set(id, projectCrown(mid.leaves, foliage.map));
      far.leaves.dispose();
      far.leaves = crowns.get(id);
    }
    if (kapok) {
      // Retain the broad crown without scaling the buttresses across the path.
      for (const {wood,roots} of [near,mid,far]) {
        const p=wood.attributes.position;
        for (let i=0;i<p.count;i++) {
          const radius=.57+.43*THREE.MathUtils.smoothstep(p.getY(i),.53,1.36);
          p.setXYZ(i,p.getX(i)*radius,p.getY(i),p.getZ(i)*radius);
        }
        for (const tip of roots) {tip.x*=.57;tip.z*=.57;}
        wood.computeVertexNormals();
        wood.computeBoundingSphere();
      }
    }
    near.wood.fitSingle = matrix => {
      if(!heightAt || !near.roots.length) return near.wood;
      const g = near.wood.clone();
      g.userData.shared = false;
      const offsets = near.roots.map(tip => {
        const p = tip.clone().applyMatrix4(matrix);
        return (heightAt(p.x,p.z)-.09-p.y)/matrix.elements[5];
      });
      const {position,rootSeat} = g.attributes;
      for (let i=0;i<position.count;i++) {
        position.setY(i,position.getY(i)+offsets[rootSeat.getX(i)]*rootSeat.getY(i));
      }
      g.computeBoundingSphere();
      return g;
    };
    near.wood.prepareBatch = mesh => {
      fitRoots(mesh,near.roots,heightAt);
      trackTrees(mesh,id,true);
    };
    near.leaves.prepareBatch = mesh => {
      // Match the flyover buffers and avoid a new material variant when
      // the first burning tree in a stand turns to charcoal.
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(mesh.count*3).fill(1),3);
      trackTrees(mesh,id,false);
    };
    for (const part of ['wood','leaves']) {
      near[part].distant = mid[part];
      near[part].farTree = far[part];
      near[part].boundingSphere.union(mid[part].boundingSphere).union(far[part].boundingSphere);
    }
    variants.set(key,near);
  }
  const {wood,leaves} = variants.get(key);
  const s = [width,height,width];
  return [
    {geometry:wood,m:material(birch ? 'birch' : 'wood'),s,cast:true},
    {geometry:leaves,m:foliage,s,cast:id>=4,recv:false}
  ];
}

// Planters and level garden beds use the authored base elevation.
export function plantTree(inst,id,x,y,z,width,height,yaw,tint){
  const parts=treeParts(id,width,height,null);
  if(tint!==undefined) parts[1].m=material(tint);
  for(const part of parts) inst(part.geometry,part.m,x,y,z,...part.s,0,yaw,0,part);
}

function shrubGeometry(kind) {
  if (!shrubs.has(kind)) {
    const geometry = buildShrubGeometry(kind);
    geometry.distant = buildShrubGeometry(kind,true);
    shrubs.set(kind,geometry);
  }
  return shrubs.get(kind);
}

export function shrubPart(x,y,z,w,h,d,yaw=0) {
  return {geometry:shrubGeometry('shrub'),m:material('shrub'),p:[x,y,z],s:[w,h,d],r:[0,yaw,0],recv:true};
}

export function shrubMesh(x,y,z,w,h,d) {
  const part = shrubPart(x,y,z,w,h,d);
  const mesh = new THREE.Mesh(part.geometry,part.m);
  mesh.position.fromArray(part.p);
  mesh.scale.fromArray(part.s);
  mesh.receiveShadow = true;
  return mesh;
}

// One segment geometry per height class, for both prefab and legacy batches.
export function hedgeParts(parts,x,y,z,w,h,d,cast=true) {
  const alongZ = d>w, length = Math.max(w,d), width = Math.min(w,d);
  const n = Math.ceil(length/2.5), strips = Math.ceil(width/1.45);
  const geometry = shrubGeometry(h>2 ? 'tall' : 'low');
  for (let j=0; j<strips; j++) for (let i=0; i<n; i++) {
    const u = length*((i+.5)/n-.5), v = width*((j+.5)/strips-.5);
    const yaw = (alongZ ? Math.PI/2 : 0) + ((i+j)%2)*Math.PI;
    const p = [x+(alongZ?v:u),y,z+(alongZ?u:v)];
    parts.push({geometry,m:material('shrub'),p,s:[length/n,h,width/strips],r:[0,yaw,0],cast,recv:true});
  }
}

export function hedgeMesh(x,y,z,w,h,d) {
  const parts = [];
  hedgeParts(parts,x,y,z,w,h,d);
  const mesh = new THREE.InstancedMesh(parts[0].geometry,parts[0].m,parts.length);
  const matrix = new THREE.Matrix4(), scale = new THREE.Vector3();
  parts.forEach(({p,s,r},i) => {
    matrix.makeRotationY(r[1]).scale(scale.fromArray(s)).setPosition(...p);
    mesh.setMatrixAt(i,matrix);
  });
  mesh.receiveShadow = true;
  return mesh;
}

export function disposeTrees() {
  for (const g of shrubs.values()) { g.distant.dispose(); g.dispose(); }
  shrubs.clear();
  for (const {wood,leaves} of variants.values()) {
    for (const g of [wood,leaves]) {
      if (!g.farTree.crownMap) g.farTree.dispose();
      g.distant.dispose();
      g.dispose();
    }
  }
  for (const g of crowns.values()) {
    g.crownMap.dispose();
    for (const m of g.crownMaterials?.values() ?? []) m.dispose();
    g.dispose();
  }
  crowns.clear();
  for (const m of materials.values()) {
    m.distantFoliage?.dispose();
    m.dispose();
  }
  variants.clear(); materials.clear();
  for (const {map,normalMap} of atlases.values()) { map.dispose(); normalMap.dispose(); }
  atlases.clear();
  clearTreeDamage(); depth?.dispose();
  bark = depth = null;
}
