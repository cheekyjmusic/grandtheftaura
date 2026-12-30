// Local Los Aura coordinates. Streets and foundations share the same survey
// in the heightfield baker, game and map. The existing airport, downtown,
// Palm Heights and the port occupy the southeast corner.
const PI = Math.PI;
const clamp = (v, a, b) => Math.min(b, Math.max(a,v));
const smooth = (v) => {
  const t = clamp(v,0,1);
  return t*t*(3-2*t);
};
const length = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
const key = (i,j) => i*4096+j;
const cell = 64;

function spatialIndex() {
  const bins = new Map();
  return {
    add(x,z,r,value) {
      for (let i=Math.floor((x-r)/cell); i<=Math.floor((x+r)/cell); i++) {
        for (let j=Math.floor((z-r)/cell); j<=Math.floor((z+r)/cell); j++) {
          const k=key(i,j);
          if (!bins.has(k)) bins.set(k,[]);
          bins.get(k).push(value);
        }
      }
    },
    near(x,z) { return bins.get(key(Math.floor(x/cell),Math.floor(z/cell))) || []; }
  };
}

export const centers = [
  [-1610,686,'PACIFIC'], [-950,1300,'BEVERLY'], [-2050,1670,'WESTWOOD'],
  [-380,1830,'VALLEY'], [525,1325,'GLENDALE'], [370,2420,'PASADENA'],
  [-1390,2540,'NORTHRIDGE'], [-2460,2650,'SANTA MONICA']
];

// Wide valleys separate the ridgelines. The low coastal shelf rises inland
// before the first switchbacks, with a second chain of hills behind the valley.
const hills = [
  [-2400,900,475,315,96,-.35], [-1250,1010,465,195,68,.18],
  [-2100,1330,350,190,78,-.52], [-680,1660,500,240,105,.48],
  [295,1750,430,220,88,-.42], [-2720,2040,400,650,134,.18],
  [-1550,2100,720,225,110,-.36], [-820,2520,400,430,95,.35],
  [680,2630,270,390,107,-.22], [-2170,2870,480,190,64,.14]
].map(([x,z,w,d,h,a])=>({x,z,w,d,h,c:Math.cos(a),s:Math.sin(a)}));

export function metroHeight(x,z) {
  let height=3+5*Math.sin(x*.004+z*.002)+3*Math.cos(z*.008-x*.003);
  for (const b of hills) {
    const dx=x-b.x, dz=z-b.z;
    const u=(dx*b.c+dz*b.s)/b.w, v=(dz*b.c-dx*b.s)/b.d;
    const r=u*u+v*v;
    if (r<1) height+=b.h*(1-r)**2;
  }
  const foothill=0.6+0.4*Math.sin(x*.013+z*.006);
  height+=foothill*8*Math.sin(z*.013-x*.009);
  return Math.max(0,height);
}

// Survey each bend at short intervals. The exact same knots go to the
// pavement mesher, the parcel setback checks and the map.
function samplePath(points) {
  const pts=[points[0]];
  for (let i=1;i<points.length;i++) {
    const a=points[i-1], b=points[i];
    const n=Math.ceil(length(a,b)/6);
    const before=points[i-2]||a, after=points[i+1]||b;
    for(let j=1;j<=n;j++) {
      const t=j/n;
      pts.push(a.map((v,k)=>v+(b[k]-v)*t*t*(3-2*t)
        +.5*t*(1-t)*((1-t)*(b[k]-before[k])-t*(after[k]-v))));
    }
  }
  return pts;
}

