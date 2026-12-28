import PLAN, { marsh, marshRadius, addZone, planHeight as H, FUJI, desertRoutes, GHOST_TOWN } from './worldPlan.js';
import { Out, A, mk, hashStr, pick, r1, zonedGrid, gridRoad, SIDEWALK, LAWN, ASPHALT, CONCRETE, PAVER } from './worldGenCities.js';

const PI = Math.PI;
const snap = (a) => Math.round(a / (PI / 2)) * (PI / 2);
const ADOBE = [0xd5a874, 0xc99a66, 0xe0b98a, 0xbd8a5a, 0xdcc197];
const TILE_ROOFS = [0x3a4048, 0x2f3640, 0x4a4f57, 0x5a4a44];
const J_WALLS = [0xf1ece0, 0xe4dccb, 0xd9d2c0, 0xc9bfa8, 0xebe7df];

const ribbon = (id, pts, o = {}) => ({
  id, prefab: 'road_ribbon', at: [0, 0], pts, halfW: o.halfW ?? 5, dy: o.dy ?? 0.1, samples: o.samples ?? Math.max(24, pts.length * 14),
  uvScale: 8, color: o.color ?? 0x2f353e, center: o.center, name: o.name
});

function frontage(o, { x, z, axis, len, gap, off, rng, mk: make, sideSkip = 0 }) {
  const n = Math.floor(len / gap);
  for (let i = 0; i < n; i++) for (const side of [-1, 1]) {
    if (rng() < sideSkip) continue;
    const t = (i - (n - 1) / 2) * gap + (rng() - 0.5) * 2;
    const px = axis === 'x' ? x + t : x + side * off, pz = axis === 'x' ? z + side * off : z + t;
    const ry = axis === 'x' ? (side > 0 ? PI : 0) : (side > 0 ? -PI / 2 : PI / 2);
    make(px, pz, ry, i, side);
  }
}

