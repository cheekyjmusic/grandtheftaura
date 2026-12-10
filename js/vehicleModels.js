import * as THREE from 'three';
import { levelData } from './levelData.js';
import { makeMat } from './engine.js';

export const DEFAULT_SCALE = 1.35;
export const BUS_DEFAULT_SCALE = 1.2;
export const TRUCK_DEFAULT_SCALE = 1.2;
export const TRAILER_DEFAULT_SCALE = 1.2;

export const BUS_SEAT_ANCHORS = [
  [-0.62, 1.95, 3.30],
  [ 0.66, 1.95, 2.30],
  [-0.66, 1.95, 2.30],
  [ 0.66, 1.95, 1.20],
  [-0.66, 1.95, 1.20],
  [ 0.66, 1.95, 0.10],
  [-0.66, 1.95, 0.10],
  [ 0.66, 1.95, -1.00]
];

function createRemappedTexture(defaultFill) {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = `rgb(${defaultFill}, ${defaultFill}, ${defaultFill})`;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return { canvas, tex };
}

const carBaseRough = createRemappedTexture(56);
const carClearcoatRough = createRemappedTexture(36);
const texLoader = new THREE.TextureLoader();
const carScratchBumpTex = texLoader.load('assets/textures/metal.png', (tex) => {
  const img = tex.image;
  if (!img || !img.width || !img.height) return;

  carBaseRough.canvas.width = img.width;
  carBaseRough.canvas.height = img.height;
  const rCtx = carBaseRough.canvas.getContext('2d');

  carClearcoatRough.canvas.width = img.width;
  carClearcoatRough.canvas.height = img.height;
  const cCtx = carClearcoatRough.canvas.getContext('2d');

  if (!rCtx || !cCtx) return;

  rCtx.drawImage(img, 0, 0);
  const rData = rCtx.getImageData(0, 0, img.width, img.height);
  const cData = cCtx.createImageData(img.width, img.height);

  const rd = rData.data;
  const cd = cData.data;
  for (let i = 0; i < rd.length; i += 4) {
    const lum = (rd[i] + rd[i + 1] + rd[i + 2]) / 3;
    const t = lum / 255;
    const baseVal = Math.round(54 + t * 168);
    rd[i] = baseVal;
    rd[i + 1] = baseVal;
    rd[i + 2] = baseVal;
    const coatVal = Math.round(34 + t * 151);
    cd[i] = coatVal;
    cd[i + 1] = coatVal;
    cd[i + 2] = coatVal;
    cd[i + 3] = 255;
  }
  rCtx.putImageData(rData, 0, 0);
  cCtx.putImageData(cData, 0, 0);
  carBaseRough.tex.needsUpdate = true;
  carClearcoatRough.tex.needsUpdate = true;
});
carScratchBumpTex.wrapS = THREE.RepeatWrapping;
carScratchBumpTex.wrapT = THREE.RepeatWrapping;
carScratchBumpTex.repeat.set(3, 3);

const _geomCache = new Map();
function cachedGeo(key, factory) {
  let g = _geomCache.get(key);
  if (!g) {
    g = factory();
    _geomCache.set(key, g);
  }
  return g;
}

function getUnitBoxGeo() {
  return cachedGeo('unit_box_1', () => new THREE.BoxGeometry(1, 1, 1));
}

function getUnitCylGeo(radialSegments = 16) {
  return cachedGeo(`unit_cyl_${radialSegments}`, () => new THREE.CylinderGeometry(1, 1, 1, radialSegments));
}

function extrudeSideProfile(shape, width, {
  bevelEnabled = true,
  bevelThickness = 0.035,
  bevelSize = 0.03,
  bevelSegments = 3,
  curveSegments = 18
} = {}) {
  const depth = Math.max(0.02, width - (bevelEnabled ? bevelThickness * 2 : 0));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled,
    bevelThickness,
    bevelSize,
    bevelSegments,
    curveSegments
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function extrudePlanform(shape, height, {
  bevelEnabled = true,
  bevelThickness = 0.03,
  bevelSize = 0.03,
  bevelSegments = 3,
  curveSegments = 16
} = {}) {
  const depth = Math.max(0.02, height - (bevelEnabled ? bevelThickness * 2 : 0));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled,
    bevelThickness,
    bevelSize,
    bevelSegments,
    curveSegments
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.rotateX(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function createQuadGeo(pBL, pBR, pTR, pTL) {
  const geo = new THREE.BufferGeometry();
  const positions = new Float32Array([
    pBL.x, pBL.y, pBL.z,
    pBR.x, pBR.y, pBR.z,
    pTR.x, pTR.y, pTR.z,
    pTL.x, pTL.y, pTL.z
  ]);
  const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  geo.computeVertexNormals();
  return geo;
}

const _upAxis = new THREE.Vector3(0, 1, 0);
const _tmpDir = new THREE.Vector3();
function orientBetween(mesh, pA, pB) {
  mesh.position.lerpVectors(pA, pB, 0.5);
  _tmpDir.subVectors(pB, pA);
  const len = _tmpDir.length();
  mesh.scale.set(1, Math.max(0.001, len), 1);
  if (len > 0.0001) {
    mesh.quaternion.setFromUnitVectors(_upAxis, _tmpDir.normalize());
  }
}

function getUnitTireGeo() {
  return cachedGeo('unit_tire_lathe', () => {
    const pts = [
      new THREE.Vector2(0.58, -0.44),
      new THREE.Vector2(0.74, -0.49),
      new THREE.Vector2(0.91, -0.48),
      new THREE.Vector2(0.985, -0.39),
      new THREE.Vector2(1.00, -0.22),
      new THREE.Vector2(1.00,  0.22),
      new THREE.Vector2(0.985,  0.39),
      new THREE.Vector2(0.91,  0.48),
      new THREE.Vector2(0.74,  0.49),
      new THREE.Vector2(0.58,  0.44)
    ];
    const geo = new THREE.LatheGeometry(pts, 28);
    geo.rotateZ(Math.PI / 2);
    geo.computeVertexNormals();
    return geo;
  });
}

function getUnitRimBarrelGeo() {
  return cachedGeo('unit_rim_barrel', () => {
    const pts = [
      new THREE.Vector2(0.60, -0.44),
      new THREE.Vector2(0.62, -0.44),
      new THREE.Vector2(0.55, -0.15),
      new THREE.Vector2(0.55,  0.34),
      new THREE.Vector2(0.63,  0.43),
      new THREE.Vector2(0.60,  0.44),
      new THREE.Vector2(0.51,  0.32),
      new THREE.Vector2(0.51, -0.42)
    ];
    const geo = new THREE.LatheGeometry(pts, 24);
    geo.rotateZ(Math.PI / 2);
    geo.computeVertexNormals();
    return geo;
  });
}

function getUnitWheelWellGeo() {
  return cachedGeo('unit_wheel_well', () => {
    const g = new THREE.CylinderGeometry(1, 1, 1, 20, 1, true, 0, Math.PI);
    g.rotateZ(Math.PI / 2);
    g.rotateX(Math.PI / 2);
    g.computeVertexNormals();
    return g;
  });
}

function createWheelAssembly({
  radius = 0.38,
  width = 0.28,
  side = -1,
  isFront = true,
  isHeavy = false,
  tireMat,
  rimMat,
  rotorMat,
  caliperMat,
  darkMat,
  studioName = 'Wheel'
}) {
  const steerPivot = new THREE.Group();
  steerPivot.userData.studioName = studioName;

  const spinGroup = new THREE.Group();
  steerPivot.add(spinGroup);

  const sideSign = side < 0 ? -1 : 1;
  const unitBox = getUnitBoxGeo();
  const cyl16 = getUnitCylGeo(16);
  const cyl22 = getUnitCylGeo(22);

  const tire = new THREE.Mesh(getUnitTireGeo(), tireMat);
  tire.scale.set(width, radius, radius);
  tire.castShadow = true;
  tire.receiveShadow = true;
  spinGroup.add(tire);

  const treadBandGeo = cachedGeo('unit_tread_band', () => {
    const g = new THREE.CylinderGeometry(1.003, 1.003, 0.56, 28, 1, true);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const treadBand = new THREE.Mesh(treadBandGeo, darkMat);
  treadBand.scale.set(width, radius, radius);
  spinGroup.add(treadBand);

  const barrel = new THREE.Mesh(getUnitRimBarrelGeo(), rimMat);
  barrel.scale.set(width, radius, radius);
  if (sideSign > 0) barrel.rotation.y = Math.PI;
  spinGroup.add(barrel);

  const hubR = radius * (isHeavy ? 0.30 : 0.20);
  const hubDepth = width * 0.42;
  const hub = new THREE.Mesh(cyl16, rimMat);
  hub.scale.set(hubR, hubDepth, hubR);
  hub.rotation.z = Math.PI / 2;
  hub.position.x = sideSign * width * (isHeavy ? 0.14 : 0.18);
  spinGroup.add(hub);

  const cap = new THREE.Mesh(cyl16, darkMat);
  cap.scale.set(hubR * 0.50, hubDepth + 0.02, hubR * 0.50);
  cap.rotation.z = Math.PI / 2;
  cap.position.x = hub.position.x + sideSign * 0.01;
  spinGroup.add(cap);

  const lugCount = isHeavy ? 8 : 5;
  const lugGeo = cachedGeo('unit_lug_bolt', () => {
    const g = new THREE.CylinderGeometry(1, 1, 1, 6);
    g.rotateZ(Math.PI / 2);
    return g;
  });
  const lugRingR = hubR * 0.74;
  const lugX = hub.position.x + sideSign * (hubDepth * 0.5 + 0.006);
  for (let i = 0; i < lugCount; i++) {
    const a = (i / lugCount) * Math.PI * 2;
    const lug = new THREE.Mesh(lugGeo, darkMat);
    lug.scale.set(width * 0.06, radius * 0.026, radius * 0.026);
    lug.position.set(lugX, Math.cos(a) * lugRingR, Math.sin(a) * lugRingR);
    spinGroup.add(lug);
  }

  const spokeCount = isHeavy ? 8 : 5;
  const spokeOuterR = radius * 0.56;
  const spokeInnerR = hubR * 0.85;
  const spokeLen = spokeOuterR - spokeInnerR;
  const spokeX = sideSign * width * (isHeavy ? 0.22 : 0.26);

  for (let i = 0; i < spokeCount; i++) {
    const baseAngle = (i / spokeCount) * Math.PI * 2;
    if (isHeavy) {
      const spoke = new THREE.Mesh(unitBox, rimMat);
      spoke.scale.set(width * 0.12, spokeLen, radius * 0.075);
      const midR = (spokeInnerR + spokeOuterR) * 0.5;
      spoke.position.set(spokeX, Math.cos(baseAngle) * midR, Math.sin(baseAngle) * midR);
      spoke.rotation.x = baseAngle;
      spinGroup.add(spoke);
    } else {
      for (const splay of [-0.14, 0.14]) {
        const a = baseAngle + splay;
        const spoke = new THREE.Mesh(unitBox, rimMat);
        spoke.scale.set(width * 0.10, spokeLen * 1.04, radius * 0.048);
        const midR = (spokeInnerR + spokeOuterR) * 0.5;
        spoke.position.set(spokeX, Math.cos(a) * midR, Math.sin(a) * midR);
        spoke.rotation.x = a + splay * 0.65;
        spinGroup.add(spoke);
      }
    }
  }

  const rotorR = radius * 0.47;
  const rotor = new THREE.Mesh(cyl22, rotorMat);
  rotor.scale.set(rotorR, width * 0.08, rotorR);
  rotor.rotation.z = Math.PI / 2;
  rotor.position.x = sideSign * width * 0.04;
  spinGroup.add(rotor);

  if (!isHeavy && caliperMat) {
    const calH = radius * 0.34;
    const calD = radius * 0.22;
    const caliper = new THREE.Mesh(unitBox, caliperMat);
    caliper.scale.set(width * 0.26, calH, calD);
    const zSign = isFront ? -1 : 1;
    caliper.position.set(sideSign * width * 0.08, radius * 0.14, zSign * rotorR * 0.78);
    caliper.rotation.x = zSign * 0.32;
    steerPivot.add(caliper);
  }

  return { steerPivot, spinGroup };
}

function createSeatAssembly({
  width = 0.50,
  depth = 0.52,
  backHeight = 0.48,
  bolster = 0.06,
  recline = 0.18,
  withHeadrest = true,
  pedestalHeight = 0,
  upholsteryMat,
  shellMat,
  accentMat = null,
  studioName = 'Seat'
}) {
  const seat = new THREE.Group();
  seat.userData.studioName = studioName;

  if (pedestalHeight > 0) {
    const ped = new THREE.Mesh(
      new THREE.BoxGeometry(width * 0.32, pedestalHeight, depth * 0.36),
      shellMat
    );
    ped.position.set(0, pedestalHeight * 0.5, 0);
    seat.add(ped);
  }

  const baseY = pedestalHeight;

  const panShape = new THREE.Shape();
  const halfD = depth * 0.5;
  const panH = 0.10;
  panShape.moveTo(-halfD, 0);
  panShape.lineTo(halfD - 0.04, 0.015);
  panShape.quadraticCurveTo(halfD + 0.02, panH * 0.6, halfD - 0.03, panH + 0.02);
  panShape.lineTo(-halfD + 0.04, panH - 0.01);
  panShape.quadraticCurveTo(-halfD - 0.01, panH * 0.5, -halfD, 0);

  const centerW = Math.max(0.18, width - bolster * 2);
  const centerCushion = new THREE.Mesh(
    extrudeSideProfile(panShape, centerW, { bevelThickness: 0.018, bevelSize: 0.015, bevelSegments: 2 }),
    upholsteryMat
  );
  centerCushion.position.set(0, baseY, 0);
  seat.add(centerCushion);

  if (bolster > 0.01) {
    const sidePan = new THREE.Mesh(
      extrudeSideProfile(panShape, bolster, { bevelThickness: 0.015, bevelSize: 0.014, bevelSegments: 2 }),
      accentMat || upholsteryMat
    );
    sidePan.scale.set(1, 1.32, 0.94);
    for (const side of [-1, 1]) {
      const b = sidePan.clone();
      b.position.set(side * (centerW * 0.5 + bolster * 0.45), baseY + 0.01, -0.01);
      seat.add(b);
    }
  }

  const backPivot = new THREE.Group();
  backPivot.position.set(0, baseY + panH * 0.7, -halfD + 0.06);
  backPivot.rotation.x = -recline;
  seat.add(backPivot);

  const backCore = new THREE.Mesh(
    new THREE.BoxGeometry(centerW, backHeight, 0.09),
    upholsteryMat
  );
  backCore.position.set(0, backHeight * 0.5, 0.01);
  backPivot.add(backCore);

  const backShell = new THREE.Mesh(
    new THREE.BoxGeometry(width * 0.96, backHeight * 0.98, 0.04),
    shellMat
  );
  backShell.position.set(0, backHeight * 0.5, -0.04);
  backPivot.add(backShell);

  if (bolster > 0.01) {
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(
        new THREE.BoxGeometry(bolster * 1.1, backHeight * 0.88, 0.13),
        accentMat || upholsteryMat
      );
      wing.position.set(side * (centerW * 0.5 + bolster * 0.42), backHeight * 0.48, 0.03);
      wing.rotation.y = -side * 0.22;
      backPivot.add(wing);
    }
  }

  if (withHeadrest) {
    const hrH = Math.min(0.20, backHeight * 0.38);
    const hrW = Math.min(0.26, width * 0.52);
    const hr = new THREE.Mesh(
      new THREE.BoxGeometry(hrW, hrH, 0.085),
      accentMat || upholsteryMat
    );
    hr.position.set(0, backHeight + hrH * 0.55, 0.015);
    backPivot.add(hr);
  }

  return seat;
}

function createSideMirror({
  side = -1,
  bodyMat,
  trimMat,
  mirrorGlassMat,
  isBus = false,
  isTruck = false
}) {
  const g = new THREE.Group();
  const s = side < 0 ? -1 : 1;

  if (isTruck) {
    const topArm = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.34, 8), trimMat);
    topArm.rotation.z = Math.PI / 2;
    topArm.position.set(s * 0.16, 0.24, 0);

    const botArm = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.34, 8), trimMat);
    botArm.rotation.z = Math.PI / 2;
    botArm.position.set(s * 0.16, -0.24, 0);

    const braceArm = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.36, 8), trimMat);
    braceArm.rotation.set(0.32, 0, Math.PI / 2);
    braceArm.position.set(s * 0.16, 0.18, 0.06);

    const verticalRail = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.56, 8), trimMat);
    verticalRail.position.set(s * 0.31, 0, 0);

    const mainHousing = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.44, 0.20), trimMat);
    mainHousing.position.set(s * 0.28, 0.04, 0);

    const mainGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.40), mirrorGlassMat);
    mainGlass.position.set(s * 0.28, 0.04, -0.103);
    mainGlass.rotation.y = Math.PI;

    const spotHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.04, 14), trimMat);
    spotHousing.rotation.x = Math.PI / 2;
    spotHousing.position.set(s * 0.28, -0.24, 0);

    const spotGlass = new THREE.Mesh(new THREE.CircleGeometry(0.066, 14), mirrorGlassMat);
    spotGlass.position.set(s * 0.28, -0.24, -0.022);
    spotGlass.rotation.y = Math.PI;

    g.add(topArm, botArm, braceArm, verticalRail, mainHousing, mainGlass, spotHousing, spotGlass);
  } else if (isBus) {
    const upperArm = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.34, 8), trimMat);
    upperArm.rotation.z = Math.PI / 2;
    upperArm.position.set(s * 0.16, 0.12, 0);

    const lowerArm = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.30, 8), trimMat);
    lowerArm.rotation.z = s * 1.15;
    lowerArm.position.set(s * 0.14, -0.04, 0);

    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.38, 0.17), trimMat);
    housing.position.set(s * 0.32, 0.0, 0);

    const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.34), mirrorGlassMat);
    glass.position.set(s * 0.32, 0.0, -0.088);
    glass.rotation.y = Math.PI;

    g.add(upperArm, lowerArm, housing, glass);
  } else {
    const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.03, 0.06), trimMat);
    stalk.position.set(s * 0.06, 0.01, 0);
    stalk.rotation.z = s * 0.22;

    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.068, 12, 10), bodyMat);
    cap.scale.set(1.25, 0.72, 1.45);
    cap.position.set(s * 0.14, 0.035, -0.01);

    const glass = new THREE.Mesh(new THREE.CircleGeometry(0.048, 12), mirrorGlassMat);
    glass.scale.set(1.3, 0.75, 1);
    glass.position.set(s * 0.14, 0.035, -0.105);
    glass.rotation.y = Math.PI;

    g.add(stalk, cap, glass);
  }
  return g;
}

