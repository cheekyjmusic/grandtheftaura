import * as THREE from 'three';
import {
  batchStaticGroup,
  definePalette,
  geo,
  makeBox,
  makeMesh,
  registerBuilder,
  reserveFootprint,
  resolveMat,
  signBoxMaterials
} from '../worldkit.js';
import {
  addDriveableRamp,
  addWorldBox,
  aviationBeacons,
  enterableZones
} from '../state.js';

definePalette({
  precinctStone:   { hex: 0xd6d3d1, texType: 'concrete', repeatX: 6, repeatY: 4, roughness: 0.78 },
  precinctTrim:    { hex: 0x1e3a8a, roughness: 0.42, metalness: 0.25 },
  precinctBlue:    { hex: 0x2563eb, emissive: 0x1d4ed8, emissiveIntensity: 0.45, roughness: 0.3 },
  precinctPlinth:  { hex: 0x334155, texType: 'granite', repeatX: 6, repeatY: 2, roughness: 0.35 },
  lobbyTile:       { hex: 0xe2e8f0, texType: 'marble', repeatX: 8, repeatY: 8, roughness: 0.22 },
  interiorWall:    { hex: 0xf1f5f9, roughness: 0.85 },
  wainscot:        { hex: 0x475569, roughness: 0.65 },
  cellSteel:       { hex: 0x64748b, metalness: 0.82, roughness: 0.28 },
  lockerNavy:      { hex: 0x1e293b, metalness: 0.55, roughness: 0.42 },
  deskOak:         { hex: 0x92400e, texType: 'wood', repeatX: 2, repeatY: 2, roughness: 0.65 },
  corkBoard:       { hex: 0xb45309, roughness: 0.92 },
  screenGlow:      { hex: 0x0ea5e9, emissive: 0x0284c7, emissiveIntensity: 0.65, roughness: 0.2 },
  ceilingPanel:    { hex: 0xf8fafc, emissive: 0xe0f2fe, emissiveIntensity: 0.55, roughness: 0.3 },
  helipadAsphalt:  { hex: 0x1e293b, texType: 'asphalt', repeatX: 4, repeatY: 4, roughness: 0.88 }
});

/**
 * Builds the Sunnyvale Police Precinct (exterior + 2-story interior + rooftop helipad).
 * Default orientation faces +Z (front entrance at local z = +12.5).
 * Footprint: 34m (W) x 26m (D).
 */
