import { vehicleGlass } from './gpuWorld/glass.js';
import { fitAmbulance } from './ambulanceInterior.js';
import * as THREE from 'three';
import { vehicleLevels } from './vehicleLod.js';

// Bake the Sketchfab transforms once. All fleet instances share the resulting buffers.
export function ambulanceTemplate(scene) {
  scene.updateMatrixWorld(true);
  const root = new THREE.Group();
  function pivot(parent, name, x=0, y=0, z=0) {
    const node = new THREE.Group();
    node.name = name;
    node.position.set(x,y,z);
    parent.add(node);
    return node;
  }
  const body = pivot(root, 'chassis');
  const rear = [-.581,.553].map((x,i) => pivot(body,'rear'+i,x,0,-3.064));
  const cab = [-1,1].map((s,i) => pivot(body,'cab'+i,s*1.02,1,2.12));
  const wheels = [2.67,-1.48].flatMap((z,a) => [-1,1].map((s,i) => {
    const n = a*2+i;
    return pivot(pivot(root,'axle'+n,s*(a ? 1.08 : .97)-.016,.355,z),'spin'+n);
  }));
  function attach(parent, geo, mat, origin=parent.position) {
    geo.translate(-origin.x,-origin.y,-origin.z);
    const mesh = new THREE.Mesh(geo,mat);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
  scene.traverse(mesh => {
    if (!mesh.isMesh) return;
    const geo = mesh.geometry.applyMatrix4(mesh.matrixWorld);
    if (!mesh.name.startsWith('amulans')) {
      attach(mesh.name.startsWith('Object002') ? rear[1] :
        mesh.name.startsWith('Object006') ? rear[0] : body, geo, mesh.material);
      return;
    }
    // The tires and cab skins are part of the atlas mesh. Keep original UVs
    // and only split triangles completely contained in each moving part.
    const parts = [body,...wheels,...cab,body,...cab];
    const glass = new THREE.MeshStandardMaterial({
      color:0x7498a5,transparent:true,opacity:.22,depthWrite:false,roughness:.18,side:THREE.DoubleSide
    });
    glass.userData.vehicleWindow = true;
    vehicleGlass(glass);
    const indices = parts.map(()=>[]);
    const p = geo.attributes.position;
    const points = [new THREE.Vector3(),new THREE.Vector3(),new THREE.Vector3()];
    for (let i=0;i<geo.index.count;i+=3) {
      const tri = geo.index.array.subarray(i,i+3);
      points.forEach((v,j)=>v.fromBufferAttribute(p,tri[j]));
      const wheel = wheels.findIndex(w=>points.every(v=>{
        const c=w.parent.position;
        return Math.abs(v.x-c.x)<.16 && Math.hypot(v.y-c.y,v.z-c.z)<.369;
      }));
      let part = wheel+1;
      if (!part && points.every(v=>v.x*Math.sign(points[0].x)>.74 && v.z>1.15 && v.z<2.16 && v.y>.34 && v.y<2.09)) {
        part = points[0].x<0 ? 5 : 6;
      }
      // Only the sloping windshield and door glazing should transmit light.
      const windshield = !part && points.every(v=>v.y>1.32 && v.y<2.05 && v.z>1.88 && v.z<2.59 && Math.abs(v.x)<.98);
      const sideWindow = (part===5 || part===6) && points.every(v=>v.y>1.32 && v.y<2.08 && Math.abs(v.x)<1.025 && v.z>1.41);
      if (windshield) part=7;
      if (sideWindow) part+=3;
      indices[part].push(...tri);
    }
    mesh.material.side = THREE.DoubleSide;
    parts.forEach((parent,i)=>{
      if (!indices[i].length) return;
      const g = new THREE.BufferGeometry(), ids = [...new Set(indices[i])];
      const remap = new Map(ids.map((id,j)=>[id,j]));
      for (const [key,attr] of Object.entries(geo.attributes)) {
        const a = new THREE.Float32BufferAttribute(new Float32Array(ids.length*attr.itemSize),attr.itemSize);
        ids.forEach((id,j)=>a.copyAt(j,attr,id));
        g.setAttribute(key,a);
      }
      g.setIndex(indices[i].map(id=>remap.get(id)));
      const tire = wheels.includes(parent);
      const m = attach(parent,g,i>=7 ? glass : mesh.material,tire ? parent.parent.position : parent.position);
      if (tire) m.userData.slot='rubber';
      if (i>=7) m.userData.slot='glass';
    });
  });
  for (const door of cab) door.userData.damageHalfLength = .47;
  for (const side of [-1,1]) pivot(body,side < 0 ? 'headlightL' : 'headlightR',side*.79,.87,3.36);
  const steering = pivot(body,'steeringPivot',-.46,1.28,2.04);
  steering.rotation.x = -.42;
  steering.add(new THREE.Mesh(new THREE.TorusGeometry(.18,.022,6,24),new THREE.MeshStandardMaterial({color:0x191d21})));
  fitAmbulance(body,cab,rear,steering);
  return root;
}

export function ambulanceParts(template) {
  const root = template.clone();
  const get = name=>root.getObjectByName(name);
  const chassis = get('chassis');
  const lamps = [-1,1].map((s,i)=>{
    const color = i ? 0x2266ff : 0xff2222;
    const mat = new THREE.MeshStandardMaterial({color,emissive:color,emissiveIntensity:.15});
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(.53,.1,.21),mat);
    lamp.position.set(s*.31,2.71,1.04);
    chassis.add(lamp);
    return mat;
  });
  return {root,chassis,carScale:1,wheelRadius:.355,doors:[get('rear0'),get('rear1')],
    light:lamps[0],blue:lamps[1],doorLeftPivot:get('cab0'),doorRightPivot:get('cab1'),
    headlightL:get('headlightL'),headlightR:get('headlightR'),
    steeringPivot:get('steeringPivot'),wheelPivots:[0,1,2,3].map(i=>get('axle'+i)),
    wheelSpinners:[0,1,2,3].map(i=>get('spin'+i)),
    cameraSeat:new THREE.Vector3(-.46,1.64,1.58),cameraPitch:0,cameraLookIdle:2,
    lod:vehicleLevels(root,'traffic/ambulance',{paint:0xffffff,accent:0xcc2222})};
}
