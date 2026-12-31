import { houseLayout } from './houseLayout.js';
// =============================================================================
// npcLife.js — "the city has people in it".
//
// Pure data: turns the world's placements (street props + buildings) into NPC definitions.
// npcs.js feeds these through the normal makeNpcRecord() path, so they spawn/despawn by
// distance, fight/flee/chat/get robbed exactly like every other NPC.
//
// Every NPC is placed RELATIVE to something that exists — a bus stop, a food cart, a camp, a
// shop counter — using the same local->world convention as the kit (compilePrefab). That is
// why nobody spawns inside a wall or in the middle of the road.
//
// All randomness is hash-based (deterministic for a given world), never Math.random().
// =============================================================================

const hash01 = (n) => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
const pick = (arr, n) => arr[Math.floor(hash01(n) * arr.length) % arr.length];

const CASUAL_SHIRTS = [0x2563eb, 0x16a34a, 0x7c3aed, 0xdc2626, 0x0891b2, 0xf59e0b, 0xdb2777, 0x475569, 0x0d9488, 0xea580c];
const CASUAL_PANTS = [0x1e293b, 0x0f172a, 0x57534e, 0x334155, 0x3f3f46, 0x44403c];
const DRAB_SHIRTS = [0x57534e, 0x44403c, 0x3f3f46, 0x4b5563, 0x6b5b3a, 0x3d4a3a, 0x5a4a42];
const DRAB_PANTS = [0x2a2a2e, 0x3a3328, 0x27303a, 0x1f2937];

const BARKS = {
  homeless: ['Spare some change?', 'Got any food to spare?', 'Can you help me out, friend?', 'God bless you, stranger...', 'Just need a few dollars for a bus ticket.'],
  food: ['Hot food, fresh off the grill!', 'Best deal in the city!', 'Come and get it while it is hot!'],
  produce: ['Fresh produce! Picked this morning!', 'Apples, three for a dollar!', 'Taste before you buy!'],
  construction: ['Watch your step around the barrier!', 'Hard hat area, buddy.', 'Move along, work zone!'],
  dock: ['Mind the forklift!', 'Freight is not going to move itself.'],
  clerk: ['Welcome in! Let me know if you need anything.', 'Can I help you find something?'],
  barista: ['Fresh coffee! What can I get you?', 'Flat white? Latte? Just say the word.'],
  guard: ['Keep it civil in here.', 'Move along, nothing to see.'],
  commuter: ['Bus is late again...', 'I swear this line is never on time.'],
  tagger: ['Nothing to see here.', 'Art is a crime now?']
};
const LINES = {
  homeless: ['"Times are rough, friend. Anything helps."', '"I used to have a place off Cedar Street. Not anymore."', '"Watch yourself out here after dark."'],
  food: ['"Try the special. You will not regret it."', '"Fifteen years on this corner. Never closed once."'],
  produce: ['"Everything is local. You can taste the difference."'],
  clerk: ['"We restock every morning. Come by early."', '"Cash or card, either is fine."'],
  barista: ['"The oat latte is our best seller."', '"Quiet today. The rush starts at noon."'],
  guard: ['"Building security. Just doing my rounds."', '"If there is trouble, I call it in. That is the job."'],
  civilian: ['"Nice day for a walk, isn\'t it?"', '"This neighborhood has really changed."', '"Careful crossing — drivers here are crazy."', '"I\'m just killing time before my shift."'],
  commuter: ['"Is that the number 4? Never mind."', '"I commute across town every day. Hate it."'],
  worker: ['"Long shift today. Need a coffee."', '"Safety first, always."'],
  kid: ['"Do you have a dog? I want a dog."', '"I\'m not supposed to talk to strangers!"']
};

function look(n, kind) {
  const drab = kind === 'homeless';
  return {
    shirt: pick(drab ? DRAB_SHIRTS : CASUAL_SHIRTS, n * 1.3),
    pants: pick(drab ? DRAB_PANTS : CASUAL_PANTS, n * 2.1)
  };
}

