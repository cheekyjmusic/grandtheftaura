import * as THREE from 'three';

// Inset the six planar faces. Bridge each pair of edges with one bevel,
// interpolating the face normals only across that strip. Same 24 vertices
// as BoxGeometry, identical outer dimensions and no subdivision of the faces.
export function chamferBox(w, h, d, radius = .006) {
  const g = new THREE.BoxGeometry(w,h,d);
  const {position:p, normal:n} = g.attributes;
  const r = Math.min(radius, .18 * Math.min(w,h,d));
  const corners = Array.from({length:8},()=>[]);
  const indices = Array.from(g.index.array);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  function triangle(i,j,k) {
    a.fromBufferAttribute(p,i);
    b.fromBufferAttribute(p,j).sub(a);
    c.fromBufferAttribute(p,k).sub(a);
    if (b.cross(c).dot(a) > 0) indices.push(i,j,k);
    else indices.push(i,k,j);
  }
  for (let i=0; i<p.count; i++) {
    a.fromBufferAttribute(p,i);
    const corner = (a.x>0 ? 1 : 0) + (a.y>0 ? 2 : 0) + (a.z>0 ? 4 : 0);
    for (let axis=0;axis<3;axis++) {
      if (n.getComponent(i,axis)) corners[corner][axis]=i;
      else {
        const v=a.getComponent(axis);
        p.setComponent(i,axis,v-Math.sign(v)*r);
      }
    }
  }
  for (let i=0;i<8;i++) {
    triangle(...corners[i]);
    for (let axis=0;axis<3;axis++) {
      if (i & (1<<axis)) continue;
      const end = corners[i | (1<<axis)];
      const j = (axis+1)%3, k = (axis+2)%3;
      triangle(corners[i][j],corners[i][k],end[j]);
      triangle(end[k],end[j],corners[i][k]);
    }
  }
  g.setIndex(indices);
  g.clearGroups();
  return g;
}