function createSteeringAssembly({
  radius = 0.24,
  rimMat,
  spokeMat,
  accentMat = null,
  studioName = 'Steering assembly'
}) {
  const pivot = new THREE.Group();
  pivot.userData.studioName = studioName;

  const wheel = new THREE.Mesh(new THREE.TorusGeometry(radius, radius * 0.13, 10, 24), rimMat);
  wheel.userData.studioName = 'Steering wheel';
  pivot.add(wheel);

  if (accentMat) {
    const topBand = new THREE.Mesh(
      new THREE.TorusGeometry(radius, radius * 0.138, 8, 8, 0.32),
      accentMat
    );
    topBand.rotation.z = Math.PI * 0.5 - 0.16;
    pivot.add(topBand);
  }

  const hub = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.28, radius * 0.32, radius * 0.26, 14),
    rimMat
  );
  hub.rotation.x = Math.PI / 2;
  pivot.add(hub);

  const badge = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.12, radius * 0.12, radius * 0.28, 12),
    spokeMat
  );
  badge.rotation.x = Math.PI / 2;
  pivot.add(badge);

  for (const angle of [0, Math.PI, -Math.PI * 0.5]) {
    const spoke = new THREE.Mesh(
      new THREE.BoxGeometry(radius * 0.14, radius * 0.72, radius * 0.08),
      spokeMat
    );
    spoke.position.set(Math.sin(angle) * radius * 0.48, -Math.cos(angle) * radius * 0.48, -0.01);
    spoke.rotation.z = angle;
    pivot.add(spoke);
  }

  return pivot;
}

function createExhaustAssembly({
  chromeMat,
  darkMat,
  radius = 0.072,
  length = 0.24,
  flameScale = 1.0,
  vertical = false
}) {
  const tipGroup = new THREE.Group();
  const outer = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius * 1.04, length, 14, 1, true),
    chromeMat
  );
  if (!vertical) outer.rotation.x = Math.PI / 2;

  const lip = new THREE.Mesh(
    new THREE.TorusGeometry(radius * 0.96, radius * 0.08, 8, 14),
    chromeMat
  );
  if (vertical) {
    lip.rotation.x = Math.PI / 2;
    lip.position.y = length * 0.5;
  } else {
    lip.position.z = -length * 0.5;
  }

  const bore = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.88, radius * 0.88, length * 0.92, 12),
    darkMat
  );
  if (vertical) {
    bore.position.y = -0.01;
  } else {
    bore.rotation.x = Math.PI / 2;
    bore.position.z = 0.01;
  }
  tipGroup.add(outer, lip, bore);

  const flameMat = new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.92 });
  const flameCoreMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.95 });
  const flame = new THREE.Group();
  const fOuter = new THREE.Mesh(new THREE.ConeGeometry(radius * 1.9, 0.92 * flameScale, 10), flameMat);
  const fInner = new THREE.Mesh(new THREE.ConeGeometry(radius * 0.95, 0.50 * flameScale, 10), flameCoreMat);
  if (vertical) {
    fOuter.position.y = 0.44 * flameScale;
    fInner.position.y = 0.25 * flameScale;
  } else {
    fOuter.rotation.x = -Math.PI / 2;
    fOuter.position.z = -0.44 * flameScale;
    fInner.rotation.x = -Math.PI / 2;
    fInner.position.z = -0.25 * flameScale;
  }
  flame.add(fOuter, fInner);
  flame.visible = false;

  return { tipGroup, flame };
}