function desert() {
  const o = new Out('de');
  const rng = mk(hashStr('desert'));
  const roads = [];
  const {dx,dz}=PLAN.REDROCK;
  const g = (x, z) => Math.max(0.02,H(x+dx,z+dz));
  const town = (name,l,r,t,b,priority)=>addZone(name,l+dx,r+dx,t+dz,b+dz,priority);

  roads.push(ribbon('rd/dz_route40', [[358, 40], [430, 42], [520, 50], [610, 58], [700, 78], [760, 90], [830, 76], [900, 50]], { halfW: 5.8, center: 0xe9c33a, name: 'Route 40' }));
  roads.push(ribbon('rd/dz_dustbowl', [[440, -96], [520, -118], [590, -170], [630, -230], [645, -290], [690, -350], [720, -430], [706, -520]], { halfW: 5.4, center: 0xe9c33a, name: 'Dustbowl Road' }));
  roads.push(ribbon('rd/dz_solar', [[470, -440], [505, -440], [545, -438], [610, -440]], { halfW: 4.2, name: 'Solar Flats Spur' }));
  roads.push(ribbon('rd/dz_oil', [[648, -246], [700, -214], [750, -180], [800, -150]], { halfW: 4.2, color: 0x4a4540, name: 'Oil Field Road' }));
  roads.push(ribbon('rd/dz_wind', [[520, 52], [540, 140], [560, 215], [640, 236], [760, 238], [880, 214]], { halfW: 4.2, color: 0x4a4540, name: 'Ridge Road' }));
  roads.push(ribbon('rd/dz_loop', [[762, 88], [750, 10], [732, -80], [700, -170], [664, -232]], { halfW: 4.8, center: 0xe9c33a, name: 'Desert Loop' }));
  const ring = []; for (let a = 0; a < 12; a++) { const t = (a / 12) * PI * 2; ring.push([r1(810 + Math.cos(t) * 62), r1(-150 + Math.sin(t) * 62)]); } ring.push(ring[0]);
  roads.push(ribbon('rd/dz_oilring', ring, { halfW: 3.2, color: 0x4a4540, name: 'Oil Field Ring' }));

  frontage(o, { x: 424, z: 42, axis: 'x', len: 110, gap: 17, off: 15, rng, sideSkip: 0.15, mk: (px, pz, ry) => {
    o.bld('bld_adobe', px, pz, 0.02, { w: r1(8 + rng() * 3), d: r1(7 + rng() * 3), floors: rng() < 0.2 ? 2 : 1, wall: pick(rng, ADOBE), ry });
  } });
  o.bld('bld_strip', 404, 74, 0.02, { w: 30, d: 12, wall: 0xd9b88a, ry: PI });    
  o.add({ id: o.id('gas'), prefab: 'gas_station', at: [466, 62], yaw: PI, name: 'ROUTE 40 FUEL', martColor: 0xf5e6cc, roofColor: 0x9a3412, canopyColor: 0xdc2626, pumps: 3, validate: false });
  o.add({ id: o.id('wt'), prefab: 'prop_water_tower', at: [396, 18], y: 0.02, validate: false });
  town('REDROCK JUNCTION', 372, 480, 14, 82, 3);

  o.lot(760, 118, 46, 34, 0x4aa3c8, g(760, 118) + 0.03, { solid: false });                           
  o.lot(760, 118, 56, 44, 0x6f9a52, g(760, 118) + 0.01, { surface: 'grass' });
  for (let i = 0; i < 16; i++) { const a = i / 16 * PI * 2; o.add({ id: o.id('palm'), prefab: 'prop_palm', at: [r1(760 + Math.cos(a) * 29), r1(118 + Math.sin(a) * 23)], y: g(760, 118), s: 1.1, validate: false }); }
  frontage(o, { x: 760, z: 90, axis: 'x', len: 130, gap: 17, off: 14, rng, sideSkip: 0.1, mk: (px, pz, ry, i, side) => {
    if (side > 0 && Math.abs(px - 760) < 36) return;                    
    o.bld('bld_adobe', px, pz, g(px, pz), { w: r1(8 + rng() * 3), d: r1(7 + rng() * 2), floors: rng() < 0.3 ? 2 : 1, wall: pick(rng, ADOBE), ry });
  } });
  o.bld('bld_adobe', 790, 74, g(790, 74), { w: 14, d: 11, floors: 2, wall: 0xf0e4cd, ry: 0 });       
  town('MIRAGE SPRINGS', 700, 830, 55, 150, 3);

  frontage(o, { x: 645, z: -255, axis: 'z', len: 120, gap: 16, off: 14, rng, sideSkip: 0.25, mk: (px, pz, ry) => {
    o.bld('bld_adobe', px, pz, g(px, pz), { w: r1(8 + rng() * 3), d: r1(8 + rng() * 2), floors: 1, wall: pick(rng, [0xb08a5c, 0xa57b4f, 0x9a7048]), ry });
  } });
  o.add({ id: o.id('saloon'), prefab: 'house_walkin', at: [661, -228], w: 12, d: 9, wall: 0x8a5a3a, roof: 0x4a2f1f, name: 'DUSTBOWL SALOON', baseY: g(661, -228), validate: false });
  o.add({ id: o.id('wt'), prefab: 'prop_water_tower', at: [676, -290], y: g(676, -290), validate: false });
  o.bld('bld_warehouse', 712, -352, g(712, -352), { w: 26, d: 16, h: 9, wall: 0x7d6b55, doors: 2, ry: PI });     
  o.add({ id: o.id('silo'), prefab: 'prop_silo', at: [740, -356], y: g(740, -356), color: 0x8c7a62, validate: false });
  town('DUSTBOWL', 585, 720, -330, -190, 3); town('DUSTBOWL MINE', 680, 760, -380, -320, 3);

  for (let j = 0; j < 7; j++) for (let i = 0; i < 3; i++) {
    const x = 510 + i * 42, z = -394 - j * 13;
    o.add({ id: o.id('solar'), prefab: 'prop_solar_row', at: [x, z], n: 11, y: g(x, z), validate: false });
  }
  o.bld('bld_warehouse', 590, -420, g(590, -420), { w: 18, d: 12, h: 6, wall: 0xdfe3e6, doors: 1, ry: 0 });
  town('SOLAR FLATS', 480, 640, -500, -380, 3);

  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * PI * 2 + rng() * 0.3, r = 38 + (i % 3) * 26 + rng() * 10;
    const x = 810 + Math.cos(a) * r, z = -150 + Math.sin(a) * r;
    o.add({ id: o.id('pump'), prefab: 'prop_pumpjack', at: [r1(x), r1(z)], y: g(x, z), ry: rng() < 0.5 ? 0 : PI / 2, validate: false });
  }
  for (let i = 0; i < 4; i++) o.add({ id: o.id('tank'), prefab: 'prop_silo', at: [r1(798 + (i % 2) * 14), r1(-160 + Math.floor(i / 2) * 14)], y: g(800, -150), color: 0xcbd5e1, validate: false });
  town('REDROCK OIL FIELD', 715, 905, -245, -55, 3);

  for (let i = 0; i < 9; i++) { const x = 560 + i * 38, z = 255 + Math.sin(i * 1.3) * 14; o.add({ id: o.id('turb'), prefab: 'prop_wind_turbine', at: [x, r1(z)], y: g(x, z), ry: 0, validate: false }); }
  town('ALTAMONT RIDGE WIND FARM', 520, 900, 200, 300, 3);

  o.lot(700, -540, 210, 120, 0xe9e4d4, g(700, -540) + 0.03, { solid: false });
  o.lot(700, -540, 190, 8, 0xcfc8b0, g(700, -540) + 0.05);            
  town('MIRAGE DRY LAKE', 590, 810, -610, -470, 3);

  const avoid = [
    { bounds: [372, 14, 480, 82], r: 6 }, { bounds: [700, 55, 830, 150], r: 8 }, { bounds: [585, -330, 720, -190], r: 6 },
    { bounds: [480, -500, 640, -380], r: 6 }, { bounds: [715, -245, 905, -55], r: 6 }, { bounds: [590, -610, 810, -470], r: 4 },
    { bounds: [680, -380, 760, -320], r: 6 }, { bounds: [176, -580, 480, -105], r: 0 }, { bounds: [200, 36, 340, 210], r: 4 },
    { z: 40, r: 9 }, { z: -96, r: 12 }
  ];
  const scat = [
    { id: 'sc/dz_boulders', prefab: 'prop_boulder', bounds: [176, -640, 930, 300], count: 360, tries: 3000, s: [0.8, 3.4], yScale: [0.6, 0.9], filter: { hMin: 0.2, avoid } },
    { id: 'sc/dz_mesarocks', prefab: 'prop_boulder', bounds: [176, -640, 930, 300], count: 220, tries: 3000, s: [1.5, 4.5], yScale: [0.8, 1.2], filter: { hMin: 6, slopeMin: 0.25, avoid } }
  ];
  return { rows: o.rows, roads, scat };
}

