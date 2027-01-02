import './garmar.js';
import { courtyard } from './repetto.js';
import * as THREE from 'three';
import { definePrefabs } from '../worldkit.js';
import { coverRect } from '../groundCover.js';
import { addBuildingShell, GLASS } from './cityKit.js';
import { sofa, bed } from './interiors.js';

// Slice only the collision hull. The visible shell retains the survey outline,
// including recessed entrances, loading bays and wings of the shopping plaza.
function shellSolids(outline, bottom, top) {
  const levels=[...new Set(outline.map(p=>p[1]))].sort((a,b)=>a-b);
  const solids=[];
  for (let i=1;i<levels.length;i++) {
    const a=levels[i-1], b=levels[i], n=Math.ceil(b-a);
    if (b-a<.001) continue;
    for (let j=0;j<n;j++) {
      const lo=a+j*(b-a)/n, hi=a+(j+1)*(b-a)/n, mid=(lo+hi)/2, cuts=[];
      for (let k=0;k<outline.length;k++) {
        const [x,z]=outline[k], [u,v]=outline[(k+1)%outline.length];
        if ((z>mid)!==(v>mid)) cuts.push(x+(mid-z)*(u-x)/(v-z));
      }
      cuts.sort((l,r)=>l-r);
      for (let k=1;k<cuts.length;k+=2) {
        const l=cuts[k-1], r=cuts[k];
        const prev=solids.findLast(({b})=>Math.abs(b[5]-lo)<1e-5 && Math.abs(b[0]-l)<.08 && Math.abs(b[1]-r)<.08);
        if (prev) prev.b[5]=hi;
        else if (r-l>.001) solids.push({b:[l,r,bottom,top,lo,hi],tag:'building',climb:false});
      }
    }
  }
  return solids;
}