/** Local (lx,lz) of a placement -> world, same convention as compilePrefab / registerBuildingNPCs. */
function mkAt(xf) {
  const c = Math.cos(xf.ry || 0), s = Math.sin(xf.ry || 0), sc = xf.s || 1;
  return (lx, lz) => ({ x: xf.x + (c * lx + s * lz) * sc, z: xf.z + (-s * lx + c * lz) * sc });
}

/**
 * @param {Iterable} placements  allPlacements().values()
 * @returns {object[]} NPC defs (npcs.js makeNpcRecord input) — each tagged `lifeId`
 */
export function makeStreetLifeDefs(placements) {
  const out = [];
  let seq = 0;
  const add = (def) => { out.push({ aggro: 'passive', ...def, lifeId: ++seq }); return def; };

  for (const placement of placements) {
    const row = placement.row, xf = placement.xf;
    if (!row || !xf) continue;
    const at = mkAt(xf);
    const ry = xf.ry || 0;
    const key = (xf.x * 0.173 + xf.z * 0.291) + (placement.id ? placement.id.length : 0) * 0.37;
    const faceOut = ry;                    // local +z (the "front") in world yaw terms
    const toward = (p, tx, tz) => Math.atan2(tx - p.x, tz - p.z);

    switch (row.prefab) {
      // ---------------------------------------------------------------- waiting for the bus
      case 'prop_busstop': {
        const n = 1 + Math.floor(hash01(key * 3.1) * 3);
        for (let i = 0; i < n; i++) {
          const p = at(-1.0 + i * 0.95, 0.75 + hash01(key + i) * 0.4);
          const lk = look(key + i, 'civ');
          add({ name: 'BUS PASSENGER', role: 'stationary', homeRadius: 0.9, x: p.x, z: p.z, yaw: faceOut + (hash01(key + i * 5) - 0.5) * 0.6,
            ...lk, line: pick(LINES.commuter, key + i), barks: i === 0 ? BARKS.commuter : null,
            age: hash01(key + i * 9) < 0.12 ? 'elder' : 'adult' });
        }
        break;
      }
      // ---------------------------------------------------------------- street food
      case 'prop_food_cart': {
        const v = at(0, -0.95);
        add({ name: 'FOOD VENDOR', role: 'worker', homeRadius: 0.5, x: v.x, z: v.z, yaw: faceOut, shirt: 0xf8fafc, pants: 0x1e293b,
          topStyle: 'tshirt', hat: 'cap', line: pick(LINES.food, key), barks: BARKS.food });
        const cn = Math.floor(hash01(key * 2.3) * 3);
        for (let i = 0; i < cn; i++) {
          const p = at(-0.8 + i * 0.9, 1.7 + hash01(key + i) * 0.5);
          add({ name: 'CUSTOMER', role: 'shopper', homeRadius: 1.1, x: p.x, z: p.z, yaw: faceOut + Math.PI, ...look(key + i * 3, 'civ'), line: pick(LINES.civilian, key + i) });
        }
        break;
      }
      case 'prop_market_stall': {
        const v = at(0, -0.55);
        add({ name: 'MARKET VENDOR', role: 'worker', homeRadius: 0.7, x: v.x, z: v.z, yaw: faceOut, shirt: pick([0x15803d, 0xb45309, 0x1d4ed8], key), pants: 0x44403c,
          topStyle: 'tshirt', hat: hash01(key) < 0.5 ? 'cap' : 'none', line: pick(LINES.produce, key), barks: BARKS.produce });
        if (hash01(key * 1.9) < 0.7) {
          const p = at(0.4, 1.6);
          add({ name: 'MARKET SHOPPER', role: 'shopper', homeRadius: 1.3, x: p.x, z: p.z, yaw: faceOut + Math.PI, ...look(key * 1.7, 'civ'), line: pick(LINES.civilian, key) });
        }
        break;
      }
      case 'prop_cafe_set': {
        const roll = hash01(key * 4.7);
        if (roll < 0.62) {
          const seats = roll < 0.25 ? 2 : 1;
          for (let i = 0; i < seats; i++) {
            const p = at(i === 0 ? -0.95 : 0.95, 0.1);
            add({ name: 'CAFE PATRON', role: 'stationary', homeRadius: 0.35, x: p.x, z: p.z, yaw: toward(p, xf.x, xf.z), ...look(key + i * 7, 'civ'), line: pick(LINES.civilian, key + i), idleStyle: 2 });
          }
        }
        break;
      }
      // ---------------------------------------------------------------- the homeless camps
      case 'prop_camp': {
        const base = Math.floor(hash01(key * 2.9) * 3);              // 1..3 residents
        const n = 1 + base;
        const spots = [
          { l: [-2.0, -0.4], sleeper: true },
          { l: [1.0, 1.7], radius: 1.0, role: 'stationary' },         // warming up at the barrel
          { l: [0.3, -1.6], radius: 5.0, role: 'shopper' }            // wandering the neighbourhood
        ];
        for (let i = 0; i < n; i++) {
          const sp = spots[i];
          const p = at(sp.l[0], sp.l[1]);
          const lk = look(key + i * 4.1, 'homeless');
          const sleeper = sp.sleeper && hash01(key * 7.1) < 0.7;
          add({
            name: sleeper ? 'SLEEPING MAN' : pick(['HOMELESS MAN', 'HOMELESS WOMAN', 'DRIFTER', 'PANHANDLER'], key + i),
            role: sleeper ? 'stationary' : sp.role, homeRadius: sp.radius || 1.0, x: p.x, z: p.z,
            yaw: sleeper ? faceOut + Math.PI / 2 : toward(p, xf.x + 1.6, xf.z + 1.2) + (hash01(key + i) - 0.5),
            shirt: lk.shirt, pants: lk.pants,
            topStyle: pick(['hoodie', 'jacket', 'longsleeve'], key + i), bottomStyle: pick(['pants', 'cargo', 'sweatpants'], key + i * 2),
            shoeStyle: pick(['boots', 'sneakers'], key + i * 3), hat: hash01(key + i * 8) < 0.55 ? 'beanie' : 'none',
            glasses: hash01(key + i * 11) < 0.2, build: pick(['slim', 'average', 'slim'], key + i), age: hash01(key + i * 13) < 0.2 ? 'elder' : 'adult',
            line: pick(LINES.homeless, key + i), barks: sleeper ? null : BARKS.homeless, wakeBarks: BARKS.homeless, homeless: true, sleeper
          });
        }
        break;
      }
      // ---------------------------------------------------------------- work zones
      case 'prop_barrier': {
        for (let i = 0; i < 2; i++) {
          const p = at(-0.8 + i * 1.7, 1.5);
          add({ name: i === 0 ? 'CONSTRUCTION FOREMAN' : 'CONSTRUCTION WORKER', role: 'worker', homeRadius: 2.2, x: p.x, z: p.z, yaw: faceOut + Math.PI,
            shirt: 0xf97316, pants: 0x374151, topStyle: 'tshirt', bottomStyle: 'cargo', shoeStyle: 'boots', hat: 'cap', build: 'athletic',
            line: pick(LINES.worker, key + i), barks: BARKS.construction });
        }
        break;
      }
      case 'prop_crate_stack': {
        if (hash01(key * 3.7) < 0.45) {
          const p = at(0.2, 1.5);
          add({ name: 'DOCK WORKER', role: 'worker', homeRadius: 2.5, x: p.x, z: p.z, yaw: faceOut + Math.PI, shirt: 0xca8a04, pants: 0x1f2937,
            topStyle: 'tshirt', bottomStyle: 'cargo', shoeStyle: 'boots', hat: 'cap', build: 'heavy', line: pick(LINES.worker, key), barks: BARKS.dock });
        }
        break;
      }
      // ---------------------------------------------------------------- everyday life
      case 'prop_bench': {
        if (hash01(key * 5.3) < 0.38) {
          const p = at(0, 0.75);
          const old = hash01(key * 2.2) < 0.25;
          add({ name: old ? 'PARK ELDER' : 'PARK GOER', role: 'stationary', homeRadius: 0.4, x: p.x, z: p.z, yaw: faceOut + Math.PI, ...look(key, 'civ'),
            age: old ? 'elder' : 'adult', line: pick(LINES.civilian, key) });
        }
        break;
      }
      case 'prop_picnic': {
        const fam = 1 + Math.floor(hash01(key * 6.1) * 2);
        for (let i = 0; i < fam; i++) {
          const p = at(-0.6 + i * 1.2, 1.35 * (i % 2 ? -1 : 1));
          add({ name: i === 0 ? 'PICNICKER' : 'PICNIC KID', role: 'shopper', homeRadius: i === 0 ? 1.4 : 3.0, x: p.x, z: p.z, yaw: toward(p, xf.x, xf.z),
            ...look(key + i * 3, 'civ'), age: i === 0 ? 'adult' : 'child', line: pick(i === 0 ? LINES.civilian : LINES.kid, key + i) });
        }
        break;
      }
      case 'prop_vending': {
        if (hash01(key * 8.1) < 0.4) {
          const p = at(0, 1.1);
          add({ name: 'SNACK BUYER', role: 'stationary', homeRadius: 0.4, x: p.x, z: p.z, yaw: faceOut + Math.PI, ...look(key, 'civ'), line: pick(LINES.civilian, key) });
        }
        break;
      }
      case 'prop_phonebooth': {
        if (hash01(key * 9.7) < 0.5) {
          const p = at(0, 0.0);
          add({ name: 'CALLER', role: 'stationary', homeRadius: 0.2, x: p.x, z: p.z, yaw: faceOut + Math.PI, ...look(key, 'civ'), line: '"Hold on, I\'m on the phone!"' });
        }
        break;
      }
      case 'prop_graffiti_wall': {
        if (hash01(key * 1.1) < 0.5) {
          const p = at(0.5, 1.2);
          add({ name: 'STREET ARTIST', role: 'stationary', homeRadius: 1.2, x: p.x, z: p.z, yaw: faceOut + Math.PI, shirt: 0x18181b, pants: 0x27272a,
            topStyle: 'hoodie', hat: 'beanie', age: 'teen', line: pick(['"Walls are canvases, man."', '"Keep it down — cops patrol here."'], key), barks: BARKS.tagger });
        }
        break;
      }
      // ---------------------------------------------------------------- shop-front sidewalks
      case 'bld_block': {
        if (row.ground === 'lobby') break;
        const w = row.w || 24, d = row.d || 16;
        const n = hash01(key * 1.37) < 0.3 ? 0 : (hash01(key * 2.11) < 0.5 ? 1 : 2);
        for (let i = 0; i < n; i++) {
          const p = at((i ? 1 : -1) * w * (0.22 + hash01(key + i) * 0.1), d / 2 + 0.62);
          add({ name: pick(['PEDESTRIAN', 'WINDOW SHOPPER', 'COMMUTER', 'WALKER'], key + i), role: 'shopper', homeRadius: 3.5, x: p.x, z: p.z,
            yaw: faceOut + (hash01(key + i * 3) - 0.5) * 3, ...look(key + i * 6, 'civ'), age: hash01(key + i * 4.3) < 0.1 ? 'elder' : 'adult', line: pick(LINES.civilian, key + i) });
        }
        break;
      }
      // ---------------------------------------------------------------- open lots (parking, plazas)
      case 'lot': {
        if (!row.lines) break;                            // only the striped parking lots
        const w = row.w || 20, d = row.d || 20;
        if (w * d < 150) break;
        const n = Math.min(3, 1 + Math.floor((w * d) / 700));
        for (let i = 0; i < n; i++) {
          if (hash01(key * 2.1 + i) < 0.35) continue;
          const p = at((hash01(key + i * 3.3) - 0.5) * (w - 4), (hash01(key + i * 5.9) - 0.5) * (d - 4));
          const role = hash01(key + i * 1.7) < 0.55 ? 'shopper' : 'stationary';
          add({ name: pick(['SHOPPER', 'COMMUTER', 'PEDESTRIAN', 'WALKER'], key + i), role, homeRadius: role === 'shopper' ? 7 : 1.5, x: p.x, z: p.z,
            yaw: hash01(key + i * 4.4) * 6.283, ...look(key + i * 5, 'civ'), age: hash01(key + i * 6.1) < 0.1 ? 'elder' : 'adult', line: pick(LINES.civilian, key + i) });
        }
        break;
      }
      default: break;
    }
  }
  return out;
}