function jungle() {
  const o = new Out('jg');
  const rng = mk(hashStr('jungle'));
  const roads = [];
  const g = (x, z) => H(x, z);
  const dirt = 0xb19772;

  roads.push(ribbon('rd/jg_route40', [[900, 50], [946, 40], [1010, 40], [1080, 52], [1150, 70], [1230, 66], [1300, 40], [1380, 30]], { halfW: 5.4, color: 0x34383f, center: 0xe9c33a, name: 'Route 40 (Verdant Reach)' }));
  roads.push(ribbon('rd/jg_temple', [[1002, 40], [1001, 7], [987, -14], [984, -39]], { halfW: 3.6, color: dirt, name: 'Temple Road' }));
  roads.push(ribbon('rd/jg_research', [[990, 40], [988, 70], [984, 92]], { halfW: 3.2, color: dirt, name: 'Research Station Track' }));
  roads.push(ribbon('rd/jg_coast', [[1080, 52], [1090, 140], [1098, 205], [1104, 262], [1108, 296]], { halfW: 4.4, color: 0x3e4249, name: 'Kapok Coast Road' }));
  roads.push(ribbon('rd/jg_high', [[1010, -10], [1055, -55], [1055, -75], [1145, -75], [1155, -85], [1150, -90], [1180, -120], [1180, -200]], { halfW: 3.8, color: dirt, name: 'Highland Switchback Road' }));
  roads.push(ribbon('rd/jg_highland_loop', [[1180, -200], [1205, -190], [1226, -218], [1205, -242], [1170, -252], [1137, -242], [1122, -220], [1122, -190], [1138, -166], [1170, -153], [1203, -164], [1223, -188], [1180, -200]], { halfW: 3.2, color: dirt, name: 'Highland Village Loop' }));
  roads.push(ribbon('rd/jg_ruins', [[1020,-219],[1062,-212],[1079, -267], [1070, -300], [1120, -330]], { halfW: 3.2, color: dirt, name: 'Ruins Path' }));

  roads.push(ribbon('rd/jg_jade',[[1380,30],[1381,-12],[1373,-48],[1391,-55]],
    {halfW:2.6,color:dirt,name:'Jade Crossing'}));
  roads.push({id:'br/jg_jade',prefab:'bridge_deck',at:[1408,-55],w:36,d:6,y:2.02,rails:.65,tag:'jungle_bridge'});
  roads.push(ribbon('rd/jg_court',[[1425,-55],[1460,-55],[1510,-116],[1596,-163],[1640,-220],
    [1692,-280],[1735,-370],[1690,-459],[1735,-538],[1740,-571]],
    {halfW:2.1,color:dirt,name:'Canopy Court Trail',samples:430}));
  for (const road of roads) if (road.color===dirt) {
    road.surface='dirt';
    road.repeat=[2,2];
  }
  const bridge = { id: 'br/jg_main', prefab: 'bridge_deck', at: [946, 40], w: 14, d: 11.5, y: 1.71, rails: 0.85, tag: 'jungle_bridge' };

  const kv = [[-34, -18], [-16, -26], [6, -24], [26, -16], [38, 2], [-38, 8], [-20, 20], [2, 24], [22, 20]];
  kv.forEach(([dx, dz], i) => o.bld('bld_stilt_hut', 1100 + dx, 245 + dz, 1.5, { w: r1(5 + rng() * 2), d: r1(5 + rng() * 2), ry: snap(Math.atan2(-dx, -dz)) }));
  o.lot(1100, 245, 12, 12, 0x8a7a5a, 1.52);
  for (let i = 0; i < 3; i++) o.add({ id: o.id('boat'), prefab: 'prop_rowboat', at: [1118 + i * 6, 322 - i * 4], y: -0.1, validate: false });
  addZone('KAPOK LANDING', 1048, 1152, 205, 290, 3);

  for (let i = 0; i < 4; i++) o.bld('bld_stilt_hut', 1040 + (i % 2) * 22, 150 + Math.floor(i / 2) * 20, 1.5, { w: 5.2, d: 5.2, ry: (i % 4) * PI / 2 });
  o.add({ id: o.id('camp'), prefab: 'prop_campfire', at: [1051, 160], y: 1.5, validate: false });
  addZone('RIVERBEND CAMP', 1020, 1085, 130, 190, 3);

  const hv = [[-30, -10], [-14, -24], [8, -26], [28, -14], [34, 8], [-34, 12], [-10, 22], [14, 24]];
  const hvOuter = [[-50, -34], [-28, -52], [4, -56], [38, -42], [54, -12], [48, 22], [20, 46], [-18, 48], [-48, 22]];
  [...hv, ...hvOuter].forEach(([dx, dz]) => o.bld('bld_stilt_hut', 1180 + dx, -200 + dz, 32, { w: r1(5 + rng() * 2), d: r1(5 + rng()), ry: snap(Math.atan2(-dx, -dz)) }));
  o.add({ id: o.id('totem'), prefab: 'prop_log', at: [1180, -200], y: 32, validate: false });
  addZone('HIGHLAND VILLAGE', 1130, 1230, -250, -150, 3);

  o.add({ id: o.id('ruins'), prefab: 'temple', at: [1020, -250], platW: 60, platD: 60, platH: 3, baseY: 30, ramp: { run: 12, w: 12 }, validate: false });
  addZone('LOST CITY RUINS', 975, 1065, -300, -200, 3);

  o.add({id:'jg/court',prefab:'temple',at:[1740,-602],baseY:42,relic:true,validate:false});
  addZone('CANOPY COURT',1685,1795,-660,-548,4);
  // Frame the processional paths. Leave a lane for guards and the player.
  for (const [x,z] of [[984,-70],[1020,-250],[1740,-602]]) {
    for (const side of [-1,1]) {
      for (const dz of [30,42]) {
        const px=x+side*(dz===30 ? 10 : 8);
        o.prop('prop_stela',px,z+dz,g(px,z+dz),0,{s:dz===30 ? 1.12 : .83});
      }
      for (const [dx,dz] of [[17,29],[22,39],[31,12],[29,-16],[12,-32]]) {
        const px=x+side*dx,pz=z+dz;
        if (Math.abs(px-PLAN.jungleRiverX(pz))<9) continue;
        o.prop(dz===39?'prop_kapok':'prop_palm',px,pz,g(px,pz),rng()*PI,{s:1.1+rng()*.46});
      }
      for (let i=0;i<38;i++) {
        const px=x+side*(6+rng()*18),pz=z+25+rng()*19;
        if (Math.abs(px-PLAN.jungleRiverX(pz))<8) continue;
        o.prop('prop_heliconia',px,pz,g(px,pz),rng()*PI*2,{s:.45+rng()*1.24});
      }
    }
  }
  const clear = [
    { bounds:[1703,-638,1777,-552],r:5 },
    { bounds: [1048, 205, 1152, 290], r: 4 }, { bounds: [1020, 130, 1085, 190], r: 4 }, { bounds: [1130, -250, 1230, -150], r: 6 },
    { bounds: [975, -300, 1065, -200], r: 6 }, { bounds: [930, -120, 1040, -20], r: 6 }, { bounds: [950, 70, 1010, 125], r: 4 },
    { bounds:[1360,-64,1432,-47],r:1 }
  ];
  // The same noise field controls crown height, understory density and light transmission.
  const forest = (name,prefab,count,s,pad,extra={}) => ({
    id:'sc/jungle_'+name,prefab,count,s,pad,tries:count*15,bounds:[555,-1240,2110,336],
    filter:{hMin:.36,slopeMax:.77,jungle:true,avoidRoads:true,avoid:clear},...extra
  });
  const scat = [
    forest('kapok','prop_kapok',4190,[1.12,2.82],2,{keepout:2.4}),
    forest('understory','prop_tree',2450,[1.45,2.58],1.2,{variant:'oak',every:{4:'prop_palm'}}),
    forest('ferns','prop_heliconia',8040,[.43,1.53],.5,{every:{9:'prop_boulder'}}),
    forest('outcrops','prop_boulder',360,[1.65,4.2],3,{yScale:[.6,1.35]}),
    { id: 'sc/jungle_palms', prefab: 'prop_palm', bounds: [905, 230, 1535, 335], count: 220, tries: 2500, s: [0.9, 1.4], filter: { hMin: 0.2, hMax: 6, avoidRoads:true, avoid: clear } }
  ];
  // Concentrate part of the existing vegetation budget along the water.
  addZone('Cypress Marsh',marsh.x-80,marsh.x+80,marsh.z-62,marsh.z+62,12);
  for (let i=0;i<105;i++) {
    const a=i*2.4, dx=marsh.rx*Math.cos(a), dz=marsh.rz*Math.sin(a);
    let r=1;
    for(let j=0;j<4;j++) r+=.6*(1-marshRadius(marsh.x+r*dx,marsh.z+r*dz));
    const tree=i%5===0;
    r+=tree ? .045 : rng()*.1-.08;
    const x=marsh.x+r*dx,z=marsh.z+r*dz;
    o.prop(tree?'prop_kapok':'prop_heliconia',x,z,g(x,z)-.1,a,{s:tree?1.6:1.1+rng()*.5});
    if(i%3===0) {
      const px=marsh.x+.79*dx,pz=marsh.z+.79*dz;
      if(g(px,pz)<marsh.y-.14) o.prop('prop_lilies',px,pz,marsh.y+.027,a);
    }
    if(i%13===0) o.prop('prop_boulder',x,z,g(x,z)-.16,-a,{kind:'log',r:.29});
  }
  for (const river of [PLAN.channels.jadeRiverX, PLAN.channels.jungleRiverX]) {
    for (let z=river.start+8;z<river.end-6;z+=5+rng()*7) {
      if (Math.abs(z-(river.width===14 ? -55 : 40))<13) continue;
      const side=rng()<.5?-1:1, x=river.x(z)+side*(river.width*.86+rng()*1.5);
      const radius=1.2+rng()*2.6;
      o.prop('prop_boulder',x,z,g(x,z)-.25,rng()*PI,{r:radius,sy:.64+rng()*.37,mat:'graniteBank'});
      const tx=x+side*(radius+2.1);
      if (Math.abs(z)>65 || river.width===14)
        o.prop(rng()<.42?'prop_kapok':'prop_heliconia',tx,z,g(tx,z)-.12,rng()*PI,{s:1.25+rng()*.7});
      const bx=river.x(z)+side*river.width*rng()*.64;
      o.prop('prop_boulder',bx,z,g(bx,z)-.1,rng()*PI,{r:.32+rng()*.82,sy:.64,mat:'graniteBank'});
    }
  }
  return { rows: o.rows, roads, bridge, scat };
}

