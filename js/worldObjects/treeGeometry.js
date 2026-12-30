import * as THREE from 'three';

const V = THREE.Vector3;
const tau = 2 * Math.PI;
const radial = (a, r, y) => new V(Math.cos(a)*r, y, Math.sin(a)*r);

function buffer() {
  const positions = [], normals = [], uv = [], indices = [], root = [];
  return {
    vertex(p, n, u, v, id = 0, weight = 0) {
      positions.push(...p); normals.push(...n); uv.push(u,v); root.push(id,weight);
      return positions.length / 3 - 1;
    },
    triangle(a,b,c) { indices.push(a,b,c); },
    quad(a,b,c,d) { indices.push(a,b,c,b,d,c); },
    finish(wood) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions,3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(normals,3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv,2));
      if (wood) g.setAttribute('rootSeat', new THREE.Float32BufferAttribute(root,2));
      g.setIndex(indices);
      g.computeBoundingSphere();
      g.boundingSphere.radius += wood ? .18 : .1;
      g.userData.shared = true;
      return g;
    }
  };
}

// The broadleaf atlas holds two complete shoots, including stems, cutouts
// and folded leaf normals. Keep the foot of each shoot at v=0 for the wind.
export function buildShrubGeometry(kind, distant = false) {
  const leaves = buffer();
  let seed = 278;
  const rand = () => (seed = Math.imul(seed,1664525) + 1013904223 >>> 0) / 4294967296;
  function shoot(base, tip, across, outward) {
    const tile = rand() < .5 ? 0 : .5;
    const dip = (rand()-.5) * (kind === 'shrub' ? .09 : .18);
    for (const end of [0,1]) for (const side of [-1,1]) {
      const p = (end ? tip : base).clone().addScaledVector(across, side * (end ? .53 : .47));
      p.y += dip * side;
      if (kind !== 'shrub' && Math.abs(p.x) > .54) {
        // Turn the tips around the ends so they stay clear of the gate.
        p.z *= .57;
        p.x = Math.sign(p.x)*(.54+.3*(Math.abs(p.x)-.54));
      }
      const n = outward.clone().addScaledVector(across, side * .9);
      n.y += .28 + .42 * end;
      const k = leaves.vertex(p,n.normalize(),tile+.25+.245*side,.01+.98*end);
      if (end && side === 1) leaves.quad(k-3,k-2,k-1,k);
    }
  }
  if (kind === 'shrub') {
    // Arch out from the pot, with a more upright flush of young leaves.
    const count = distant ? 6 : 12;
    for (let i=0; i<count; i++) {
      const angle = i*2.4, t = i/(count-1);
      shoot(radial(angle,.06,-.54+t*.22), radial(angle,.55-.46*t,.08+.46*t+rand()*.07),
            radial(angle+Math.PI/2,.72-.15*t,0), radial(angle,1,0));
    }
  } else {
    // Stagger shoots along both faces of a trimmed hedge. Cross shoots fill
    // the interior and break up end-on views without an opaque backing.
    const tall = kind === 'tall';
    const rows = tall ? (distant ? 2 : 3) : 1, cols = distant ? 2 : 3;
    const gap = 1/cols;
    for (let row=0; row<rows; row++) {
      const y0 = (row-.24)/rows-.5, y1 = (row+1.12)/rows-.5;
      for (let i=0; i<cols; i++) {
        const x = (i+.5)*gap-.5;
        for (const side of [-1,1]) {
          const dx = (rand()-.5)*.26;
          const z = side*(.31 + rand()*.17);
          const lean = (rand()-.5)*.36;
          shoot(new V(x-dx,Math.max(-.6,y0),side*(.12+rand()*.23)),
                new V(x+dx,y1+rand()*.04,z),
                new V(gap*(1.57+.22*rand()),-dx*.69,lean), new V(dx*3,0,side));
        }
        if (!distant && i!==1) {
          const sign = Math.sign(x);
          shoot(new V(.39*sign,Math.max(-.6,y0),-.04), new V(.49*sign,y1-.03,.05),
                new V((rand()-.5)*.17,0,1.02), new V(sign,0,0));
        }
      }
    }
    for (let i=0; i<cols; i++) {
      const x = (i+.5)*gap-.5, side = i%2 ? 1 : -1;
      shoot(new V(x,.36,side*-.55), new V(x+.08,.5+rand()*.04,side*.58),
            new V(gap*1.86,0,.14), new V(0,1,0));
    }
  }
  return leaves.finish(false);
}

