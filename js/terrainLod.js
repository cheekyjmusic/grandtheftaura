import * as THREE from 'three';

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

// Only swap the draw index during the color pass. Physics, shadow maps,
// Studio picks and sculpted grids keep the original triangles.
const eye = new THREE.Vector3();
function selectIndex(renderer,scene,camera,geometry) {
  if (!camera.isPerspectiveCamera || geometry.attributes.position.version !== this._terrainVersion) return;
  eye.setFromMatrixPosition(camera.matrixWorld);
  this.worldToLocal(eye);
  if (geometry.boundingBox.distanceToPoint(eye) > 320) geometry.index = this._terrainFar;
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
  mesh._terrainFull = g.index;
  mesh.onBeforeRender = selectIndex;
  mesh.onAfterRender = restoreIndex;
}