function japan() {
  const o = new Out('jx');
  const rng = mk(hashStr('japan'));
  const roads = [];


  A.jhouses = (c) => {
    const { o: oo, x, z, w, d, top } = c; const r = c.rng;
    oo.lot(x, z, w + 0.6, d + 0.6, 0xb9b6ad, top);
    const n = Math.max(3, Math.floor(w / 10)), hw = w / n, hd = Math.min(13, d / 2 - 2);
    for (const side of [1, -1]) for (let i = 0; i < n; i++) {
      oo.bld('bld_house', x - w / 2 + (i + 0.5) * hw, z + side * (d / 2 - hd / 2 - 1), top + 0.03, {
        w: r1(hw - 0.5), d: r1(hd), floors: r() < 0.5 ? 2 : 1, wall: pick(r, J_WALLS), roof: pick(r, TILE_ROOFS), variant: 'hip', ry: side > 0 ? 0 : PI
      });
    }
    oo.lot(x, z, w - 1, 2.2, 0x8f8f8f, top + 0.02);
    oo.tree(x + w / 2 - 2, z + 0.5, top, 'birch');
  };
  A.japartments = (c) => {
    const { o: oo, x, z, w, d, top } = c; const r = c.rng;
    oo.lot(x, z, w + 0.6, d + 0.6, 0xb9b6ad, top);
    oo.bld('bld_block', x, z, top + 0.03, { w: r1(w - 8), d: r1(d - 8), floors: Math.round(6 + r() * 7), style: pick(r, ['modern', 'concrete']), wall: pick(r, [0xeeeeea, 0xd6d9dc, 0xc9ced3, 0xe9e1d3]), awning: false, ground: 'lobby', ry: 0 });
    oo.lot(x, z - d / 2 + 2.6, w - 3, 3.4, 0x9ca3af, top + 0.03, { lines: true });
  };
  A.jshops = (c) => {
    const { o: oo, x, z, w, d, top } = c; const r = c.rng;
    oo.lot(x, z, w + 0.6, d + 0.6, 0xb9b6ad, top);
    for (const side of [1, -1]) oo.bld('bld_block', x, z + side * (d / 2 - 7.5), top + 0.03, { w: r1(w - 3), d: 13, floors: Math.round(3 + r() * 3), style: 'modern', wall: pick(r, [0xf0ebe0, 0xdfe5ea, 0xe8dcc8]), awning: pick(r, [0xdc2626, 0x2563eb, 0xf59e0b, 0x16a34a]), ry: side > 0 ? 0 : PI });
  };
  A.jgarden = (c) => {
    const { o: oo, x, z, w, d, top } = c; const r = c.rng;
    oo.lot(x, z, w + 0.6, d + 0.6, 0xb9b6ad, top);
    oo.lot(x, z, w - 1, d - 1, 0x5f9a45, top + 0.03, { surface: 'grass' });
    oo.lot(x, z, 10, 8, 0x4c9fb7, top + 0.06);
    oo.lot(x, z + d / 4, w - 4, 2.2, 0xcfc7b4, top + 0.05);
    for (let i = 0; i < 6; i++) oo.add({ id: oo.id('cherry'), prefab: 'prop_cherry', at: [r1(x + (r() - 0.5) * (w - 6)), r1(z + (r() - 0.5) * (d - 6))], baseY: top + 0.03, validate: false });
  };
  A.jfactory = (c) => A.industrial(c);

  const residential = [['jshops', 'japartments', 'jhouses', 'jhouses', 'jgarden'], ['jhouses', 'jhouses', 'japartments', 'jshops', 'jhouses'], ['jhouses', 'jgarden', 'jhouses', 'jhouses', 'jfactory']];
  const south = { x0: 2220, z0: 836, nx: 5, nz: 3, px: 60, pz: 60, road: 14, roadTop: 0.3, seed: 'tokyoN' };
  zonedGrid(o, { ...south, zone: (i, j) => residential[j][i] });
  roads.push(gridRoad('rd/jx_south', south));
  A.skyline = ({o,x,z,top,rng}) => {
    const w = 26 + Math.floor(rng()*9), floors = 18 + Math.floor(rng()*21);
    o.lot(x,z,46,46,SIDEWALK,top);
    const residential = rng()<.45;
    o.add({id:o.id('spire'),prefab:'tower',at:[x,z],w,d:30,floors,floorH:3.65,lobbyH:5,
      name:pick(rng,['HIKARI','AOZORA','GINZA','SAKURA'])+' '+(residential?'RESIDENCES':'CENTRE')+' '+x,
      style:residential?'slab':'glass',glass:pick(rng,[0x245369,0x487889,0x365170,0x385f67]),
      frame:pick(rng,[0x182839,0x474747,0x8497a2]),crown:rng()<.3?'helipad':'block',
      program:[['retail',1],[residential?'residential':'office',floors-3],['penthouse',1]],
      noScale:true,baseY:top,validate:false});
    for (const side of [-1,1]) {
      o.add({id:o.id('neon'), prefab:'prop_neon_sign', at:[x,z+side*15.8],
        w:20,h:9,y:0,baseY:top+6,ry:side<0?PI:0,
        color:pick(rng,['neonPink','neonBlue','neonOrange','neonGreen']),validate:false});
    }
  };
  const skyline = [['skyline','jshops','skyline','jgarden','skyline'],
    ['jshops','skyline','skyline','skyline','jshops'],
    ['skyline','skyline','jshops','skyline','japartments']];
  const north = { x0: 2220, z0: 324, nx: 5, nz: 3, px: 60, pz: 60, road: 14, roadTop: 0.3, seed: 'tokyoS' };
  zonedGrid(o, { ...north, zone: (i, j) => skyline[2 - j][i] });
  roads.push(gridRoad('rd/jx_north', north));
  addZone('GREATER TOKYO SOUTH', 2180, 2520, 800, 1000, 2); addZone('GREATER TOKYO NORTH', 2180, 2520, 270, 480, 2);

  const core={x0:2220,z0:520,nx:5,nz:5,px:60,pz:60,road:14,roadTop:.3};
  const boulevard=gridRoad('rd/jx_boulevard',core);
  boulevard.ns.at=[2190,2370,2430,2490];
  boulevard.ew.at=[490,550,610,670,790];
  boulevard.ns.d=346;
  roads.push(boulevard);
  roads.push(ribbon('rd/jx_airstrip',[[2940,860],[2980,900],[3000,960],[3020,988]],{halfW:6,samples:90,name:'Terminal Drive'}));
  roads.push(ribbon('rd/jx_ring', [[2162, 840], [2162, 1000], [2280, 1060], [2460, 1060], [2590, 1010], [2600, 880], [2552, 790], [2552, 500], [2590, 380], [2500, 250], [2300, 230], [2200, 300], [2162, 440]], { halfW: 6.5, color: 0x2e3238, center: 0xf5f5f5, name: 'Shuto Expressway' }));
  roads.push(ribbon('rd/jx_island', [[2552, 640], [2630, 690], [2720, 800], [2840, 880], [2940, 860], [3000, 790], [2992, 760]], { halfW: 5.2, color: 0x34383f, center: 0xe9c33a, name: 'Aurafuji Skyline Road' }));
  roads.push(ribbon('rd/jx_kyoto', [[2552, 880], [2562, 940], [2562, 1010], [2600, 1090]], { halfW: 4.4, color: 0x3a3e44, name: 'Kyoto Highway' }));
  roads.push(ribbon('rd/jx_fuji', [[2630, 700], [2666, 760], [2720, 770], [2770, 740], [2800, 700], [2790, 660], [2760, 630], [2730, 640]], { halfW: 3.4, color: 0x6e6659, name: 'Mt. Aurafuji Trail' }));
  roads.push(ribbon('rd/jx_paddy', [...PLAN.farmRoad.map(([x,z])=>[x,z]),[2790,1360]], { halfW: 3.6, samples: 210, name: 'Paddy Road' }));

  const kx = 2560, kz = 1010, ky = 12;
  roads.push(ribbon('rd/jx_machiya', [[2500, 1010], [2530, 1010], [2560, 1010], [2590, 1010], [2620, 1010]], { halfW: 3.2, color: 0x8b8578, dy: 0.1, name: 'Gion Lane' }));
  for (let i = 0; i < 5; i++) for (const s of [-1, 1]) {
    const x = 2512 + i * 22 + (rng() - 0.5) * 2, z = kz + s * 10;
    o.add({ id: o.id('machiya'), prefab: i % 3 === 2 ? 'kominka' : 'machiya', at: [r1(x), r1(z)], w: 7 + (i % 2), d: 10, h: 6.5, ry: s > 0 ? PI : 0, validate: false });
  }
  o.add({ id: o.id('cafe'), prefab: 'shop_cafe', at: [2500, 1024], ry: PI, validate: false });
  o.add({ id: o.id('izakaya'), prefab: 'shop_izakaya', at: [2618, 996], ry: 0, validate: false });
  o.add({ id: o.id('kimono'), prefab: 'shop_kimono', at: [2590, 1024], ry: PI, validate: false });
  o.add({ id: o.id('pottery'), prefab: 'shop_pottery', at: [2546, 996], ry: 0, validate: false });
  o.add({ id: o.id('onsen'), prefab: 'onsen', at: [2600, 1050], w: 14, d: 14, ry: PI, validate: false });
  o.add({ id: o.id('garden'), prefab: 'japanese_garden', at: [2510, 1050], w: 18, d: 18, validate: false });
  o.add({ id: o.id('shrine'), prefab: 'shrine', at: [2562, 1056], w: 12, d: 14, ry: PI, validate: false });
  o.add({ id: o.id('torii'), prefab: 'prop_torii', at: [2562, 1030], ry: 0, s: 1.4, validate: false });
  o.add({ id: o.id('tea'), prefab: 'tea_house', at: [2536, 1062], ry: PI, validate: false });
  o.add({ id: o.id('bamboo'), prefab: 'bamboo_forest', at: [2630, 1090], w: 50, d: 40, validate: false });
  o.add({ id: o.id('bamboo'), prefab: 'bamboo_forest', at: [2470, 1100], w: 40, d: 50, validate: false });
  for (let i = 0; i < 8; i++) o.add({ id: o.id('lantern'), prefab: 'prop_stone_lantern', at: [2562 + (i % 2 ? 4 : -4), 1020 + i * 4.6], y: ky, ry: 0, validate: false });
  for (let i = 0; i < 14; i++) o.add({ id: o.id('maple'), prefab: i % 2 ? 'prop_cherry' : 'prop_maple', at: [r1(2470 + rng() * 190), r1(960 + rng() * 120)], validate: false });
  addZone('KYOTO HIGHLANDS', 2460, 2660, 950, 1110, 3);

  o.add({ id: o.id('lodge'), prefab: 'house_walkin', at: [2630, 700], w: 11, d: 9, wall: 0xdad2c0, roof: 0x7c2d12, name: 'FUJI 5TH STATION', baseY: 18.0, validate: false });
  o.add({ id: o.id('torii'), prefab: 'prop_torii', at: [2618, 712], y: 18, ry: PI / 2, s: 1.2, validate: false });
  addZone('MT. AURAFUJI', 2560, 2980, 430, 850, 3);

  for (let j = 0; j < 6; j++) for (let i = 0; i < 9; i++) {
    const x = 2700 + i * 24 + (j % 2) * 4, z = 1230 + j * 22;
    o.add({ id: o.id('paddy'), prefab: 'prop_paddy', at: [x, z], w: 21, d: 19, y: 27, crop: (i + j) % 3 === 0 ? 0xb8ac49 : (i + j) % 3 === 1 ? 0x6faa44 : 0x8bbd4e, validate: false });
  }
  for (let i = 0; i < 4; i++) o.add({ id: o.id('farm'), prefab: 'kominka', at: [2710 + i * 34, 1208], w: 9, d: 11, ry: 0, validate: false });
  addZone('AURAFUJI RICE TERRACES', 2680, 2920, 1190, 1370, 3);

  for (let i = 0; i < 7; i++) {
    const t = (i / 6 - 0.5) * 70;
    o.add({ id: o.id('kominka'), prefab: 'kominka', at: [r1(2992 + (i % 2 ? 14 : -14)), r1(760 + t)], w: 8, d: 10, ry: i % 2 ? -PI / 2 : PI / 2, validate: false });
  }
  o.add({ id: o.id('fish'), prefab: 'prop_fish_market', at: [2976, 810], w: 18, d: 22, ry: PI / 2, validate: false });
  for (let i = 0; i < 3; i++) o.add({ id: o.id('boat'), prefab: 'prop_rowboat', at: [[3144,3166,3173][i], 740 + i * 22], y: -0.1, validate: false });
  addZone('AURAFUJI FISHING VILLAGE', 2940, 3060, 700, 840, 3);

  const pass = PLAN.pass.map(([x,z])=>[x,z]);
  roads.push(ribbon('rd/jx_pass',pass,{halfW:4.2,samples:760,name:'Akari Pass'}));
  const landmarks = ['tea_house','shrine','onsen','shrine'];
  for (const [i,[x,z,h]] of PLAN.villages.entries()) {
    const landmark = landmarks[i], sideX = i%2 ? 39 : -39;
    roads.push(ribbon('rd/jx_lane_'+z, [[x-62,z],[x,z],[x+62,z]], {halfW:3.1,color:0x897863}));
    for (const side of [-1,1]) for (const dx of [-48,-28,28,48]) {
      o.add({id:o.id('inn'),prefab:rng()<.5?'kominka':'machiya',at:[x+dx,z+side*13],
        w:9,d:11,ry:side>0?PI:0,validate:false});
      o.add({id:o.id('lantern'),prefab:'prop_stone_lantern',at:[x+dx-6,z+side*5],y:h,validate:false});
    }
    o.add({id:o.id(landmark),prefab:landmark,at:[x+sideX,z+34],ry:PI,validate:false});
    if (landmark==='shrine') o.add({id:o.id('gate'),prefab:'prop_torii',at:[x+sideX,z+23],y:h,validate:false});
    o.add({id:o.id('bamboo'),prefab:'bamboo_forest',at:[x-sideX,z-32],w:30,d:16,validate:false});
    for(const dx of [-58,-38,38,58]) o.add({id:o.id('cherry'),prefab:'prop_cherry',at:[x+dx,z-6],validate:false});
  }
  addZone('MOUNT AKARI',2540,2940,1710,2160,4);
  addZone('AKARI PASS',2200,2630,1340,2430,3);
  const clear = [
    ...PLAN.villages.map(([x,z])=>({bounds:[x-68,z-45,x+68,z+45],r:4})),
    {bounds:[2670,1180,2930,1370],r:3},
    { bounds: [2160, 270, 2560, 1000], r: 6 }, { bounds: [2460, 950, 2660, 1110], r: 6 }, { bounds: [2340, 270, 2590, 460], r: 6 },
    { bounds: [2940, 700, 3060, 840], r: 6 }, { bounds: [2935, 880, 3150, 1150], r: 6 }, { bounds: [2610, 690, 2650, 720], r: 4 }
  ];
  const scat = [
    { id: 'sc/jx_cedar', prefab: 'prop_pine', bounds: [2100, 180, 3230, 2640], count: 7300, tries: 39000, s: [0.9, 1.7], yScale: [0.9, 1.4], snow: false, filter: { hMin: 1, hMax: 95, slopeMax: 0.9, groveMin: 0.34, groveFreq: 0.012, avoidRoads: true, avoid: clear } },
    { id: 'sc/jx_snow', prefab: 'prop_pine', bounds: [2600, 480, 2940, 800], count: 500, tries: 6000, s: [0.7, 1.2], snow: true, filter: { hMin: 80, hMax: 135, slopeMax: 1.0, avoidRoads: true, avoid: clear } },
    { id: 'sc/jx_broadleaf', prefab: 'prop_tree', bounds: [2100, 180, 3230, 2640], count: 1600, tries: 14000, s: [0.9, 1.5], variant: ['oak', 'birch'], filter: { hMin: 0.8, hMax: 60, slopeMax: 0.5, groveMin: 0.4, groveFreq: 0.02, avoidRoads: true, avoid: clear } },
    { id: 'sc/jx_rocks', prefab: 'prop_boulder', bounds: [2100, 180, 3230, 2640], count: 260, tries: 3000, s: [0.8, 3], filter: { hMin: 0.8, slopeMin: 0.3, avoidRoads: true, avoid: clear } }
  ];
  return { rows: o.rows, roads, scat };
}

