import * as THREE from 'three';

// Bake the actual sprays once for each crown shape. Two upright sections
// keep the silhouette through turns. A third covers steep overhead views.
// No extra render passes, GPU readbacks, camera-facing transforms or pop
// between view angles. The three cards turn with a falling tree.
export function projectCrown(source, atlas) {
  const size = 128, stride = 4*size;
  const pixels = new Uint8Array(4*stride*size);
  const {position, uv} = source.attributes;
  const {width, height, data} = atlas.image;
  const points = [], normals = [], coords = [], indices = [];
  source.computeBoundingBox();
  const min = source.boundingBox.min.toArray(), max = source.boundingBox.max.toArray();
  const center = min.map((v,i) => (v+max[i])*.5);
  // Leave a border to isolate mip footprints. The fourth slot is padding.
  const span = max.map((v,i) => (v-min[i])*1.06);
  const axes = [[0,1],[2,1],[0,2]];
  for (let tile=0; tile<axes.length; tile++) {
    const [u,v] = axes[tile];
    const x = new Float32Array(position.count), y = new Float32Array(position.count);
    for (let i=0; i<position.count; i++) {
      x[i] = size*(.5+(position.getComponent(i,u)-center[u])/span[u]);
      y[i] = size*(.5+(position.getComponent(i,v)-center[v])/span[v]);
    }
    // A cutout is the union of its projected leaves. No depth sort needed
    // since each leaf uses the same albedo family and lighting stays live.
    for (let i=0; i<source.index.count; i+=3) {
      const a=source.index.getX(i), b=source.index.getX(i+1), c=source.index.getX(i+2);
      const bx=x[b]-x[a], by=y[b]-y[a], cx=x[c]-x[a], cy=y[c]-y[a];
      const det=bx*cy-by*cx;
      if (Math.abs(det)<.001) continue;
      const right=Math.ceil(Math.max(x[a],x[b],x[c])), bottom=Math.ceil(Math.max(y[a],y[b],y[c]));
      const left=Math.floor(Math.min(x[a],x[b],x[c])), top=Math.floor(Math.min(y[a],y[b],y[c]));
      for (let j=top; j<bottom; j++) for (let k=left; k<right; k++) {
        const dx=k+.5-x[a], dy=j+.5-y[a];
        const f=(dx*cy-dy*cx)/det, g=(dy*bx-dx*by)/det, h=1-f-g;
        if (Math.min(h,f,g)<0) continue;
        const s=uv.getX(a)*h+uv.getX(b)*f+uv.getX(c)*g;
        const t=uv.getY(a)*h+uv.getY(b)*f+uv.getY(c)*g;
        const texel=4*(Math.floor((1-t)*height)*width+Math.floor(s*width));
        if (!data[texel+3]) continue;
        const out=4*(j*stride+tile*size+k);
        pixels[out]=data[texel];
        pixels[out+1]=data[texel+1];
        pixels[out+2]=data[texel+2];
        pixels[out+3]=255;
      }
    }
    for (const j of [-1,1]) for (const i of [-1,1]) {
      const p=center.slice();
      p[u]+=span[u]*i*.5;
      p[v]+=span[v]*j*.5;
      points.push(...p);
      const n = new THREE.Vector3(.24,1,.24);
      n.setComponent(u,i*.55);
      n.setComponent(v,v===1 ? 1+j*.35 : j*.55);
      normals.push(...n.normalize());
      coords.push((tile+(i+1)*.5)/4,(j+1)*.5);
    }
    const a=tile*4;
    indices.push(a,a+1,a+2,a+2,a+1,a+3);
  }
  // Avoid black halos in coarse mips. The uncovered texels contribute
  // neutral foliage RGB but no opacity to the filtered silhouette.
  let r=0,g=0,b=0,n=0;
  for(let i=0;i<pixels.length;i+=4) if(pixels[i+3]) {
    r+=pixels[i]; g+=pixels[i+1]; b+=pixels[i+2]; n++;
  }
  for(let i=0;i<pixels.length;i+=4) if(!pixels[i+3]) {
    pixels[i]=r/n; pixels[i+1]=g/n; pixels[i+2]=b/n;
  }
  const map = new THREE.DataTexture(pixels,stride,size);
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = map.needsUpdate = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  geo.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(coords,2));
  geo.setIndex(indices);
  geo.userData.shared = true;
  geo.crownMap = map;
  geo.computeBoundingSphere();
  geo.boundingSphere.radius += .1;
  return geo;
}
