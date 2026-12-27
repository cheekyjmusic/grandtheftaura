import * as THREE from 'three';
import { mergeGeometries } from '../vendor/utils/BufferGeometryUtils.js';

// Batch the fixed fittings once, keeping each moving door panel independent.
export function fitAmbulance(body, cab, rear, steering) {
  const graphite = 0x202a33, trim = 0x445461, vinyl = 0x285463, seam = 0x508694;
  const white = 0xe6eff1, steel = 0x98aeba, teal = 0x177f86, red = 0xc33834;
  const material = new THREE.MeshStandardMaterial({vertexColors:true, roughness:.68});
  const lit = new THREE.MeshBasicMaterial({vertexColors:true});
  const pieces = [];
  function box(color,x,y,z,w,h,d,rx=0,rz=0) {
    const g = new THREE.BoxGeometry(w,h,d);
    g.rotateX(rx).rotateZ(rz).translate(x,y,z);
    const c = new THREE.Color(color);
    const rgb = new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count*3),3);
    for (let i=0;i<rgb.count;i++) rgb.setXYZ(i,c.r,c.g,c.b);
    g.setAttribute('color',rgb);
    pieces.push(g);
  }
  function batch(parent,name,mat=material) {
    const mesh = new THREE.Mesh(mergeGeometries(pieces),mat);
    mesh.name = name;
    mesh.userData.interior = true;
    mesh.receiveShadow = mat === material;
    parent.add(mesh);
    pieces.length = 0;
  }

  // Cab shell, footwells, instrument binnacle and center stack.
  box(graphite,0,.56,1.79,1.94,.09,1.28);
  box(trim,0,1.26,1.16,1.87,1.56,.055);
  box(steel,0,2.03,1.54,1.51,.05,.74);
  box(graphite,0,1.16,2.28,1.86,.28,.43);
  box(trim,0,1.31,2.29,1.84,.055,.45);
  box(graphite,-.46,1.365,2.19,.55,.15,.26);
  box(trim,0,.98,2.08,.39,.61,.21);
  box(graphite,0,1.19,1.968,.32,.17,.025);
  box(graphite,0,.73,1.79,.31,.32,.47);
  box(steel,0,.965,1.83,.025,.16,.025,-.23);
  box(graphite,0,1.05,1.81,.065,.06,.075);
  box(steel,.46,1.18,2.055,.14,.022,.028);
  for (const x of [-.79,.79]) {
    for (let j=0;j<4;j++) box(graphite,x,1.22+j*.024,2.052,.14,.012,.03);
    box(trim,x,1.68,2.21,.054,.92,.063,-.72);
  }
  for (const x of [-.46,.46]) {
    box(graphite,x,.72,1.64,.43,.26,.43);
    box(vinyl,x,.895,1.65,.55,.15,.53);
    box(vinyl,x,1.2,1.337,.55,.64,.14,-.11);
    box(seam,x,1.21,1.413,.36,.52,.025,-.11);
    box(vinyl,x,1.64,1.29,.36,.23,.15);
    for (const s of [-1,1]) {
      box(steel,x+s*.1,1.53,1.29,.023,.12,.023);
      box(seam,x+s*.24,.982,1.65,.06,.045,.47);
    }
    box(red,x-Math.sign(x)*.3,.99,1.51,.05,.07,.075);
  }
  batch(body,'Cab and seats');
  box(trim,0,0,0,.33,.036,.04);
  box(graphite,0,0,0,.13,.095,.066);
  box(trim,0,-.105,0,.038,.14,.033);
  batch(steering,'Steering wheel spokes');
  for (const x of [-.58,-.36]) {
    for(let j=0;j<11;j++){
      const angle=(j-5)*.38;
      box(j>8?red:white,x+.066*Math.sin(angle),1.35+.064*Math.cos(angle),2.057,.006,.014,.005,0,-angle);
    }
    box(red,x,1.357,2.05,.006,.069,.004,0,.56);
  }
  box(0x186184,0,1.19,1.952,.282,.128,.008);
  for(let i=0;i<5;i++) box(i===2?red:0x88dedd,(i-2)*.061,1.046,1.97,.035,.018,.02);
  batch(body,'Instrument lighting',lit);

  // Lined patient box with a central stretcher and clear rear doorway.
  box(trim,0,.535,-1.055,2.17,.06,3.92);
  box(white,0,2.328,-1.055,2.16,.045,3.93);
  box(steel,0,1.43,.87,2.15,1.76,.056);
  box(white,0,1.44,.833,1.96,1.61,.04);
  box(teal,0,1.81,.805,1.94,.086,.02);
  for (const s of [-1,1]) {
    box(white,s*1.048,1.43,-1.055,.047,1.76,3.94);
    box(steel,s*.809,1.43,-2.986,.483,1.76,.05);
    box(teal,s*.809,1.64,-2.95,.48,.087,.023);
    box(teal,s*1.015,1.64,-1.05,.03,.087,3.82);
    box(steel,s*.57,2.176,-1.05,.034,.035,3.31);
    for(const z of [-2.64,-1.05,.54]) box(steel,s*.57,2.24,z,.035,.14,.035);
    box(steel,s*.28,.75,-.94,.046,.06,2.29);
    box(steel,s*.309,.99,-.94,.03,.036,1.47);
    for(const z of [-1.65,-.23]) {
      box(graphite,s*.25,.655,z,.086,.18,.089);
      box(steel,s*.309,.892,z,.03,.2,.032);
    }
    for(let i=0;i<5;i++){
      const z=.38-i*.66;
      box(steel,s*.913,2.044,z,.217,.46,.64);
      box(white,s*.796,2.044,z,.024,.405,.597);
      box(teal,s*.778,1.925,z,.016,.039,.178);
    }
  }
  box(vinyl,0,.843,-.94,.59,.14,2.17);
  box(white,0,.967,.008,.49,.105,.33,-.14);
  for(const z of [-1.48,-.6]) box(graphite,0,.92,z,.59,.018,.067);
  // Fold-down jump seat, supply drawers and monitor on the forward bulkhead.
  box(vinyl,.9,1.13,.34,.17,.76,.62);
  box(seam,.715,.894,.34,.49,.137,.61);
  box(steel,-.814,1.024,.44,.39,.91,.69);
  for(let j=0;j<4;j++){
    box(white,-.61,.699+j*.212,.44,.025,.189,.64);
    box(trim,-.586,.746+j*.212,.44,.032,.025,.23);
  }
  box(graphite,-.37,1.51,.738,.58,.42,.11);
  box(teal,.423,1.47,.733,.4,.39,.13);
  box(white,.423,1.47,.661,.24,.075,.022);
  box(white,.423,1.47,.661,.075,.24,.022);
  batch(body,'Patient compartment');
  for(const z of [-2.33,-.98,.37]) box(0xe5fbff,0,2.298,z,.75,.024,.235);
  for(let i=0;i<23;i++){
    const beat=[0,0,0,.024,-.043,.091,-.022,0,0,0,0][i%11];
    box(0x58ffab,-.57+i*.018,1.52+beat,.678,.018,.014,.01);
  }
  batch(body,'Clinical lights',lit);
  for(let i=0;i<2;i++){
    const s=i?1:-1;
    box(trim,-s*.098,-.033,-.47,.066,.63,.84);
    box(graphite,-s*.162,.087,-.51,.095,.07,.45);
    box(steel,-s*.145,.218,-.338,.039,.037,.15);
    batch(cab[i],'Door trim');
    box(white,-s*.277,1.414,.06,.54,1.78,.037);
    box(teal,-s*.277,1.64,.088,.54,.087,.023);
    box(trim,-s*.441,1.254,.112,.058,.208,.039);
    batch(rear[i],'Rear door liner');
  }
}
