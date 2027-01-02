import * as THREE from 'three';

// Collapse successive straight sections of a graded road, leaving transverse
// profiles and bends intact. Reuse original vertices, UVs and smoothed normals.
export function simplifyRoadGrid(plane, alongZ) {
  const {widthSegments: nx, heightSegments: nz} = plane.parameters;
  const stride = nx + 1, length = alongZ ? nz : nx, width = alongZ ? nx : nz;
  const along = alongZ ? stride : 1, across = alongZ ? 1 : stride;
  const p = plane.attributes.position;
  const indices = [];
  for (let start = 0; start < length;) {
    const base = start*along;
    const slope = p.getY(base + along) - p.getY(base);
    let end = start;
    // A common slope across the width also rules out twisted quads.
    rows: for (let next=start+1; next<=length; next++) {
      for (let i=0; i<=width; i++) {
        const a = base + i*across;
        if (Math.abs(p.getY(next*along+i*across)-p.getY(a)-slope*(next-start)) > .00005) break rows;
      }
      end = next;
    }
    end = Math.max(start+1,end);
    const dx = alongZ ? 1 : end-start, dz = alongZ ? stride*(end-start) : stride;
    for (let i=0; i<width; i++) {
      const a = base + i*across;
      indices.push(a,a+dz,a+dx,a+dz,a+dx+dz,a+dx);
    }
    start = end;
  }
  if (indices.length < plane.index.count) plane.setIndex(indices);
}

// Double the grid spacing using only the index buffer. Keep every tile boundary
// vertex, and split steep edges on both sides using the same height test.
export function terrainIndex(position, sx, sz) {
  if ((sx | sz) & 1) return null;
  const stride = sx + 1;
  const indices = [];
  const keep = (a,b) => Math.abs(position.getY((a+b)/2) -
    (position.getY(a)+position.getY(b))*.5) > .32;
  function side(a,b,m,split) {
    if (split) indices.push(a,(a+b)/2,m,(a+b)/2,b,m);
    else indices.push(a,b,m);
  }
  for (let z=0; z<sz; z+=2) {
    for (let x=0; x<sx; x+=2) {
      const a=z*stride+x, b=a+2*stride, c=b+2, d=a+2, m=(b+d)/2;
      const left=x===0 || keep(a,b), bottom=z+2===sz || keep(b,c);
      const right=x+2===sx || keep(c,d), top=z===0 || keep(d,a);
      if (!left && !bottom && !right && !top && !keep(b,d)) {
        indices.push(a,b,d,b,c,d);
      } else {
        side(a,b,m,left);
        side(b,c,m,bottom);
        side(c,d,m,right);
        side(d,a,m,top);
      }
    }
  }
  const Attr = position.count > 65535 ? THREE.Uint32BufferAttribute : THREE.Uint16BufferAttribute;
  return new Attr(indices,1);
}

// At long range collapse smooth patches, retaining every boundary sample.
// Adjacent cells agree on edge subdivisions even where one is steep.
export function horizonIndex(p, sx, sz) {
  if ((sx | sz) & 3) return null;
  const stride = sx + 1, cols = sx / 4, indices = [];
  const detailed = new Uint8Array(cols * sz / 4);
  for (let z = 0; z < sz; z += 4) for (let x = 0; x < sx; x += 4) {
    const a = z * stride + x, b = a + 4 * stride, d = a + 4, c = b + 4;
    const h = p.getY(a), dz = (p.getY(b)-h)/4, dx = (p.getY(d)-h)/4;
    // Measure error against the actual two triangles, including their diagonal.
    const bend = (p.getY(c)-h)/4 - dz - dx;
    check: for (let j = 0; j <= 4; j++) for (let i = 0; i <= 4; i++) {
      const expected = h + dx*i + dz*j + bend*Math.max(0, i+j-4);
      if (Math.abs(expected-p.getY(a+j*stride+i)) > .65) {
        detailed[(z*cols+x)/4] = 1;
        break check;
      }
    }
  }
  function edge(a, step, m, split) {
    if (!split) indices.push(a, a + step*4, m);
    else for (let i = 0; i < 4; i++, a += step) indices.push(a, a+step, m);
  }
  for (let z = 0; z < sz; z += 4) for (let x = 0; x < sx; x += 4) {
    const k = (z*cols+x)/4, a = z*stride+x, b = a+4*stride, d = a+4, c = b+4;
    if (detailed[k]) {
      for (let j=0; j<4; j++) for (let i=0; i<4; i++) {
        const v = a+j*stride+i;
        indices.push(v,v+stride,v+1,v+stride,v+stride+1,v+1);
      }
      continue;
    }
    const left = !x || detailed[k-1], right = x+4===sx || detailed[k+1];
    const top = !z || detailed[k-cols], bottom = z+4===sz || detailed[k+cols];
    if (!(left || right || top || bottom)) indices.push(a,b,d,b,c,d);
    else {
      const m = (b+d)/2;
      edge(a,stride,m,left);
      edge(b,1,m,bottom);
      edge(c,-stride,m,right);
      edge(d,-1,m,top);
    }
  }
  const Attr = p.count > 65535 ? THREE.Uint32BufferAttribute : THREE.Uint16BufferAttribute;
  return new Attr(indices,1);
}

// Only swap the draw index during the color pass. Physics, shadow maps,
// Studio picks and sculpted grids keep the original triangles.
const eye = new THREE.Vector3();
function selectIndex(renderer,scene,camera,geometry) {
  if (!camera.isPerspectiveCamera || geometry.attributes.position.version !== this._terrainVersion) return;
  eye.setFromMatrixPosition(camera.matrixWorld);
  this.worldToLocal(eye);
  const distance = geometry.boundingBox.distanceToPoint(eye);
  if (distance > 185) geometry.index = distance > 440 ? this._terrainHorizon : this._terrainFar;
}
function restoreIndex(renderer,scene,camera,geometry) {
  geometry.index = this._terrainFull;
}
export function prepareTerrainLod(mesh, sx, sz) {
  const g = mesh.geometry;
  const far = terrainIndex(g.attributes.position,sx,sz);
  if (!far || far.count >= g.index.count) return;
  g.computeBoundingBox();
  mesh._terrainVersion = g.attributes.position.version;
  mesh._terrainFar = far;
  const horizon = horizonIndex(g.attributes.position, sx, sz);
  mesh._terrainHorizon = horizon && horizon.count < far.count ? horizon : far;
  mesh._terrainFull = g.index;
  mesh.onBeforeRender = selectIndex;
  mesh.onAfterRender = restoreIndex;
}