function range() {
  const avoid = [{bounds:[570,-1690,1390,-718]}, {bounds:[-1200,-660,-480,-390]},
    { path: 'roadC', r: 32 }, { path: 'riverX', r: 8 },
    ...PLAN.hamlets.map(([x,z]) => ({bounds:[x-54,z-29,x+54,z+29],r:2}))];
  return [
    { id: 'sc/mt2_pines_w', prefab: 'prop_pine', tall: true, bounds: [-1480, -1830, -165, -485], count: 3800, tries: 19000, s: [0.8, 2.1], yScale: [0.9, 1.5], filter: { hMin: 2.5, hMax: 118, slopeMax: 1.05, groveMin: 0.26, avoid } },
    { id: 'sc/mt2_pines_e', prefab: 'prop_pine', tall: true, bounds: [310, -1860, 1530, -635], count: 6300, tries: 29000, s: [0.8, 2.1], yScale: [0.9, 1.5], filter: { hMin: 2.5, hMax: 118, slopeMax: 1.05, groveMin: 0.26, avoid } },
    { id: 'sc/mt2_snow', prefab: 'prop_pine', tall: true, snow: true, bounds: [-830, -1660, 1530, -590], count: 1800, tries: 23000, s: [0.7, 1.6], yScale: [0.9, 1.3], filter: { hMin: 104, hMax: 195, slopeMax: 1.15, groveMin: 0.24, avoid } },
    { id: 'sc/mt2_rocks', prefab: 'prop_boulder', bounds: [-830, -1660, 1530, -590], count: 650, tries: 11000, s: [0.6, 2.8], yScale: [0.7, 0.7], filter: { slopeMin: 0.28, avoid } },
    { id: 'sc/lx_heights', prefab: 'prop_pine', tall: true, bounds: [-1060, 710, 905, 1990], count: 2200, tries: 14000, s: [0.7, 1.6], filter: { hMin: 6, hMax: 150, slopeMax: 1.0, groveMin: 0.3, avoid: [
      { bounds: [-340, 930, 880, 1010], r: 0 },
      { bounds: [-638, 412, -312, 1128], r: 5 }
    ] } },
    { id: 'sc/west_coast_pines', prefab: 'prop_pine', tall: true, bounds: [-1420, -430, -850, 340], count: 1400, tries: 9000, s: [0.8, 1.8], filter: { hMin: 12, hMax: 105, slopeMax: 1.05, groveMin: 0.34, avoid } }
  ];
}