function survey() {
  let seed=33819;
  const rng=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296;
  const roads=[], sites=[], streets=spatialIndex(), pads=spatialIndex(), grades=spatialIndex();
  const inside=(x,z,margin=0)=>x>=-2840+margin && x<=920-margin && z>=424+margin &&
    z<=2980-margin && (x<=-626-margin || z>=1116+margin);
  function street(points, width, major, bulb=false) {
    const pts=samplePath(points);
    const row={pts,halfW:width,major,bulb};
    roads.push(row);
    for (const [x,z] of pts) streets.add(x,z,95,{x,z,width,row});
    if (bulb) {
      const [x,z]=pts.at(-1);
      streets.add(x,z,95,{x,z,width:12,row});
    }
    return row;
  }

  // The long routes cross the coastal plain, turn around the ridges and
  // converge on the passes. The short approaches meet the existing streets.
  const avenues=[
    [[-2840,455],[-2470,492],[-2150,455],[-1780,515],[-1430,468],[-1010,460],[-626,424]],
    [[-2820,720],[-2580,650],[-2260,720],[-1950,815],[-1720,720],[-1520,635],[-1230,704],[-980,742],[-626,644]],
    [[-2790,1050],[-2520,904],[-2150,992],[-1910,1035],[-1680,922],[-1320,887],[-1080,995],[-860,948],[-626,1006]],
    [[-2820,1320],[-2440,1170],[-2200,1230],[-1860,1365],[-1700,1330],[-1430,1220],[-1080,1250],[-850,1380],[-480,1330],[-190,1210],[135,1250],[472,1180],[850,1280]],
    [[-2760,1610],[-2440,1550],[-2130,1650],[-1900,1600],[-1420,1590],[-1210,1490],[-940,1560],[-620,1735],[-320,1640],[35,1450],[380,1510],[620,1610],[895,1550]],
    [[-2820,1930],[-2590,1770],[-2350,1810],[-2000,1900],[-1690,1800],[-1350,1880],[-990,1930],[-620,1940],[-350,1820],[-140,1810],[134,1910],[370,1830],[820,1850]],
    [[-2800,2140],[-2400,2150],[-2120,2050],[-1770,2155],[-1560,2200],[-1310,2140],[-1080,2220],[-860,2190],[-570,2100],[-240,2200],[80,2150],[460,2200],[910,2050]],
    [[-2820,2490],[-2450,2390],[-2140,2500],[-1900,2350],[-1560,2440],[-1320,2580],[-1030,2380],[-750,2390],[-430,2490],[-60,2370],[270,2420],[470,2520],[850,2390]],
    [[-2750,2780],[-2520,2690],[-2250,2740],[-1920,2690],[-1670,2770],[-1250,2760],[-995,2620],[-570,2710],[-200,2720],[110,2600],[360,2710],[635,2780],[900,2690]],
    [[-2810,2940],[-2480,2880],[-2000,2950],[-1790,2890],[-1380,2960],[-905,2870],[-530,2940],[-115,2880],[130,2940],[595,2920],[875,2970]],
    [[-2720,470],[-2630,850],[-2710,1250],[-2460,1570],[-2500,1960],[-2600,2330],[-2420,2620],[-2540,2900]],
    [[-1830,500],[-1820,820],[-2060,1090],[-1880,1450],[-2120,1670],[-2220,1970],[-2050,2150],[-1920,2530],[-2120,2900]],
    [[-1220,480],[-1300,720],[-1120,1060],[-1320,1430],[-1190,1750],[-1110,2100],[-1280,2400],[-1140,2910]],
    [[-626,1116],[-800,1370],[-690,1650],[-450,1940],[-450,2240],[-650,2520],[-450,2940]],
    [[-242,1116],[-130,1330],[-240,1550],[-80,1720],[-210,2140],[-50,2450],[-160,2900]],
    [[178,1116],[240,1440],[170,1760],[400,2080],[340,2400],[210,2660],[400,2930]],
    [[726,1116],[630,1350],[780,1610],[660,1840],[790,2170],[650,2520],[810,2900]]
  ];
  for (const route of avenues) street(route,8.5,true);

  // Branches start on an existing route and bend toward the contour on
  // steep ground. Leave space between parallel runs for two rows of houses.
  function branch(source,i,side) {
    const start=source.pts[i], a=source.pts[i-1], b=source.pts[i+1];
    let heading=Math.atan2(b[1]-a[1],b[0]-a[0])+side*(.9+rng()*.78);
    const turn=(rng()-.5)*.24, size=9+Math.floor(rng()*25);
    const points=[start];
    let [x,z]=start, end=false;
    for(let k=0;k<size;k++) {
      const gx=metroHeight(x+5,z)-metroHeight(x-5,z), gz=metroHeight(x,z+5)-metroHeight(x,z-5);
      const climb=(gx*Math.cos(heading)+gz*Math.sin(heading))*.1;
      const across=(gz*Math.cos(heading)-gx*Math.sin(heading))*.1;
      heading+=turn*.17+Math.sin(k*.32)*.05+(.5-rng())*.055-clamp(climb*across*1.7,-.1,.1);
      const nx=x+Math.cos(heading)*9,nz=z+Math.sin(heading)*9;
      if (!inside(nx,nz,12)) break;
      const near=streets.near(nx,nz);
      let blocked=false;
      for (const p of near) {
        const d=Math.hypot(nx-p.x,nz-p.z);
        if (p.row===source && length(start,[p.x,p.z])<75) continue;
        if (d<16 && k>6) {
          points.push([p.x,p.z]);
          end=true;
          break;
        }
        if (d<59 && (p.row===source || k<5 || Math.abs(Math.cos(heading)*(p.z-nz)-Math.sin(heading)*(p.x-nx))>d*.76)) {
          blocked=true;
          break;
        }
      }
      if (blocked || end) break;
      points.push([nx,nz]);
      x=nx; z=nz;
    }
    if (points.length<8) return;
    const last=points.at(-1);
    if (!end && streets.near(...last).some(p=>Math.hypot(last[0]-p.x,last[1]-p.z)<24)) return;
    street(points,source.major?6.3:5.2,false,!end);
  }
  for (let i=0; i<roads.length; i++) {
    const source=roads[i];
    const gap=source.major ? 19 : 24;
    for (let k=6+Math.floor(rng()*8);k<source.pts.length-6;k+=gap+Math.floor(rng()*9)) {
      const side=rng()<.5?1:-1;
      branch(source,k,side);
      if(source.major || rng()<.35) branch(source,k,-side);
    }
  }

  // Reject conflicting parcels using the full rotated footprint. Roads
  // have priority, then civic sites, then the smaller residential lots.
  function parcel(row,i,side,kind) {
    const p=row.pts[i], a=row.pts[i-1], b=row.pts[i+1];
    const yaw=Math.atan2(b[1]-a[1],a[0]-b[0])+(side===1?0:PI);
    const ry=kind==='tower' ? 0 : yaw+(rng()-.5)*(kind==='home' ? .32 : .08);
    const c=Math.cos(ry), s=Math.sin(ry);
    const w=kind==='home' ? 16+rng()*9 : kind==='tower' ? 32+rng()*10 : 29+rng()*17;
    const d=kind==='home' ? 12+rng()*6 : kind==='tower' ? 30+rng()*12 : 19+rng()*10;
    const setback=kind==='home' ? 7+rng()*7 : 12;
    const offset=row.halfW+(kind==='tower' ? Math.hypot(w,d)/2 : d/2)+setback;
    const x=p[0]-Math.sin(yaw)*offset,z=p[1]-Math.cos(yaw)*offset;
    const radius=Math.hypot(w,d)/2;
    if(!inside(x,z,radius+2)) return;
    for (const t of streets.near(x,z)) {
      const dx=t.x-x,dz=t.z-z;
      if(Math.abs(dx*c-dz*s)<w/2+t.width+2 && Math.abs(dx*s+dz*c)<d/2+t.width+2) return;
    }
    for (const other of pads.near(x,z)) {
      const dx=other.x-x,dz=other.z-z;
      if(Math.hypot(dx,dz)<radius+other.radius+2) return;
    }
    const site={x,z,ry,c,s,w,d,kind,radius,setback,frontage:row.pts[i]};
    sites.push(site);
    pads.add(x,z,radius+45,site);
  }
  for (const kind of ['tower','apartments','home']) {
    for (const row of roads) {
      for (const side of [-1,1]) {
        let i=2+Math.floor(rng()*4);
        while(i<row.pts.length-2) {
          const p=row.pts[i];
          const near=centers.some(c=>length(c,p)<(kind==='tower' ? 140 : 265));
          if(kind==='home' || (near && (kind==='apartments' || row.major) && rng()<(kind==='tower' ? .65 : .75))) parcel(row,i,side,kind);
          i+=kind==='home'?4+Math.floor(rng()*3):9+Math.floor(rng()*4);
        }
      }
    }
  }
  // Limit the longitudinal grade in both directions. Cut through steep crests
  // and blend the shoulders into the hills instead of paving up the cliff.
  function gradeRoads(base) {
    const profiles=roads.map(row=>row.pts.map(([x,z])=>{
      const point={x,z,y:base(x,z),width:row.halfW,route:row};
      grades.add(x,z,40,point);
      return point;
    }));
    // A junction shares the lower of the two road cuts. Propagate the change
    // along both approaches before sampling the finished surface.
    for (let pass=0;pass<3;pass++) {
      for (const points of profiles) {
        for(const p of points) {
          for(const q of grades.near(p.x,p.z)) {
            if(q.route===p.route || q.y>=p.y) continue;
            const distance=Math.hypot(p.x-q.x,p.z-q.z);
            if(distance<12) p.y=Math.min(p.y,q.y+distance*.16);
          }
        }
        for (const step of [1,-1]) {
          for (let i=step>0?1:points.length-2;i>=0&&i<points.length;i+=step) {
            const p=points[i], q=points[i-step];
            const rise=Math.hypot(p.x-q.x,p.z-q.z)*(p.route.major ? .16 : .2);
            p.y=Math.min(p.y,q.y+rise);
          }
        }
      }
    }
    const elevations=new Map();
    for(const [i,route] of roads.entries()) {
      route.pts.forEach((point,j)=>elevations.set(point,profiles[i][j].y));
    }
    for(const site of sites) {
      const street=elevations.get(site.frontage);
      const y=base(site.x,site.z);
      const rise=site.kind==='home' ? site.setback*.36 : 6;
      site.height=clamp(y,street-rise,street+rise);
    }
  }

  // Flatten only the building footprint and ease the grade back into the
  // slope before the pavement. Each house keeps its own finished elevation.
  function grade(x,z,h) {
    let weight=0,sum=0,total=0;
    for(const p of grades.near(x,z)) {
      const r2=(p.x-x)**2+(p.z-z)**2;
      if (r2>1600) continue;
      const distance=Math.sqrt(r2);
      const f=1-smooth((distance-p.width)/27);
      const w=f/(r2+8);
      total+=w;
      sum+=p.y*w;
      weight=Math.max(weight,f);
    }
    if (total>0) h+=(sum/total-h)*weight;
    for(const site of pads.near(x,z)) {
      const dx=x-site.x,dz=z-site.z;
      const u=Math.abs(dx*site.c-dz*site.s)-site.w/2;
      const v=Math.abs(dx*site.s+dz*site.c)-site.d/2;
      const edge=Math.max(u,v);
      if (edge<8) {
        const y=site.height;
        return y+(h-y)*smooth((edge-2)/6);
      }
    }
    return h;
  }
  return {roads,sites,grade,gradeRoads};
}

export const metro = survey();

