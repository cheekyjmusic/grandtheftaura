import * as THREE from 'three';

// Cluster in vehicle space while each authored primitive still owns its
// boundary vertices. A wheel never welds to the body or a window to its trim.
export function simplifyVehicle(root, spacing) {
  root.updateWorldMatrix(true,true);
  const inverse = root.matrixWorld.clone().invert();
  const transform = new THREE.Matrix4(), point = new THREE.Vector3();
  const positions=[], indices=[], colors=[], tint=[];
  const color = new THREE.Color();
  root.traverseVisible(mesh => {
    const slot = mesh.userData.slot;
    if (!mesh.isMesh || mesh.userData.interior || /^(flame|steeringPivot)/.test(mesh.name) ||
        ['lens','carScreen','carSpeedometer'].includes(slot)) return;
    transform.multiplyMatrices(inverse,mesh.matrixWorld);
    const {index,attributes:{position, color:rgb}} = mesh.geometry;
    const vertices = new Map(), remap = new Uint32Array(position.count);
    // Keep small bright details and boundary contours at both distances.
    const step = spacing * (slot==='led' || slot==='glass' ? .55 : 1);
    for (let i=0; i<position.count; i++) {
      point.fromBufferAttribute(position,i).applyMatrix4(transform);
      const key = Math.round(point.x/step)*1048576 + Math.round(point.y/step)*1024 + Math.round(point.z/step);
      let v = vertices.get(key);
      if (!v) {
        v={id:positions.length/3, count:0};
        vertices.set(key,v);
        positions.push(0,0,0);
        if (slot==='glass') color.setHex(0x395462);
        else if (slot==='rubber') color.setHex(0x1a191b);
        else if (rgb) color.fromBufferAttribute(rgb,i);
        else color.copy(mesh.material.color);
        colors.push(color.r,color.g,color.b);
        tint.push(slot==='paint'?1:slot==='accent'?2:0);
      }
      remap[i]=v.id;
      const j=v.id*3, t=1/++v.count;
      positions[j]+=(point.x-positions[j])*t;
      positions[j+1]+=(point.y-positions[j+1])*t;
      positions[j+2]+=(point.z-positions[j+2])*t;
    }
    const seen=new Set();
    for(let i=0;i<(index?.count ?? position.count);i+=3){
      const a=remap[index?index.getX(i):i], b=remap[index?index.getX(i+1):i+1], c=remap[index?index.getX(i+2):i+2];
      if(a===b || a===c || b===c) continue;
      const key=(a*65536+b)*65536+c;
      if(!seen.has(key)) { seen.add(key); indices.push(a,b,c); }
    }
  });
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return {geo,colors,tint};
}

const shapes=new Map(), palettes=new Map();
const material=new THREE.MeshStandardMaterial({
  vertexColors:true, side:THREE.DoubleSide, roughness:.43, metalness:.26
});
material.userData.shared=material.userData.authoredPBR=true;

export function vehicleLevels(root,id,colors) {
  if (!shapes.has(id)) {
    const spacing = id.startsWith('traffic/') ? [.108, .24] : [.073, .185];
    shapes.set(id, spacing.map(step => simplifyVehicle(root, step)));
  }
  const key=id+'/'+colors.paint+'/'+colors.accent;
  if(!palettes.has(key)) {
    const palette=[null,new THREE.Color(colors.paint),new THREE.Color(colors.accent)];
    palettes.set(key,shapes.get(id).map(({geo,colors,tint})=>{
      const result=new THREE.BufferGeometry();
      result.setIndex(geo.index);
      result.setAttribute('position',geo.attributes.position);
      result.setAttribute('normal',geo.attributes.normal);
      const attr=new THREE.Float32BufferAttribute(colors,3);
      for(let i=0;i<tint.length;i++) if(tint[i]) {
        const c=palette[tint[i]];
        attr.setXYZ(i,c.r,c.g,c.b);
      }
      result.setAttribute('color',attr);
      result.boundingSphere=geo.boundingSphere;
      return result;
    }));
  }
  return {geometries:palettes.get(key),material};
}

export function releaseVehicleLevels() {
  for (const levels of palettes.values()) for(const geo of levels) geo.dispose();
  palettes.clear();
  shapes.clear();
}
