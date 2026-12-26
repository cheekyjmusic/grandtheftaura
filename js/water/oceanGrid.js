import * as THREE from 'three';

// A single indexed mesh. Spacing increases outside the displacement band,
// so no T junctions, overlapping transparencies or per-tile depth updates.
export function oceanGrid() {
  const n = 88;
  const geo = new THREE.PlaneGeometry(1, 1, n*2, n*2);
  const pos = geo.attributes.position;
  function coord(i) {
    const r = Math.abs(i);
    return Math.sign(i) * (r * 1.5 + Math.max(0, r - 50) ** 3 * .18);
  }
  for (let i=0; i<pos.count; i++) {
    pos.setXYZ(i, coord(i % (2*n+1) - n), 0, coord(Math.floor(i/(2*n+1)) - n));
  }
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  geo.setAttribute('aDepth', new THREE.BufferAttribute(new Float32Array(pos.count),1));
  return geo;
}

// Quantize the rendered seabed once. Linear filtering follows the shoreline
// even when the high-density grid moves. A coarse distance field lets inland
// cameras avoid the ocean passes without probing rings of terrain each frame.
export function oceanDepthField(body) {
  const {minX,minZ,maxX,maxZ,surfaceY,bedFn} = body;
  const w = Math.ceil((maxX-minX)/2.5)+1, h = Math.ceil((maxZ-minZ)/2.5)+1;
  const dx = (maxX-minX)/(w-1), dz = (maxZ-minZ)/(h-1);
  const data = new Uint8Array(w*h);
  const pitch = Math.ceil(w/4), rows = Math.ceil(h/4);
  const distance = new Float32Array(pitch*rows);
  distance.fill(1e5);
  for (let j=0; j<h; j++) {
    const z=minZ+j*dz;
    for (let i=0; i<w; i++) {
      const depth=surfaceY-bedFn(minX+i*dx,z);
      data[j*w+i]=Math.max(0,Math.min(255,Math.round(depth*16)+32));
      if (depth>.015) distance[(j>>2)*pitch+(i>>2)]=0;
    }
  }
  for (const dir of [1,-1]) {
    for (let j=dir>0?0:rows-1; j>=0 && j<rows; j+=dir) {
      for (let i=dir>0?0:pitch-1; i>=0 && i<pitch; i+=dir) {
        const k=j*pitch+i, prev=k-dir*pitch;
        let d=distance[k];
        if(i-dir>=0 && i-dir<pitch) d=Math.min(d,distance[k-dir]+1);
        if(prev>=0 && prev<distance.length) {
          d=Math.min(d,distance[prev]+1);
          if(i>0) d=Math.min(d,distance[prev-1]+Math.SQRT2);
          if(i+1<pitch) d=Math.min(d,distance[prev+1]+Math.SQRT2);
        }
        distance[k]=d;
      }
    }
  }
  const texture = new THREE.DataTexture(data,w,h,THREE.RedFormat);
  texture.minFilter=texture.magFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  return {
    texture,
    transform:new THREE.Vector4(minX-dx*.5,minZ-dz*.5,1/(dx*w),1/(dz*h)),
    range(x,z) {
      const u=THREE.MathUtils.clamp((x-minX)/(dx*4)-.375,0,pitch-1);
      const v=THREE.MathUtils.clamp((z-minZ)/(dz*4)-.375,0,rows-1);
      const i=Math.floor(u), j=Math.floor(v), a=j*pitch, b=Math.min(rows-1,j+1)*pitch;
      const sample=r=>THREE.MathUtils.lerp(distance[r+i],distance[r+Math.min(i+1,pitch-1)],u-i);
      return THREE.MathUtils.lerp(sample(a),sample(b),v-j)*4*Math.min(dx,dz);
    }
  };
}