export function buildSportsCarMesh({
  name = 'SPORTS CAR',
  bodyHex = 0xdc2626,
  accentHex = 0xf8fafc,
  x = 0,
  y = 0.12,
  z = 0,
  yaw = 0,
  scale = DEFAULT_SCALE,
  isCoupe = true,
  isSupercar = false
} = {}) {
  const root = new THREE.Group();
  root.userData.studioName = name;
  const carScale = Number.isFinite(scale) && scale > 0.2 ? scale : DEFAULT_SCALE;
  root.scale.setScalar(carScale);
  root.position.set(x, Number.isFinite(y) ? y : 0.12, z);
  root.rotation.order = 'YXZ';
  root.rotation.y = yaw;

  const chassis = new THREE.Group();
  chassis.userData.studioName = 'Chassis';
  root.add(chassis);

  const bodyMat = makeMat(bodyHex, {
    isCarMetal: true,
    texType: 'metallicflake',
    repeatX: 6,
    repeatY: 6,
    metalness: isSupercar ? 0.80 : 0.72,
    roughness: 0.86,
    clearcoat: isSupercar ? 0.96 : 0.86,
    clearcoatRoughness: 0.94,
    envMapIntensity: 1.5,
    flatShading: false
  });
  bodyMat.roughnessMap = carBaseRough.tex;
  bodyMat.clearcoatRoughnessMap = carClearcoatRough.tex;
  bodyMat.bumpMap = carScratchBumpTex;
  bodyMat.bumpScale = 0.01;
  bodyMat.needsUpdate = true;

  const accentMat = makeMat(accentHex, {
    isCarMetal: true,
    metalness: 0.74,
    roughness: 0.86,
    clearcoat: 0.85,
    clearcoatRoughness: 0.94,
    envMapIntensity: 1.45,
    flatShading: false
  });
  accentMat.roughnessMap = carBaseRough.tex;
  accentMat.clearcoatRoughnessMap = carClearcoatRough.tex;
  accentMat.bumpMap = carScratchBumpTex;
  accentMat.bumpScale = 0.009;
  accentMat.needsUpdate = true;

  const chromeMat = makeMat(0xf8fafc, {
    texType: 'brushedsteel',
    metalness: 0.92,
    roughness: 0.42,
    envMapIntensity: 1.7,
    flatShading: false
  });
  chromeMat.roughnessMap = carBaseRough.tex;
  chromeMat.bumpMap = carScratchBumpTex;
  chromeMat.bumpScale = 0.006;
  chromeMat.needsUpdate = true;

  const carbonMat = makeMat(0x0f172a, {
    roughness: 0.42,
    metalness: 0.38,
    clearcoat: 0.30,
    flatShading: false
  });
  const darkTrimMat = makeMat(0x111827, { roughness: 0.78, metalness: 0.22, flatShading: false });
  const wheelWellMat = makeMat(0x090d16, { roughness: 0.92, metalness: 0.05, side: THREE.DoubleSide, flatShading: false });
  const leatherMat = makeMat(0x1e293b, { roughness: 0.68, metalness: 0.08, flatShading: false });
  const rotorMat = makeMat(0x94a3b8, { metalness: 0.88, roughness: 0.35, flatShading: false });
  const tireMat = makeMat(0x111827, { roughness: 0.85, flatShading: false });
  const caliperMat = makeMat(isSupercar ? 0xef4444 : accentHex, { metalness: 0.55, roughness: 0.32 });

  const glassMat = makeMat(0x38bdf8, {
    metalness: 0.25,
    roughness: 0.14,
    clearcoat: 0.60,
    envMapIntensity: 0.95,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    side: THREE.DoubleSide,
    flatShading: false
  });

  const mirrorGlassMat = makeMat(0xe2e8f0, {
    metalness: 0.96,
    roughness: 0.08,
    envMapIntensity: 1.8,
    flatShading: false
  });

  const lowerH = isSupercar ? 0.42 : 0.54;
  const lowerY = isSupercar ? 0.54 : 0.62;
  const beltY = lowerY + lowerH * 0.5;
  const doorLen = isSupercar ? 1.34 : (isCoupe ? 1.44 : 1.32);
  const doorFrontZ = isSupercar ? 0.62 : (isCoupe ? 0.54 : 0.72);
  const doorRearZ = doorFrontZ - doorLen;
  const doorCenterZ = (doorFrontZ + doorRearZ) * 0.5;

  const archR = 0.455;
  const frontFenderShape = new THREE.Shape();
  frontFenderShape.moveTo(doorFrontZ, 0.28);
  frontFenderShape.lineTo(1.38 - archR, 0.28);
  frontFenderShape.lineTo(1.38 - archR, 0.38);
  frontFenderShape.absarc(1.38, 0.38, archR, Math.PI, 0, true);
  frontFenderShape.lineTo(2.14, 0.32);
  frontFenderShape.quadraticCurveTo(2.26, 0.42, 2.18, isSupercar ? 0.56 : 0.66);
  frontFenderShape.quadraticCurveTo(1.65, beltY - 0.04, doorFrontZ, beltY);
  frontFenderShape.lineTo(doorFrontZ, 0.28);

  const frontFenderGeo = extrudeSideProfile(frontFenderShape, 0.26, {
    bevelThickness: 0.03,
    bevelSize: 0.025,
    bevelSegments: 3
  });
  for (const side of [-1, 1]) {
    const fender = new THREE.Mesh(frontFenderGeo, bodyMat);
    fender.userData.studioName = side < 0 ? 'Front Left Fender' : 'Front Right Fender';
    fender.position.set(side * 0.89, 0, 0);
    fender.castShadow = true;
    fender.receiveShadow = true;
    chassis.add(fender);
  }

  const rearFenderShape = new THREE.Shape();
  rearFenderShape.moveTo(-2.16, 0.36);
  rearFenderShape.lineTo(-1.38 - archR, 0.30);
  rearFenderShape.lineTo(-1.38 - archR, 0.38);
  rearFenderShape.absarc(-1.38, 0.38, archR, Math.PI, 0, true);
  rearFenderShape.lineTo(doorRearZ, 0.28);
  rearFenderShape.lineTo(doorRearZ, beltY);
  rearFenderShape.quadraticCurveTo(-1.35, beltY + (isSupercar ? 0.07 : 0.04), -2.14, beltY - 0.02);
  rearFenderShape.quadraticCurveTo(-2.24, 0.54, -2.16, 0.36);

  const rearFenderGeo = extrudeSideProfile(rearFenderShape, 0.27, {
    bevelThickness: 0.03,
    bevelSize: 0.025,
    bevelSegments: 3
  });
  for (const side of [-1, 1]) {
    const qPanel = new THREE.Mesh(rearFenderGeo, bodyMat);
    qPanel.userData.studioName = side < 0 ? 'Rear Left Quarter' : 'Rear Right Quarter';
    qPanel.position.set(side * 0.89, 0, 0);
    qPanel.castShadow = true;
    qPanel.receiveShadow = true;
    chassis.add(qPanel);
  }

  const archLipGeo = cachedGeo('car_arch_lip', () => {
    const g = new THREE.TorusGeometry(archR + 0.008, 0.026, 8, 22, Math.PI);
    g.rotateY(Math.PI / 2);
    return g;
  });
  const wheelWellGeo = getUnitWheelWellGeo();

  for (const side of [-1, 1]) {
    for (const wz of [1.38, -1.38]) {
      const lip = new THREE.Mesh(archLipGeo, isSupercar ? carbonMat : bodyMat);
      lip.position.set(side * 1.015, 0.38, wz);
      chassis.add(lip);

      const tub = new THREE.Mesh(wheelWellGeo, wheelWellMat);
      tub.scale.set(0.36, archR - 0.01, archR - 0.01);
      tub.position.set(side * 0.85, 0.38, wz);
      chassis.add(tub);
    }

    const fenderVent = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.22), darkTrimMat);
    fenderVent.position.set(side * 1.015, 0.52, doorFrontZ + 0.16);
    const ventBlade = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.022, 0.24), accentMat);
    ventBlade.position.set(side * 1.018, 0.52, doorFrontZ + 0.16);
    ventBlade.rotation.x = -0.15;
    chassis.add(fenderVent, ventBlade);

    const scoop = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, isSupercar ? 0.24 : 0.16, isSupercar ? 0.42 : 0.28),
      carbonMat
    );
    scoop.position.set(side * 1.01, lowerY + 0.03, doorRearZ - 0.24);
    scoop.rotation.y = side * 0.12;
    chassis.add(scoop);

    const rockerH = Math.max(0.06, (lowerY - lowerH * 0.5) - 0.27);
    const rocker = new THREE.Mesh(new THREE.BoxGeometry(0.16, rockerH, doorLen + 0.10), bodyMat);
    rocker.position.set(side * 0.94, 0.27 + rockerH * 0.5, doorCenterZ);
    rocker.castShadow = true;

    const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.055, 2.08), carbonMat);
    skirt.position.set(side * 1.03, 0.27, -0.02);

    const winglet = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.15, 0.22), carbonMat);
    winglet.position.set(side * 1.06, 0.33, -0.92);

    const jambFront = new THREE.Mesh(new THREE.BoxGeometry(0.12, lowerH * 0.92, 0.08), darkTrimMat);
    jambFront.position.set(side * 0.88, lowerY, doorFrontZ - 0.02);
    const jambRear = new THREE.Mesh(new THREE.BoxGeometry(0.12, lowerH * 0.92, 0.08), darkTrimMat);
    jambRear.position.set(side * 0.88, lowerY, doorRearZ + 0.02);

    chassis.add(rocker, skirt, winglet, jambFront, jambRear);
  }

  const floorPan = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.12, 3.30), carbonMat);
  floorPan.position.set(0, 0.33, -0.05);
  floorPan.receiveShadow = true;

  const frontBulkhead = new THREE.Mesh(new THREE.BoxGeometry(1.62, lowerH * 0.92, 1.35), bodyMat);
  frontBulkhead.userData.studioName = 'Body Front';
  frontBulkhead.position.set(0, lowerY - 0.02, 1.48);
  frontBulkhead.castShadow = true;

  const rearBulkhead = new THREE.Mesh(new THREE.BoxGeometry(1.64, lowerH * 0.94, 1.15), bodyMat);
  rearBulkhead.userData.studioName = 'Body Rear';
  rearBulkhead.position.set(0, lowerY - 0.01, -1.58);
  rearBulkhead.castShadow = true;

  const hoodLen = 2.18 - (doorFrontZ + 0.12);
  const hoodCenterZ = doorFrontZ + 0.12 + hoodLen * 0.5;
  const hoodShape = new THREE.Shape();
  hoodShape.moveTo(-0.84, -hoodLen * 0.5);
  hoodShape.lineTo(0.84, -hoodLen * 0.5);
  hoodShape.lineTo(0.72, hoodLen * 0.5);
  hoodShape.quadraticCurveTo(0, hoodLen * 0.5 + 0.08, -0.72, hoodLen * 0.5);
  hoodShape.closePath();

  const hood = new THREE.Mesh(
    extrudePlanform(hoodShape, 0.09, { bevelThickness: 0.025, bevelSize: 0.025, bevelSegments: 3 }),
    bodyMat
  );
  hood.userData.studioName = 'Hood';
  hood.position.set(0, beltY - 0.04, hoodCenterZ);
  hood.rotation.x = isSupercar ? 0.12 : 0.08;
  hood.castShadow = true;
  hood.receiveShadow = true;

  const stripeFront = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.018, hoodLen - 0.10), accentMat);
  stripeFront.position.set(0, beltY + 0.012, hoodCenterZ);
  stripeFront.rotation.x = isSupercar ? 0.12 : 0.08;

  const noseEmblem = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.016, 12), chromeMat);
  noseEmblem.position.set(0, beltY - 0.06, 2.14);
  noseEmblem.rotation.x = 0.25;

  const hoodVent = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.03, 0.34), carbonMat);
  hoodVent.position.set(0, beltY - 0.02, hoodCenterZ + 0.18);
  hoodVent.rotation.x = isSupercar ? 0.12 : 0.08;

  chassis.add(floorPan, frontBulkhead, rearBulkhead, hood, stripeFront, noseEmblem, hoodVent);

  const noseShape = new THREE.Shape();
  noseShape.moveTo(-0.98, -0.18);
  noseShape.lineTo(0.98, -0.18);
  noseShape.quadraticCurveTo(0.96, 0.16, 0.62, 0.26);
  noseShape.quadraticCurveTo(0, 0.34, -0.62, 0.26);
  noseShape.quadraticCurveTo(-0.96, 0.16, -0.98, -0.18);

  const frontBumper = new THREE.Mesh(
    extrudePlanform(noseShape, isSupercar ? 0.32 : 0.38, { bevelThickness: 0.035, bevelSize: 0.03, bevelSegments: 3 }),
    bodyMat
  );
  frontBumper.position.set(0, 0.48, 2.04);
  frontBumper.castShadow = true;

  const splitter = new THREE.Mesh(
    extrudePlanform(noseShape, 0.055, { bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 2 }),
    carbonMat
  );
  splitter.scale.set(1.04, 1, 1.08);
  splitter.position.set(0, 0.30, 2.06);

  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.18, 0.08), darkTrimMat);
  grille.position.set(0, 0.43, 2.34);
  const grilleSurround = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.22, 0.05), carbonMat);
  grilleSurround.position.set(0, 0.43, 2.32);

  const hlDrlMat = makeMat(0xfef9c3, { emissive: 0xfef08a, emissiveIntensity: 1.15 });
  const hlLensMat = makeMat(0xe0f2fe, { emissive: 0xbae6fd, emissiveIntensity: 1.4 });
  let headlightL, headlightR;
  for (const side of [-1, 1]) {
    const hlGroup = new THREE.Group();
    hlGroup.position.set(side * 0.68, isSupercar ? 0.58 : 0.65, 2.18);
    hlGroup.rotation.y = side * 0.32;
    hlGroup.rotation.x = 0.16;

    const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.14), darkTrimMat);
    const drl = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.028, 0.15), hlDrlMat);
    drl.position.set(0, -0.035, 0.005);

    const proj1 = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.04, 12), hlLensMat);
    proj1.rotation.x = Math.PI / 2;
    proj1.position.set(-side * 0.07, 0.01, 0.065);
    const proj2 = proj1.clone();
    proj2.position.x = side * 0.07;

    hlGroup.add(bezel, drl, proj1, proj2);
    chassis.add(hlGroup);
    if (side === -1) headlightL = hlGroup;
    else headlightR = hlGroup;

    const cornerDuct = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.15, 0.10), darkTrimMat);
    cornerDuct.position.set(side * 0.76, 0.42, 2.22);
    cornerDuct.rotation.y = side * 0.34;
    chassis.add(cornerDuct);
  }

  chassis.add(frontBumper, splitter, grilleSurround, grille);

  const tailShape = new THREE.Shape();
  tailShape.moveTo(-0.98, 0.18);
  tailShape.lineTo(0.98, 0.18);
  tailShape.quadraticCurveTo(0.94, -0.14, 0.68, -0.22);
  tailShape.quadraticCurveTo(0, -0.26, -0.68, -0.22);
  tailShape.quadraticCurveTo(-0.94, -0.14, -0.98, 0.18);

  const rearBumper = new THREE.Mesh(
    extrudePlanform(tailShape, isSupercar ? 0.34 : 0.40, { bevelThickness: 0.03, bevelSize: 0.025, bevelSegments: 3 }),
    bodyMat
  );
  rearBumper.position.set(0, 0.52, -2.06);
  rearBumper.castShadow = true;

  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.18, 0.16), carbonMat);
  diffuser.position.set(0, 0.34, -2.27);
  chassis.add(rearBumper, diffuser);

  for (const fx of [-0.52, -0.18, 0.18, 0.52]) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.17, 0.22), carbonMat);
    fin.position.set(fx, 0.33, -2.28);
    chassis.add(fin);
  }

  const tlMat = makeMat(0xef4444, { emissive: 0xdc2626, emissiveIntensity: 0.95 });
  const tlCenterBar = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.045, 0.06), tlMat);
  tlCenterBar.position.set(0, isSupercar ? 0.68 : 0.72, -2.29);
  chassis.add(tlCenterBar);

  const plateRecess = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.04), darkTrimMat);
  plateRecess.position.set(0, 0.52, -2.31);
  const plateFace = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.11, 0.045), chromeMat);
  plateFace.position.set(0, 0.52, -2.312);
  chassis.add(plateRecess, plateFace);

  for (const side of [-1, 1]) {
    const tlPod = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.11, 0.08), tlMat);
    tlPod.position.set(side * 0.62, isSupercar ? 0.68 : 0.72, -2.27);
    tlPod.rotation.y = -side * 0.16;
    chassis.add(tlPod);
  }

  const exL = createExhaustAssembly({ chromeMat, darkMat: darkTrimMat, radius: 0.068, length: 0.24, flameScale: isSupercar ? 1.15 : 0.95 });
  exL.tipGroup.position.set(-0.46, 0.34, -2.31);
  exL.flame.position.set(-0.46, 0.34, -2.41);

  const exR = createExhaustAssembly({ chromeMat, darkMat: darkTrimMat, radius: 0.068, length: 0.24, flameScale: isSupercar ? 1.15 : 0.95 });
  exR.tipGroup.position.set(0.46, 0.34, -2.31);
  exR.flame.position.set(0.46, 0.34, -2.41);

  chassis.add(exL.tipGroup, exR.tipGroup, exL.flame, exR.flame);

  const stripeRear = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.018, 0.62), accentMat);
  stripeRear.position.set(0, beltY + 0.01, -1.86);
  chassis.add(stripeRear);

  if (isSupercar) {
    const engineBay = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.12, 0.78), darkTrimMat);
    engineBay.position.set(0, beltY - 0.05, -1.52);
    const intakePlenum = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.09, 0.56), carbonMat);
    intakePlenum.position.set(0, beltY + 0.01, -1.52);
    const engineCoverGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.80), glassMat);
    engineCoverGlass.rotation.x = -Math.PI / 2 + 0.14;
    engineCoverGlass.position.set(0, beltY + 0.06, -1.52);
    chassis.add(engineBay, intakePlenum, engineCoverGlass);
    for (const side of [-1, 1]) {
      const valveCover = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.06, 0.54), caliperMat);
      valveCover.position.set(side * 0.28, beltY, -1.52);
      chassis.add(valveCover);
    }
  } else if (!isCoupe) {
    const lipSpoiler = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.045, 0.14), carbonMat);
    lipSpoiler.position.set(0, beltY + 0.02, -2.14);
    lipSpoiler.rotation.x = 0.16;
    chassis.add(lipSpoiler);
  }

  if (isCoupe || isSupercar) {
    const wingY = isSupercar ? 1.03 : 1.04;
    const wingSpan = isSupercar ? 2.04 : 1.84;
    const wingGroup = new THREE.Group();
    wingGroup.userData.studioName = 'Rear Wing';
    wingGroup.position.set(0, wingY, -2.06);

    const airfoil = new THREE.Mesh(new THREE.BoxGeometry(wingSpan, 0.055, 0.30), carbonMat);
    airfoil.rotation.x = 0.09;
    airfoil.castShadow = true;
    wingGroup.add(airfoil);

    for (const side of [-1, 1]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.25, 0.20), carbonMat);
      pylon.position.set(side * 0.56, -0.12, 0.02);
      pylon.rotation.x = -0.18;

      const endplate = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.22, 0.36), bodyMat);
      endplate.position.set(side * (wingSpan * 0.5), 0.01, 0);
      wingGroup.add(pylon, endplate);
    }
    chassis.add(wingGroup);
  }

  const cabinH = isSupercar ? 0.56 : 0.78;
  const roofY = beltY + cabinH - 0.02;

  const baseFrontZ = isSupercar ? 0.94 : (isCoupe ? 0.84 : 0.96);
  const baseRearZ  = isSupercar ? -1.16 : (isCoupe ? -1.36 : -1.56);
  const roofFrontZ = isSupercar ? 0.16 : (isCoupe ? 0.14 : 0.34);
  const roofRearZ  = isSupercar ? -0.78 : (isCoupe ? -0.94 : -1.24);

  const beltHalfW = 0.86;
  const roofHalfW = isSupercar ? 0.66 : 0.70;

  const cabin = new THREE.Group();
  cabin.userData.studioName = 'Cabin';
  chassis.add(cabin);

  const roofLen = roofFrontZ - roofRearZ;
  const roofCenterZ = (roofFrontZ + roofRearZ) * 0.5;
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-roofHalfW, -roofLen * 0.5);
  roofShape.lineTo(roofHalfW, -roofLen * 0.5);
  roofShape.lineTo(roofHalfW * 0.92, roofLen * 0.5);
  roofShape.lineTo(-roofHalfW * 0.92, roofLen * 0.5);
  roofShape.closePath();

  const roofMesh = new THREE.Mesh(
    extrudePlanform(roofShape, 0.075, { bevelThickness: 0.022, bevelSize: 0.022, bevelSegments: 3 }),
    bodyMat
  );
  roofMesh.userData.studioName = 'Cabin roof';
  roofMesh.position.set(0, roofY - 0.02, roofCenterZ);
  roofMesh.castShadow = true;
  cabin.add(roofMesh);

  const sharkFin = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.075, 0.16), carbonMat);
  sharkFin.position.set(0, roofY + 0.035, roofRearZ + 0.16);
  sharkFin.rotation.x = -0.22;

  const thirdBrake = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.022, 0.04), tlMat);
  thirdBrake.position.set(0, roofY - 0.035, roofRearZ + 0.02);
  cabin.add(sharkFin, thirdBrake);

  const unitPillarGeo = cachedGeo('unit_pillar_cyl', () => new THREE.CylinderGeometry(0.042, 0.048, 1, 10));
  const unitTrimGeo = cachedGeo('unit_trim_cyl', () => new THREE.CylinderGeometry(0.020, 0.020, 1, 8));

  for (const side of [-1, 1]) {
    const pBaseF = new THREE.Vector3(side * beltHalfW, beltY - 0.02, baseFrontZ);
    const pRoofF = new THREE.Vector3(side * roofHalfW * 0.92, roofY - 0.02, roofFrontZ);
    const aPillar = new THREE.Mesh(unitPillarGeo, bodyMat);
    aPillar.castShadow = true;
    orientBetween(aPillar, pBaseF, pRoofF);
    cabin.add(aPillar);

    const pBaseR = new THREE.Vector3(side * beltHalfW, beltY - 0.02, baseRearZ);
    const pRoofR = new THREE.Vector3(side * roofHalfW, roofY - 0.02, roofRearZ);
    const cPillar = new THREE.Mesh(unitPillarGeo, bodyMat);
    cPillar.castShadow = true;
    orientBetween(cPillar, pBaseR, pRoofR);
    cabin.add(cPillar);

    const cantrail = new THREE.Mesh(unitPillarGeo, bodyMat);
    orientBetween(cantrail, pRoofR, pRoofF);
    cabin.add(cantrail);

    const sideTrim = new THREE.Mesh(unitTrimGeo, darkTrimMat);
    orientBetween(sideTrim,
      new THREE.Vector3(side * (roofHalfW + 0.015), roofY - 0.045, roofRearZ),
      new THREE.Vector3(side * (roofHalfW * 0.92 + 0.015), roofY - 0.045, roofFrontZ)
    );
    cabin.add(sideTrim);

    if (!isCoupe && !isSupercar) {
      const bPillar = new THREE.Mesh(unitTrimGeo, darkTrimMat);
      bPillar.scale.x = 1.6;
      bPillar.scale.z = 2.4;
      orientBetween(bPillar,
        new THREE.Vector3(side * (beltHalfW + 0.04), beltY, doorRearZ + 0.04),
        new THREE.Vector3(side * (roofHalfW - 0.02), roofY - 0.04, doorRearZ - 0.08)
      );
      cabin.add(bPillar);
    }

    if (doorRearZ - baseRearZ > 0.08) {
      const qBL = new THREE.Vector3(side * (beltHalfW - 0.01), beltY, baseRearZ + 0.05);
      const qBR = new THREE.Vector3(side * (beltHalfW - 0.01), beltY, doorRearZ);
      const qTR = new THREE.Vector3(side * (roofHalfW - 0.01), roofY - 0.03, doorRearZ - 0.14);
      const qTL = new THREE.Vector3(side * (roofHalfW - 0.01), roofY - 0.03, roofRearZ + 0.04);
      const qGlassGeo = side < 0
        ? createQuadGeo(qBL, qBR, qTR, qTL)
        : createQuadGeo(qBR, qBL, qTL, qTR);
      cabin.add(new THREE.Mesh(qGlassGeo, glassMat));
    }
  }

  for (const wx of [-0.28, 0.24]) {
    const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.018, 0.022), darkTrimMat);
    wiper.position.set(wx, beltY + 0.015, baseFrontZ + 0.03);
    wiper.rotation.y = 0.08;
    cabin.add(wiper);
  }

  const windshieldGeo = createQuadGeo(
    new THREE.Vector3(-beltHalfW + 0.04, beltY - 0.01, baseFrontZ),
    new THREE.Vector3( beltHalfW - 0.04, beltY - 0.01, baseFrontZ),
    new THREE.Vector3( roofHalfW * 0.92 - 0.03, roofY - 0.02, roofFrontZ),
    new THREE.Vector3(-roofHalfW * 0.92 + 0.03, roofY - 0.02, roofFrontZ)
  );
  const rearGlassGeo = createQuadGeo(
    new THREE.Vector3( beltHalfW - 0.04, beltY - 0.01, baseRearZ),
    new THREE.Vector3(-beltHalfW + 0.04, beltY - 0.01, baseRearZ),
    new THREE.Vector3(-roofHalfW + 0.03, roofY - 0.02, roofRearZ),
    new THREE.Vector3( roofHalfW - 0.03, roofY - 0.02, roofRearZ)
  );
  cabin.add(new THREE.Mesh(windshieldGeo, glassMat), new THREE.Mesh(rearGlassGeo, glassMat));

  function buildDoorAssembly(side) {
    const doorPivot = new THREE.Group();
    doorPivot.userData.studioName = side < 0 ? 'Left Door' : 'Right Door';
    doorPivot.position.set(side * 0.96, lowerY, doorFrontZ);

    const doorShape = new THREE.Shape();
    doorShape.moveTo(-doorLen, -lowerH * 0.5);
    doorShape.lineTo(0, -lowerH * 0.5);
    doorShape.lineTo(0, lowerH * 0.5);
    doorShape.lineTo(-doorLen, lowerH * 0.5);
    doorShape.closePath();

    const doorPanel = new THREE.Mesh(
      extrudeSideProfile(doorShape, 0.13, { bevelThickness: 0.022, bevelSize: 0.02, bevelSegments: 2 }),
      bodyMat
    );
    doorPanel.castShadow = true;
    doorPanel.receiveShadow = true;

    const lowerCrease = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.045, doorLen - 0.06), carbonMat);
    lowerCrease.position.set(0, -lowerH * 0.34, -doorLen * 0.5);

    const beltTrim = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.04, doorLen), carbonMat);
    beltTrim.position.set(0, lowerH * 0.5 - 0.01, -doorLen * 0.5);

    const innerCard = new THREE.Mesh(new THREE.BoxGeometry(0.05, lowerH * 0.86, doorLen - 0.08), leatherMat);
    innerCard.position.set(-side * 0.055, 0, -doorLen * 0.5);
    const armrest = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.045, doorLen * 0.55), carbonMat);
    armrest.position.set(-side * 0.075, 0.02, -doorLen * 0.5);

    const glassTopInward = -side * (beltHalfW - roofHalfW) * 0.72;
    const dBL = new THREE.Vector3(0, lowerH * 0.5, -doorLen + 0.04);
    const dBR = new THREE.Vector3(0, lowerH * 0.5, -0.04);
    const dTR = new THREE.Vector3(glassTopInward, lowerH * 0.5 + cabinH * 0.78, -0.28);
    const dTL = new THREE.Vector3(glassTopInward, lowerH * 0.5 + cabinH * 0.78, -doorLen + 0.12);
    const doorGlassGeo = side < 0
      ? createQuadGeo(dBL, dBR, dTR, dTL)
      : createQuadGeo(dBR, dBL, dTL, dTR);
    const doorGlass = new THREE.Mesh(doorGlassGeo, glassMat);

    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.04, 0.17), chromeMat);
    handle.position.set(side * 0.068, lowerH * 0.5 - 0.09, -doorLen + 0.24);

    const mirror = createSideMirror({ side, bodyMat, trimMat: carbonMat, mirrorGlassMat, isBus: false });
    mirror.position.set(side * 0.05, lowerH * 0.5 + 0.03, -0.16);

    doorPivot.add(doorPanel, lowerCrease, beltTrim, innerCard, armrest, doorGlass, handle, mirror);
    return doorPivot;
  }

  const doorLeftPivot = buildDoorAssembly(-1);
  const doorRightPivot = buildDoorAssembly(1);

  const centerConsole = new THREE.Mesh(new THREE.BoxGeometry(0.26, lowerH * 0.68, doorLen + 0.25), leatherMat);
  centerConsole.position.set(0, 0.54, doorCenterZ + 0.05);

  const shifter = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 8), chromeMat);
  shifter.position.set(0, 0.54 + lowerH * 0.38, 0.22);

  const infotainment = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.03), carbonMat);
  infotainment.position.set(0, beltY + 0.14, 0.64);
  infotainment.rotation.x = -0.24;
  const screenGlow = new THREE.Mesh(
    new THREE.PlaneGeometry(0.21, 0.11),
    makeMat(0x38bdf8, { emissive: 0x0284c7, emissiveIntensity: 0.75 })
  );
  screenGlow.position.set(0, beltY + 0.14, 0.623);
  screenGlow.rotation.y = Math.PI;
  screenGlow.rotation.x = 0.24;

  const dashboard = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.17, 0.44), leatherMat);
  dashboard.userData.studioName = 'Dashboard';
  dashboard.position.set(0, beltY + 0.05, 0.76);

  const binnacle = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.11, 0.24), carbonMat);
  binnacle.position.set(-0.38, beltY + 0.14, 0.68);

  const gaugeGlow = new THREE.Mesh(
    new THREE.PlaneGeometry(0.36, 0.065),
    makeMat(0x38bdf8, { emissive: 0x0ea5e9, emissiveIntensity: 0.9 })
  );
  gaugeGlow.position.set(-0.38, beltY + 0.145, 0.558);
  gaugeGlow.rotation.y = Math.PI;

  const brakePedal = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 0.02), chromeMat);
  brakePedal.position.set(-0.42, 0.48, 0.78);
  brakePedal.rotation.x = -0.45;
  const gasPedal = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.12, 0.02), chromeMat);
  gasPedal.position.set(-0.31, 0.47, 0.80);
  gasPedal.rotation.x = -0.45;

  const steeringPivot = createSteeringAssembly({
    radius: 0.23,
    rimMat: carbonMat,
    spokeMat: chromeMat,
    accentMat
  });
  steeringPivot.position.set(-0.38, beltY + 0.10, 0.50);
  steeringPivot.rotation.x = -0.36;

  const seatBackH = isSupercar ? 0.42 : 0.50;
  const seats = [];
  for (const side of [-1, 1]) {
    const bucket = createSeatAssembly({
      width: 0.48,
      depth: 0.50,
      backHeight: seatBackH,
      bolster: isSupercar ? 0.065 : 0.05,
      recline: isSupercar ? 0.28 : 0.18,
      withHeadrest: true,
      upholsteryMat: leatherMat,
      shellMat: carbonMat,
      accentMat,
      studioName: side < 0 ? 'Driver Seat' : 'Passenger Seat'
    });
    bucket.position.set(side * 0.38, 0.40, -0.18);
    seats.push(bucket);
  }

  if (!isCoupe && !isSupercar) {
    for (const side of [-1, 1]) {
      const rearSeat = createSeatAssembly({
        width: 0.56,
        depth: 0.46,
        backHeight: 0.44,
        bolster: 0.03,
        recline: 0.16,
        withHeadrest: true,
        upholsteryMat: leatherMat,
        shellMat: carbonMat,
        accentMat,
        studioName: side < 0 ? 'Rear Left Seat' : 'Rear Right Seat'
      });
      rearSeat.position.set(side * 0.38, 0.40, -0.96);
      seats.push(rearSeat);
    }
  }

  chassis.add(
    doorLeftPivot, doorRightPivot,
    centerConsole, shifter, infotainment, screenGlow,
    dashboard, binnacle, gaugeGlow, brakePedal, gasPedal, steeringPivot,
    ...seats
  );

  const wheelPivots = [];
  const wheelSpinners = [];
  [
    [-0.98, 0.38,  1.38],
    [ 0.98, 0.38,  1.38],
    [-0.98, 0.38, -1.38],
    [ 0.98, 0.38, -1.38]
  ].forEach(([wx, wy, wz], idx) => {
    const isFront = idx < 2;
    const side = idx % 2 === 0 ? -1 : 1;
    const { steerPivot, spinGroup } = createWheelAssembly({
      radius: 0.38,
      width: isFront ? 0.27 : 0.31,
      side,
      isFront,
      isHeavy: false,
      tireMat,
      rimMat: chromeMat,
      rotorMat,
      caliperMat,
      darkMat: darkTrimMat,
      studioName: `${isFront ? 'Front' : 'Rear'} ${side < 0 ? 'left' : 'right'} wheel`
    });
    steerPivot.position.set(wx, wy, wz);
    root.add(steerPivot);
    wheelPivots.push(steerPivot);
    wheelSpinners.push(spinGroup);
  });

  return {
    root,
    chassis,
    doorLeftPivot,
    doorRightPivot,
    wheelPivots,
    wheelSpinners,
    flameL: exL.flame,
    flameR: exR.flame,
    windowMaterial: glassMat,
    steeringPivot,
    name,
    isSupercar,
    isCoupe,
    isBus: false,
    headlightL,
    headlightR,
    carScale,
    wheelRadius: 0.38,
    cameraSeat: new THREE.Vector3(-0.38, isSupercar ? 1.02 : 1.30, 0.12),
    cameraYaw: yaw + Math.PI,
    cameraPitch: 0.25,
    cameraLookIdle: 2,
    lastCameraYaw: yaw
  };
}