export function genBiomes() {
  const d = desert(), j = jungle(), t = japan();
  const cabins = new Out('mt');
  const mountainRng = mk(hashStr('mountain homes'));
  for (const [x,z,h] of PLAN.hamlets) {
    for (const side of [-1,1]) for (let i=-2;i<=2;i++) {
      const px=x+i*21+r1(mountainRng()*4-2), pz=z+side*(12+r1(mountainRng()*6));
      cabins.add({id:cabins.id('cabin'),prefab:'house_walkin',at:[px,pz],baseY:h+.12,
        w:9+Math.abs(i),d:8,h:4+r1(mountainRng()),foundation:{h:1},
        wall:pick(mountainRng,[0xa6774d,0xe1d4bf,0x977053,0xb0a28c]),roof:pick(mountainRng,[0x5e342a,0x303c42,0x435445]),validate:false});
    }
    cabins.lot(x,z,102,5,0x90795f,h+.04);
    for(const dx of [-48,0,48]) cabins.lamp(x+dx,z+3,h);
  }
  const mountainLinks = [];
  for (const { x, z, h, gas } of PLAN.mountainSites) {
    const frontage = x + (gas ? 19 : -5);
    mountainLinks.push(ribbon('rd/mtn_access_' + z, [[frontage, z], [PLAN.roadC(z), z]],
      { halfW: gas ? 8 : 3, dy: .10, samples: 20, name: gas ? 'Summit Fuel access' : 'Cabin driveway' }));
    if (gas) {
      cabins.add({ id: 'mt/fuel', prefab: 'gas_station', at: [x,z], baseY: h,
        name: 'SUMMIT FUEL', pumps: 2, canopyColor: 0x166534, roofColor: 0x374151, validate: false });
    } else {
      cabins.add({ id: cabins.id('cabin'), prefab: 'house_walkin', at: [x,z], cabin: true,
        name: 'Mountain cabin', baseY: h + .12, w: 10, d: 8, h: 3.8, foundation: { h: 1 },
        wall: pick(mountainRng, [0x986344, 0xb38155, 0x79533a]), roof: 0x354044, validate: false });
      cabins.lot(x, z+6, 11, 4, 0x90795f, h+.08);
    }
  }
  const cityLinks = [
    ...mountainLinks,
    ribbon('rd/mtn_pass', [[120,-560],[120,-574],[125,-587],[136,-596],[145,-596]],
      {halfW: 6, dy: .09, samples: 32, name: 'Sunnyvale Pass'}),
    ribbon('rd/hills_villas',[[-209,-100],[-260,-100],[-360,-100],[-409,-100]],{halfW:6,name:'Laurel Drive',samples:170}),
    ribbon('rd/westside_row',[[-231,-12],[-265,-12],[-325,-12],[-370,-12],[-373,-44],[-373,-100]],{halfW:6,name:'Westside Avenue',samples:120}),
    ribbon('rd/frost_access',[[-409,-100],[-447,-166],[-504,-290],[-502,-424],[-506,-547]],{halfW:6,name:'Frostpine Parkway',samples:270}),
    ribbon('rd/eg_coast',[[360,40],[500,40],[720,38],[900,50]],{halfW:7,center:0xfacc15,samples:260}),
    ribbon('rd/eg_redrock',[[464,-542],[520,-620],[568,-754],[590,-936],[620,-980],[778,-980]],{halfW:7,center:0xfacc15,samples:300}),
    ribbon('rd/eg_base',[[860,-1116],[830,-1170],[801,-1198],[801,-1240]],{halfW:6,center:0xfacc15,samples:100}),
    ribbon('rd/eg_link40',[[778,-980],[847,-1020],[860,-1116]],{halfW:6,center:0xfacc15,samples:110}),
    ribbon('rd/la_west_parkway', [[-234, 744], [-234, 773], [-245, 796], [-228, 822], [-228, 838]], { halfW: 5.8, name: 'West Park Avenue' }),
    ribbon('rd/la_crescent', [[-60,935],[-30,935],[12,950],[46,957],[89,934],[124,913],[152,910],[188,910]],
      { halfW: 6.3, samples: 132, center: 0xfacc15, name: 'Crescent Boulevard' }),
    ribbon('rd/la_school_link', [[-60, 838], [-44, 820], [18, 802], [88, 780], [136, 760]], { halfW: 5.8, name: 'School Parkway' }),
    ribbon('rd/la_east_parkway', [[152, 860], [172, 854], [188, 838]], { halfW: 5.8, name: 'Harbor Parkway' }),
    ribbon('rd/la_dock_link', [[440, 838], [470, 836], [492, 824], [506, 816]], { halfW: 5.8, name: 'Dock Road' }),
    ribbon('rd/la_north_connector', [[152, 910], [152, 860], [148, 808], [136, 760], [124, 732], [124, 660], [60, 660], [-12, 660], [-60, 660], [-108, 660], [-180, 660], [-234, 660]], { halfW: 6.2, center: 0xfacc15, name: 'Los Aura North Connector' }),
    ribbon('rd/i88_exit14_downtown', [[141, 448], [136, 448], [131, 452], [127, 458], [128, 464], [124, 468]], { halfW: 5.2, dy: 0.16, center: 0xfacc15, name: 'I-88 Downtown Exit 14' }),
    ribbon('rd/i88_exit16_airport', [[163, 534], [170, 535], [177, 540], [183, 548], [188, 556], [190, 564]], { halfW: 5.2, dy: 0.16, center: 0xfacc15, name: 'I-88 Airport Exit 16' }),
    ribbon('rd/i88_exit18_port', [[163, 640], [170, 642], [179, 648], [186, 659], [192, 674], [203, 680]], { halfW: 5.5, dy: 0.16, center: 0xfacc15, name: 'I-88 Port District Exit 18' }),
    ribbon('rd/la_port_arterial', [[190, 564], [194, 605], [198, 650], [203, 680], [220, 700], [270, 716], [340, 727], [432, 732], [548, 732]], { halfW: 6.5, dy: 0.16, center: 0xfacc15, name: 'Los Aura Airport and Port Arterial' })
  ];
  addZone('MERCY • GHOST TOWN',GHOST_TOWN.x-71,GHOST_TOWN.x+71,GHOST_TOWN.z-95,GHOST_TOWN.z+95,4);
  addZone('COPPER NARROWS',1500,3750,-2220,-1700,3);
  addZone('REDROCK AIR BASE',604,978,-1386,-1194,4);
  const extensions = desertRoutes.map(({name,width,pts},i)=>{
    const length=pts.reduce((s,[x,z],j)=>j?s+Math.hypot(x-pts[j-1][0],z-pts[j-1][1]):0,0);
    const road=ribbon('rd/desert_range_'+i,pts.map(([x,z])=>[x,z]),{
      halfW:width,name,samples:Math.ceil(length/1.7),dy:i?.075:.12,color:i?0xba895b:0x383639
    });
    return i ? {...road,surface:'dirt',repeat:[2,2]} : {...road,highway:true};
  });
  const ROADS = [...d.roads, ...j.roads, j.bridge, ...t.roads, ...cityLinks, ...extensions];
  const WATER = [{
    id:'wat/marsh', prefab:'water_surface', bounds:[marsh.x-76,marsh.x+76,marsh.z-55,marsh.z+55],
    y:marsh.y,landAware:true,bed:H,wave:.045,seg:3,shallow:0x767341,deep:0x273822,foam:0xb9ba8a
  },{
    id:'wat/verdant_river_jade', prefab:'river_system', center:'jadeRiverX', z:[-665,300],
    halfW:14, wave:.16, current:[0,1.35], flow:.87, step:2, shallow:0x56ba9b, deep:0x104843, foam:0xcdf4db
  },{
    id: 'wat/verdant_river', prefab: 'river_system', center: 'jungleRiverX', z: [-700, 300], halfW: 8, lift: 0.3, wave: 0.2,
    current: [0, 1.1], flow: 0.7, step: 3, shallow: 0x2dd4bf, deep: 0x0f766e, foam: 0xccfbf1, keepoutStep: 12
  }];
  for (const row of t.rows.filter(r=>r.prefab==='prop_paddy')) {
    const [x,z]=row.at, a=row.w/2-.54, b=row.d/2-.54;
    WATER.push({id:'wat/jp_'+row.id,prefab:'water_surface',bounds:[x-a,x+a,z-b,z+b],
      y:row.y+.235,bed:row.y+.075,wave:.025,seg:4,shallow:0x73a798,deep:0x305f57});
  }
  return { ROADS, PLACEMENTS: [...cabins.rows, ...d.rows, ...j.rows, ...t.rows], SCATTERS: [...d.scat, ...j.scat, ...t.scat, ...range()], WATER };
}
