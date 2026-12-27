import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFile} from 'node:fs/promises';
const three = new URL('../vendor/three.module.js', import.meta.url).href;
registerHooks({resolve(id, ctx, next) {
  return id === 'three' ? {url: three, shortCircuit:true} : next(id, ctx);
}});
const {GLTFLoader} = await import('../vendor/loaders/GLTFLoader.js');
const {Vector3} = await import('three');
const {crushBody,restorePanel} = await import('../js/vehicleDamage.js');

for (const model of ['sedan','coupe','mustang','supercar']) {
  const bytes = await readFile(new URL('../assets/models/vehicles/'+model+'.glb',import.meta.url));
  const {scene} = await new GLTFLoader().register(() => ({name:'geometryOnly', loadTexture: async () => null})).parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'');
  const v = {wheelPivots:[],wheelSpinners:[]};
  scene.traverse(o => {
    const role = o.userData.role;
    if (role?.startsWith('wheelPivots')) v.wheelPivots.push(o);
    else if (role?.startsWith('wheelSpinners')) v.wheelSpinners.push(o);
    else if (role) v[role] = o;
    if (o.userData.spec) v.wheelRadius = JSON.parse(o.userData.spec).wheelRadius;
  });
  scene.scale.setScalar(1.6);
  scene.rotation.y = .83;
  scene.updateMatrixWorld(true);
  const inverse = v.chassis.matrixWorld.clone().invert();
  const meshes = [];
  v.chassis.traverse(m => { if (m.isMesh) meshes.push(m); });
  const positions = () => meshes.map(m => m.geometry.attributes.position.array.slice());
  const original = positions();
  const shared = meshes.map(m => m.geometry);
  const times = [];
  const impacts = [[-.95,.6,2.3,2],[.98,.6,-2.3,2],[.4,.6,2.3,2],[0,.6,-2.3,2],[1,.7,0,0],[-1,.7,0,0],[0,1.5,0,1]];
  for (const cumulative of [false,true]) {
    for (const [x,y,z,axis] of impacts) {
      const hit = new Vector3(x,y,z), dir = hit.clone().normalize().negate();
      const impact = () => crushBody(v,inverse,hit,dir,1,1.06,2.3,model==='supercar'?1.29:1.65);
      const start = performance.now();
      impact();
      times.push(performance.now()-start);
      const dent = positions();
      let max = 0;
      meshes.forEach((m,k) => {
        assert.equal(dent[k].length,original[k].length);
        assert.deepEqual(shared[k].attributes.position.array,original[k]);
        const index = m.geometry.index;
        const a = new Vector3(), b = new Vector3(), c = new Vector3();
        function face(data,i,out) {
          a.fromArray(data,3*(index?.getX(i) ?? i));
          b.fromArray(data,3*(index?.getX(i+1) ?? i+1));
          c.fromArray(data,3*(index?.getX(i+2) ?? i+2));
          return out.crossVectors(b.sub(a),c.sub(a));
        }
        const before = new Vector3(), after = new Vector3();
        for (let i=0;i<(index?.count ?? dent[k].length/3);i+=3) {
          face(original[k],i,before);
          face(dent[k],i,after);
          if (before.lengthSq()>1e-10) assert(before.dot(after)>0,model+' '+m.name+' flipped '+i);
        }
        for (let i=0;i<dent[k].length;i+=3) {
          const d = Math.hypot(...[0,1,2].map(a=>dent[k][i+a]-original[k][i+a]));
          max = Math.max(max,d);
        }
      });
      assert(max > .01 && max <= (cumulative ? .31 : axis === 2 ? .261 : .106),model+' depth '+max);
      impact();
      assert.deepEqual(positions(),dent);
      if (cumulative) continue;
      v.chassis.traverse(restorePanel);
      assert.deepEqual(positions(),original);
    }
  }
  v.chassis.traverse(restorePanel);
  assert.deepEqual(positions(),original);
  console.log(model,'impact ms',times.map(t=>t.toFixed(2)).join(' '));
}