export function buildBusMesh({
  name = 'CITY BUS',
  bodyHex = 0xf59e0b,
  accentHex = 0x0f172a,
  x = 0,
  y = 0.12,
  z = 0,
  yaw = 0,
  scale = BUS_DEFAULT_SCALE
} = {}) {
  const root = new THREE.Group();
  root.userData.studioName = name;
  const carScale = Number.isFinite(scale) && scale > 0.2 ? scale : BUS_DEFAULT_SCALE;
  root.scale.setScalar(carScale);
  root.position.set(x, Number.isFinite(y) ? y : 0.12, z);
  root.rotation.order = 'YXZ';
  root.rotation.y = yaw;

  const chassis = new THREE.Group();
  chassis.userData.studioName = 'Chassis';
  root.add(chassis);

  const bodyMat = makeMat(bodyHex, {
    isCarMetal: true,
    texType: 'metallicflake',
    repeatX: 8,
    repeatY: 4,
    metalness: 0.58,
    roughness: 0.86,
    clearcoat: 0.65,
    clearcoatRoughness: 0.94,
    envMapIntensity: 1.3,
    flatShading: false
  });
  bodyMat.roughnessMap = carBaseRough.tex;
  bodyMat.clearcoatRoughnessMap = carClearcoatRough.tex;
  bodyMat.bumpMap = carScratchBumpTex;
  bodyMat.bumpScale = 0.012;
  bodyMat.needsUpdate = true;

  const accentMat = makeMat(accentHex, {
    isCarMetal: true,
    metalness: 0.6,
    roughness: 0.86,
    clearcoat: 0.55,
    clearcoatRoughness: 0.94,
    envMapIntensity: 1.25,
    flatShading: false
  });
  accentMat.roughnessMap = carBaseRough.tex;
  accentMat.bumpMap = carScratchBumpTex;
  accentMat.bumpScale = 0.01;
  accentMat.needsUpdate = true;

  const chromeMat = makeMat(0xf8fafc, {
    texType: 'brushedsteel',
    metalness: 0.92,
    roughness: 0.45,
    envMapIntensity: 1.65,
    flatShading: false
  });
  const darkMat = makeMat(0x1f2937, { roughness: 0.72, metalness: 0.25, flatShading: false });
  const wheelWellMat = makeMat(0x090d16, { roughness: 0.92, metalness: 0.05, side: THREE.DoubleSide, flatShading: false });
  const floorMat = makeMat(0x334155, { roughness: 0.92, flatShading: false });
  const seatFabricMat = makeMat(0x1e3a8a, { roughness: 0.78, flatShading: false });
  const tireMat = makeMat(0x111827, { roughness: 0.88, flatShading: false });
  const rotorMat = makeMat(0x94a3b8, { metalness: 0.85, roughness: 0.40, flatShading: false });

  const glassMat = makeMat(0x38bdf8, {
    metalness: 0.28,
    roughness: 0.14,
    clearcoat: 0.60,
    envMapIntensity: 0.95,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    side: THREE.DoubleSide,
    flatShading: false
  });

  const mirrorGlassMat = makeMat(0xe2e8f0, {
    metalness: 0.96,
    roughness: 0.08,
    envMapIntensity: 1.8,
    flatShading: false
  });

  const halfLen = 4.35;
  const bodyLen = halfLen * 2;
  const R = 0.52;
  const archR = 0.61;

  const busSkirtShape = new THREE.Shape();
  busSkirtShape.moveTo(-halfLen + 0.16, 0.56);
  busSkirtShape.lineTo(-2.55 - archR, 0.52);
  busSkirtShape.absarc(-2.55, R, archR, Math.PI, 0, true);
  busSkirtShape.lineTo(3.05 - archR, 0.52);
  busSkirtShape.absarc(3.05, R, archR, Math.PI, 0, true);
  busSkirtShape.lineTo(halfLen - 0.16, 0.56);
  busSkirtShape.quadraticCurveTo(halfLen + 0.04, 0.95, halfLen - 0.04, 1.62);
  busSkirtShape.lineTo(-halfLen + 0.04, 1.62);
  busSkirtShape.quadraticCurveTo(-halfLen - 0.04, 0.95, -halfLen + 0.16, 0.56);

  const busSkirtGeo = extrudeSideProfile(busSkirtShape, 0.20, {
    bevelThickness: 0.03,
    bevelSize: 0.025,
    bevelSegments: 3
  });
  for (const side of [-1, 1]) {
    const skirtSide = new THREE.Mesh(busSkirtGeo, bodyMat);
    skirtSide.userData.studioName = side < 0 ? 'Left Lower Body' : 'Right Lower Body';
    skirtSide.position.set(side * 1.09, 0, 0);
    skirtSide.castShadow = true;
    skirtSide.receiveShadow = true;
    chassis.add(skirtSide);
  }

  const busArchLipGeo = cachedGeo('bus_arch_lip', () => {
    const g = new THREE.TorusGeometry(archR + 0.01, 0.032, 8, 22, Math.PI);
    g.rotateY(Math.PI / 2);
    return g;
  });
  const wheelWellGeo = getUnitWheelWellGeo();

  for (const side of [-1, 1]) {
    for (const [wz, tubW] of [[3.05, 0.44], [-2.55, 0.72]]) {
      const lip = new THREE.Mesh(busArchLipGeo, darkMat);
      lip.position.set(side * 1.19, R, wz);
      chassis.add(lip);

      const tub = new THREE.Mesh(wheelWellGeo, wheelWellMat);
      tub.scale.set(tubW, archR - 0.01, archR - 0.01);
      tub.position.set(side * (wz > 0 ? 1.00 : 1.02), R, wz);
      chassis.add(tub);
    }
  }

  const underbody = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.72, bodyLen - 0.40), darkMat);
  underbody.position.set(0, 0.88, 0);

  const floorPan = new THREE.Mesh(new THREE.BoxGeometry(2.18, 0.12, bodyLen - 0.36), floorMat);
  floorPan.position.set(0, 1.14, 0);
  floorPan.receiveShadow = true;

  const frontNosePanel = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.92, 0.22), bodyMat);
  frontNosePanel.position.set(0, 1.16, halfLen - 0.06);
  frontNosePanel.castShadow = true;

  const rearEngineDoor = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.92, 0.22), bodyMat);
  rearEngineDoor.position.set(0, 1.16, -halfLen + 0.06);
  rearEngineDoor.castShadow = true;

  const belt = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.12, bodyLen - 0.06), accentMat);
  belt.userData.studioName = 'Belt rail';
  belt.position.set(0, 1.62, 0);

  chassis.add(underbody, floorPan, frontNosePanel, rearEngineDoor, belt);

  const roofShape = new THREE.Shape();
  roofShape.moveTo(-1.12, -halfLen + 0.18);
  roofShape.lineTo(1.12, -halfLen + 0.18);
  roofShape.quadraticCurveTo(1.14, halfLen - 0.32, 0.96, halfLen - 0.08);
  roofShape.quadraticCurveTo(0, halfLen + 0.04, -0.96, halfLen - 0.08);
  roofShape.quadraticCurveTo(-1.14, halfLen - 0.32, -1.12, -halfLen + 0.18);

  const roofPanel = new THREE.Mesh(
    extrudePlanform(roofShape, 0.16, { bevelThickness: 0.045, bevelSize: 0.045, bevelSegments: 4 }),
    bodyMat
  );
  roofPanel.userData.studioName = 'Roof';
  roofPanel.position.set(0, 2.90, 0);
  roofPanel.castShadow = true;

  const acShape = new THREE.Shape();
  acShape.moveTo(-0.56, -1.05);
  acShape.lineTo(0.56, -1.05);
  acShape.lineTo(0.48, 0.95);
  acShape.quadraticCurveTo(0, 1.15, -0.48, 0.95);
  acShape.closePath();

  const acUnit = new THREE.Mesh(
    extrudePlanform(acShape, 0.20, { bevelThickness: 0.035, bevelSize: 0.035, bevelSegments: 3 }),
    darkMat
  );
  acUnit.userData.studioName = 'Roof AC unit';
  acUnit.position.set(0, 3.04, -1.10);

  chassis.add(roofPanel, acUnit);

  const frontCornerGeo = cachedGeo('bus_corner_pillar', () => new THREE.CylinderGeometry(0.11, 0.13, 1.24, 12));
  for (const side of [-1, 1]) {
    const fPillar = new THREE.Mesh(frontCornerGeo, bodyMat);
    fPillar.position.set(side * 1.06, 2.24, halfLen - 0.12);
    fPillar.rotation.x = -0.08;
    fPillar.castShadow = true;

    const rPillar = new THREE.Mesh(frontCornerGeo, bodyMat);
    rPillar.position.set(side * 1.06, 2.24, -halfLen + 0.12);
    rPillar.castShadow = true;

    chassis.add(fPillar, rPillar);
  }

  const frontHeader = new THREE.Mesh(new THREE.BoxGeometry(2.18, 0.34, 0.22), bodyMat);
  frontHeader.position.set(0, 2.74, halfLen - 0.08);
  frontHeader.rotation.x = -0.10;

  const rearCap = new THREE.Mesh(new THREE.BoxGeometry(2.18, 1.22, 0.18), bodyMat);
  rearCap.position.set(0, 2.24, -halfLen + 0.08);

  const windshield = new THREE.Mesh(new THREE.PlaneGeometry(2.04, 0.98), glassMat);
  windshield.position.set(0, 2.16, halfLen + 0.02);
  windshield.rotation.x = -0.08;

  for (const wx of [-0.46, 0.42]) {
    const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.022, 0.025), darkMat);
    wiper.position.set(wx, 1.72, halfLen + 0.06);
    wiper.rotation.z = 0.08;
    chassis.add(wiper);
  }

  const rearWindow = new THREE.Mesh(new THREE.PlaneGeometry(1.88, 0.88), glassMat);
  rearWindow.position.set(0, 2.26, -halfLen - 0.02);
  rearWindow.rotation.y = Math.PI;

  const signBezel = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.30, 0.08), darkMat);
  signBezel.position.set(0, 2.75, halfLen + 0.03);
  const signMat = makeMat(0xfef3c7, { emissive: 0xfbbf24, emissiveIntensity: 0.9 });
  const destSign = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.22, 0.09), signMat);
  destSign.userData.studioName = 'Destination sign';
  destSign.position.set(0, 2.75, halfLen + 0.035);

  chassis.add(frontHeader, rearCap, windshield, rearWindow, signBezel, destSign);

  for (const side of [-1, 1]) {
    const glassStrip = new THREE.Mesh(new THREE.PlaneGeometry(bodyLen - 1.35, 1.06), glassMat);
    glassStrip.position.set(side * 1.19, 2.24, -0.45);
    glassStrip.rotation.y = side * (Math.PI / 2);
    chassis.add(glassStrip);

    for (let pz = 2.70; pz >= -3.95; pz -= 1.32) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.18, 0.09), darkMat);
      pillar.position.set(side * 1.16, 2.24, pz);
      chassis.add(pillar);
    }
    const upperRail = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, bodyLen - 0.24), accentMat);
    upperRail.position.set(side * 1.18, 2.80, 0);
    chassis.add(upperRail);
  }

  function buildBusDoor(side, leafCount) {
    const pivot = new THREE.Group();
    pivot.userData.studioName = side < 0 ? 'Driver Door' : 'Passenger Door';
    pivot.position.set(side * 1.19, 1.55, 3.95);
    const leafLen = leafCount === 2 ? 0.56 : 0.95;
    for (let i = 0; i < leafCount; i++) {
      const zOff = -0.30 - i * (leafLen + 0.04);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.085, 1.84, leafLen), bodyMat);
      panel.position.set(0, 0.35, zOff);
      panel.castShadow = true;

      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.05, leafLen), darkMat);
      trim.position.set(0, 0.10, zOff);

      const glass = new THREE.Mesh(new THREE.PlaneGeometry(leafLen - 0.12, 1.06), glassMat);
      glass.position.set(side * 0.02, 0.62, zOff);
      glass.rotation.y = side * (Math.PI / 2);
      pivot.add(panel, trim, glass);
    }
    return pivot;
  }
  const doorLeftPivot = buildBusDoor(-1, 1);
  const doorRightPivot = buildBusDoor(1, 2);
  chassis.add(doorLeftPivot, doorRightPivot);

  BUS_SEAT_ANCHORS.forEach((a, i) => {
    const isDriver = i === 0;
    const seat = createSeatAssembly({
      width: isDriver ? 0.54 : 0.48,
      depth: 0.48,
      backHeight: 0.50,
      bolster: isDriver ? 0.045 : 0.025,
      recline: 0.14,
      withHeadrest: true,
      pedestalHeight: 0.42,
      upholsteryMat: seatFabricMat,
      shellMat: darkMat,
      accentMat: isDriver ? accentMat : null,
      studioName: isDriver ? 'Driver seat' : `Passenger seat ${i}`
    });
    seat.position.set(a[0], 0.76, a[2]);
    chassis.add(seat);
  });

  for (const bx of [-0.75, -0.25, 0.25, 0.75]) {
    const rearSeat = createSeatAssembly({
      width: 0.48,
      depth: 0.48,
      backHeight: 0.48,
      bolster: 0.015,
      recline: 0.12,
      withHeadrest: false,
      pedestalHeight: 0.42,
      upholsteryMat: seatFabricMat,
      shellMat: darkMat
    });
    rearSeat.position.set(bx, 0.76, -3.65);
    chassis.add(rearSeat);
  }

  for (const pz of [2.85, 1.75, 0.65, -0.45]) {
    for (const px of [-0.34, 0.34]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 1.75, 8), chromeMat);
      pole.position.set(px, 2.00, pz);
      chassis.add(pole);
    }
  }
  const grabRail = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 6.4, 8), chromeMat);
  grabRail.rotation.x = Math.PI / 2;
  grabRail.position.set(0, 2.74, -0.4);

  const farebox = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.68, 0.26), darkMat);
  farebox.position.set(0.18, 1.54, 3.68);
  const driverGuard = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.85, 0.56), glassMat);
  driverGuard.position.set(-0.28, 1.88, 3.12);
  chassis.add(grabRail, farebox, driverGuard);

  const dashboard = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.26, 0.52), darkMat);
  dashboard.userData.studioName = 'Dashboard';
  dashboard.position.set(0, 1.62, 4.00);

  const steeringPivot = createSteeringAssembly({
    radius: 0.28,
    rimMat: darkMat,
    spokeMat: chromeMat
  });
  steeringPivot.position.set(-0.62, 1.74, 3.82);
  steeringPivot.rotation.x = -0.85;
  chassis.add(dashboard, steeringPivot);

  const hlMat = makeMat(0xfef9c3, { emissive: 0xfef08a, emissiveIntensity: 1.0 });
  const tlMat = makeMat(0xef4444, { emissive: 0xdc2626, emissiveIntensity: 0.85 });
  const amberMat = makeMat(0xf59e0b, { emissive: 0xf59e0b, emissiveIntensity: 0.75 });

  let headlightL, headlightR;
  for (const side of [-1, 1]) {
    const hlHousing = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.22, 0.12), darkMat);
    hlHousing.position.set(side * 0.76, 0.96, halfLen + 0.02);
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.15, 0.13), hlMat);
    hl.position.set(side * 0.76, 0.96, halfLen + 0.03);

    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.42, 0.10), tlMat);
    tl.position.set(side * 0.94, 1.18, -halfLen - 0.02);

    const indicator = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.10), amberMat);
    indicator.position.set(side * 1.06, 0.96, halfLen + 0.03);

    const mirror = createSideMirror({ side, bodyMat, trimMat: darkMat, mirrorGlassMat, isBus: true });
    mirror.position.set(side * 1.16, 2.44, halfLen - 0.16);

    chassis.add(hlHousing, hl, tl, indicator, mirror);

    if (side === -1) { headlightL = hl; }
    if (side === 1) { headlightR = hl; }
  }

  const bumperF = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.28, 0.24), darkMat);
  bumperF.position.set(0, 0.64, halfLen + 0.06);
  const bumperR = bumperF.clone();
  bumperR.position.z = -halfLen - 0.06;

  const busExL = createExhaustAssembly({ chromeMat, darkMat, radius: 0.075, length: 0.26, flameScale: 0.72 });
  busExL.tipGroup.position.set(-0.70, 0.46, -halfLen - 0.14);
  busExL.flame.position.set(-0.70, 0.46, -halfLen - 0.24);

  const busExR = createExhaustAssembly({ chromeMat, darkMat, radius: 0.075, length: 0.26, flameScale: 0.72 });
  busExR.tipGroup.visible = false;
  busExR.flame.position.set(0.70, 0.46, -halfLen - 0.24);

  chassis.add(bumperF, bumperR, busExL.tipGroup, busExL.flame, busExR.flame);

  const wheelPivots = [];
  const wheelSpinners = [];
  [
    [-1.02, R,  3.05, 0.34],
    [ 1.02, R,  3.05, 0.34],
    [-1.22, R, -2.55, 0.30],
    [ 1.22, R, -2.55, 0.30],
    [-0.88, R, -2.55, 0.30],
    [ 0.88, R, -2.55, 0.30]
  ].forEach(([wx, wy, wz, width], idx) => {
    const isFront = idx < 2;
    const side = idx % 2 === 0 ? -1 : 1;
    const { steerPivot, spinGroup } = createWheelAssembly({
      radius: R,
      width,
      side,
      isFront,
      isHeavy: true,
      tireMat,
      rimMat: chromeMat,
      rotorMat,
      caliperMat: null,
      darkMat,
      studioName: `${isFront ? 'Front' : 'Rear'} wheel ${idx}`
    });
    steerPivot.position.set(wx, wy, wz);
    root.add(steerPivot);
    wheelPivots.push(steerPivot);
    wheelSpinners.push(spinGroup);
  });

  return {
    root,
    chassis,
    doorLeftPivot,
    doorRightPivot,
    wheelPivots,
    wheelSpinners,
    flameL: busExL.flame,
    flameR: busExR.flame,
    windowMaterial: glassMat,
    steeringPivot,
    name,
    isSupercar: false,
    isCoupe: false,
    isBus: true,
    headlightL,
    headlightR,
    carScale,
    wheelRadius: R,
    cameraSeat: new THREE.Vector3(BUS_SEAT_ANCHORS[0][0], BUS_SEAT_ANCHORS[0][1], BUS_SEAT_ANCHORS[0][2]),
    cameraYaw: yaw + Math.PI,
    cameraPitch: 0.25,
    cameraLookIdle: 2,
    lastCameraYaw: yaw
  };
}