/**
 * A few civilians around the hand-built downtown (the part of the map that is not generated),
 * placed beside spots where authored NPCs already walk, so the positions are known to be open ground.
 */
export function makeCoreLifeDefs() {
  const spots = [
    ['PLAZA STROLLER', -3, 14, 4.5], ['TOURIST', 4, 8, 5], ['PLAZA STROLLER', -14, 6, 4], ['OFFICE WORKER', 2, 22, 5],
    ['PLAZA STROLLER', -6, 30, 4.5], ['NEIGHBOR', -18, 38, 4], ['PEDESTRIAN', -58, 20, 4], ['COMMUTER', -70, 12, 4],
    ['HARBOR WORKER', 30, 30, 3.5], ['HARBOR WORKER', 38, 38, 3.5], ['HOTDOG CUSTOMER', -38, -39, 1.6], ['HOTDOG CUSTOMER', -42, -38.5, 1.6],
    ['CAR SHOPPER', -1, -50, 3], ['CAR SHOPPER', -9, -49, 3], ['DOWNTOWN LOCAL', -20, -30, 5], ['DOWNTOWN LOCAL', 14, -60, 5]
  ];
  return spots.map(([name, x, z, r], i) => ({
    name, role: 'shopper', aggro: 'passive', homeRadius: r, x, z, yaw: hash01(i * 3.3) * 6.28,
    ...look(i * 9.7, 'civ'), age: hash01(i * 1.9) < 0.12 ? 'elder' : 'adult', line: pick(LINES.civilian, i * 2.2), lifeId: 9000 + i
  }));
}

