import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';

registerHooks({
  resolve(id, ctx, next) {
    return id === 'three' ? { shortCircuit:true, url:new URL('../vendor/three.module.js',import.meta.url).href } : next(id,ctx);
  }
});
const THREE = await import('three');
const { oceanGrid, oceanDepthField } = await import('../js/water/oceanGrid.js');
const { vehicleLevels, releaseVehicleLevels } = await import('../js/vehicleLod.js');
const { limitAtStop, roadStops } = await import('../js/junctions.js');
const { storeLayout } = await import('../js/storeLayout.js');
const { pavementWear } = await import('../js/roadDetails.js');

const ocean = oceanGrid();
const pos = ocean.attributes.position;
const side = Math.sqrt(pos.count);
assert(Number.isInteger(side));
const fullGrid = (side-1)**2*6;
assert.equal(ocean.drawRange.count, fullGrid);
for (const [shore,altitude] of [[0,0],[0,120],[400,2],[0,210],[10,4]]) {
  ocean.selectOceanGrid(shore,altitude);
  const {start,count} = ocean.drawRange;
  if (shore>300 || altitude>190) assert(count<fullGrid/12);
  else if (altitude>100) assert(count<fullGrid/2);
  else assert.equal(count,fullGrid);
  let area=0;
  for(let i=start;i<start+count;i+=3) {
    const a=ocean.index.getX(i), b=ocean.index.getX(i+1), c=ocean.index.getX(i+2);
    const signed=(pos.getZ(b)-pos.getZ(a))*(pos.getX(c)-pos.getX(a))-
      (pos.getZ(c)-pos.getZ(a))*(pos.getX(b)-pos.getX(a));
    assert(signed>0);
    area+=signed/2;
  }
  assert.equal(area,(pos.getX(side-1)-pos.getX(0))**2);
}
for (let y=0; y<side; y++) for (let x=0; x<side; x++) {
  const k=y*side+x;
  if (x) assert(pos.getX(k)>pos.getX(k-1));
  if (y) assert(pos.getZ(k)>pos.getZ(k-side));
  assert.equal(pos.getY(k),0);
}
const field = oceanDepthField({minX:-100,maxX:100,minZ:-100,maxZ:100,surfaceY:0,bedFn:x=>-x});
assert.equal(field.range(50,0),0);
assert(Math.abs(field.range(-65,0)-65)<11);
assert.equal(field.texture.image.data[40],32);
assert.equal(field.texture.image.data[80],255);
const coast = new THREE.PerspectiveCamera(65, 1.6, .1, 500);
coast.position.set(-50, 2, 0);
function seesWater(x) {
  coast.lookAt(x,2,0);
  coast.updateMatrixWorld();
  const frustum = new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(coast.projectionMatrix,coast.matrixWorldInverse));
  return field.visibleNear(frustum, -50, 0, 130);
}
assert(seesWater(50));
assert(!seesWater(-100));

const model = new THREE.Group();
const body = new THREE.Mesh(new THREE.SphereGeometry(1,96,64), new THREE.MeshStandardMaterial());
body.scale.set(1,.7,2.3);
body.userData.slot='paint';
model.add(body);
const paint = { paint:0xff0000, accent:0x000000 };
const levels = vehicleLevels(model,'test',paint).geometries;
const blue = vehicleLevels(model,'test',{...paint,paint:0x0000ff}).geometries;
assert.equal(levels.length,2);
assert(levels[0].index.count < body.geometry.index.count);
assert(levels[1].index.count < levels[0].index.count);
for (let i=0;i<levels.length;i++) {
  const g = levels[i];
  assert(g.boundingSphere.radius>2 && g.boundingSphere.radius<2.4);
  assert.equal(g.attributes.position,blue[i].attributes.position);
  assert.equal(g.attributes.color.getX(0),1);
  assert.equal(blue[i].attributes.color.getZ(0),1);
  assert(g.attributes.normal.array.every(Number.isFinite));
}
releaseVehicleLevels();

const stops = roadStops({ns:{at:[-50,0,50],w:14,d:100,c:0},ew:{at:[0],w:14,d:100,c:0}});
assert.equal(stops.length,4);
const car = {x:-23,z:3,speed:12,yaw:Math.PI/2};
assert(limitAtStop(car,12,.1)<12);
car.x=-12;
assert.equal(limitAtStop(car,12,.1),0);
car.speed=0;
for(let i=0;i<9;i++) assert.equal(limitAtStop(car,12,.1),0);
assert.equal(limitAtStop(car,12,.1),12);
car.x=38;
assert.equal(limitAtStop(car,12,.1),0);
car.yaw=0;
assert.equal(limitAtStop(car,12,.1),12);
assert(pavementWear().image.data.some(n=>n===255));
assert.equal(pavementWear(),pavementWear());

const { planCityStreets, walkFloor, clearWalks } = await import('../js/cityStreetPlan.js');
const { buildCityStreets } = await import('../js/cityStreets.js');
const grid = {id:'rd/sv_grid',
  ns:{at:[-72,-24,24,72],w:14,c:0,d:168,gaps:[{x:24,from:-72,to:-24}]},
  ew:{at:[72,24,-24,-72],w:14,c:0,d:168}};
const trees = [], streets = new THREE.Group();
const grade = (x,z) => z*.014+x*.01;
const streetY = (x,z) => grade(x,z)+.085;
planCityStreets([grid],trees,grade);
assert.equal(grid.walks.length,34);
assert(!grid.walks.some(w=>w.alongZ && w.center===24 && w.to===-31));
assert.equal(trees.length,grid.walks.filter(w=>Number.isFinite(w.tree)).length);
const stripe = new THREE.MeshStandardMaterial();
buildCityStreets(streets,grid,streetY,{white:stripe,gold:stripe,tactile:stripe,
  concrete:new THREE.MeshStandardMaterial({vertexColors:true})});
for (const mesh of streets.children) {
  const {position,normal} = mesh.geometry.attributes;
  assert(position.array.every(Number.isFinite));
  for(let i=0;i<normal.count;i++) assert(normal.getY(i)>=-.001);
}
const lifted = grid.walks.find(w=>w.lift>.1);
assert(lifted);
const tx = lifted.center+lifted.side*7.4, tz = lifted.tree-.75;
assert(walkFloor(tx,tz)>streetY(tx,tz)+.24);
assert(Math.abs(walkFloor(-64.7,-62)-streetY(-64.7,-62)-.044)<.002);
assert.equal(walkFloor(-72,-62),-Infinity);
assert(roadStops(grid).every(s=>grid.ns.at.some(x=>Math.abs(Math.abs(s.line-x)-12.2)<1e-5)));
clearWalks();
assert.equal(walkFloor(tx,tz),-Infinity);

for (const [w,d] of [[36,24],[66,21],[25,16]]) {
  const { center, halfRun, aisles, checkout, tillZ, productZ } = storeLayout(w,d);
  assert(center+halfRun+1 < tillZ-1.6);
  assert(center-halfRun > -d/2+3);
  for(let i=0;i<6;i++) assert(Math.abs(productZ(i)-center)<halfRun);
  assert(aisles.every(x=>Math.abs(x)+1<w/2));
  assert(checkout.every((x,i)=>x>2.8 && x+1<w/2 && (!i || x-checkout[i-1]>3)));
}
console.log('Ocean mesh, bathymetry, vehicle levels, stop controls, pavement, sidewalks and stores passed');