/**
 * 18-Wheeler Semi-Truck Tractor (10 heavy wheels: 2 front steer + 8 tandem rear duals)
 * Designed to pair directly with `buildTrailerMesh` via `fifthWheelAnchor`.
 */
export function buildSemiTruckMesh({
  name = '18-WHEELER TRACTOR',
  bodyHex = 0xb91c1c,
  accentHex = 0xf8fafc,
  x = 0,
  y = 0.12,
  z = 0,
  yaw = 0,
  scale = TRUCK_DEFAULT_SCALE,
  hasSleeper = true
} = {}) {
  const root = new THREE.Group();
  root.userData.studioName = name;
  const carScale = Number.isFinite(scale) && scale > 0.2 ? scale : TRUCK_DEFAULT_SCALE;
  root.scale.setScalar(carScale);
  root.position.set(x, Number.isFinite(y) ? y : 0.12, z);
  root.rotation.order = 'YXZ';
  root.rotation.y = yaw;

  const chassis = new THREE.Group();
  chassis.userData.studioName = 'Chassis';
  root.add(chassis);

  const bodyMat = makeMat(bodyHex, {
    isCarMetal: true,
    texType: 'metallicflake',
    repeatX: 7,
    repeatY: 5,
    metalness: 0.72,
    roughness: 0.86,
    clearcoat: 0.85,
    clearcoatRoughness: 0.94,
    envMapIntensity: 1.45,
    flatShading: false
  });
  bodyMat.roughnessMap = carBaseRough.tex;
  bodyMat.clearcoatRoughnessMap = carClearcoatRough.tex;
  bodyMat.bumpMap = carScratchBumpTex;
  bodyMat.bumpScale = 0.011;
  bodyMat.needsUpdate = true;

  const accentMat = makeMat(accentHex, {
    isCarMetal: true,
    metalness: 0.70,
    roughness: 0.86,
    clearcoat: 0.80,
    clearcoatRoughness: 0.94,
    envMapIntensity: 1.4,
    flatShading: false
  });
  accentMat.roughnessMap = carBaseRough.tex;
  accentMat.bumpMap = carScratchBumpTex;
  accentMat.bumpScale = 0.009;
  accentMat.needsUpdate = true;

  const chromeMat = makeMat(0xf8fafc, {
    texType: 'brushedsteel',
    metalness: 0.94,
    roughness: 0.36,
    envMapIntensity: 1.75,
    flatShading: false
  });
  chromeMat.roughnessMap = carBaseRough.tex;
  chromeMat.bumpMap = carScratchBumpTex;
  chromeMat.bumpScale = 0.006;
  chromeMat.needsUpdate = true;

  const frameMat = makeMat(0x111827, { roughness: 0.65, metalness: 0.45, flatShading: false });
  const darkTrimMat = makeMat(0x1e293b, { roughness: 0.78, metalness: 0.22, flatShading: false });
  const wheelWellMat = makeMat(0x090d16, { roughness: 0.92, metalness: 0.05, side: THREE.DoubleSide, flatShading: false });
  const leatherMat = makeMat(0x1f2937, { roughness: 0.68, metalness: 0.10, flatShading: false });
  const tireMat = makeMat(0x111827, { roughness: 0.88, flatShading: false });
  const rotorMat = makeMat(0x94a3b8, { metalness: 0.85, roughness: 0.40, flatShading: false });

  const glassMat = makeMat(0x38bdf8, {
    metalness: 0.28,
    roughness: 0.14,
    clearcoat: 0.60,
    envMapIntensity: 0.95,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    side: THREE.DoubleSide,
    flatShading: false
  });

  const mirrorGlassMat = makeMat(0xe2e8f0, {
    metalness: 0.96,
    roughness: 0.08,
    envMapIntensity: 1.8,
    flatShading: false
  });

  const R = 0.54;
  const frontZ = 3.10;
  const tandemZ1 = -2.05;
  const tandemZ2 = -3.35;
  const cabFrontZ = 1.48;
  const cabRearZ = hasSleeper ? -1.18 : 0.05;
  const cabLen = cabFrontZ - cabRearZ;
  const cabCenterZ = (cabFrontZ + cabRearZ) * 0.5;
  const doorFrontZ = cabFrontZ - 0.08;
  const doorLen = 1.06;
  const doorRearZ = doorFrontZ - doorLen;

  // --- Steel Ladder Frame Rails & Rear Tandem Suspension ---
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.26, 8.20), frameMat);
    rail.userData.studioName = side < 0 ? 'Left Frame Rail' : 'Right Frame Rail';
    rail.position.set(side * 0.46, 0.88, -0.05);
    rail.castShadow = true;
    chassis.add(rail);

    const quarterFender = new THREE.Mesh(
      new THREE.CylinderGeometry(0.64, 0.64, 0.66, 16, 1, true, 0, Math.PI * 0.58),
      chromeMat
    );
    quarterFender.rotation.set(0, Math.PI / 2, Math.PI / 2);
    quarterFender.rotation.x = 0.22;
    quarterFender.position.set(side * 1.04, R, tandemZ1 + 0.12);
    chassis.add(quarterFender);

    // Rear mudflaps behind tandem drive axle
    const flapBracket = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.05, 0.05), chromeMat);
    flapBracket.position.set(side * 1.04, 0.82, -3.98);
    const mudflap = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.68, 0.025), frameMat);
    mudflap.position.set(side * 1.04, 0.46, -4.00);
    const flapWeight = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.09, 0.032), chromeMat);
    flapWeight.position.set(side * 1.04, 0.18, -4.00);
    chassis.add(flapBracket, mudflap, flapWeight);

    // Tandem air-ride suspension beams
    for (const tz of [tandemZ1, tandemZ2]) {
      const axleHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 1.90, 12), frameMat);
      axleHousing.rotation.z = Math.PI / 2;
      axleHousing.position.set(0, R, tz);
      const airBag = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.22, 12), darkTrimMat);
      airBag.position.set(side * 0.46, 0.68, tz - 0.24);
      chassis.add(axleHousing, airBag);
    }
  }

  for (let cz = -3.80; cz <= 3.60; cz += 1.05) {
    const crossMember = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.18, 0.12), frameMat);
    crossMember.position.set(0, 0.88, cz);
    chassis.add(crossMember);
  }

  // Catwalk deck plate behind cab
  const catwalk = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.04, 0.62), chromeMat);
  catwalk.position.set(0, 1.03, cabRearZ - 0.34);
  chassis.add(catwalk);

  // --- Fifth-Wheel Hitch Plate (Coupling Point for Trailer) ---
  const fifthWheelZ = -2.68;
  const fifthWheelY = 1.24;
  const fifthWheelGroup = new THREE.Group();
  fifthWheelGroup.userData.studioName = 'Fifth Wheel Hitch';
  fifthWheelGroup.position.set(0, fifthWheelY, fifthWheelZ);

  const fwBase = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.18, 0.88), frameMat);
  fwBase.position.y = -0.11;
  const fwPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.48, 0.06, 20), darkTrimMat);
  fwPlate.scale.set(1.02, 1, 1.15);
  const fwNotch = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.07, 0.46), frameMat);
  fwNotch.position.set(0, 0.005, -0.32);
  const fwHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.36, 8), chromeMat);
  fwHandle.rotation.z = Math.PI / 2;
  fwHandle.position.set(0.56, -0.04, 0.06);
  fifthWheelGroup.add(fwBase, fwPlate, fwNotch, fwHandle);
  chassis.add(fifthWheelGroup);

  // Gladhand air & electrical lines pogo stick
  const pogoStick = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 1.38, 10), chromeMat);
  pogoStick.position.set(0, 1.72, cabRearZ - 0.14);
  pogoStick.rotation.x = -0.12;
  const redAirline = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.014, 8, 18, Math.PI * 1.4), makeMat(0xdc2626));
  redAirline.position.set(-0.08, 2.15, cabRearZ - 0.28);
  const blueAirline = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.014, 8, 18, Math.PI * 1.4), makeMat(0x2563eb));
  blueAirline.position.set(0.08, 2.15, cabRearZ - 0.28);
  chassis.add(pogoStick, redAirline, blueAirline);

  // --- Long-Nose Hood, Sculpted Fenders & Chrome Grille ---
  const hoodLen = 2.48;
  const hoodRearZ = cabFrontZ + 0.02;
  const hoodFrontZ = hoodRearZ + hoodLen;
  const hoodCenterZ = (hoodRearZ + hoodFrontZ) * 0.5;

  const hoodShape = new THREE.Shape();
  hoodShape.moveTo(-0.74, -hoodLen * 0.5);
  hoodShape.lineTo(0.74, -hoodLen * 0.5);
  hoodShape.lineTo(0.58, hoodLen * 0.5);
  hoodShape.quadraticCurveTo(0, hoodLen * 0.5 + 0.08, -0.58, hoodLen * 0.5);
  hoodShape.closePath();

  const hoodTop = new THREE.Mesh(
    extrudePlanform(hoodShape, 0.72, { bevelThickness: 0.07, bevelSize: 0.06, bevelSegments: 4 }),
    bodyMat
  );
  hoodTop.userData.studioName = 'Engine Hood';
  hoodTop.position.set(0, 1.62, hoodCenterZ);
  hoodTop.rotation.x = 0.035;
  hoodTop.castShadow = true;
  hoodTop.receiveShadow = true;

  const hoodCenterTrim = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.03, hoodLen - 0.06), chromeMat);
  hoodCenterTrim.position.set(0, 1.985, hoodCenterZ);
  hoodCenterTrim.rotation.x = 0.035;

  const hoodStripe = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.016, hoodLen - 0.14), accentMat);
  hoodStripe.position.set(0, 1.978, hoodCenterZ);
  hoodStripe.rotation.x = 0.035;

  const hoodOrnament = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.16, 10), chromeMat);
  hoodOrnament.rotation.x = Math.PI / 2;
  hoodOrnament.position.set(0, 1.95, hoodFrontZ + 0.02);

  chassis.add(hoodTop, hoodCenterTrim, hoodStripe, hoodOrnament);

  // Swept Front Fenders & Wheel Wells
  const archR = 0.64;
  const fenderShape = new THREE.Shape();
  fenderShape.moveTo(cabFrontZ - 0.08, 0.62);
  fenderShape.lineTo(frontZ - archR, 0.62);
  fenderShape.absarc(frontZ, R, archR, Math.PI, 0, true);
  fenderShape.lineTo(hoodFrontZ - 0.04, 0.62);
  fenderShape.lineTo(hoodFrontZ - 0.06, 1.18);
  fenderShape.quadraticCurveTo(frontZ, 1.38, cabFrontZ - 0.08, 1.24);
  fenderShape.closePath();

  const truckFenderGeo = extrudeSideProfile(fenderShape, 0.44, {
    bevelThickness: 0.035,
    bevelSize: 0.03,
    bevelSegments: 3
  });
  const wheelWellGeo = getUnitWheelWellGeo();

  const amberMat = makeMat(0xf59e0b, { emissive: 0xf59e0b, emissiveIntensity: 0.95 });
  const hlLensMat = makeMat(0xe0f2fe, { emissive: 0xbae6fd, emissiveIntensity: 1.45 });
  const hlDrlMat = makeMat(0xfef9c3, { emissive: 0xfef08a, emissiveIntensity: 1.15 });
  let headlightL, headlightR;

  for (const side of [-1, 1]) {
    const fender = new THREE.Mesh(truckFenderGeo, bodyMat);
    fender.userData.studioName = side < 0 ? 'Front Left Fender' : 'Front Right Fender';
    fender.position.set(side * 0.96, 0, 0);
    fender.castShadow = true;
    fender.receiveShadow = true;
    chassis.add(fender);

    const tub = new THREE.Mesh(wheelWellGeo, wheelWellMat);
    tub.scale.set(0.46, archR - 0.01, archR - 0.01);
    tub.position.set(side * 0.94, R, frontZ);
    chassis.add(tub);

    // Dual Rectangular Chrome Headlight Pods on Fender Fronts
    const hlHousing = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.20, 0.22), chromeMat);
    hlHousing.position.set(side * 0.96, 0.96, hoodFrontZ - 0.02);
    const hlBezel = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.23), darkTrimMat);
    hlBezel.position.set(side * 0.96, 0.96, hoodFrontZ - 0.015);
    const hlLamp1 = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.11, 0.24), hlLensMat);
    hlLamp1.position.set(side * 0.87, 0.96, hoodFrontZ - 0.01);
    const hlLamp2 = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.11, 0.24), hlLensMat);
    hlLamp2.position.set(side * 1.05, 0.96, hoodFrontZ - 0.01);
    const fenderTurn = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.18), amberMat);
    fenderTurn.position.set(side * 1.16, 1.12, frontZ + 0.34);
    chassis.add(hlHousing, hlBezel, hlLamp1, hlLamp2, fenderTurn);

    if (side === -1) { headlightL = hlLamp1; }
    if (side === 1) { headlightR = hlLamp1; }

    // Side Cowl Chrome Air Cleaner Canisters
    const airCan = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.72, 16), chromeMat);
    airCan.position.set(side * 1.04, 1.62, cabFrontZ + 0.18);
    airCan.castShadow = true;
    const airCap = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.19, 0.09, 16), darkTrimMat);
    airCap.position.set(side * 1.04, 2.00, cabFrontZ + 0.18);
    const airStrap1 = new THREE.Mesh(new THREE.CylinderGeometry(0.186, 0.186, 0.035, 16), frameMat);
    airStrap1.position.set(side * 1.04, 1.82, cabFrontZ + 0.18);
    const airStrap2 = airStrap1.clone();
    airStrap2.position.y = 1.42;
    chassis.add(airCan, airCap, airStrap1, airStrap2);
  }

  // Tall Chrome Radiator Grille & Heavy Front Bumper
  const grilleShell = new THREE.Mesh(new THREE.BoxGeometry(1.22, 1.14, 0.18), chromeMat);
  grilleShell.userData.studioName = 'Radiator Grille';
  grilleShell.position.set(0, 1.38, hoodFrontZ + 0.04);
  grilleShell.castShadow = true;

  const grilleCore = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.98, 0.19), darkTrimMat);
  grilleCore.position.set(0, 1.38, hoodFrontZ + 0.045);
  chassis.add(grilleShell, grilleCore);

  for (let gx = -0.44; gx <= 0.44; gx += 0.11) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.96, 0.20), chromeMat);
    bar.position.set(gx, 1.38, hoodFrontZ + 0.05);
    chassis.add(bar);
  }

  const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(2.46, 0.36, 0.24), chromeMat);
  frontBumper.userData.studioName = 'Chrome Front Bumper';
  frontBumper.position.set(0, 0.62, hoodFrontZ + 0.16);
  frontBumper.castShadow = true;
  chassis.add(frontBumper);

  for (const side of [-1, 1]) {
    const fogLight = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.09, 0.25), hlDrlMat);
    fogLight.position.set(side * 0.88, 0.62, hoodFrontZ + 0.165);
    const towPin = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.12, 8), frameMat);
    towPin.rotation.x = Math.PI / 2;
    towPin.position.set(side * 0.46, 0.62, hoodFrontZ + 0.28);
    chassis.add(fogLight, towPin);
  }

  // --- Cylindrical Aluminum Fuel Tanks & Diamond-Plate Side Steps ---
  for (const side of [-1, 1]) {
    const tankLen = 1.68;
    const tankZ = 0.02;
    const tankY = 0.72;
    const tankX = side * 1.02;

    const tankBody = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, tankLen, 20), chromeMat);
    tankBody.rotation.x = Math.PI / 2;
    tankBody.position.set(tankX, tankY, tankZ);
    tankBody.castShadow = true;
    chassis.add(tankBody);

    for (const endZ of [-tankLen * 0.5, tankLen * 0.5]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.32, 16, 12), chromeMat);
      cap.scale.set(1, 1, 0.35);
      cap.position.set(tankX, tankY, tankZ + endZ);
      chassis.add(cap);
    }
    for (const sz of [-0.55, 0, 0.55]) {
      const strap = new THREE.Mesh(new THREE.CylinderGeometry(0.328, 0.328, 0.04, 20), frameMat);
      strap.rotation.x = Math.PI / 2;
      strap.position.set(tankX, tankY, tankZ + sz);
      chassis.add(strap);
    }

    // Two-tier entry steps mounted over fuel tank
    const lowerStep = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.035, 0.86), chromeMat);
    lowerStep.position.set(side * 1.24, 0.54, 0.72);
    const upperStep = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.035, 0.86), chromeMat);
    upperStep.position.set(side * 1.18, 0.88, 0.72);
    chassis.add(lowerStep, upperStep);
  }

  // --- Cab & High-Roof Sleeper Compartment (Hollow Doorway Bay) ---
  const cabGroup = new THREE.Group();
  cabGroup.userData.studioName = 'Cab & Sleeper';
  chassis.add(cabGroup);

  const cabFloor = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.14, cabLen), frameMat);
  cabFloor.position.set(0, 1.12, cabCenterZ);
  cabFloor.receiveShadow = true;

  // Forward firewall / cowl bulkhead so doorway opening is unobstructed
  const firewall = new THREE.Mesh(new THREE.BoxGeometry(2.30, 0.82, 0.16), bodyMat);
  firewall.position.set(0, 1.56, cabFrontZ - 0.04);
  firewall.castShadow = true;

  // Rear cab / sleeper lower wall behind the door opening
  const rearCabLen = Math.max(0.24, doorRearZ - cabRearZ);
  const rearCabCenterZ = cabRearZ + rearCabLen * 0.5;
  const rearLowerBody = new THREE.Mesh(new THREE.BoxGeometry(2.32, 0.82, rearCabLen), bodyMat);
  rearLowerBody.position.set(0, 1.56, rearCabCenterZ);
  rearLowerBody.castShadow = true;
  rearLowerBody.receiveShadow = true;

  const rearBeltStripe = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.14, rearCabLen + 0.02), accentMat);
  rearBeltStripe.position.set(0, 1.76, rearCabCenterZ);

  cabGroup.add(cabFloor, firewall, rearLowerBody, rearBeltStripe);

  if (hasSleeper) {
    const sleeperLen = 1.42;
    const sleeperCenterZ = cabRearZ + sleeperLen * 0.5;
    const sleeperUpper = new THREE.Mesh(new THREE.BoxGeometry(2.32, 1.48, sleeperLen), bodyMat);
    sleeperUpper.userData.studioName = 'Sleeper Box';
    sleeperUpper.position.set(0, 2.70, sleeperCenterZ);
    sleeperUpper.castShadow = true;

    const sleeperRoofCap = new THREE.Mesh(new THREE.BoxGeometry(2.36, 0.14, sleeperLen + 0.06), bodyMat);
    sleeperRoofCap.position.set(0, 3.46, sleeperCenterZ);
    sleeperRoofCap.castShadow = true;

    // Aerodynamic roof fairing sloping forward to cab roof
    const fairingShape = new THREE.Shape();
    fairingShape.moveTo(-0.45, 0);
    fairingShape.lineTo(0.45, 0);
    fairingShape.quadraticCurveTo(0.10, 0.42, -0.45, 0.56);
    fairingShape.closePath();

    const roofFairing = new THREE.Mesh(
      extrudeSideProfile(fairingShape, 2.24, { bevelThickness: 0.04, bevelSize: 0.03, bevelSegments: 3 }),
      bodyMat
    );
    roofFairing.userData.studioName = 'Aero Roof Fairing';
    roofFairing.position.set(0, 2.94, sleeperCenterZ + sleeperLen * 0.5 + 0.42);
    roofFairing.castShadow = true;

    cabGroup.add(sleeperUpper, sleeperRoofCap, roofFairing);

    for (const side of [-1, 1]) {
      const sleeperWinFrame = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.42, 0.34), darkTrimMat);
      sleeperWinFrame.position.set(side * 1.165, 2.66, sleeperCenterZ - 0.12);
      const sleeperWinGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.36), glassMat);
      sleeperWinGlass.position.set(side * 1.188, 2.66, sleeperCenterZ - 0.12);
      sleeperWinGlass.rotation.y = side * (Math.PI / 2);

      const luggageDoor = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.52, 0.64), darkTrimMat);
      luggageDoor.position.set(side * 1.165, 1.44, sleeperCenterZ);
      cabGroup.add(sleeperWinFrame, sleeperWinGlass, luggageDoor);
    }
  } else {
    const dayCabBackWall = new THREE.Mesh(new THREE.BoxGeometry(2.30, 1.00, 0.14), bodyMat);
    dayCabBackWall.position.set(0, 2.42, cabRearZ + 0.07);
    dayCabBackWall.castShadow = true;
    const dayCabRearWindow = new THREE.Mesh(new THREE.PlaneGeometry(1.48, 0.54), glassMat);
    dayCabRearWindow.position.set(0, 2.48, cabRearZ - 0.005);
    dayCabRearWindow.rotation.y = Math.PI;
    cabGroup.add(dayCabBackWall, dayCabRearWindow);
  }

  // Forward Day-Cab Roof, Split Windshield, Sun Visor & Air Horns
  const dayCabRoof = new THREE.Mesh(new THREE.BoxGeometry(2.30, 0.12, 1.32), bodyMat);
  dayCabRoof.userData.studioName = 'Cab Roof';
  dayCabRoof.position.set(0, 2.92, 0.86);
  dayCabRoof.castShadow = true;

  const windshieldCenterPost = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.96, 0.09), bodyMat);
  windshieldCenterPost.position.set(0, 2.42, cabFrontZ - 0.03);
  windshieldCenterPost.rotation.x = -0.14;

  const windshield = new THREE.Mesh(new THREE.PlaneGeometry(2.12, 0.92), glassMat);
  windshield.position.set(0, 2.42, cabFrontZ - 0.03);
  windshield.rotation.x = -0.14;

  // Exterior Chrome Sun Visor + 5 Amber Marker Lights
  const sunVisor = new THREE.Mesh(new THREE.BoxGeometry(2.36, 0.18, 0.24), chromeMat);
  sunVisor.userData.studioName = 'Chrome Sun Visor';
  sunVisor.position.set(0, 2.86, cabFrontZ + 0.06);
  sunVisor.rotation.x = 0.24;
  cabGroup.add(dayCabRoof, windshieldCenterPost, windshield, sunVisor);

  for (const mx of [-0.90, -0.45, 0, 0.45, 0.90]) {
    const marker = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.045, 0.06), amberMat);
    marker.position.set(mx, 2.96, cabFrontZ + 0.05);
    cabGroup.add(marker);
  }

  for (const side of [-1, 1]) {
    const aPillar = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.98, 0.12), bodyMat);
    aPillar.position.set(side * 1.10, 2.42, cabFrontZ - 0.04);
    aPillar.rotation.x = -0.14;

    const bPillar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.98, 0.16), bodyMat);
    bPillar.position.set(side * 1.10, 2.42, 0.24);

    // Dual Chrome Roof Air Horns
    const hornTube = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.055, 0.56, 12), chromeMat);
    hornTube.rotation.x = Math.PI / 2;
    hornTube.position.set(side * 0.68, 3.04, 1.16);
    const hornBase = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.14), chromeMat);
    hornBase.position.set(side * 0.68, 2.98, 1.02);

    // Windshield wipers
    const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.02, 0.025), darkTrimMat);
    wiper.position.set(side * 0.48, 2.00, cabFrontZ + 0.03);
    wiper.rotation.z = side * 0.06;

    cabGroup.add(aPillar, bPillar, hornTube, hornBase, wiper);
  }

  // --- Opening Left & Right Cab Doors ---
  function buildTruckDoor(side) {
    const pivot = new THREE.Group();
    pivot.userData.studioName = side < 0 ? 'Left Cab Door' : 'Right Cab Door';
    pivot.position.set(side * 1.16, 1.56, doorFrontZ);

    const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.82, doorLen), bodyMat);
    doorPanel.position.set(0, 0, -doorLen * 0.5);
    doorPanel.castShadow = true;

    const innerCard = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.72, doorLen - 0.08), leatherMat);
    innerCard.position.set(-side * 0.045, 0, -doorLen * 0.5);

    const doorStripe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.14, doorLen), accentMat);
    doorStripe.position.set(0, 0.20, -doorLen * 0.5);

    const doorGlass = new THREE.Mesh(new THREE.PlaneGeometry(doorLen - 0.14, 0.84), glassMat);
    doorGlass.position.set(side * 0.01, 0.84, -doorLen * 0.5);
    doorGlass.rotation.y = side * (Math.PI / 2);

    const windowFrameTop = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.07, doorLen), bodyMat);
    windowFrameTop.position.set(0, 1.28, -doorLen * 0.5);
    const windowFrameRear = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.90, 0.08), bodyMat);
    windowFrameRear.position.set(0, 0.84, -doorLen + 0.04);

    const doorHandle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.045), chromeMat);
    doorHandle.position.set(side * 0.065, 0.16, -doorLen + 0.16);

    const grabBar = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.72, 8), chromeMat);
    grabBar.position.set(side * 0.08, 0.34, -doorLen + 0.04);

    const mirror = createSideMirror({
      side,
      bodyMat,
      trimMat: chromeMat,
      mirrorGlassMat,
      isTruck: true
    });
    mirror.position.set(side * 0.04, 0.78, -0.14);

    pivot.add(doorPanel, innerCard, doorStripe, doorGlass, windowFrameTop, windowFrameRear, doorHandle, grabBar, mirror);
    return pivot;
  }

  const doorLeftPivot = buildTruckDoor(-1);
  const doorRightPivot = buildTruckDoor(1);
  cabGroup.add(doorLeftPivot, doorRightPivot);

  // --- Truck Interior (Dashboard, Gauges, Tall Shifter, Air-Ride Seats) ---
  const dashboard = new THREE.Mesh(new THREE.BoxGeometry(2.10, 0.30, 0.48), leatherMat);
  dashboard.userData.studioName = 'Dashboard';
  dashboard.position.set(0, 1.92, cabFrontZ - 0.26);

  const gaugePanel = new THREE.Mesh(
    new THREE.PlaneGeometry(0.64, 0.16),
    makeMat(0x38bdf8, { emissive: 0x0284c7, emissiveIntensity: 0.85 })
  );
  gaugePanel.position.set(-0.56, 1.98, cabFrontZ - 0.505);
  gaugePanel.rotation.y = Math.PI;

  const cbRadio = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.22), darkTrimMat);
  cbRadio.position.set(0, 2.82, cabFrontZ - 0.26);

  const steeringPivot = createSteeringAssembly({
    radius: 0.29,
    rimMat: leatherMat,
    spokeMat: chromeMat,
    accentMat
  });
  steeringPivot.position.set(-0.58, 2.04, cabFrontZ - 0.56);
  steeringPivot.rotation.x = -0.78;

  const shifterStick = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.018, 0.74, 8), chromeMat);
  shifterStick.position.set(-0.14, 1.54, 0.82);
  shifterStick.rotation.x = -0.18;
  const shifterKnob = new THREE.Mesh(new THREE.SphereGeometry(0.042, 10, 8), darkTrimMat);
  shifterKnob.position.set(-0.14, 1.90, 0.75);

  cabGroup.add(dashboard, gaugePanel, cbRadio, steeringPivot, shifterStick, shifterKnob);

  for (const side of [-1, 1]) {
    const seat = createSeatAssembly({
      width: 0.54,
      depth: 0.52,
      backHeight: 0.62,
      bolster: 0.05,
      recline: 0.14,
      withHeadrest: true,
      pedestalHeight: 0.38,
      upholsteryMat: leatherMat,
      shellMat: darkTrimMat,
      accentMat: side < 0 ? accentMat : null,
      studioName: side < 0 ? 'Driver Air-Ride Seat' : 'Passenger Air-Ride Seat'
    });
    seat.position.set(side * 0.58, 1.18, 0.58);
    cabGroup.add(seat);
  }

  // --- Twin Vertical Chrome Exhaust Smokestacks ---
  const stackBaseZ = cabRearZ - 0.04;
  const truckExL = createExhaustAssembly({
    chromeMat,
    darkMat: frameMat,
    radius: 0.085,
    length: 0.34,
    flameScale: 1.25,
    vertical: true
  });
  const truckExR = createExhaustAssembly({
    chromeMat,
    darkMat: frameMat,
    radius: 0.085,
    length: 0.34,
    flameScale: 1.25,
    vertical: true
  });

  for (const [side, ex] of [[-1, truckExL], [1, truckExR]]) {
    const sx = side * 1.24;
    const lowerElbow = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.62, 12), chromeMat);
    lowerElbow.rotation.z = Math.PI / 2;
    lowerElbow.position.set(side * 0.94, 0.92, stackBaseZ);

    const stackPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 2.52, 14), chromeMat);
    stackPipe.position.set(sx, 2.18, stackBaseZ);
    stackPipe.castShadow = true;

    const heatShield = new THREE.Mesh(
      new THREE.CylinderGeometry(0.105, 0.105, 1.48, 14, 1, true),
      chromeMat
    );
    heatShield.position.set(sx, 1.88, stackBaseZ);

    ex.tipGroup.position.set(sx, 3.58, stackBaseZ);
    ex.flame.position.set(sx, 3.74, stackBaseZ);

    chassis.add(lowerElbow, stackPipe, heatShield, ex.tipGroup, ex.flame);
  }

  // --- Rear Taillight Bar ---
  const tlMat = makeMat(0xef4444, { emissive: 0xdc2626, emissiveIntensity: 0.95 });
  const rearLightBar = new THREE.Mesh(new THREE.BoxGeometry(2.14, 0.16, 0.08), chromeMat);
  rearLightBar.position.set(0, 0.86, -4.14);
  chassis.add(rearLightBar);

  for (const side of [-1, 1]) {
    for (const offX of [0.68, 0.88]) {
      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.09, 12), tlMat);
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(side * offX, 0.86, -4.15);
      chassis.add(lamp);
    }
  }

  // --- 10 Heavy Wheels (2 Front Steer + 8 Tandem Rear Duals) ---
  const wheelPivots = [];
  const wheelSpinners = [];
  const wheelConfigs = [
    [-1.06, R, frontZ,   0.34, -1, true,  'Front Left Steer Wheel'],
    [ 1.06, R, frontZ,   0.34,  1, true,  'Front Right Steer Wheel'],
    [-1.22, R, tandemZ1, 0.30, -1, false, 'Mid-Left Outer Dual Wheel'],
    [ 1.22, R, tandemZ1, 0.30,  1, false, 'Mid-Right Outer Dual Wheel'],
    [-0.86, R, tandemZ1, 0.30,  1, false, 'Mid-Left Inner Dual Wheel'],
    [ 0.86, R, tandemZ1, 0.30, -1, false, 'Mid-Right Inner Dual Wheel'],
    [-1.22, R, tandemZ2, 0.30, -1, false, 'Rear-Left Outer Dual Wheel'],
    [ 1.22, R, tandemZ2, 0.30,  1, false, 'Rear-Right Outer Dual Wheel'],
    [-0.86, R, tandemZ2, 0.30,  1, false, 'Rear-Left Inner Dual Wheel'],
    [ 0.86, R, tandemZ2, 0.30, -1, false, 'Rear-Right Inner Dual Wheel']
  ];

  for (const [wx, wy, wz, width, dishSide, isFront, studioName] of wheelConfigs) {
    const { steerPivot, spinGroup } = createWheelAssembly({
      radius: R,
      width,
      side: dishSide,
      isFront,
      isHeavy: true,
      tireMat,
      rimMat: chromeMat,
      rotorMat,
      caliperMat: null,
      darkMat: frameMat,
      studioName
    });
    steerPivot.position.set(wx, wy, wz);
    root.add(steerPivot);
    wheelPivots.push(steerPivot);
    wheelSpinners.push(spinGroup);
  }

  return {
    root,
    chassis,
    doorLeftPivot,
    doorRightPivot,
    wheelPivots,
    wheelSpinners,
    flameL: truckExL.flame,
    flameR: truckExR.flame,
    windowMaterial: glassMat,
    steeringPivot,
    name,
    isSupercar: false,
    isCoupe: false,
    isBus: false,
    isSemiTruck: true,
    headlightL,
    headlightR,
    carScale,
    wheelRadius: R,
    fifthWheelAnchor: new THREE.Vector3(0, fifthWheelY, fifthWheelZ),
    cameraSeat: new THREE.Vector3(-0.58, 2.26, 0.62),
    cameraYaw: yaw + Math.PI,
    cameraPitch: 0.22,
    cameraLookIdle: 2,
    lastCameraYaw: yaw
  };
}