// -----------------------------------------------------------------------------
// Extra staff / family for the building interiors (called from registerBuildingNPCs).
// `at(lx,lz)` is the building-local -> world mapper it already has; `add(def)` pushes an occupant.
// Positions match the furniture layout in worldObjects/interiors.js.
// -----------------------------------------------------------------------------
export function extraOccupants(row, w, d, at, add) {
  const k = hash01(w * 1.31 + d * 2.17);
  const clerk = (name, lx, lz, extra = {}) => add({ name, role: 'worker', homeRadius: 0.9, ...at(lx, lz), shirt: 0x16a34a, pants: 0x1e293b, topStyle: 'tshirt', hat: 'cap',
    line: pick(LINES.clerk, k + lx), barks: BARKS.clerk, ...extra });
  const visitor = (name, lx, lz, r = 3.2, extra = {}) => add({ name, role: 'shopper', homeRadius: r, ...at(lx, lz), ...look(k * 7 + lx, 'civ'), line: pick(LINES.civilian, k + lz), ...extra });

  if (row.prefab === 'bld_house') {
    if (w >= 7 && d >= 6 && hash01(k * 9.1) < 0.45) {
      const pz = houseLayout(w,d).partitionZ;
      const kid = hash01(k * 5) < 0.4;
      add({ name: kid ? 'HOUSE KID' : 'HOUSEMATE', role: 'shopper', homeRadius: 1.6, ...at(w * .32, pz - .8), ...look(k * 3, 'civ'),
        age: kid ? 'child' : 'adult', line: pick(kid ? LINES.kid : LINES.civilian, k) });
    }
  } else if (row.prefab === 'bld_block') {
    if (row.ground === 'lobby') {
      add({ name: 'RECEPTIONIST', role: 'stationary', homeRadius: 0.5, ...at(0, -d * 0.12 - 1.0), yaw: 0, shirt: 0x1e3a8a, pants: 0x0f172a, topStyle: 'suit', glasses: true,
        line: '"Welcome. Who are you here to see?"', barks: ['Good day. How can I help you?'] });
      add({ name: 'BUILDING SECURITY', role: 'stationary', aggro: 'fighter', homeRadius: 1.2, ...at(w * 0.2, d * 0.2), shirt: 0x1f2937, pants: 0x111827, topStyle: 'jacket', hat: 'cap',
        build: 'athletic', line: pick(LINES.guard, k), barks: BARKS.guard });
      visitor('LOBBY VISITOR', -w * 0.3, d * 0.2, 2.2);
    } else {
      clerk('CASHIER', w * 0.28, d * 0.1 - 1.0, { yaw: 0 });
      clerk('STOCK CLERK', -w * 0.18, -d / 2 + 2.4, { homeRadius: 2.2, shirt: 0x2563eb });
      visitor('BROWSER', w * 0.2, d * 0.3, 3.0);
    }
  } else if (row.prefab === 'bld_strip') {
    // handled per-unit in extraStripStaff()
  } else if (row.prefab === 'bld_warehouse') {
    if (row.store) {
      clerk('STORE MANAGER', 2.4, d * .5 - 2.2, { shirt: 0x7c3aed, topStyle: 'longsleeve', homeRadius: 1.6 });
      clerk('STOCK CLERK', -w * .39, -d * .24, { homeRadius: 3.0, shirt: 0xea580c });
      visitor('FAMILY SHOPPER', 0, d * 0.1, 4.2);
      visitor('FAMILY KID', 0.9, d * 0.1, 3.4, { age: 'child' });
      visitor('LATE SHOPPER', w * .39, -d * 0.1, 3.0, { age: 'elder' });
    } else {
      add({ name: 'FORKLIFT DRIVER', role: 'worker', homeRadius: 2.2, ...at(w * 0.28 + 1.6, d * 0.05 + 1.0), shirt: 0xf59e0b, pants: 0x374151, topStyle: 'tshirt', bottomStyle: 'cargo', shoeStyle: 'boots', hat: 'cap',
        build: 'heavy', line: pick(LINES.worker, k), barks: BARKS.dock });
      add({ name: 'ORDER PICKER', role: 'worker', homeRadius: 4.0, ...at(-w * 0.1, -d / 2 + 3.0), shirt: 0x0ea5e9, pants: 0x1f2937, topStyle: 'tshirt', bottomStyle: 'cargo', shoeStyle: 'boots', hat: 'cap',
        line: pick(LINES.worker, k + 1), barks: BARKS.dock });
      if (w > 20) add({ name: 'SITE FOREMAN', role: 'worker', homeRadius: 1.0, ...at(w / 2 - 4.7, -d / 2 + 4.3), shirt: 0xf8fafc, pants: 0x1e293b, topStyle: 'longsleeve', hat: 'cap', glasses: true,
        line: '"Shipments are on schedule. For once."' });
    }
  }
}

