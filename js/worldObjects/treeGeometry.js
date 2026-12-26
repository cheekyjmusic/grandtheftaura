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

export function buildTreeGeometry(variant, distant = false) {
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
        const k = wood.vertex(p.clone().addScaledVector(n,radii[i]), n, j/sides, length*.72,
          Math.max(0,root), root < 0 ? 0 : (i/(path.length-1)) ** 1.4);
        if (i && j) wood.quad(k-sides-2,k-sides-1,k-1,k);
      }
    });
  }
  const top = pine ? 5.65 : 4.25;
  const trunk = [new V(0,-.32,0), new V(0,.09,0), new V(.018,.52,0)];
  for (let i=0;i<=6;i++) {
    const t=i/6;
    const p=radial(variant+i*.91,.048+t*(pine ? .085:.25),1.32+(top-1.32)*t);
    p.x += (variant%2 ? -.22 : .19)*t;
    trunk.push(p);
  }
  if (distant) tube([trunk[0],trunk[5],trunk[9]],[.29,.16,.03],5);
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
  function cluster(p,size,angle,pitch) {
    const tile = random()<.5 ? 0 : .5;
    const axis = radial(angle,Math.cos(pitch),Math.sin(pitch));
    const lateral = radial(angle+Math.PI/2,1,0);
    const face = new V().crossVectors(lateral,axis).normalize();
    for (let i=0;i<2;i++) {
      const roll = i*1.27 + (random()-.5)*1.45;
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
        cluster(radial(b,reach*.79,end.y+.25),pine ? 1.44-.98*t : 1.45,b,pine ? .2 : .88);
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
  for(let i=0;i<3;i++) cluster(trunk[9],pine ? .54:.83,variant+i*2.1,1.02+i*.2);
  return {wood:wood.finish(true),leaves:leaves.finish(false),roots};
}