export const build18WheelerMesh = buildSemiTruckMesh;

/**
 * 53-Foot Semi-Trailer (8 tandem dual wheels)
 * Aligns with `buildSemiTruckMesh().fifthWheelAnchor` via `kingpinAnchor`.
 */
export function buildTrailerMesh({
  name = 'SEMI TRAILER',
  bodyHex = 0xf8fafc,
  accentHex = 0xb91c1c,
  x = 0,
  y = 0.12,
  z = 0,
  yaw = 0,
  scale = TRAILER_DEFAULT_SCALE,
  hasReeferUnit = true,
  hasAeroSkirts = true,
  landingGearDown = false
} = {}) {
  const root = new THREE.Group();
  root.userData.studioName = name;
  const carScale = Number.isFinite(scale) && scale > 0.2 ? scale : TRAILER_DEFAULT_SCALE;
  root.scale.setScalar(carScale);
  root.position.set(x, Number.isFinite(y) ? y : 0.12, z);
  root.rotation.order = 'YXZ';
  root.rotation.y = yaw;

  const chassis = new THREE.Group();
  chassis.userData.studioName = 'Trailer Body & Frame';
  root.add(chassis);

  const bodyMat = makeMat(bodyHex, {
    isCarMetal: true,
    texType: 'metallicflake',
    repeatX: 10,
    repeatY: 4,
    metalness: 0.48,
    roughness: 0.82,
    clearcoat: 0.55,
    clearcoatRoughness: 0.92,
    envMapIntensity: 1.25,
    flatShading: false
  });
  bodyMat.roughnessMap = carBaseRough.tex;
  bodyMat.bumpMap = carScratchBumpTex;
  bodyMat.bumpScale = 0.01;
  bodyMat.needsUpdate = true;

  const accentMat = makeMat(accentHex, {
    isCarMetal: true,
    metalness: 0.65,
    roughness: 0.84,
    clearcoat: 0.72,
    clearcoatRoughness: 0.92,
    envMapIntensity: 1.35,
    flatShading: false
  });
  accentMat.roughnessMap = carBaseRough.tex;
  accentMat.bumpMap = carScratchBumpTex;
  accentMat.bumpScale = 0.009;
  accentMat.needsUpdate = true;

  const aluminumMat = makeMat(0xe2e8f0, {
    texType: 'brushedsteel',
    metalness: 0.88,
    roughness: 0.38,
    envMapIntensity: 1.6,
    flatShading: false
  });

  const interiorWallMat = makeMat(0xcbd5e1, { roughness: 0.86, metalness: 0.12, flatShading: false });
  const woodFloorMat = makeMat(0x78350f, { roughness: 0.90, metalness: 0.05, flatShading: false });
  const frameMat = makeMat(0x111827, { roughness: 0.72, metalness: 0.38, flatShading: false });
  const darkTrimMat = makeMat(0x1e293b, { roughness: 0.82, metalness: 0.20, flatShading: false });
  const tireMat = makeMat(0x111827, { roughness: 0.88, flatShading: false });
  const rotorMat = makeMat(0x94a3b8, { metalness: 0.85, roughness: 0.40, flatShading: false });
  const amberMat = makeMat(0xf59e0b, { emissive: 0xf59e0b, emissiveIntensity: 0.95 });
  const tlMat = makeMat(0xef4444, { emissive: 0xdc2626, emissiveIntensity: 0.95 });

  const R = 0.54;
  const halfLen = 6.30;
  const trailerLen = halfLen * 2;
  const halfW = 1.26;
  const wallThick = 0.08;
  const boxBottomY = 1.32;
  const boxHeight = 2.62;
  const boxTopY = boxBottomY + boxHeight;
  const boxCenterY = boxBottomY + boxHeight * 0.5;
  const kingpinZ = 5.15;
  const kingpinY = 1.24;
  const tandemZ1 = -4.25;
  const tandemZ2 = -5.55;

  // --- Hollow Dry-Van Box Shell (Visible Interior When Swing Doors Open) ---
  const cargoShell = new THREE.Group();
  cargoShell.userData.studioName = 'Cargo Box';

  const boxFloor = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2, 0.12, trailerLen), woodFloorMat);
  boxFloor.position.set(0, boxBottomY + 0.06, 0);
  boxFloor.receiveShadow = true;

  const boxRoof = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2, 0.10, trailerLen), aluminumMat);
  boxRoof.position.set(0, boxTopY - 0.05, 0);
  boxRoof.castShadow = true;

  const frontNoseWall = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2, boxHeight, 0.12), bodyMat);
  frontNoseWall.position.set(0, boxCenterY, halfLen - 0.06);
  frontNoseWall.castShadow = true;

  cargoShell.add(boxFloor, boxRoof, frontNoseWall);

  for (const side of [-1, 1]) {
    const outerWall = new THREE.Mesh(new THREE.BoxGeometry(wallThick * 0.5, boxHeight, trailerLen), bodyMat);
    outerWall.position.set(side * (halfW - wallThick * 0.25), boxCenterY, 0);
    outerWall.castShadow = true;
    outerWall.receiveShadow = true;

    const innerWall = new THREE.Mesh(new THREE.BoxGeometry(wallThick * 0.5, boxHeight - 0.20, trailerLen - 0.16), interiorWallMat);
    innerWall.position.set(side * (halfW - wallThick * 0.75), boxCenterY, 0.02);
    innerWall.receiveShadow = true;

    cargoShell.add(outerWall, innerWall);
  }
  chassis.add(cargoShell);

  // Extruded Aluminum Top & Bottom Perimeter Rails + Corrugated Ribs
  for (const side of [-1, 1]) {
    const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, trailerLen + 0.04), aluminumMat);
    topRail.position.set(side * halfW, boxTopY - 0.05, 0);

    const botRail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.18, trailerLen + 0.04), aluminumMat);
    botRail.position.set(side * halfW, boxBottomY + 0.06, 0);

    const liveryStripe = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.34, trailerLen - 0.06), accentMat);
    liveryStripe.position.set(side * (halfW + 0.008), boxBottomY + 1.16, 0);

    const upperAccent = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.10, trailerLen - 0.06), accentMat);
    upperAccent.position.set(side * (halfW + 0.008), boxBottomY + 1.44, 0);

    chassis.add(topRail, botRail, liveryStripe, upperAccent);

    // Vertical corrugated side ribs + amber/red DOT conspicuity markers
    for (let rz = -halfLen + 0.35; rz <= halfLen - 0.35; rz += 0.62) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.022, boxHeight - 0.30, 0.06), bodyMat);
      rib.position.set(side * (halfW + 0.005), boxCenterY, rz);
      chassis.add(rib);
    }

    for (const [mz, mat] of [[halfLen - 0.18, amberMat], [0, amberMat], [-halfLen + 0.18, tlMat]]) {
      const topMarker = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.06, 0.12), mat);
      topMarker.position.set(side * (halfW + 0.02), boxTopY - 0.06, mz);
      const botMarker = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.06, 0.12), mat);
      botMarker.position.set(side * (halfW + 0.02), boxBottomY + 0.06, mz);
      chassis.add(topMarker, botMarker);
    }
  }

  // Front Nose Corner Posts, Gladhand Receptacle & Optional Reefer Unit
  for (const side of [-1, 1]) {
    const frontPost = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, boxHeight, 12), aluminumMat);
    frontPost.position.set(side * (halfW - 0.04), boxCenterY, halfLen - 0.04);
    chassis.add(frontPost);
  }

  const gladhandBox = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.12), aluminumMat);
  gladhandBox.position.set(0, boxBottomY + 0.42, halfLen + 0.05);
  const redPort = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.08, 10), makeMat(0xdc2626));
  redPort.rotation.x = Math.PI / 2;
  redPort.position.set(-0.12, boxBottomY + 0.42, halfLen + 0.11);
  const bluePort = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.08, 10), makeMat(0x2563eb));
  bluePort.rotation.x = Math.PI / 2;
  bluePort.position.set(0.12, boxBottomY + 0.42, halfLen + 0.11);
  chassis.add(gladhandBox, redPort, bluePort);

  if (hasReeferUnit) {
    const reeferGroup = new THREE.Group();
    reeferGroup.userData.studioName = 'Refrigeration Unit';
    reeferGroup.position.set(0, boxTopY - 0.72, halfLen + 0.22);

    const reeferHousing = new THREE.Mesh(new THREE.BoxGeometry(1.48, 1.18, 0.44), aluminumMat);
    reeferHousing.castShadow = true;
    const reeferGrille = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.72, 0.46), darkTrimMat);
    reeferGrille.position.y = 0.08;
    const reeferBadge = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.12, 0.47), accentMat);
    reeferBadge.position.y = -0.40;
    reeferGroup.add(reeferHousing, reeferGrille, reeferBadge);
    chassis.add(reeferGroup);
  }

  // --- Undercarriage, Kingpin Plate, Landing Gear & Side Aero Skirts ---
  const upperCouplerPlate = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.08, 2.10), frameMat);
  upperCouplerPlate.position.set(0, boxBottomY - 0.04, kingpinZ - 0.15);
  const kingpin = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.14, 12), aluminumMat);
  kingpin.userData.studioName = 'Kingpin';
  kingpin.position.set(0, kingpinY - 0.05, kingpinZ);
  chassis.add(upperCouplerPlate, kingpin);

  // Longitudinal I-Beam Frame Rails & Crossmembers
  for (const side of [-1, 1]) {
    const subRail = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.22, trailerLen - 0.60), frameMat);
    subRail.position.set(side * 0.54, boxBottomY - 0.14, -0.10);
    chassis.add(subRail);
  }
  for (let bz = -halfLen + 0.50; bz <= halfLen - 0.50; bz += 0.90) {
    const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.12, 0.08), frameMat);
    crossBeam.position.set(0, boxBottomY - 0.08, bz);
    chassis.add(crossBeam);
  }

  // Crank-Down Landing Gear Legs & Sand Shoes
  const landingGearGroup = new THREE.Group();
  landingGearGroup.userData.studioName = 'Landing Gear';
  const lgBottomY = landingGearDown ? 0.04 : 0.66;
  const lgTopY = boxBottomY - 0.10;
  const lgHeight = lgTopY - lgBottomY;
  const lgZ = 2.85;

  for (const side of [-1, 1]) {
    const legOuter = new THREE.Mesh(new THREE.BoxGeometry(0.14, lgHeight * 0.62, 0.14), frameMat);
    legOuter.position.set(side * 0.72, lgTopY - lgHeight * 0.31, lgZ);
    const legInner = new THREE.Mesh(new THREE.BoxGeometry(0.10, lgHeight * 0.55, 0.10), aluminumMat);
    legInner.position.set(side * 0.72, lgBottomY + lgHeight * 0.275, lgZ);
    const sandShoe = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 0.32), frameMat);
    sandShoe.position.set(side * 0.72, lgBottomY, lgZ);
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.92, 8), frameMat);
    strut.rotation.x = 0.72;
    strut.position.set(side * 0.72, lgTopY - 0.28, lgZ + 0.34);
    landingGearGroup.add(legOuter, legInner, sandShoe, strut);
  }
  const crankShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.66, 8), aluminumMat);
  crankShaft.rotation.z = Math.PI / 2;
  crankShaft.position.set(0.06, lgTopY - 0.26, lgZ);
  const crankHandle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.26, 0.04), aluminumMat);
  crankHandle.position.set(0.90, lgTopY - 0.36, lgZ);
  landingGearGroup.add(crankShaft, crankHandle);
  chassis.add(landingGearGroup);

  // Side Aerodynamic Trailer Skirts
  if (hasAeroSkirts) {
    const skirtLen = 5.40;
    const skirtZ = -0.35;
    for (const side of [-1, 1]) {
      const skirtPanel = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.62, skirtLen), bodyMat);
      skirtPanel.userData.studioName = side < 0 ? 'Left Aero Skirt' : 'Right Aero Skirt';
      skirtPanel.position.set(side * (halfW - 0.04), boxBottomY - 0.38, skirtZ);
      skirtPanel.rotation.z = -side * 0.08;
      skirtPanel.castShadow = true;

      const skirtBottomEdge = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, skirtLen), darkTrimMat);
      skirtBottomEdge.position.set(side * (halfW - 0.06), boxBottomY - 0.68, skirtZ);
      chassis.add(skirtPanel, skirtBottomEdge);
    }
  }

  // Tandem Axle Housings & Mudflaps
  for (const tz of [tandemZ1, tandemZ2]) {
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 1.92, 12), frameMat);
    axle.rotation.z = Math.PI / 2;
    axle.position.set(0, R, tz);
    chassis.add(axle);
  }

  for (const side of [-1, 1]) {
    const mudflap = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.66, 0.025), frameMat);
    mudflap.position.set(side * 1.04, 0.48, -6.18);
    const flapReflector = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.05, 0.032), tlMat);
    flapReflector.position.set(side * 1.04, 0.78, -6.18);
    chassis.add(mudflap, flapReflector);
  }

  // --- Rear Door Surround Frame & Swing Barn Doors ---
  const rearHeader = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.04, 0.14, 0.14), aluminumMat);
  rearHeader.position.set(0, boxTopY - 0.05, -halfLen + 0.02);
  const rearSill = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.04, 0.16, 0.14), aluminumMat);
  rearSill.position.set(0, boxBottomY + 0.06, -halfLen + 0.02);
  chassis.add(rearHeader, rearSill);

  for (const side of [-1, 1]) {
    const rearPost = new THREE.Mesh(new THREE.BoxGeometry(0.12, boxHeight + 0.04, 0.14), aluminumMat);
    rearPost.position.set(side * (halfW - 0.04), boxCenterY, -halfLen + 0.02);
    chassis.add(rearPost);
  }

  function buildTrailerDoor(side) {
    const doorW = halfW - 0.10;
    const pivot = new THREE.Group();
    pivot.userData.studioName = side < 0 ? 'Rear Left Swing Door' : 'Rear Right Swing Door';
    pivot.position.set(side * (halfW - 0.08), boxCenterY, -halfLen - 0.04);

    const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(doorW, boxHeight - 0.24, 0.06), bodyMat);
    doorPanel.position.set(-side * (doorW * 0.5), 0, 0);
    doorPanel.castShadow = true;

    const lockRod = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, boxHeight - 0.18, 10), aluminumMat);
    lockRod.position.set(-side * (doorW - 0.22), 0, -0.045);

    const latchHandle = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.04, 0.04), aluminumMat);
    latchHandle.position.set(-side * (doorW - 0.32), -0.34, -0.055);

    for (const hy of [-0.95, -0.32, 0.32, 0.95]) {
      const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.06, 0.04), aluminumMat);
      hinge.position.set(-side * 0.06, hy, -0.04);
      pivot.add(hinge);
    }

    pivot.add(doorPanel, lockRod, latchHandle);
    return pivot;
  }

  const doorLeftPivot = buildTrailerDoor(-1);
  const doorRightPivot = buildTrailerDoor(1);
  chassis.add(doorLeftPivot, doorRightPivot);

  // Rear Bumper, DOT Underride Guard & Taillights
  const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.06, 0.24, 0.18), aluminumMat);
  rearBumper.position.set(0, boxBottomY - 0.10, -halfLen - 0.04);

  const underrideBar = new THREE.Mesh(new THREE.BoxGeometry(2.28, 0.12, 0.10), frameMat);
  underrideBar.userData.studioName = 'DOT Underride Guard';
  underrideBar.position.set(0, 0.54, -halfLen - 0.04);
  chassis.add(rearBumper, underrideBar);

  for (const side of [-1, 1]) {
    const verticalStrut = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.68, 0.10), frameMat);
    verticalStrut.position.set(side * 0.86, 0.86, -halfLen - 0.04);
    chassis.add(verticalStrut);

    for (const offX of [0.74, 0.96]) {
      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.08, 12), tlMat);
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(side * offX, boxBottomY - 0.10, -halfLen - 0.11);
      chassis.add(lamp);
    }
  }

  // --- 8 Heavy Wheels (2 Tandem Dual Axles) ---
  const wheelPivots = [];
  const wheelSpinners = [];
  const trailerWheelConfigs = [
    [-1.22, R, tandemZ1, 0.30, -1, 'Trailer Mid-Left Outer Dual Wheel'],
    [ 1.22, R, tandemZ1, 0.30,  1, 'Trailer Mid-Right Outer Dual Wheel'],
    [-0.86, R, tandemZ1, 0.30,  1, 'Trailer Mid-Left Inner Dual Wheel'],
    [ 0.86, R, tandemZ1, 0.30, -1, 'Trailer Mid-Right Inner Dual Wheel'],
    [-1.22, R, tandemZ2, 0.30, -1, 'Trailer Rear-Left Outer Dual Wheel'],
    [ 1.22, R, tandemZ2, 0.30,  1, 'Trailer Rear-Right Outer Dual Wheel'],
    [-0.86, R, tandemZ2, 0.30,  1, 'Trailer Rear-Left Inner Dual Wheel'],
    [ 0.86, R, tandemZ2, 0.30, -1, 'Trailer Rear-Right Inner Dual Wheel']
  ];

  for (const [wx, wy, wz, width, dishSide, studioName] of trailerWheelConfigs) {
    const { steerPivot, spinGroup } = createWheelAssembly({
      radius: R,
      width,
      side: dishSide,
      isFront: false,
      isHeavy: true,
      tireMat,
      rimMat: aluminumMat,
      rotorMat,
      caliperMat: null,
      darkMat: frameMat,
      studioName
    });
    steerPivot.position.set(wx, wy, wz);
    root.add(steerPivot);
    wheelPivots.push(steerPivot);
    wheelSpinners.push(spinGroup);
  }

  return {
    root,
    chassis,
    doorLeftPivot,
    doorRightPivot,
    landingGearGroup,
    wheelPivots,
    wheelSpinners,
    flameL: null,
    flameR: null,
    windowMaterial: null,
    steeringPivot: null,
    name,
    isSupercar: false,
    isCoupe: false,
    isBus: false,
    isSemiTruck: false,
    isTrailer: true,
    carScale,
    wheelRadius: R,
    kingpinAnchor: new THREE.Vector3(0, kingpinY, kingpinZ)
  };
}