export function buildTreeGeometry(variant, level = 0) {
  const distant = level > 0, far = level === 2;
  const wood = buffer(), leaves = buffer(), roots = [];
  const pine = variant >= 2;
  let seed = 379 + variant * 101;
  const random = () => (seed = Math.imul(seed,1664525) + 1013904223 >>> 0) / 4294967296;
  // Transport the ring frame along the centerline to keep bark seams aligned.
  function tube(path, radii, sides, root = -1) {
    let axis = new V(1,0,0), length = 0;
    path.forEach((p,i) => {
      const prev = path[i-1] || p, next = path[i+1] || p;
      const dir = next.clone().sub(prev).normalize();
      if (Math.abs(axis.dot(dir)) > .98) axis.set(0,0,1);
      const across = new V().crossVectors(dir,axis).normalize();
      axis.crossVectors(across,dir);
      length += p.distanceTo(prev);
      for (let j=0; j<=sides; j++) {
        const a = tau*j/sides;
        const n = axis.clone().multiplyScalar(Math.cos(a)).addScaledVector(across,Math.sin(a));
        const flute = 1 + (root<0 && sides>=9 ? .047*Math.sin(3*a+variant+.25*length)+.032*Math.cos(5*a-length*.34) : 0);
        const k = wood.vertex(p.clone().addScaledVector(n,radii[i]*flute), n, j/sides, length*.18,
          Math.max(0,root), root < 0 ? 0 : (i/(path.length-1)) ** 1.4);
        if (i && j) wood.quad(k-sides-2,k-sides-1,k-1,k);
      }
    });
  }
  if (variant >= 4) {
    // Washingtonia fan palm. Flared foot, ring scars and a swollen crown.
    const path=[], radii=[], colors=[];
    const rings=far?2:distant?5:54;
    for(let i=0;i<=rings;i++){
      const t=i/rings;
      path.push(radial(variant*3,.42*t*t,-.18+11.18*t));
      radii.push(.196+.18*Math.exp(-24*t)+.09*t**14+(i%2)*.013);
    }
    tube(path,radii,far?3:distant?5:12);
    const trunkGeo=wood.finish(true);
    trunkGeo.computeVertexNormals();
    const origin=path[rings];
    // Spiral of folded fans, from upright new growth to a dry hanging skirt.
    for(let i=0;i<26;i++){
      const yaw=i*2.39996, dry=i>=20;
      const pitch=1.46-i*.12+random()*.16;
      const axis=radial(yaw,Math.cos(pitch),Math.sin(pitch));
      const side=radial(yaw+Math.PI/2,1,0);
      const up=side.clone().cross(axis);
      const tint=new THREE.Color(dry?0x987043:i<7?0x97af48:0x598439).multiplyScalar(.75+random()*.45);
      const hub=origin.clone().addScaledVector(axis,.9+random()*.28);
      hub.y-=i*.015;
      function point(p,gain){
        colors.push(tint.r*gain,tint.g*gain,tint.b*gain);
        return leaves.vertex(p,up,0,0);
      }
      if (far) {
        // Keep the full spiral and drooping skirt. At this distance the
        // ribs of each fan resolve to a single folded blade.
        const a=point(origin,.64);
        const spread=dry?.72:.93;
        const tip=hub.clone().addScaledVector(axis,dry?1.05:1.2);
        tip.y-=dry?1.1:.48;
        hub.y-=dry?.33:.11;
        point(hub.clone().addScaledVector(side,-spread),.85);
        point(hub.clone().addScaledVector(side,spread),1);
        point(tip,1.12);
        leaves.quad(a,a+1,a+2,a+3);
        continue;
      }
      const a=point(origin.clone().addScaledVector(side,-.048),.65);
      point(origin.clone().addScaledVector(side,.048),.65);
      point(hub.clone().addScaledVector(side,-.033),1);
      point(hub.clone().addScaledVector(side,.033),1);
      leaves.quad(a,a+1,a+2,a+3);
      const ribs=distant?4:22;
      const base=point(hub,.8);
      for(let j=0;j<ribs;j++){
        const len=(dry?1.14:1.34)*(.8+random()*.25);
        const sag=(dry?1:.38)+random()*.27;
        for(const edge of [j,j+1]){
          const angle=(edge/ribs-.5)*2.47;
          const ray=axis.clone().multiplyScalar(Math.cos(angle)).addScaledVector(side,Math.sin(angle));
          const mid=hub.clone().addScaledVector(ray,.64).addScaledVector(up,edge%2?.065:0);
          mid.y-=dry?.19:.07;
          point(mid,edge%2?1.15:.85);
          const tip=hub.clone().addScaledVector(ray,len).addScaledVector(side,(j+.5-edge)*.046);
          tip.y-=sag;
          point(tip,1.13);
        }
        const k=base+1+j*4;
        leaves.triangle(base,k+2,k);
        leaves.quad(k,k+2,k+1,k+3);
      }
    }
    const fans=leaves.finish(false);
    fans.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
    fans.computeVertexNormals();
    return {wood:trunkGeo,leaves:fans,roots};
  }
  const top = pine ? 5.65 : 4.25;
  const trunk = [new V(0,-.32,0), new V(0,.09,0), new V(.018,.52,0)];
  for (let i=0;i<=6;i++) {
    const t=i/6;
    const p=radial(variant+i*.91,.048+t*(pine ? .085:.25),1.32+(top-1.32)*t);
    p.x += (variant%2 ? -.22 : .19)*t;
    trunk.push(p);
  }
  if (far) tube([trunk[0],trunk[9]],[.3,.034],3);
  else if (distant) tube([trunk[0],trunk[5],trunk[9]],[.29,.16,.03],5);
  else {
    tube(trunk,[.39,.34,.223,.176,.151,.128,.109,.082,.052,.017],9);
    for (let i=0;i<5;i++) {
      const a = i*tau/5 + random()*.53, r = .84 + random()*.47;
      const end = radial(a,r,-.13);
      roots.push(end);
      tube([radial(a,.1,.43),radial(a+.09,.34,.22),radial(a-.05,r*.68,.052),end],
        [.207,.18,.104,.035],6,i);
    }
  }
  function branch(start,end,r,sides,segments) {
    const path = [], radii = [];
    const direction = end.clone().sub(start).normalize();
    for (let i=0;i<=segments;i++) {
      const t = i/segments;
      const p = start.clone().lerp(end,t);
      if (!i) p.addScaledVector(direction,-r*.68);
      if (i && i<segments) {
        const bend = Math.sin(t*Math.PI);
        p.y += bend*r*(pine ? -1.45 : 2.8*random()-1.9);
        p.x += bend*r*(random()-.5)*2.8;
        p.z += bend*r*(random()-.5)*2.8;
      }
      path.push(p); radii.push(r*(1-.77*t));
    }
    tube(path,radii,sides);
    return path;
  }
  // Align sprays with the terminal shoot. Bend each card across its midrib
  // and blend the shoot's normal with the larger crown's light gradient.
  let clusterIndex=0;
  function cluster(p,size,angle,pitch,omitFar=false) {
    const tile = random()<.5 ? 0 : .5;
    const axis = radial(angle,Math.cos(pitch),Math.sin(pitch));
    const lateral = radial(angle+Math.PI/2,1,0);
    const face = new V().crossVectors(lateral,axis).normalize();
    // Keep the same whorls, UV tiles and random sequence, but thin each
    // crossed pair to one slightly wider shoot. Alternate which side
    // remains so crowns retain coverage both overhead and edge-on.
    const keep = clusterIndex++ & 1;
    if (far) size *= 1.33;
    for (let i=0;i<2;i++) {
      const roll = i*1.27 + (random()-.5)*1.45;
      // Drop alternating shoots in paired whorls, but retain both sides
      // at the widest branches. Keep consuming the same random sequence.
      if (far && (i!==keep || omitFar)) continue;
      const width = lateral.clone().multiplyScalar(Math.cos(roll)).addScaledVector(face,Math.sin(roll));
      const normal = new V().crossVectors(width,axis);
      if (normal.y<0) normal.negate();
      const steps = distant ? 1 : 2;
      for (let j=0;j<=steps;j++) for (let side=0;side<2;side++) {
        const t=j/steps, u=t*2-1;
        const q=p.clone().addScaledVector(width,(u*.85+i*.14)*size)
          .addScaledVector(axis,(side*1.78-.59)*size);
        q.y -= size*.35*u*u;
        const n=q.clone().sub(new V(0,top*.8,0)).normalize();
        n.y = n.y*.47+.48;
        n.addScaledVector(normal,.35).addScaledVector(width,u*.52).normalize();
        const k=leaves.vertex(q,n,tile+.005+.49*t,.01+.98*side);
        if(j && side) leaves.quad(k-3,k-1,k-2,k);
      }
    }
  }
  for (let i=0;i<6;i++) {
    const a=i*2.4+variant+.38*Math.sin(i*45+variant);
    const base=trunk[3+i], t=i/6;
    const aspect = Math.sin(a + variant*2.13);
    const reach=(pine ? 1.55-1.38*t : 1.62-1.08*t)*(1+.14*Math.sin(i*17+variant)+.15*aspect);
    const end=base.clone().add(radial(a,reach,pine ? .25-.56*(1-t) : 1.15-.54*t+.28*aspect));
    if (distant) {
      for (const side of [-1,1]) {
        const b=a+(side<0 ? 2.8 : 0);
        const omitFar = i%3!==0 && side===(i%2 ? 1 : -1);
        cluster(radial(b,reach*.79,end.y+.25),pine ? 1.44-.98*t : 1.45,b,pine ? .2 : .88,omitFar);
      }
      continue;
    }
    const limb=branch(base,end,(pine ? .083:.125)*(1-.64*t),5,4);
    // Conifers carry several drooping sprays per whorl.
    if (pine) for (const side of [-1,1]) {
      const b=a+side*(1.72+random()*.6);
      const bud=base.clone().add(radial(b,reach*.94,.18+random()*.28));
      const shoot=branch(base,bud,.057-.032*t,4,3);
      cluster(shoot[2],.94-.58*t,b+side*.46,.24);
      cluster(bud,.85-.57*t,b,-.18+.51*t);
    }
    for (let j=0;j<3;j++) {
      const b=a+(j-1)*(1.03+random()*.52)+(random()-.5)*.67;
      const tip=limb[2+j].clone().add(radial(b,reach*(.32+.32*random()),
        pine ? .13+random()*.26 : .35+random()*.57));
      const secondary=branch(limb[2+j],tip,.044-.016*t,4,3);
      const size=(pine ? .83-.45*t : .67)*(1+random()*.26);
      cluster(tip,size,b,pine ? .21 : .58+random()*.8);
      for (const sign of [-1,1]) {
        const start=secondary[sign<0 ? 2 : 3];
        const yaw=b+sign*(.48+random()*1.02);
        const twig=start.clone().add(radial(yaw,size*(.45+.37*random()),(random()-.16)*.56));
        branch(start,twig,.017,3,2);
        cluster(twig,size*(.61+random()*.24),yaw,pine ? random()*.68-.24 : .24+random()*1.05);
      }
    }
  }
  for(let i=0;i<3;i++) cluster(trunk[9],pine ? .54:.83,variant+i*2.1,1.02+i*.2,i===2);
  return {wood:wood.finish(true),leaves:leaves.finish(false),roots};
}