const building={kind:'building',oriented:true,validate:false,footprint:r=>[r.w,r.d]};
definePrefabs({
  mont_shell:{
    ...building,params:['at','y','ry','w','d','h','outline','foundation','plaza'],
    build({outline,h,foundation,xf,plaza}) {
      const shape=new THREE.Shape(outline.map(([x,z])=>new THREE.Vector2(x,-z)));
      const geometry=new THREE.ShapeGeometry(shape);
      geometry.rotateX(-Math.PI/2);
      const wall=plaza?0xe1d5bf:0xa6a7a8;
      const parts=[{geometry,m:wall,p:[0,h,0],cast:true,recv:true},
        {geometry,m:0x736e65,p:[0,0,0],recv:true}];
      // Keep non-enterable premises closed to physics. Build the facade along
      // each survey edge with actual gaps for the transparent panes.
      for(let i=0;i<outline.length;i++) {
        const [x,z]=outline[i],[u,v]=outline[(i+1)%outline.length];
        const length=Math.hypot(u-x,v-z);
        if(length<.001)continue;
        const angle=Math.atan2(z-v,u-x);
        function strip(m,a,b,lo,hi,depth=.16) {
          const k=(a+b)/(2*length);
          parts.push({g:'box',m,p:[x+k*(u-x),(lo+hi)/2,z+k*(v-z)],
            s:[b-a,hi-lo,depth],r:[0,angle,0],cast:m!==GLASS,recv:true});
        }
        if(length<3 || h<2.8 || plaza) {
          strip(wall,0,length,-foundation,h);
          continue;
        }
        const floors=Math.max(1,Math.floor(h/3.2)),bays=Math.ceil(length/5);
        const span=length/bays,frame=0x41494c;
        let bottom=-foundation;
        for(let j=0;j<floors;j++) {
          const lo=j*h/floors+.88,hi=lo+1.58;
          strip(wall,0,length,bottom,lo);
          for(let k=0;k<bays;k++) {
            const a=(k+.2)*span,b=(k+.8)*span;
            strip(wall,k*span,a,lo,hi);
            strip(wall,b,(k+1)*span,lo,hi);
            strip(GLASS,a,b,lo,hi,.03);
            for(const pos of [a,(a+b)/2,b])strip(frame,pos-.035,pos+.035,lo,hi,.19);
            for(const y of [lo,hi])strip(frame,a,b,y-.04,y+.04,.2);
          }
          bottom=hi;
        }
        strip(wall,0,length,bottom,h);
      }
      const solids=shellSolids(outline,-foundation,h);
      const c=Math.cos(xf.ry),s=Math.sin(xf.ry);
      for (const {b:[l,r,,,a,b]} of solids) {
        const u=(l+r)/2,v=(a+b)/2;
        coverRect(xf.x+c*u+s*v,xf.z-s*u+c*v,r-l,b-a,xf.y,false,xf.ry);
      }
      return {parts,solids};
    }
  },
  mont_house:{
    ...building,params:['at','y','ry','w','d','h','wall','roof','variant','floors','foundation','setback','drop','repetto'],
    build(ctx) {
      if(ctx.variant==='courtyard') return courtyard(ctx);
      const {xf,w,d,h,floors,variant,foundation,setback,drop}=ctx;
      const parts=[],solids=[],front=d/2,entry=w*.2;
      const flat=variant==='flat', mission=variant==='mission', hip=variant==='hip'||mission;
      const rise=flat ? .3 : Math.min(h-floors*2.8,Math.min(w,d)*(mission ? .136 : .175),1.95);
      const wallH=h-rise;
      const wall={hex:ctx.wall,roughness:.94,wallDetail:true,wallKind:'plaster'};
      const roof={hex:mission?0xb45d39:ctx.roof,texType:flat?'concrete':'shingles',roughness:.85};
      const trim=mission?0xf3e6ce:0xeee8db;
      const add=(m,p,s,g='box',detail=false)=>parts.push({m,p,s,g,cast:!detail,recv:true,tier:detail?'detail':'base'});
      coverRect(xf.x,xf.z,w+.25,d+.25,xf.y+.08,false,xf.ry);
      // Retain the city kit's hinged entrance and breakable picture window.
      const picture=Math.min(2.4,w*.35);
      const windows={f:w>=5?[{x:-w*.25,y:1.55,w:picture,h:1.3}]:[],b:[],l:[],r:[]};
      for(let floor=0;floor<floors;floor++) {
        const y=1.5+floor*wallH/floors;
        for(const sign of [-1,1]) {
          if(w>2) {
            const pane={x:sign*w*.24,y,w:picture,h:1.2};
            windows.b.push(pane);
            if(floor)windows.f.push(pane);
          }
          const count=ctx.repetto?Math.max(1,Math.floor(d/4)):1;
          for(let j=0;j<count && d>1.5;j++)
            windows[sign===1?'r':'l'].push({x:d*((j+.5)/count-.5),y,w:Math.min(d/count*.48,2.1),h:1.2});
        }
      }
      addBuildingShell(parts,solids,{w,d,h:wallH,wall,doorX:entry,doorW:1.55,
        frame:0x596265,doorColor:hip?0x556657:0x803f32,
        windows});
      add(0x998e80,[0,-foundation/2,0],[w+.22,foundation,d+.22]);
      solids.push({b:[-w/2,w/2,-foundation,0,-front,front],tag:'building_floor',climb:true});
      add(trim,[0,wallH-.085,0],[w+.62,.17,d+.62]);
      solids.push({b:[-w/2,w/2,wallH-.17,wallH,-front,front],tag:'building',climb:true});
      if (flat) {
        add(roof,[0,h-.15,0],[w+.66,.3,d+.66]);
        add(0x8d9699,[-w*.2,h+.35,-d*.2],[1.5,.7,1.3]);
      } else if (variant==='cottage') {
        add(roof,[0,wallH,0],[w+.8,rise,d+.8],'ridgeRoof');
        for(const side of [-1,1]) parts.push({g:'prism',m:wall,p:[side*w/2,wallH+rise/2,0],
          r:[0,Math.PI/2,0],s:[d,rise,.12],cast:true});
        const wing=Math.min(w*.46,5.6);
        add(roof,[-w*.23,wallH+rise*.41,front*.59],[wing,rise*.82,front*.82+1.12],'prism');
        add(trim,[-w*.23,wallH+rise*.37,front+.57],[wing*.94,rise*.74,.09],'prism');
      } else if (hip) {
        add(roof,[0,wallH,0],[w+.64,rise,d+.64],'hipRoof');
        add(0x965943,[-w*.3,wallH+rise*.55,-d*.22],[.83,rise*1.12,.8]);
      } else {
        add(roof,[0,wallH+rise/2,0],[w+.64,rise,d+.64],'prism');
        add(trim,[0,wallH+rise*.45,front+.33],[w+.5,rise*.9,.06],'prism');
        add(0x605449,[0,wallH+rise*.33,front+.38],[.75,.24,.06],'box',true);
      }
      const porch=Math.min(setback*.7,hip?1.75:1.3),span=Math.min(w*.55,hip?4.4:2.65);
      // Make a continuous solid route from the sloping yard to the threshold.
      const base=Math.max(foundation,drop+.25);
      function slab(width,from,to,top) {
        add(0xbcb3a4,[entry,(top-base)/2,front+(from+to)/2],[width,base+top,to-from]);
        solids.push({b:[entry-width/2,entry+width/2,-base,top,front+from,front+to],tag:'building_floor',climb:true});
      }
      slab(span,0,porch,.03);
      const count=Math.max(1,Math.ceil(Math.abs(drop)/.25)), tread=(setback-porch)/count;
      for(let i=0;i<count;i++) slab(1.75,porch+tread*i,porch+tread*(i+1),.03-drop*(i+.5)/count);
      const mid=front+setback/2,c=Math.cos(xf.ry),s=Math.sin(xf.ry);
      coverRect(xf.x+entry*c+mid*s,xf.z-entry*s+mid*c,1.85,setback,xf.y+.08,false,xf.ry);
      add(trim,[entry,2.65,front+porch/2],[span,.15,porch+.28]);
      if (span>2.4) for (const sign of [-1,1]) {
        const x=entry+sign*(span/2-.13),z=front+porch-.1;
        add(trim,[x,1.3,z],[.19,2.6,.19]);
        solids.push({b:[x-.1,x+.1,0,2.6,z-.1,z+.1],tag:'porch_post',climb:false});
      }
      // Postwar street-facing picture windows and plaster porch piers.
      const accent=mission?0x72442d:hip?0x48615a:0x59616a;
      if (!flat && w>=5) {
        const wx=-w*.25;
        add(trim,[wx,.86,front+.19],[picture+.36,.12,.3]);
        add(trim,[wx,2.23,front+.16],[picture+.32,.14,.21]);
        for(const side of [-1,1]) {
          add(trim,[wx+side*picture*.25,1.54,front+.14],[.045,1.29,.07],'box',true);
          if(w>7) add(accent,[wx+side*(picture/2+.24),1.54,front+.15],[.36,1.28,.12]);
          if(span>2.4) add(mission?wall:0xaa8065,[entry+side*(span/2-.13),.43,front+porch-.1],[.37,.84,.37]);
        }
        if(mission) {
          add(roof,[entry,2.73,front+porch*.5],[span+.45,.46,porch+.65],'hipRoof');
          for(const side of [-1,1])
            add(wall,[entry+side*(span/2-.13),1.31,front+porch-.1],[.34,2.65,.35]);
        } else if(!hip) {
          add(roof,[entry,2.98,front+porch*.46],[span+.46,.68,porch+.61],'prism');
          add(trim,[entry,2.92,front+porch+.33],[span+.36,.53,.07],'prism');
        }
        if(setback>1.65 && w>7 && Math.abs(drop)<.85) {
          const z=front+1.08, y=.34-drop/setback;
          add(0x58713c,[wx,y,z],[picture+.64,.79,.81]);
          for(const dx of [-.33,0,.33])
            add(0x648245,[wx+dx*picture,y+.36,z],[picture*.55,.44,.81],'sphere',true);
        }
      }
      if(flat) for(const side of [-1,1])
        add(trim,[0,h+.12,side*front],[w+.3,.35,.23]);
      if (w>5 && d>5) {
        sofa(parts,solids,-w*.21,.07,.2,0,w);
        bed(parts,solids,w*.2,.07,-front+1.45,0,d);
      }
      return {parts,solids,doors:parts.doors};
    }
  }
});
