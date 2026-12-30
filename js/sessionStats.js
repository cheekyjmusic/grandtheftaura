import { gameState,player } from './state.js';
import { renderer,renderScale,getPerfStats } from './engine.js';
import { streamStats } from './worldStream.js';
let run=null;
window.auraSample=(label='plaza',seconds=15)=>{
  if(run) throw Error('A sample is already running');
  return new Promise(resolve=>{
    run={label,seconds:Math.max(1,Math.min(180,Number(seconds)||15)),resolve,frames:[],elapsed:0,
      position:[player.x,player.y,player.z,player.yaw],settings:{...gameState.settings},start:new Date().toISOString()};
  });
};
export function timing(){return !!run;}
export function skipFrame(){if(run)run.last=null;}
export function sample(now,simulation,submission){
  if(!run)return;
  const r=run, dt=now-r.last;
  const wasActive=r.last!=null;
  r.last=now;
  if(!wasActive || dt<=0)return;
  const {render,memory}=renderer.info, canvas=renderer.domElement;
  r.frames.push({dt,simulation,submission,gpuMs:renderScale.gpuMs,calls:render.drawCalls ?? render.calls,triangles:render.triangles,scale:renderScale.dyn,
    width:canvas.width,height:canvas.height,programs:renderer.info.programs?.length ?? memory.programs,...memory,...streamStats()});
  r.elapsed+=dt;
  if(r.elapsed<r.seconds*1000)return;
  run=null;
  const frames=r.frames.map(f=>f.dt).sort((a,b)=>a-b), N=frames.length;
  const pct=p=>frames[Math.max(0,Math.ceil(N*p)-1)];
  const tail=frames.slice(-Math.ceil(.01*N));
  const {resolve,...out}=r;
  resolve({...out,build:'1.2.0',browser:navigator.userAgent,viewport:[innerWidth,innerHeight,devicePixelRatio],
    fps:1000*N/r.elapsed,low1:1000*tail.length/tail.reduce((a,b)=>a+b),median:pct(.5),p95:pct(.95),p99:pct(.99),
    worst:pct(1),spikes:[33.3,50,100].map(v=>frames.filter(n=>n>v).length),
    missed60Hz:frames.reduce((s,v)=>s+Math.max(0,Math.round(v/16.667)-1),0),end:getPerfStats()});
}