export function buildMotorcycleMesh({
  name = 'MOTORBIKE',
  bodyHex = 0xdc2626,
  accentHex = 0xf8fafc,
  x = 0,
  y = 0.12,
  z = 0,
  yaw = 0,
  scale = DEFAULT_SCALE
} = {}) {
  const root = new THREE.Group();
  root.userData.studioName = name;
  const carScale = Number.isFinite(scale) && scale > 0.2 ? scale : DEFAULT_SCALE;
  root.scale.setScalar(carScale);
  root.position.set(x, Number.isFinite(y) ? y : 0.12, z);
  root.rotation.order = 'YXZ';
  root.rotation.y = yaw;

  const chassis = new THREE.Group();
  chassis.userData.studioName = 'Chassis';
  root.add(chassis);

  const bodyMat = makeMat(bodyHex, {
    isCarMetal: true,
    texType: 'metallicflake',
    repeatX: 4,
    repeatY: 4,
    metalness: 0.72,
    roughness: 0.86,
    clearcoat: 0.86,
    clearcoatRoughness: 0.94,
    envMapIntensity: 1.5,
    flatShading: false
  });
  bodyMat.roughnessMap = carBaseRough.tex;
  bodyMat.clearcoatRoughnessMap = carClearcoatRough.tex;
  bodyMat.bumpMap = carScratchBumpTex;
  bodyMat.bumpScale = 0.01;
  bodyMat.needsUpdate = true;

  const accentMat = makeMat(accentHex, {
    isCarMetal: true,
    metalness: 0.74,
    roughness: 0.86,
    clearcoat: 0.85,
    clearcoatRoughness: 0.94,
    envMapIntensity: 1.45,
    flatShading: false
  });
  accentMat.roughnessMap = carBaseRough.tex;
  accentMat.clearcoatRoughnessMap = carClearcoatRough.tex;
  accentMat.bumpMap = carScratchBumpTex;
  accentMat.bumpScale = 0.009;
  accentMat.needsUpdate = true;

  const chromeMat = makeMat(0xf8fafc, {
    texType: 'brushedsteel',
    metalness: 0.92,
    roughness: 0.42,
    envMapIntensity: 1.7,
    flatShading: false
  });
  chromeMat.roughnessMap = carBaseRough.tex;
  chromeMat.bumpMap = carScratchBumpTex;
  chromeMat.bumpScale = 0.006;
  chromeMat.needsUpdate = true;

  const darkTrimMat = makeMat(0x1e293b, { roughness: 0.78, metalness: 0.22, flatShading: false });
  const tireMat = makeMat(0x111827, { roughness: 0.85, flatShading: false });
  const rotorMat = makeMat(0x94a3b8, { metalness: 0.88, roughness: 0.35, flatShading: false });
  const leatherMat = makeMat(0x1e293b, { roughness: 0.68, metalness: 0.08, flatShading: false });

  const glassMat = makeMat(0x38bdf8, {
    metalness: 0.25,
    roughness: 0.14,
    clearcoat: 0.60,
    envMapIntensity: 0.95,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    side: THREE.DoubleSide,
    flatShading: false
  });

  const mirrorGlassMat = makeMat(0xe2e8f0, {
    metalness: 0.96,
    roughness: 0.08,
    envMapIntensity: 1.8,
    flatShading: false
  });

  // Frame
  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(0.12, 0.12, 1.6),
    darkTrimMat
  );
  frame.position.set(0, 0.85, 0);
  frame.castShadow = true;
  chassis.add(frame);

  // Fuel tank
  const tankShape = new THREE.Shape();
  tankShape.moveTo(-0.28, -0.4);
  tankShape.lineTo(0.28, -0.4);
  tankShape.lineTo(0.34, 0.1);
  tankShape.quadraticCurveTo(0, 0.5, -0.34, 0.1);
  tankShape.closePath();

  const fuelTank = new THREE.Mesh(
    extrudeSideProfile(tankShape, 0.34, { bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 3 }),
    bodyMat
  );
  fuelTank.position.set(0, 1.05, -0.1);
  fuelTank.rotation.x = -0.15;
  fuelTank.castShadow = true;
  chassis.add(fuelTank);

  // Seat
  const seat = new THREE.Mesh(
    new THREE.BoxGeometry(0.24, 0.06, 0.9),
    leatherMat
  );
  seat.position.set(0, 1.18, -0.05);
  seat.castShadow = true;
  chassis.add(seat);

  // Pillion (passenger) seat
  const pillion = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.05, 0.45),
    leatherMat
  );
  pillion.position.set(0, 1.15, 0.55);
  pillion.castShadow = true;
  chassis.add(pillion);

  // Engine
  const engine = new THREE.Mesh(
    new THREE.BoxGeometry(0.5, 0.4, 0.5),
    darkTrimMat
  );
  engine.position.set(0, 0.75, -0.3);
  engine.castShadow = true;
  chassis.add(engine);

  const engineDetail = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.08, 0.4, 12),
    chromeMat
  );
  engineDetail.rotation.z = Math.PI / 2;
  engineDetail.position.set(0, 0.75, -0.3);
  chassis.add(engineDetail);

  // Exhaust
  const exhaust = new THREE.Mesh(
    new THREE.CylinderGeometry(0.05, 0.05, 0.6, 12),
    chromeMat
  );
  exhaust.rotation.z = Math.PI / 2;
  exhaust.position.set(0.28, 0.55, -0.55);
  chassis.add(exhaust);

  // Front forks
  const forkL = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035, 0.035, 0.7, 10),
    chromeMat
  );
  forkL.position.set(-0.14, 1.05, 0.85);
  forkL.rotation.x = -0.1;
  chassis.add(forkL);

  const forkR = forkL.clone();
  forkR.position.x = 0.14;
  chassis.add(forkR);

  // Front wheel
  const frontWheel = new THREE.Mesh(getUnitTireGeo(), tireMat);
  frontWheel.scale.set(0.14, 0.52, 0.52);
  frontWheel.position.set(0, 0.52, 1.05);
  frontWheel.rotation.z = Math.PI / 2;
  frontWheel.castShadow = true;
  frontWheel.receiveShadow = true;
  chassis.add(frontWheel);

  const frontRim = new THREE.Mesh(getUnitRimBarrelGeo(), chromeMat);
  frontRim.scale.set(0.14, 0.5, 0.5);
  frontRim.position.set(0, 0.52, 1.05);
  frontRim.rotation.z = Math.PI / 2;
  chassis.add(frontRim);

  const frontBrake = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.22, 0.04, 16),
    rotorMat
  );
  frontBrake.rotation.z = Math.PI / 2;
  frontBrake.position.set(0, 0.52, 1.05);
  chassis.add(frontBrake);

  // Rear wheel
  const rearWheel = new THREE.Mesh(getUnitTireGeo(), tireMat);
  rearWheel.scale.set(0.16, 0.56, 0.56);
  rearWheel.position.set(0, 0.56, -0.75);
  rearWheel.rotation.z = Math.PI / 2;
  rearWheel.castShadow = true;
  rearWheel.receiveShadow = true;
  chassis.add(rearWheel);

  const rearRim = new THREE.Mesh(getUnitRimBarrelGeo(), chromeMat);
  rearRim.scale.set(0.16, 0.54, 0.54);
  rearRim.position.set(0, 0.56, -0.75);
  rearRim.rotation.z = Math.PI / 2;
  chassis.add(rearRim);

  const rearSprocket = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.18, 0.05, 16),
    darkTrimMat
  );
  rearSprocket.rotation.z = Math.PI / 2;
  rearSprocket.position.set(0, 0.56, -0.75);
  chassis.add(rearSprocket);

  // Handlebars
  const handlebar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015, 0.015, 0.5, 8),
    chromeMat
  );
  handlebar.position.set(0, 1.35, 0.95);
  chassis.add(handlebar);

  const gripL = new THREE.Mesh(
    new THREE.CylinderGeometry(0.025, 0.025, 0.12, 8),
    leatherMat
  );
  gripL.position.set(-0.26, 1.35, 0.95);
  chassis.add(gripL);

  const gripR = gripL.clone();
  gripR.position.x = 0.26;
  chassis.add(gripR);

  // Mirrors
  for (const side of [-1, 1]) {
    const mirrorStem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.012, 0.18, 8),
      chromeMat
    );
    mirrorStem.position.set(side * 0.28, 1.42, 0.95);
    mirrorStem.rotation.z = side * 0.3;
    chassis.add(mirrorStem);

    const mirrorGlass = new THREE.Mesh(
      new THREE.CircleGeometry(0.04, 10),
      mirrorGlassMat
    );
    mirrorGlass.position.set(side * 0.28, 1.52, 0.95);
    mirrorGlass.rotation.y = side * Math.PI;
    chassis.add(mirrorGlass);
  }

  // Front fender
  const frontFender = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, 0.12, 0.4),
    bodyMat
  );
  frontFender.position.set(0, 0.72, 1.05);
  frontFender.castShadow = true;
  chassis.add(frontFender);

  // Rear fender
  const rearFender = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, 0.12, 0.5),
    bodyMat
  );
  rearFender.position.set(0, 0.72, -0.75);
  rearFender.castShadow = true;
  chassis.add(rearFender);

  // License plate
  const plate = new THREE.Mesh(
    new THREE.BoxGeometry(0.18, 0.06, 0.02),
    chromeMat
  );
  plate.position.set(0, 0.45, -1.05);
  chassis.add(plate);

  // Headlight
  const headlight = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.08, 0.1, 12),
    glassMat
  );
  headlight.rotation.z = Math.PI / 2;
  headlight.position.set(0, 0.85, 1.15);
  headlight.visible = false;
  chassis.add(headlight);

  // Taillight
  const taillight = new THREE.Mesh(
    new THREE.BoxGeometry(0.12, 0.05, 0.02),
    makeMat(0xef4444, { emissive: 0xdc2626, emissiveIntensity: 0.9 })
  );
  taillight.position.set(0, 0.6, -1.05);
  chassis.add(taillight);

  // Turn signals
  for (const side of [-1, 1]) {
    const signal = new THREE.Mesh(
      new THREE.BoxGeometry(0.03, 0.03, 0.02),
      makeMat(0xf59e0b, { emissive: 0xf59e0b, emissiveIntensity: 0.7 })
    );
    signal.position.set(side * 0.22, 0.75, 1.05);
    chassis.add(signal);
  }

  return {
    root,
    chassis,
    doorLeftPivot: null,
    doorRightPivot: null,
    wheelPivots: [],
    wheelSpinners: [frontWheel, rearWheel],
    flameL: null,
    flameR: null,
    windowMaterial: glassMat,
    steeringPivot: null,
    name,
    isSupercar: false,
    isCoupe: false,
    isBus: false,
    isSemiTruck: false,
    isTrailer: false,
    isMotorcycle: true,
    headlightL: headlight,
    headlightR: null,
    carScale,
    wheelRadius: 0.52,
    cameraSeat: new THREE.Vector3(0, 1.18, -0.05),
    cameraYaw: yaw + Math.PI,
    cameraPitch: 0.15,
    cameraLookIdle: 2,
    lastCameraYaw: yaw
  };
}

