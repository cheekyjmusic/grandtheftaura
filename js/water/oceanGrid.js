import * as THREE from 'three';

// Reserve 75 cm cells for hulls and shore contact, then double spacing
// as the shorter wave bands fade away.
export const gridBreaks = [12, 66, 114, 186];
export function oceanGrid() {
  const n = 88;
  const geo = new THREE.PlaneGeometry(1, 1, n*2, n*2);
  const pos = geo.attributes.position;
  function coord(i) {
    const r = Math.abs(i);
    const d = r <= 16 ? r * .75
      : r <= 52 ? gridBreaks[0] + (r - 16) * 1.5
      : r <= 68 ? gridBreaks[1] + (r - 52) * 3
      : r <= 80 ? gridBreaks[2] + (r - 68) * 6
      : gridBreaks[3] + (r - 80) * 6 + (r - 80) ** 3 * 20;
    return Math.sign(i) * d;
  }
  for (let i=0; i<pos.count; i++) {
    pos.setXYZ(i, coord(i % (2*n+1) - n), 0, coord(Math.floor(i/(2*n+1)) - n));
  }
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  geo.setAttribute('aDepth', new THREE.BufferAttribute(new Float32Array(pos.count),1));
  // Select a subrange of one uploaded index buffer. Keep the horizon
  // rings in every grid, including the outermost vertex on each edge.
  const indices = Array.from(geo.index.array);
  const full = indices.length;
  function appendGrid(step) {
    const stride = 2*n+1;
    const next = i => i < 8 || i >= 2*n-8 ? i+1 : i+step;
    for (let j=0; j<2*n; j=next(j)) {
      for (let i=0; i<2*n; i=next(i)) {
        const a=j*stride+i, b=next(j)*stride+i, w=next(i)-i;
        indices.push(a,b,a+w,b,b+w,a+w);
      }
    }
    return indices.length;
  }
  const mid = appendGrid(2), end = appendGrid(8);
  geo.setIndex(indices);
  geo.setDrawRange(0, full);
  geo.selectOceanGrid = (shore, altitude) => {
    // Pad the coarse distance field before applying the same 92/180 m
    // bands as the vertex shader. The fragment still probes exact depth.
    const distance = Math.hypot(Math.max(0, shore*.9-18), altitude);
    if (distance > 186) geo.setDrawRange(mid, end-mid);
    else if (distance > 98) geo.setDrawRange(full, mid-full);
    else geo.setDrawRange(0, full);
  };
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
  const tile = new THREE.Box3();
  const texture = new THREE.DataTexture(data,w,h,THREE.RedFormat);
  texture.minFilter=texture.magFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  return {
    texture,
    transform:new THREE.Vector4(minX-dx*.5,minZ-dz*.5,1/(dx*w),1/(dz*h)),
    // The world ocean spans the entire map, even behind the camera. Only
    // capture planar detail when a wet tile can reach the visible footprint.
    // Pad for bilinear depth sampling, vertex spacing and wave displacement.
    visibleNear(frustum, x, z, range) {
      const sx = dx*4, sz = dz*4, pad = 12;
      const left = Math.max(0, Math.floor((x-range-pad-minX)/sx));
      const right = Math.min(pitch-1, Math.floor((x+range+pad-minX)/sx));
      const top = Math.max(0, Math.floor((z-range-pad-minZ)/sz));
      const bottom = Math.min(rows-1, Math.floor((z+range+pad-minZ)/sz));
      for (let j=top; j<=bottom; j++) for (let i=left; i<=right; i++) {
        if (distance[j*pitch+i] !== 0) continue;
        tile.min.set(minX+i*sx-pad, surfaceY-4, minZ+j*sz-pad);
        tile.max.set(minX+(i+1)*sx+pad, surfaceY+4, minZ+(j+1)*sz+pad);
        if (frustum.intersectsBox(tile)) return true;
      }
      return false;
    },
    range(x,z) {
      const u=THREE.MathUtils.clamp((x-minX)/(dx*4)-.375,0,pitch-1);
      const v=THREE.MathUtils.clamp((z-minZ)/(dz*4)-.375,0,rows-1);
      const i=Math.floor(u), j=Math.floor(v), a=j*pitch, b=Math.min(rows-1,j+1)*pitch;
      const sample=r=>THREE.MathUtils.lerp(distance[r+i],distance[r+Math.min(i+1,pitch-1)],u-i);
      return THREE.MathUtils.lerp(sample(a),sample(b),v-j)*4*Math.min(dx,dz);
    }
  };
}
