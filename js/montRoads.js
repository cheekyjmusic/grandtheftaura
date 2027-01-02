import { montRoads } from './montData.js';
import { addZone } from './worldPlan.js';

// Preserve survey vertices (especially shared junctions). Tessellate straight
// spans for terrain draping without rounding off corners with a spline.
function subdivide(points) {
  const out=[points[0]];
  for(let i=1;i<points.length;i++) {
    const [x,z]=points[i-1], [u,v]=points[i];
    const n=Math.ceil(Math.hypot(u-x,v-z)/2.5);
    for(let j=1;j<n;j++) out.push([x+(u-x)*j/n,z+(v-z)*j/n]);
    out.push(points[i]);
  }
  return out;
}

export function montStreets(hills) {
  addZone("MONT' AURA",-3150,-1800,-1900,350,9);
  addZone('GARMAR PLAZA',-2840,-2708,128,223,12);
  const rows=[];
  function street(name,pts,halfW,marked,dy,walkWidth=1.7) {
    rows.push({id:'rd/mont_'+rows.length,prefab:'road_ribbon',at:[0,0],
      pts:subdivide(pts),name,halfW,dy,walkWidth:name==='West Repetto Avenue'?3.15:walkWidth,uvScale:8,surface:'asphalt',color:0x393e43,
      ...(marked ? {center:0xfacc15} : {})});
  }
  for(const [kind,name,lanes,points,osmId] of montRoads) {
    // The survey continues through a covered drive-through (1510577674).
    // The business remains a closed shell, so stop at its exterior walls.
    if (osmId===1510577674) continue;
    const path=osmId===1510577677 ? [points[0],[-3015.6,-647.51]]
      : osmId===1510577673 ? [[-3008.15,-649.27],...points.slice(1)] : points;
    const alley=kind==='service' || kind==='track';
    const local=kind==='residential' || kind==='unclassified';
    const width=alley ? 2.3 : local ? 4.1 : Math.min(10,1.65*(lanes||2)+.8);
    street(name || (alley?'Service lane':"Mont' Aura street"),path,width,
      !alley && !local && lanes!==1,alley ? .085 : local ? .105 : .125,alley ? 0 : local ? 1.45 : 1.95);
  }
  // The divided approaches in the scan stop at independent centre lines.
  // Fill the turning area and index it as road before generating sidewalks.
  const c=Math.cos(.25),s=Math.sin(.25);
  street('Whittier & Concourse',[-12,12].map(u=>[-2837.5+c*u,111+s*u]),12,false,.145,0);
  rows.at(-1).garmarCrossing=true;
  for(const [name,index] of [['Harding Avenue',2],['Madison Avenue',5]]) {
    const start=montRoads.find(r=>r[1]===name && r[3][0][0]===-1800)[3][0];
    const route=hills.find(r=>r.id==='rd/wh_'+index).pts;
    const end=route.at(-1), prev=route.at(-2);
    const pts=[start];
    // Cubic approach tangent to both streets.
    for(let i=1;i<64;i++) {
      const t=i/64, s=1-t;
      pts.push(start.map((a,k)=>a*s*s*s+3*s*s*t*(a+(k?32:130))+
        3*s*t*t*(end[k]+(end[k]-prev[k])*3)+t*t*t*end[k]));
    }
    street(name,[...pts,end],5,true,.12);
  }
  return rows;
}
