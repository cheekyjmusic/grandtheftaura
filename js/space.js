// Outer space: a moon you can fly to, and the jet's atomic pulse drive.
import * as THREE from 'three';
import { randomStream } from './lunarSurface.js';
import { pushFeed } from './state.js';
import { arriveAtMoon, onMoon } from './moonBase.js';

// Radius / distance = .05, the angular size of the moon.png drawn by orbitalView,
// so the rocky sphere starts exactly on top of the picture.
const DIST = 20000, RADIUS = 1000, NEAR_RADIUS = 6000, ARRIVE = 7400, SHOW_AT = 250;
const center = new THREE.Vector3(), toMoon = new THREE.Vector3();
let moon = null, locked = false, armed = true, size = RADIUS;
const aim = new THREE.Vector3();

function moonTexture() {
  const rand = randomStream(1969);
  const canvas = document.createElement('canvas');
  const W = canvas.width = 2048, H = canvas.height = 1024;
  const g = canvas.getContext('2d');
  g.fillStyle = '#8f8f8d';
  g.fillRect(0,0,W,H);
  // Craters are widened toward the poles so they stay round on the sphere.
  const blot = (x, y, r, stops) => {
    const stretch = 1 / Math.max(.2, Math.sin(y/H*Math.PI));
    for (const dx of [-W,0,W]) {
      g.save();
      g.translate(x+dx,y);
      g.scale(stretch,1);
      const fill = g.createRadialGradient(0,0,0,0,0,r);
      for (const [at,color] of stops) fill.addColorStop(at,color);
      g.fillStyle = fill;
      g.fillRect(-r,-r,r*2,r*2);
      g.restore();
    }
  };
  const spot = (count, min, max, stops) => {
    for (let i=0; i<count; i++) {
      blot(rand()*W, H*(.04+.92*rand()), min+(max-min)*rand()**3, stops);
    }
  };
  spot(24, 60, 220, [[0,'rgba(48,49,52,.55)'],[.6,'rgba(52,52,55,.4)'],[1,'rgba(60,60,60,0)']]);
  spot(5000, 2, 9, [[0,'rgba(40,40,40,.4)'],[1,'rgba(40,40,40,0)']]);
  spot(700, 5, 60, [[0,'rgba(44,44,46,.75)'],[.66,'rgba(62,62,63,.7)'],
    [.8,'rgba(205,204,198,.75)'],[1,'rgba(150,150,148,0)']]);
  const pixels = g.getImageData(0,0,W,H);
  for (let i=0; i<pixels.data.length; i+=4) {
    const grain = (rand()-.5)*22;
    for (let j=0;j<3;j++) pixels.data[i+j] += grain;
  }
  g.putImageData(pixels,0,0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

function build(sun) {
  const geo = new THREE.SphereGeometry(1, 192, 128);
  const { position, normal } = geo.attributes;
  const colors = [], v = new THREE.Vector3(), light = sun.clone().normalize();
  for (let i=0; i<position.count; i++) {
    v.fromBufferAttribute(position,i);
    const rough = Math.sin(v.x*13+v.y*7) * Math.sin(v.y*17-v.z*11) * Math.sin(v.z*19+v.x*5);
    const fine = Math.sin(v.x*41)*Math.sin(v.y*37)*Math.sin(v.z*43);

    v.multiplyScalar(1 + rough*.005 + fine*.002);
    position.setXYZ(i,v.x,v.y,v.z);
  }
  geo.computeVertexNormals();
  for (let i=0; i<normal.count; i++) {
    const mu = v.fromBufferAttribute(normal,i).dot(light);
    const lit = .085 + 1.25*Math.sqrt(Math.max(0,mu));
    colors.push(lit,lit,lit+.025);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors,3));
  moon = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: moonTexture(),
    vertexColors: true, transparent: true, fog: false }));
  moon.frustumCulled = false;
  moon.renderOrder = -.4;
  moon.userData.noDetailCull = true;
}

/** Called by orbitalView. dir holds the sky moon's direction and is updated in place. */
export function updateMoon(sky, camera, dir, sun, alpha, inSpace) {
  if (!alpha) {
    locked = false;
    if (moon) moon.visible = false;
    return;
  }
  if (!locked) {
    if (!inSpace) return;
    locked = true;
    center.copy(camera.position).addScaledVector(dir, DIST);
    if (!moon) { build(sun); sky.add(moon); }
    pushFeed('ZERO GRAVITY \u2014 FLY TOWARD THE MOON', 'border-l-slate-300');
  }
  if (onMoon()) {
    moon.visible = false;
    dir.set(0,-1,0);
    return;
  }
  toMoon.copy(center).sub(camera.position);
  const distance = Math.max(toMoon.length(), RADIUS*1.05);
  dir.copy(toMoon).normalize();
  // The moon swells far beyond its true perspective on the way in.
  size = THREE.MathUtils.lerp(NEAR_RADIUS, RADIUS, THREE.MathUtils.smoothstep(distance, ARRIVE, DIST*.95));
  aim.copy(dir);
  // Camera-relative stand-in: same apparent size, always inside the far plane.
  moon.position.copy(dir).multiplyScalar(SHOW_AT);
  moon.scale.setScalar(SHOW_AT * Math.min(size, distance*.92) / distance);
  moon.material.opacity = alpha * (1 - THREE.MathUtils.smoothstep(distance, DIST*.45, DIST*.98));
  moon.visible = moon.material.opacity > 0;
}

// Close enough: hand over to the station's approach.
export function moonBarrier(state) {
  if (!locked || onMoon()) return;
  const distance = toMoon.copy(state.pos).sub(center).length();
  if (distance > ARRIVE + 2500) armed = true;
  if (armed && distance < ARRIVE) {
    armed = false;
    arriveAtMoon(center, aim);
    return onMoon();
  }
}

// Atomic pulse drive: a flash at the nozzle and shock rings thrown backward.
const ringGeo = new THREE.TorusGeometry(.42, .07, 8, 28);
const coreGeo = new THREE.SphereGeometry(.3, 12, 8);
const glow = color => new THREE.MeshBasicMaterial({ color, transparent: true,
  depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false });

export function atomicPulse(plume, on, throttle, afterburner, time) {
  let drive = plume.userData.pulse;
  if (!drive) {
    if (!on) return;
    drive = plume.userData.pulse = new THREE.Group();
    for (let i=0; i<5; i++) drive.add(new THREE.Mesh(ringGeo, glow(0x66d9ff)));
    drive.add(new THREE.Mesh(coreGeo, glow(0xe8fbff)));
    drive.position.copy(plume.position);
    plume.parent.add(drive);
  }
  drive.visible = on && throttle > .02;
  if (!drive.visible) return;
  const beat = time * (afterburner ? 4.5 : 2.5);
  drive.children.forEach((mesh,i) => {
    const phase = (beat + i/5) % 1;
    if (i === 5) {
      const flash = (1 - (beat*5) % 1) ** 2;
      mesh.scale.setScalar(.6 + flash*(afterburner ? 1.4 : .9));
      mesh.material.opacity = .35 + .65*flash;
      return;
    }
    mesh.position.z = -phase * (6 + 8*throttle);
    mesh.scale.setScalar(.5 + phase*(afterburner ? 2.8 : 2));
    mesh.material.opacity = (1-phase) ** 1.5;
  });
}