export function buildPoliceStation(row = {}, ctx = {}) {
  const xf = ctx.xf || {
    x: row.at?.[0] ?? 0,
    y: row.at?.[2] ?? row.y ?? 0,
    z: row.at?.[1] ?? 0,
    ry: row.ry ?? 0,
    s: row.s ?? 1
  };

  // Snap collider rotation to nearest 90° increment so AABBs stay axis-aligned
  const snappedRy = Math.round(xf.ry / (Math.PI / 2)) * (Math.PI / 2);
  const cosR = Math.cos(snappedRy);
  const sinR = Math.sin(snappedRy);
  const scale = xf.s || 1;

  const root = new THREE.Group();
  root.position.set(xf.x, xf.y, xf.z);
  root.rotation.y = snappedRy;
  root.scale.setScalar(scale);
  root.userData.studioName = row.name || 'Sunnyvale Police Precinct';

  const boxes = [];

  // Transform a local AABB into world space and register it in worldBoxes
  const addLocalBox = (lx0, lx1, ly0, ly1, lz0, lz1, tag = 'police_station', climbable = false) => {
    const x0 = Math.min(lx0, lx1) * scale;
    const x1 = Math.max(lx0, lx1) * scale;
    const z0 = Math.min(lz0, lz1) * scale;
    const z1 = Math.max(lz0, lz1) * scale;

    const wx0 = xf.x + x0 * cosR + z0 * sinR;
    const wz0 = xf.z - x0 * sinR + z0 * cosR;
    const wx1 = xf.x + x1 * cosR + z1 * sinR;
    const wz1 = xf.z - x1 * sinR + z1 * cosR;

    const wy0 = xf.y + Math.min(ly0, ly1) * scale;
    const wy1 = xf.y + Math.max(ly0, ly1) * scale;

    const b = addWorldBox(
      Math.min(wx0, wx1), Math.max(wx0, wx1),
      wy0, wy1,
      Math.min(wz0, wz1), Math.max(wz0, wz1),
      tag,
      climbable
    );
    boxes.push(b);
    return b;
  };

  // Transform a local sloped ramp/stairway into a world-space driveableRamp
  const addLocalRamp = (lx0, lx1, lz0, lz1, startY, endY, localAxis = 'z') => {
    const x0 = Math.min(lx0, lx1) * scale;
    const x1 = Math.max(lx0, lx1) * scale;
    const z0 = Math.min(lz0, lz1) * scale;
    const z1 = Math.max(lz0, lz1) * scale;

    const wx0 = xf.x + x0 * cosR + z0 * sinR;
    const wz0 = xf.z - x0 * sinR + z0 * cosR;
    const wx1 = xf.x + x1 * cosR + z1 * sinR;
    const wz1 = xf.z - x1 * sinR + z1 * cosR;

    const minX = Math.min(wx0, wx1);
    const maxX = Math.max(wx0, wx1);
    const minZ = Math.min(wz0, wz1);
    const maxZ = Math.max(wz0, wz1);

    const quarterTurns = ((Math.round(snappedRy / (Math.PI / 2)) % 4) + 4) % 4;
    const rotatedAxis = (quarterTurns % 2 === 1)
      ? (localAxis === 'z' ? 'x' : 'z')
      : localAxis;

    // Determine whether world coordinate increases in the direction of endY
    const pStartX = xf.x + (localAxis === 'x' ? x0 : 0) * cosR + (localAxis === 'z' ? z0 : 0) * sinR;
    const pStartZ = xf.z - (localAxis === 'x' ? x0 : 0) * sinR + (localAxis === 'z' ? z0 : 0) * cosR;
    const pEndX   = xf.x + (localAxis === 'x' ? x1 : 0) * cosR + (localAxis === 'z' ? z1 : 0) * sinR;
    const pEndZ   = xf.z - (localAxis === 'x' ? x1 : 0) * sinR + (localAxis === 'z' ? z1 : 0) * cosR;

    const increasing = rotatedAxis === 'z' ? (pEndZ >= pStartZ) : (pEndX >= pStartX);

    return addDriveableRamp({
      minX,
      maxX,
      minZ,
      maxZ,
      startY: xf.y + (increasing ? startY : endY) * scale,
      endY: xf.y + (increasing ? endY : startY) * scale,
      axis: rotatedAxis,
      dir: increasing ? 1 : -1
    });
  };

  // Helper that places both the visual mesh and matching local collider
  const solidPart = (w, h, d, x, y, z, mat, opts = {}) => {
    const m = makeBox(root, w, h, d, x, y, z, mat, opts);
    if (opts.solid !== false) {
      addLocalBox(
        x - w / 2, x + w / 2,
        y - h / 2, y + h / 2,
        z - d / 2, z + d / 2,
        opts.tag || 'police_station',
        !!opts.climbable
      );
    }
    return m;
  };

  // Materials
  const mStone     = resolveMat('precinctStone');
  const mTrim      = resolveMat('precinctTrim');
  const mBlueGlow  = resolveMat('precinctBlue');
  const mPlinth    = resolveMat('precinctPlinth');
  const mFloor     = resolveMat('lobbyTile');
  const mWall      = resolveMat('interiorWall');
  const mWainscot  = resolveMat('wainscot');
  const mSteel     = resolveMat('cellSteel');
  const mLocker    = resolveMat('lockerNavy');
  const mOak       = resolveMat('deskOak');
  const mCork      = resolveMat('corkBoard');
  const mScreen    = resolveMat('screenGlow');
  const mCeiling   = resolveMat('ceilingPanel');
  const mHelipad   = resolveMat('helipadAsphalt');
  const mGlass     = resolveMat('glass');
  const mDark      = resolveMat('dark');
  const mGold      = resolveMat('gold');
  const mWhite     = resolveMat('white');
  const mRed       = resolveMat('red');

  // Dimensions
  const W = 33.0;          // X: -16.5 to +16.5
  const D = 25.0;          // Z: -12.5 to +12.5
  const FLOOR1_Y = 0.36;   // Ground floor top surface
  const FLOOR2_Y = 4.60;   // Second floor top surface
  const ROOF_Y   = 8.80;   // Roof deck top surface

  // ===========================================================================
  // 1. FOUNDATION PLINTH, ENTRY STEPS & ACCESSIBLE RAMP
  // ===========================================================================
  solidPart(W + 1.2, FLOOR1_Y, D + 1.2, 0, FLOOR1_Y / 2, 0, mPlinth, { recv: true });
  // Polished interior ground floor overlay
  makeBox(root, W - 0.6, 0.02, D - 0.6, 0, FLOOR1_Y + 0.01, 0, mFloor, { recv: true });

  // Front entrance landing & stepped approach (Z = +12.5 to +15.2)
  solidPart(6.8, FLOOR1_Y, 1.4, 0, FLOOR1_Y / 2, 13.5, mPlinth, { recv: true });
  solidPart(6.8, FLOOR1_Y * 0.55, 0.9, 0, FLOOR1_Y * 0.275, 14.65, mPlinth, { recv: true });

  // Side wheelchair/vehicle-smooth ramp into front plaza (X = +3.4 to +6.2, Z = 13.0 to 15.2)
  makeBox(root, 2.6, 0.16, 2.2, 4.7, 0.14, 14.0, mPlinth, { rx: 0.12, recv: true });
  addLocalRamp(3.4, 6.0, 12.9, 15.1, FLOOR1_Y, 0.06, 'z');

  // ===========================================================================
  // 2. EXTERIOR SHELL & WINDOWS (GROUND + SECOND FLOOR)
  // ===========================================================================
  const wallT = 0.6;
  const fullH = ROOF_Y - FLOOR1_Y;
  const midY  = FLOOR1_Y + fullH / 2;

  // Rear wall (North, Z = -12.2)
  solidPart(W, fullH, wallT, 0, midY, -12.2, mStone, { cast: true, recv: true });

  // West & East exterior side walls (with recessed window bays)
  solidPart(wallT, fullH, D, -16.2, midY, 0, mStone, { cast: true, recv: true });
  solidPart(wallT, fullH, D,  16.2, midY, 0, mStone, { cast: true, recv: true });

  // Front facade (South, Z = +12.2) — 4.4m wide main entrance opening (X: -2.2 to +2.2)
  solidPart(14.3, fullH, wallT, -9.35, midY, 12.2, mStone, { cast: true, recv: true });
  solidPart(14.3, fullH, wallT,  9.35, midY, 12.2, mStone, { cast: true, recv: true });
  // Lintel above front doorway (Y = 3.25 to ROOF_Y)
  solidPart(4.4, ROOF_Y - 3.25, wallT, 0, 3.25 + (ROOF_Y - 3.25) / 2, 12.2, mStone, { cast: true, recv: true });

  // Civic blue horizontal belt courses & vertical pilasters
  makeBox(root, W + 0.35, 0.42, D + 0.35, 0, FLOOR2_Y, 0, mTrim, { cast: true });
  makeBox(root, W + 0.35, 0.14, D + 0.35, 0, FLOOR2_Y + 0.28, 0, mBlueGlow);
  makeBox(root, W + 0.45, 0.55, D + 0.45, 0, ROOF_Y - 0.1, 0, mTrim, { cast: true });

  for (const px of [-16.3, -11.0, -5.5, -2.4, 2.4, 5.5, 11.0, 16.3]) {
    makeBox(root, 0.72, fullH, 0.78, px, midY, 12.32, mPlinth, { cast: true });
    makeBox(root, 0.72, fullH, 0.78, px, midY, -12.32, mPlinth, { cast: true });
  }

  // Exterior glazed window panels (decorative, non-solid)
  for (const wx of [-13.6, -8.2, 8.2, 13.6]) {
    makeBox(root, 3.6, 2.2, 0.12, wx, 2.35, 12.46, mGlass);
    makeBox(root, 3.6, 2.2, 0.12, wx, 6.55, 12.46, mGlass);
    makeBox(root, 3.6, 2.2, 0.12, wx, 6.55, -12.46, mGlass);
  }
  for (const wz of [-7.5, 0, 7.5]) {
    makeBox(root, 0.12, 2.2, 3.8, -16.46, 6.55, wz, mGlass);
    makeBox(root, 0.12, 2.2, 3.8,  16.46, 6.55, wz, mGlass);
  }

  // Front entrance canopy, open glass double doors, neon sign & precinct lanterns
  solidPart(6.4, 0.36, 2.4, 0, 3.35, 13.3, mTrim, { cast: true });
  makeBox(root, 6.46, 0.10, 2.46, 0, 3.54, 13.3, mBlueGlow);
  // Propped-open glass entry doors
  makeBox(root, 0.08, 2.75, 1.05, -2.12, 1.74, 11.65, mGlass);
  makeBox(root, 0.08, 2.75, 1.05,  2.12, 1.74, 11.65, mGlass);

  // Main illuminated precinct header sign
  const signMats = signBoxMaterials('SUNNYVALE POLICE DEPT', '#0f172a', '#38bdf8');
  const headerSign = new THREE.Mesh(geo('box'), signMats);
  headerSign.scale.set(11.6, 1.15, 0.34);
  headerSign.position.set(0, 4.55, 12.62);
  headerSign.castShadow = true;
  root.add(headerSign);

  // Twin blue globe lamps flanking the front doors
  for (const lx of [-2.65, 2.65]) {
    makeBox(root, 0.24, 1.45, 0.24, lx, 1.08, 12.75, mDark);
    makeMesh(root, 'sphere', mBlueGlow, lx, 1.92, 12.75, { s: [0.44, 0.44, 0.44] });
  }

  // Security bollards along the front curb
  for (const bx of [-12, -8, -4.5, 4.5, 8, 12]) {
    solidPart(0.28, 0.95, 0.28, bx, 0.48, 15.6, mDark, { cast: true });
    makeBox(root, 0.30, 0.12, 0.30, bx, 0.84, 15.6, mBlueGlow);
  }

  // ===========================================================================
  // 3. GROUND FLOOR INTERIOR (Y = 0.36 to 4.60)
  // ===========================================================================
  const gWallH = FLOOR2_Y - FLOOR1_Y;
  const gMidY  = FLOOR1_Y + gWallH / 2;

  // --- West Holding Cell Wing Partition (X = -6.0) with 3.4m wide corridor opening ---
  solidPart(0.35, gWallH, 10.2, -6.0, gMidY, -7.1, mWall, { recv: true });
  solidPart(0.35, gWallH, 10.8, -6.0, gMidY,  6.8, mWall, { recv: true });
  solidPart(0.35, gWallH - 2.8, 3.4, -6.0, FLOOR1_Y + 2.8 + (gWallH - 2.8) / 2, -0.3, mWall);

  // --- East Locker & Evidence Wing Partition (X = +6.0) with 3.4m wide corridor opening ---
  solidPart(0.35, gWallH, 10.2, 6.0, gMidY, -7.1, mWall, { recv: true });
  solidPart(0.35, gWallH, 10.8, 6.0, gMidY,  6.8, mWall, { recv: true });
  solidPart(0.35, gWallH - 2.8, 3.4, 6.0, FLOOR1_Y + 2.8 + (gWallH - 2.8) / 2, -0.3, mWall);

  // --- Public Lobby & Front Reception Desk (Center, X: -5.8 to +5.8) ---
  // U-shaped Dispatch / Reception Counter at Z = +4.2
  solidPart(5.6, 1.12, 0.85,  0.0, FLOOR1_Y + 0.56, 4.2, mOak, { cast: true, recv: true });
  solidPart(0.85, 1.12, 2.4, -2.4, FLOOR1_Y + 0.56, 3.1, mOak, { cast: true, recv: true });
  solidPart(0.85, 1.12, 2.4,  2.4, FLOOR1_Y + 0.56, 3.1, mOak, { cast: true, recv: true });
  makeBox(root, 5.75, 0.08, 1.0, 0, FLOOR1_Y + 1.14, 4.2, mPlinth);

  // Protective glass divider with open central pass-through
  makeBox(root, 1.7, 1.15, 0.06, -1.8, FLOOR1_Y + 1.74, 4.45, mGlass);
  makeBox(root, 1.7, 1.15, 0.06,  1.8, FLOOR1_Y + 1.74, 4.45, mGlass);

  // Dispatch monitors & keyboards behind the counter
  for (const mx of [-1.4, 0, 1.4]) {
    makeBox(root, 0.62, 0.42, 0.06, mx, FLOOR1_Y + 1.44, 4.05, mDark);
    makeBox(root, 0.56, 0.36, 0.02, mx, FLOOR1_Y + 1.44, 4.01, mScreen);
  }

  // Lobby waiting benches (along East & West lobby walls)
  for (const bx of [-4.9, 4.9]) {
    solidPart(0.75, 0.46, 3.0, bx, FLOOR1_Y + 0.23, 8.2, mOak, { cast: true });
    makeBox(root, 0.12, 0.55, 3.0, bx + (bx < 0 ? -0.32 : 0.32), FLOOR1_Y + 0.68, 8.2, mOak);
  }

  // Wanted / Most Wanted notice board on rear lobby wall (Z = -11.8)
  makeBox(root, 3.4, 1.65, 0.10, -2.2, FLOOR1_Y + 2.05, -11.85, mCork);
  for (let i = 0; i < 6; i++) {
    const px = -3.3 + (i % 3) * 1.1;
    const py = FLOOR1_Y + 2.38 - Math.floor(i / 3) * 0.68;
    makeBox(root, 0.46, 0.54, 0.03, px, py, -11.79, mWhite);
    makeBox(root, 0.32, 0.26, 0.035, px, py + 0.08, -11.78, mRed);
  }

  // --- West Wing: 3 Holding Cells & Mugshot Booking Station (X: -15.9 to -6.2) ---
  // Divider walls between the 3 cells along the west wall (Z = -11.9 to +3.1, 5.0m each)
  for (const cz of [-6.9, -1.9, 3.1]) {
    solidPart(4.6, gWallH, 0.28, -13.6, gMidY, cz, mWainscot, { recv: true });
  }

  // Cell front bars at X = -11.3
  // Cells 1 & 2 (-11.9..-6.9 and -6.9..-1.9) are barred; Cell 3 (-1.9..+3.1) has an open gate!
  const buildCellBars = (zStart, zEnd, leaveDoorOpen = false) => {
    const doorWidth = 1.35;
    const barEndZ = leaveDoorOpen ? (zEnd - doorWidth) : zEnd;
    // Solid collider across the barred span
    addLocalBox(-11.45, -11.15, FLOOR1_Y, FLOOR2_Y, zStart, barEndZ, 'police_cell_bars', false);
    // Top & bottom horizontal steel rails
    makeBox(root, 0.16, 0.14, barEndZ - zStart, -11.3, FLOOR1_Y + 0.25, (zStart + barEndZ) / 2, mSteel);
    makeBox(root, 0.16, 0.14, barEndZ - zStart, -11.3, FLOOR2_Y - 0.25, (zStart + barEndZ) / 2, mSteel);
    // Vertical steel bars spaced every 0.26m
    for (let bz = zStart + 0.18; bz <= barEndZ - 0.12; bz += 0.26) {
      makeMesh(root, 'cyl', mSteel, -11.3, gMidY, bz, { s: [0.06, gWallH - 0.4, 0.06], cast: true });
    }
    if (leaveDoorOpen) {
      // Swung-open cell gate panel
      makeBox(root, doorWidth, gWallH - 0.4, 0.10, -11.3 + doorWidth / 2, gMidY, zEnd - 0.08, mSteel);
    }
  };

  buildCellBars(-11.9, -6.9, false);
  buildCellBars(-6.9, -1.9, false);
  buildCellBars(-1.9, 3.1, true);

  // Steel cots inside each holding cell
  for (const cotZ of [-9.4, -4.4, 0.6]) {
    solidPart(1.1, 0.46, 2.2, -15.2, FLOOR1_Y + 0.23, cotZ, mSteel, { cast: true });
  }

  // Booking & Mugshot Station (South-West corner, Z = +5.0 to +11.8)
  solidPart(2.4, 0.96, 1.1, -8.2, FLOOR1_Y + 0.48, 7.6, mOak, { cast: true });
  makeBox(root, 0.56, 0.38, 0.05, -8.2, FLOOR1_Y + 1.22, 7.5, mScreen);
  // Mugshot height chart backdrop on west wall
  makeBox(root, 0.08, 2.3, 1.8, -15.82, FLOOR1_Y + 1.25, 9.2, mWhite);
  for (let hIdx = 0; hIdx < 6; hIdx++) {
    makeBox(root, 0.09, 0.04, 1.75, -15.81, FLOOR1_Y + 0.5 + hIdx * 0.32, 9.2, mDark);
  }
  // Booking camera on tripod
  makeMesh(root, 'cyl', mDark, -12.6, FLOOR1_Y + 0.65, 9.2, { s: [0.08, 1.3, 0.08] });
  makeBox(root, 0.32, 0.24, 0.26, -12.6, FLOOR1_Y + 1.38, 9.2, mDark);

  // --- East Wing: Officer Lockers, Break Counter & Evidence Room (X: +6.2 to +15.9) ---
  // Two banks of navy steel lockers
  for (let i = 0; i < 6; i++) {
    const lz = 2.6 + i * 1.15;
    solidPart(0.75, 2.15, 1.05, 15.3, FLOOR1_Y + 1.08, lz, mLocker, { cast: true });
  }
  solidPart(0.65, 0.44, 6.2, 13.1, FLOOR1_Y + 0.22, 5.5, mOak, { cast: true });

  // Coffee & Donut Break Counter (South-East corner)
  solidPart(3.4, 0.98, 0.9, 9.2, FLOOR1_Y + 0.49, 11.3, mOak, { cast: true });
  makeBox(root, 0.48, 0.44, 0.38, 8.2, FLOOR1_Y + 1.20, 11.3, mDark); // Coffee machine
  makeBox(root, 0.52, 0.14, 0.42, 9.6, FLOOR1_Y + 1.05, 11.3, mWhite); // Donut box

  // Evidence Shelving Racks (X = +7.4 to +9.8, Z = -10.5 to -4.5)
  for (const sx of [7.5, 9.6]) {
    solidPart(0.85, 2.4, 4.4, sx, FLOOR1_Y + 1.2, -7.8, mSteel, { cast: true });
    for (let b = 0; b < 4; b++) {
      makeBox(root, 0.68, 0.36, 0.68, sx, FLOOR1_Y + 0.72 + (b % 2) * 0.72, -9.2 + b * 0.95, mOak);
    }
  }

  // Ground-floor recessed ceiling light strips
  for (const cx of [-11.0, 0, 11.0]) {
    for (const cz of [-7.0, 1.0, 8.0]) {
      makeBox(root, 2.2, 0.08, 0.65, cx, FLOOR2_Y - 0.18, cz, mCeiling);
    }
  }

  // ===========================================================================
  // 4. INTERIOR STAIRWELL (GROUND -> 2ND FLOOR -> ROOF HELIPAD)
  // ===========================================================================
  // Located in North-East corner: X = +11.2 to +15.8, Z = -11.8 to -3.6
  // Central stairwell divider wall between up/down flights
  solidPart(0.24, ROOF_Y - FLOOR1_Y, 5.8, 13.5, FLOOR1_Y + (ROOF_Y - FLOOR1_Y) / 2, -6.8, mWainscot);

  // Flight 1: Ground (Y=0.36) -> Mid-landing (Y=2.48) heading North (-Z) along X = +12.3
  makeBox(root, 2.1, 0.24, 5.9, 12.3, 1.32, -6.8, mPlinth, { rx: 0.36, cast: true, recv: true });
  addLocalRamp(11.25, 13.35, -9.6, -4.0, 2.48, FLOOR1_Y, 'z');
  // Mid-landing platform at Z = -11.8 to -9.6, Y = 2.48
  solidPart(4.6, 2.48, 2.2, 13.5, 1.24, -10.7, mPlinth, { recv: true });

  // Flight 2: Mid-landing (Y=2.48) -> 2nd Floor (Y=4.60) heading South (+Z) along X = +14.7
  makeBox(root, 2.1, 0.24, 5.9, 14.7, 3.44, -6.8, mPlinth, { rx: -0.36, cast: true, recv: true });
  addLocalRamp(13.65, 15.75, -9.6, -4.0, 2.48, FLOOR2_Y, 'z');

  // ===========================================================================
  // 5. SECOND FLOOR INTERIOR (Y = 4.60 to 8.80)
  // ===========================================================================
  const f2WallH = ROOF_Y - FLOOR2_Y;
  const f2MidY  = FLOOR2_Y + f2WallH / 2;

  // Second floor slab with stairwell cutout (X: +11.2 to +15.8, Z: -11.9 to -3.8)
  solidPart(27.1, 0.28, D - 0.6, -2.35, FLOOR2_Y - 0.14, 0, mPlinth, { recv: true });
  solidPart(4.6,  0.28, 15.6,   13.5, FLOOR2_Y - 0.14, 4.1, mPlinth, { recv: true });
  makeBox(root, 26.8, 0.02, D - 0.8, -2.35, FLOOR2_Y + 0.01, 0, mFloor, { recv: true });

  // Safety guardrail around the 2nd-floor stairwell opening
  solidPart(0.16, 1.05, 5.8, 11.15, FLOOR2_Y + 0.52, -6.8, mSteel);

  // --- Captain / Chief of Police Office (North-West, X: -15.9 to -7.2, Z: -11.9 to -4.2) ---
  solidPart(0.28, f2WallH, 7.7, -7.2, f2MidY, -8.05, mWall);
  // South partition with 2.4m wide doorway (X: -10.4 to -8.0)
  solidPart(5.5, f2WallH, 0.28, -13.15, f2MidY, -4.2, mWall);
  solidPart(0.8, f2WallH, 0.28,  -7.60, f2MidY, -4.2, mWall);
  makeBox(root, 5.2, 1.35, 0.06, -13.1, FLOOR2_Y + 1.65, -4.2, mGlass); // Interior office window

  // Captain's executive desk, chair & bookshelf
  solidPart(2.4, 0.82, 1.1, -11.8, FLOOR2_Y + 0.41, -8.6, mOak, { cast: true });
  makeBox(root, 0.56, 0.38, 0.05, -11.4, FLOOR2_Y + 1.04, -8.4, mScreen);
  solidPart(0.75, 1.05, 0.75, -11.8, FLOOR2_Y + 0.52, -9.6, mDark, { cast: true });
  solidPart(0.55, 2.3, 3.2, -15.55, FLOOR2_Y + 1.15, -8.2, mOak, { cast: true });

  // --- Briefing Room (South-West, X: -15.9 to -6.5, Z: +3.2 to +11.9) ---
  solidPart(0.28, f2WallH, 8.7, -6.5, f2MidY, 7.55, mWall);
  // North wall with 2.6m wide doorway (X: -10.2 to -7.6)
  solidPart(5.7, f2WallH, 0.28, -13.05, f2MidY, 3.2, mWall);
  solidPart(1.1, f2WallH, 0.28,  -7.05, f2MidY, 3.2, mWall);

  // Tactical briefing screen & podium on South wall
  makeBox(root, 4.4, 2.1, 0.12, -11.4, FLOOR2_Y + 2.25, 11.78, mDark);
  makeBox(root, 4.1, 1.85, 0.04, -11.4, FLOOR2_Y + 2.25, 11.71, mScreen);
  solidPart(0.85, 1.15, 0.65, -9.2, FLOOR2_Y + 0.58, 10.4, mOak, { cast: true });
  // Rows of briefing benches
  for (const bz of [8.2, 6.2]) {
    solidPart(5.2, 0.46, 0.65, -11.4, FLOOR2_Y + 0.23, bz, mOak, { cast: true });
  }

  // --- Detective Bullpen (Center & South-East, X: -5.5 to +10.5) ---
  const deskCoords = [
    [-2.8, -6.5], [2.8, -6.5],
    [-2.8,  2.5], [2.8,  2.5],
    [ 6.8,  5.5]
  ];
  for (const [dx, dz] of deskCoords) {
    solidPart(2.0, 0.78, 1.0, dx, FLOOR2_Y + 0.39, dz, mOak, { cast: true });
    makeBox(root, 0.54, 0.36, 0.05, dx - 0.3, FLOOR2_Y + 1.0, dz - 0.2, mScreen);
    makeBox(root, 0.14, 0.26, 0.14, dx + 0.65, FLOOR2_Y + 0.91, dz - 0.25, mGold);
  }

  // Case investigation board in bullpen
  makeBox(root, 3.2, 1.6, 0.10, 0.0, FLOOR2_Y + 2.0, -11.82, mCork);

  // Flight 3: 2nd Floor (Y=4.60) -> Roof Deck (Y=8.80) heading North (-Z) along X = +14.7
  makeBox(root, 2.1, 0.24, 6.4, 14.7, 6.65, -6.8, mPlinth, { rx: 0.58, cast: true, recv: true });
  addLocalRamp(13.65, 15.75, -9.8, -3.8, ROOF_Y, FLOOR2_Y, 'z');

  // ===========================================================================
  // 6. ROOF DECK, BULKHEAD & HELIPAD (Y = 8.80)
  // ===========================================================================
  // Roof slab leaving stairwell opening at X: +13.6 to +15.8, Z: -10.2 to -3.8
  solidPart(30.1, 0.32, D - 0.4, -1.45, ROOF_Y - 0.16, 0, mPlinth, { cast: true, recv: true });
  solidPart(2.3,  0.32, 16.0,   14.75, ROOF_Y - 0.16, 4.1, mPlinth, { cast: true, recv: true });
  solidPart(2.3,  0.32, 2.1,    14.75, ROOF_Y - 0.16, -11.2, mPlinth, { cast: true, recv: true });

  // Perimeter roof parapet walls (1.05m high so players don't accidentally walk off)
  solidPart(W + 0.2, 1.05, 0.42, 0, ROOF_Y + 0.52, -12.3, mStone, { cast: true });
  solidPart(W + 0.2, 1.05, 0.42, 0, ROOF_Y + 0.52,  12.3, mStone, { cast: true });
  solidPart(0.42, 1.05, D, -16.3, ROOF_Y + 0.52, 0, mStone, { cast: true });
  solidPart(0.42, 1.05, D,  16.3, ROOF_Y + 0.52, 0, mStone, { cast: true });

  // Rooftop stairwell bulkhead housing (open on South face Z = -3.6)
  solidPart(0.28, 2.5, 8.2, 13.5, ROOF_Y + 1.25, -7.7, mStone, { cast: true });
  solidPart(0.28, 2.5, 8.2, 15.9, ROOF_Y + 1.25, -7.7, mStone, { cast: true });
  solidPart(2.68, 2.5, 0.28, 14.7, ROOF_Y + 1.25, -11.8, mStone, { cast: true });
  solidPart(2.68, 0.26, 8.4, 14.7, ROOF_Y + 2.62, -7.7, mTrim, { cast: true });

  // Helipad Deck & Painted 'H' Marking (West side of roof, X = -5.5, Z = 0)
  makeMesh(root, 'cyl', mHelipad, -5.5, ROOF_Y + 0.04, 0, { s: [13.5, 0.08, 13.5], recv: true });
  makeMesh(root, 'ring', mGold, -5.5, ROOF_Y + 0.09, 0, {
    s: [12.4, 12.4, 1],
    r: [-Math.PI / 2, 0, 0]
  });
  // Letter 'H'
  makeBox(root, 0.65, 0.04, 4.4, -7.1, ROOF_Y + 0.09, 0, mWhite);
  makeBox(root, 0.65, 0.04, 4.4, -3.9, ROOF_Y + 0.09, 0, mWhite);
  makeBox(root, 3.2,  0.04, 0.65, -5.5, ROOF_Y + 0.09, 0, mWhite);

  // Corner helipad strobe lights (wired into aviationBeacons for blinking)
  for (const [bx, bz] of [[-11.2, -5.8], [-11.2, 5.8], [0.2, -5.8], [0.2, 5.8]]) {
    makeBox(root, 0.34, 0.22, 0.34, bx, ROOF_Y + 0.11, bz, mDark);
    const beacon = makeMesh(root, 'sphere', mBlueGlow, bx, ROOF_Y + 0.28, bz, { s: [0.28, 0.28, 0.28] });
    aviationBeacons.push(beacon);
  }

  // Rooftop HVAC & communications antenna tower
  solidPart(2.6, 1.35, 2.0, 6.2, ROOF_Y + 0.68, 6.8, mSteel, { cast: true });
  solidPart(1.1, 4.2, 1.1, 7.5, ROOF_Y + 2.1, -8.5, mSteel, { cast: true });
  makeMesh(root, 'cyl', mSteel, 7.5, ROOF_Y + 6.4, -8.5, { s: [0.16, 4.8, 0.16] });
  const mastBeacon = makeMesh(root, 'sphere', mRed, 7.5, ROOF_Y + 8.9, -8.5, { s: [0.36, 0.36, 0.36] });
  aviationBeacons.push(mastBeacon);

  // Batch all static geometry in the building to minimize draw calls
  batchStaticGroup(root);

  const parent = ctx.parent || row.parent;
  if (parent && root.parent !== parent) parent.add(root);

  // Register HUD zone name & reserve footprint so street scatter won't clip inside
  const halfW = (Math.abs(cosR) * (W / 2) + Math.abs(sinR) * (D / 2)) * scale;
  const halfD = (Math.abs(sinR) * (W / 2) + Math.abs(cosR) * (D / 2)) * scale;
  const minX = xf.x - halfW;
  const maxX = xf.x + halfW;
  const minZ = xf.z - halfD;
  const maxZ = xf.z + halfD;

  enterableZones.push({
    name: row.zoneName || 'SUNNYVALE POLICE PRECINCT',
    minX,
    maxX,
    minZ,
    maxZ
  });
  reserveFootprint(minX - 1.5, maxX + 1.5, minZ - 1.5, maxZ + 2.5, 'police_station');

  return {
    object: root,
    boxes,
    anchors: {
      entrance: [xf.x + 13.8 * sinR * scale, xf.y + FLOOR1_Y * scale, xf.z + 13.8 * cosR * scale],
      lobby:    [xf.x + 7.5 * sinR * scale,  xf.y + FLOOR1_Y * scale, xf.z + 7.5 * cosR * scale],
      helipad:  [xf.x - 5.5 * cosR * scale,  xf.y + ROOF_Y * scale,   xf.z + 5.5 * sinR * scale]
    }
  };
}

export function registerPoliceStation() {
  const meta = {
    kind: 'building',
    footprint: [36, 28],
    validate: false,
    doc: 'Two-story Sunnyvale Police Precinct with lobby, holding cells, locker/evidence rooms, detective bullpen, captain office, briefing room, and rooftop helipad.'
  };
  registerBuilder('police_station', buildPoliceStation, meta);
  registerBuilder('policeStation', buildPoliceStation, meta);
}

// Auto-register on module import
registerPoliceStation();