/** One employee per strip-mall unit, standing behind that unit's counter. */
export function extraStripStaff(row, w, d, n, kinds, at, add) {
  const unit = w / n;
  for (let i = 0; i < n; i++) {
    const cx = (i - (n - 1) / 2) * unit;
    const kind = kinds[i];
    const name = kind === 0 ? 'BARISTA' : kind === 1 ? 'SALES ASSOCIATE' : 'SHOP CLERK';
    add({ name, role: 'worker', homeRadius: 0.8, ...at(cx, -d * 0.05 - 0.95), yaw: 0,
      shirt: kind === 0 ? 0x7c2d12 : kind === 1 ? 0x7c3aed : 0x16a34a, pants: 0x1e293b, topStyle: 'tshirt', hat: kind === 0 ? 'cap' : 'none',
      line: pick(kind === 0 ? LINES.barista : LINES.clerk, cx + i), barks: kind === 0 ? BARKS.barista : BARKS.clerk });
    if (hash01(cx * 1.7 + i * 3.1) < 0.5) {
      add({ name: kind === 0 ? 'CAFE CUSTOMER' : 'CUSTOMER', role: 'shopper', homeRadius: 2.0, ...at(cx + unit * 0.2, d * 0.18), ...look(cx + i, 'civ'), line: pick(LINES.civilian, cx + i) });
    }
  }
}