/**
 * Aligns a trailer's `kingpinAnchor` directly onto a semi-truck's `fifthWheelAnchor`.
 */
export function coupleTrailerToTruck(truck, trailer, articulationYaw = 0) {
  if (!truck?.root || !trailer?.root || !truck.fifthWheelAnchor || !trailer.kingpinAnchor) return;
  truck.root.updateMatrixWorld(true);
  const worldHitch = truck.fifthWheelAnchor.clone().applyMatrix4(truck.root.matrixWorld);
  const trailerYaw = truck.root.rotation.y + articulationYaw;
  trailer.root.rotation.y = trailerYaw;

  const kpOffset = trailer.kingpinAnchor.clone()
    .multiplyScalar(trailer.carScale || 1)
    .applyAxisAngle(_upAxis, trailerYaw);

  trailer.root.position.subVectors(worldHitch, kpOffset);
  trailer.root.updateMatrixWorld(true);
}

/**
 * Cheap silhouette used as a distance LOD stand-in for a full vehicle.
 * A couple of boxes read as the correct shape through fog at range, for a
 * fraction of the draw cost of the detailed mesh.
 */
export function buildVehicleLodProxy({
  bodyHex = 0xdc2626,
  accentHex = 0x0f172a,
  isBus = false,
  isSemiTruck = false,
  isTrailer = false,
  isSupercar = false,
  isMotorcycle = false,
  carScale = DEFAULT_SCALE
} = {}) {
  const g = new THREE.Group();
  g.userData.studioName = 'Vehicle LOD proxy';

  const bodyMat = makeMat(bodyHex, { roughness: 0.72, metalness: 0.2, flatShading: true });
  const cabMat = makeMat(accentHex, { roughness: 0.5, metalness: 0.3, flatShading: true });

  let bodyW, bodyH, bodyL, bodyY, cabW, cabH, cabL, cabY, cabZ;
  if (isBus) {
    bodyW = 2.4; bodyH = 2.5; bodyL = 8.6; bodyY = 1.5;
    cabW = 2.2; cabH = 0.35; cabL = 8.2; cabY = 2.85; cabZ = 0;
  } else if (isTrailer) {
    bodyW = 2.5; bodyH = 2.8; bodyL = 12.4; bodyY = 2.0;
    cabW = 2.4; cabH = 0.4; cabL = 12.0; cabY = 3.5; cabZ = 0;
  } else if (isSemiTruck) {
    bodyW = 2.4; bodyH = 2.6; bodyL = 7.6; bodyY = 1.6;
    cabW = 2.2; cabH = 1.2; cabL = 2.4; cabY = 2.4; cabZ = 1.4;
  } else if (isSupercar) {
    bodyW = 2.0; bodyH = 0.8; bodyL = 4.5; bodyY = 0.7;
    cabW = 1.5; cabH = 0.55; cabL = 2.1; cabY = 1.28; cabZ = -0.2;
  } else if (isMotorcycle) {
    bodyW = 0.9; bodyH = 1.1; bodyL = 2.2; bodyY = 0.75;
    cabW = 0.5; cabH = 0.35; cabL = 0.9; cabY = 1.15; cabZ = 0;
  } else {
    bodyW = 2.1; bodyH = 0.95; bodyL = 4.6; bodyY = 0.78;
    cabW = 1.6; cabH = 0.7; cabL = 2.3; cabY = 1.4; cabZ = -0.2;
  }

  const body = new THREE.Mesh(new THREE.BoxGeometry(bodyW, bodyH, bodyL), bodyMat);
  body.position.set(0, bodyY, 0);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(cabW, cabH, cabL), cabMat);
  cab.position.set(0, cabY, cabZ);
  g.add(body, cab);

  g.scale.setScalar(carScale);
  return g;
}

export function buildEntryProxyMesh() {
  const pp = levelData?.params?.player || {};
  const toHex = (c, d) => (c === undefined || c === null || c === '')
    ? d
    : (typeof c === 'number' ? c : new THREE.Color(c).getHex());
  const shirtMat = makeMat(toHex(pp.bodyColor, 0x1e293b));
  const pantsMat = makeMat(toHex(pp.accentColor, 0x0f172a));
  const skinMat = makeMat(0xe2a87e);

  const rig = new THREE.Group();
  const hip = new THREE.Group();
  hip.position.y = 0.88;
  rig.add(hip);

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.54, 0.22), shirtMat);
  torso.position.y = 0.27;
  torso.castShadow = true;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.27, 0.25), skinMat);
  head.position.y = 0.70;
  head.castShadow = true;
  const hair = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.09, 0.27), pantsMat);
  hair.position.y = 0.82;

  const armL = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.46, 0.11), shirtMat);
  armL.position.set(-0.30, 0.28, 0.04);
  armL.rotation.x = -0.35;
  const armR = armL.clone();
  armR.position.x = 0.30;

  const legL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.70, 0.14), pantsMat);
  legL.position.set(-0.12, -0.35, 0);
  legL.castShadow = true;
  const legR = legL.clone();
  legR.position.x = 0.12;

  hip.add(torso, head, hair, armL, armR, legL, legR);
  return { rig, hip, legL, legR };
}
