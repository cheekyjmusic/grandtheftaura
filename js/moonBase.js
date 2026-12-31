// Lunar station: runway, hangar airlock, base room, docking and launch cutscenes.
import * as THREE from 'three';
import { gameState, player, pushFeed, worldBoxes } from './state.js';
import { addSolidBox, removeSolidBox } from './worldkit.js';
import { scene } from './engine.js';

const Y = 7000, ROOF = 12;
const V = (x,y,z) => new THREE.Vector3(x,y,z);
// Keep the station inside the walking bounds regardless of the moon's sky position.
const origin = V(0,Y,0), back = V(0,0,0), away = V(0,0,1);
const NORTH = new THREE.Quaternion(), SOUTH = new THREE.Quaternion().setFromAxisAngle(V(0,1,0), Math.PI);
let jet, root, floor, outer, inner, phase = 'off', timer = 0, view = 0;
const smooth = THREE.MathUtils.smoothstep;
const touchdown = 4.5, stop = 8;

export const registerJet = api => { jet = api; };
export const onMoon = () => phase !== 'off';
export const moonBusy = () => phase !== 'off' && phase !== 'base';
export const moonWalking = () => phase === 'exit';

function box(x0,x1,y0,y1,z0,z1,color,solid) {
  const geo = new THREE.BoxGeometry(x1-x0, y1-y0, z1-z0);
  // Baked face shading, so the station reads the same by day or night.
  const shade = [.72,.62,1,.45,.86,.78], colors = [];
  for (let f=0; f<6; f++) for (let i=0; i<4; i++) colors.push(shade[f],shade[f],shade[f]);
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors,3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({color, vertexColors:true, fog:false}));
  mesh.userData.noDetailCull = true;
  mesh.position.set((x0+x1)/2, (y0+y1)/2, (z0+z1)/2);
  root.add(mesh);
  const solidBox = solid ? addSolidBox(x0, x1, Y+y0, Y+y1, z0, z1, 'moonbase', false) : null;
  return { mesh, solidBox, args:[x0,x1,y0,y1,z0,z1], open:0 };
}

function build(texture) {
  if (root) {
    scene.remove(root);
    root.traverse(mesh => {
      mesh.geometry?.dispose();
      mesh.material?.map?.dispose();
      mesh.material?.dispose();
    });
  }
  root = new THREE.Group();
  root.position.copy(origin);
  root.userData.noDetailCull = true;
  floor = box(-14,14,-1,0,0,70, 0x565d66, true).solidBox;
  box(-10,10,-1,0,-170,0, 0x2c2f35);                       // runway
  for (let z=-165; z<-5; z+=12) box(-.3,.3,0,.04,z,z+6, 0xf2f2e8);
  for (let z=-170; z<=0; z+=17) for (const x of [-10,10]) box(x-.2,x+.2,0,.5,z-.2,z+.2, 0x4fd2ff);
  for (const s of [-1,1]) {
    box(s*10-.15,s*10+.15,0,.03,-170,0, 0x9bb8ce);
    box(s*14-1,s*14+1,0,ROOF+1,-1,0, 0x374554);
    box(s*14-.25,s*14+.25,1,ROOF,-1.1,-1, 0x72e6ff);
    box(s*14-.5,s*14+.5,0,ROOF,0,40, 0x9aa3ad, true);
    box(s*14-.5,s*14+.5,0,6,40,70, 0xc4cbd2, true);         // base walls
    box(s*13.4-.1,s*13.4+.1,3,3.2,1,69, 0x7fe9ff);          // light strips
    box(s*9-3,s*9+3,0,.9,55,58, 0x39424f, true);            // consoles
    box(s*9-2.6,s*9+2.6,1.2,2.6,57.6,57.8, 0x2bd4a0);       // screens
    box(s*11-2,s*11+2,0,.8,62,68, 0x8c3b3b, true);          // bunks
  }
  box(-15,15,ROOF,ROOF+1,-1,0, 0x374554);
  box(-13,13,ROOF-.3,ROOF,-1.1,-1, 0x72e6ff);
  for (let z=4; z<40; z+=8) {
    box(-12,12,ROOF-.25,ROOF,z,z+.5, 0xe1faff);
  }
  for (let z=44; z<70; z+=8) box(-10,10,5.8,6,z,z+.5, 0xe1faff);
  box(-14,14,ROOF,ROOF+1,0,40, 0x6d747d);
  box(-14,14,6,ROOF,40,41, 0x8a929c, true);
  box(-14,14,6,7,40,70, 0xb7bec6);
  box(-14,14,0,6,70,71, 0xc4cbd2, true);
  box(-3,3,0,1,48,52, 0xd8dde2, true);                      // table
  outer = box(-14,14,0,ROOF,-.6,.2, 0xd9a227, true);
  inner = box(-13.5,13.5,0,6,39.6,40.4, 0xd9a227, true);
  const map = texture.clone();
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(4,2);
  const terrain = new THREE.PlaneGeometry(900,900,150,150);
  terrain.rotateX(-Math.PI/2);
  const positions = terrain.attributes.position;
  const colors = [];
  for (let i=0; i<positions.count; i++) {
    const x = positions.getX(i), z = positions.getZ(i);
    const edge = smooth(Math.max(Math.abs(x)-16, -z-175, z-72), 0, 85);
    const ridge = Math.sin(x*.037+z*.022) * Math.cos(z*.051-x*.024);
    const height = ridge*13 + 3*Math.sin(x*.12)*Math.cos(z*.1);
    positions.setY(i, -.15 + edge*height);
    const shade = .8 + .2*Math.cos(x*.037+z*.022)*Math.cos(z*.051-x*.024);
    colors.push(shade,shade,shade);
  }
  terrain.setAttribute('color', new THREE.Float32BufferAttribute(colors,3));
  const ground = new THREE.Mesh(terrain,
    new THREE.MeshBasicMaterial({map, vertexColors:true, color:0xb5b5b5, fog:false}));
  ground.userData.noDetailCull = true;
  root.add(ground);
  scene.add(root);
}

