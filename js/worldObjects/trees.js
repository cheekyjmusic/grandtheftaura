import * as THREE from 'three';
import { buildTreeGeometry } from './treeGeometry.js';

const variants = new Map(), materials = new Map();
export const treeTime = { value: 0 };
let bark, depth;
const atlases = new Map();

function canvas(width,height) {
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  return c.getContext('2d');
}

function texture(ctx) {
  const map = new THREE.CanvasTexture(ctx.canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

function barkMap() {
  const ctx = canvas(256,256), img = ctx.createImageData(256,256);
  for (let y=0;y<256;y++) for (let x=0;x<256;x++) {
    const u = x*Math.PI/128, v = y*Math.PI/128;
    const phase = u + .038*Math.sin(v+3*u) + .012*Math.sin(4*v+5*u);
    const crack = Math.pow(.5+.5*Math.cos(24*phase+Math.sin(7*u+v)),9);
    const grain = 1 + .13*Math.cos(13*phase) + .09*Math.sin(61*phase+2*v)
      + .055*Math.sin(109*u+17*v) - .44*crack;
    img.data.set([143*grain,111*grain,83*grain,255],4*(256*y+x));
  }
  ctx.putImageData(img,0,0);
  const map = texture(ctx);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return map;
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
      const vein=Math.abs(v)<.052 || (!pine && Math.abs(Math.sin(19*u-2.8*Math.abs(v)))<.07);
      const gain=tint*(.79+.26*u+.11*v+(vein?.16:0));
      rgb[k]=(stem?101:pine?109:140)*gain;
      rgb[k+1]=(stem?81:pine?157:173)*gain;
      rgb[k+2]=(stem?48:pine?83:66)*gain;
      rgb[k+3]=255;
      const fold=roll+.31*v+.19*Math.sign(v);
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
      const delta = (heightAt(point.x,point.z)-.09-point.y)/matrix.elements[5];
      const value = THREE.MathUtils.clamp(Math.round(delta*128)+2048,0,4095);
      data[i*3+(j>>1)] += value*(j%2 ? 4096 : 1);
    }
  }
  mesh.instanceColor = new THREE.InstancedBufferAttribute(data,3);
  mesh.customDepthMaterial = depth;
}

function seatShader(shader) {
  shader.vertexShader = 'attribute vec2 rootSeat;\n' + shader.vertexShader
    .replace('#include <color_vertex>', '#ifdef USE_INSTANCING_COLOR\n vColor = vec3(1.0);\n#endif')
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING_COLOR
        if (rootSeat.y > 0.) {
          float pairValue = instanceColor[int(rootSeat.x * .5)];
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
    vLeafTint = .5 + .5*sin(phase + 1.8*sin(phase*.33));
    float outer = smoothstep(.64,1.8,length(position.xz));
    vExposure = .43 + .33*outer + .24*smoothstep(2.,4.8,position.y);
    float sway = sin(treeTime*.93 + phase) * smoothstep(1.5,5.,position.y);
    transformed.xz += vec2(.035,.018)*sway + vec2(.041,-.014)*outer*uv.y*
      sin(2.45*treeTime + phase + position.y*1.8 + position.x);`);
  shader.fragmentShader = 'varying float vExposure, vLeafTint;\n' + shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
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
    `).replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
    #if NUM_DIR_LIGHTS > 0
      // Thin leaves transmit sunlight when viewed against the sun.
      float back = max(0., -dot(normal,directionalLights[0].direction));
      float forward = max(0., -dot(normalize(vViewPosition),directionalLights[0].direction));
      reflectedLight.directDiffuse += diffuseColor.rgb * directionalLights[0].color
        * back * (.055 + .08*pow(forward,4.)) * vec3(.88,1.,.52);
    #endif`);
}

function material(kind) {
  if (materials.has(kind)) return materials.get(kind);
  const wood = kind === 'wood' || kind === 'birch';
  let m;
  if (wood) {
    bark ??= barkMap();
    depth ??= new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking});
    depth.onBeforeCompile = seatShader;
    m = new THREE.MeshStandardMaterial({map:bark, bumpMap:bark, bumpScale:.032, roughness:.94});
    if (kind === 'birch') m.color.setRGB(1.6,2.3,3);
    m.onBeforeCompile = seatShader;
  } else {
    const pine = kind === 'pine' || kind === 'snow';
    if (!atlases.has(pine)) atlases.set(pine,sprigMap(pine));
    m = new THREE.MeshStandardMaterial({...atlases.get(pine),alphaTest:.39,
      side:THREE.DoubleSide,roughness:.72,normalScale:new THREE.Vector2(.85,.85)});
    if (kind === 'snow') m.defines = {...m.defines, SNOW_CAP: 1};
    m.onBeforeCompile = leafShader;
  }
  m.userData.shared = true;
  materials.set(kind,m);
  return m;
}

export function treeParts(id, width, height, heightAt, birch=false, snow=false) {
  if (!variants.has(id)) {
    const near = buildTreeGeometry(id), far = buildTreeGeometry(id,true);
    near.wood.fitSingle = matrix => {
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
    near.wood.prepareBatch = mesh => fitRoots(mesh,near.roots,heightAt);
    near.wood.distant = far.wood;
    near.leaves.distant = far.leaves;
    variants.set(id,near);
  }
  const {wood,leaves} = variants.get(id);
  const s = [width,height,width];
  return [
    {geometry:wood,m:material(birch ? 'birch' : 'wood'),s,cast:true},
    {geometry:leaves,m:material(snow ? 'snow' : id>=2 ? 'pine' : 'leaf'),s,cast:false,recv:false}
  ];
}

export function disposeTrees() {
  for (const {wood,leaves} of variants.values()) {
    for (const g of [wood,leaves]) { g.distant.dispose(); g.dispose(); }
  }
  for (const m of materials.values()) m.dispose();
  variants.clear(); materials.clear();
  for (const {map,normalMap} of atlases.values()) { map.dispose(); normalMap.dispose(); }
  atlases.clear();
  bark?.dispose(); depth?.dispose();
  bark = depth = null;
}