function door(d, open, dt) {
  const next = THREE.MathUtils.clamp(d.open + (open ? dt : -dt)/1.6, 0, 1);
  if (next === d.open) return;
  d.open = next;
  const [x0,x1,y0,y1,z0,z1] = d.args, h = y1-y0;
  d.mesh.position.y = y0 + h/2 + next*(h+.2);
  if (next > .6 && d.solidBox) { removeSolidBox(d.solidBox); d.solidBox = null; }
  if (next <= .6 && !d.solidBox) d.solidBox = addSolidBox(x0,x1,Y+y0,Y+y1,z0,z1,'moonbase',false);
}

const go = next => { phase = next; timer = 0; };

export function arriveAtMoon(center, direction, texture) {
  if (onMoon() || !jet?.state.flying || jet.state.type !== 'jet') return;
  if (!root || !worldBoxes.includes(floor)) build(texture);
  root.visible = true;
  back.copy(center).addScaledVector(direction, -9000);
  away.copy(direction).negate();
  const s = jet.state;
  s.cameraMode = 0;
  s.pitchRate = s.yawRate = s.rollRate = s.sx = s.sy = s.sink = 0;
  s.sonicKick = 0;
  s.afterburner = false;
  s.warning = '';
  door(outer, true, 9);
  door(inner, false, 9);
  go('fly');
  approach(s);
  pushFeed('MOON STATION — AUTOMATIC LANDING', 'border-l-sky-400');
}

function approach(s) {
  // Match the rollout speed at touchdown, then brake to a stop inside the hangar.
  const t = Math.min(timer, touchdown);
  const roll = Math.min(1, Math.max(0, (timer-touchdown)/(stop-touchdown)));
  const speed = 136 / (stop-touchdown);
  const z = -46 - speed*(touchdown-t) + 68*(2*roll-roll*roll);
  const altitude = 24 * (1-smooth(t, 0, touchdown));
  const bank = .24 * (1-smooth(t, 0, 2.6));
  s.pos.set(-18*(1-smooth(t, 0, 3.4)), Y+s.specs.gearHeight+altitude, z);
  s.q.setFromEuler(new THREE.Euler(.2*Math.sin(Math.PI*t/touchdown), 0, bank));
  s.cameraQ.copy(s.q);
  s.speed = speed*(1-roll);
  s.throttle = .36*(1-roll);
  s.verticalSpeed = -144*t*(touchdown-t)/touchdown**3;
  s.agl = altitude;
  s.ground = timer >= touchdown;
}

function disembark() {
  jet.park();
  view = gameState.thirdPerson;
  gameState.thirdPerson = 1;
  Object.assign(player, {
    x: -6, y: Y, z: 22, peakAirY: Y, grounded: true,
    pvx: 0, pvz: 0, vy: 0, yaw: Math.PI, bodyYaw: Math.PI, pitch: 0,
    jumpBuffer: 0, slideTimer: 0, stepTime: 0
  });
  go('exit');
  pushFeed('AIRLOCK PRESSURIZING', 'border-l-amber-400');
}

// Advance before the aircraft mesh, player and camera are synchronized.
export function lunarFlight(dt) {
  if (!onMoon()) return false;
  const s = jet.state;
  timer += dt;
  if (phase === 'fly') {
    approach(s);
    if (timer >= stop) disembark();
  } else if (phase === 'exit') {
    door(outer, false, dt);
    door(inner, outer.open === 0, dt);
    if (player.z >= 46) {
      gameState.thirdPerson = view;
      jet.turn(SOUTH);
      go('base');
      pushFeed('WELCOME TO MOON BASE — BOARD THE JET WITH [F] TO LEAVE', 'border-l-emerald-400');
    }
  } else if (phase === 'base' && s.flying) {
    go('launch');
    pushFeed('AIRLOCK OPENING — STAND BY FOR LAUNCH', 'border-l-amber-400');
  }
  if (phase === 'launch') {
    door(inner, false, dt);
    door(outer, inner.open === 0, dt);
    const run = Math.max(0, timer-3.3);
    s.q.copy(SOUTH);
    s.cameraQ.copy(SOUTH);
    s.pos.set(0, Y+s.specs.gearHeight, 22-70*run*run);
    s.speed = Math.min(360, 140*run);
    s.throttle = 1;
    s.afterburner = run > 0;
    s.agl = 0;
    if (s.pos.z < -280) {
      s.pos.copy(back);
      s.q.setFromUnitVectors(V(0,0,1), away);
      s.cameraQ.copy(s.q);
      s.ground = false;
      s.agl = s.pos.y - s.specs.gearHeight;
      s.sonicKick = 1;
      resetMoonBase();
    }
  }
  return true;
}

export function resetMoonBase() {
  if (phase === 'exit') gameState.thirdPerson = view;
  if (root) root.visible = false;
  go('off');
}

export function updateMoonBase(camera) {
  if (phase !== 'fly' || gameState.screen !== 'playing') return;
  const s = jet.state;
  // Track the jet from the left rear quarter, then move inside for the stop.
  const side = smooth(timer, 0, touchdown);
  const inside = smooth(timer, touchdown, stop);
  const eye = V(-8-13*side, 7-4*side, -21+12*side);
  eye.lerp(V(-10,5,-12), inside);
  camera.up.set(0,1,0);
  camera.position.copy(s.pos).add(eye);
  camera.lookAt(s.pos.x, s.pos.y+.8, s.pos.z+9-7*inside);
  camera.updateMatrixWorld();
}
