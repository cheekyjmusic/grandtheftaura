import http from 'node:http';
import fs from 'node:fs';
import {spawn} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
const inject=`<script>
const log=(...a)=>fetch('/metric',{method:'POST',body:JSON.stringify([Math.round(performance.now()),...a])});
addEventListener('error',e=>log(e.message));let old=console.error;console.error=(...a)=>{log(String(a[0]).slice(0,500));old(...a)};
new PerformanceObserver(l=>l.getEntries().forEach(e=>{if(e.duration>180)log('long',Math.round(e.startTime),Math.round(e.duration))})).observe({type:'longtask',buffered:true});
let status;addEventListener('loading-progress',e=>{if(status!==e.detail.status)log(status=e.detail.status)});
addEventListener('game-ready',async()=>{const {renderer}=await import('./js/engine.js');const {gameState}=await import('./js/state.js');let count=0;function tick(){log(++count,renderer.info.render.calls,renderer.info.render.triangles);if(count===3)gameState.screen='playing';if(count<7)requestAnimationFrame(tick);else log('done')}requestAnimationFrame(tick)})
</script>`;
const server=http.createServer((req,res)=>{
if(req.url==='/metric'){req.on('data',d=>{console.log(String(d));if(String(d).includes('"done"'))setTimeout(stop,200)});return res.end()}
let file=decodeURIComponent(req.url.slice(1).split('?')[0])||'index.html';
if(file.includes('..')||file.includes('\\')||!(/^(index.html$|(?:js|assets|vendor|styles)\/)/.test(file))||!fs.existsSync(file)){res.writeHead(404);return res.end()}
res.setHeader('Content-Type',({js:'text/javascript',html:'text/html',css:'text/css',png:'image/png',jpg:'image/jpeg'})[file.split('.').pop()]||'application/octet-stream');
if(file==='index.html')return res.end(fs.readFileSync(file,'utf8').replace('<head>','<head>'+inject));
if(file==='vendor/three.module.js')return res.end(fs.readFileSync(file,'utf8').replace('currentRenderList.finish();',`currentRenderList.finish();
if(scene.isScene && scene.children.length>5){
 let d=[...currentRenderList.opaque,...currentRenderList.transparent],a={},tri=0;
 for(const {object:o,geometry:g} of d){
 let p=o;while(p.parent && p.parent.name!=='WorldRoot' && p.parent!==scene)p=p.parent;
 const k=p.userData.vehicleUid?'car':p._batchCache?'batch':p.userData.studioName||p.name||'other';
 const n=(g.index?.count||g.attributes.position?.count||0)/3*(o.isInstancedMesh?o.count:1);
 tri+=n;a[k]??=[0,0];a[k][0]++;a[k][1]+=n
 }
 log('drawstats',d.length,tri,currentRenderState.state.lightsArray.length,Object.entries(a).sort((a,b)=>b[1][0]-a[1][0]).slice(0,12));
 currentRenderList.opaque.length=0;currentRenderList.transparent.length=0;
 shadowMap.needsUpdate=false;
}
`))
if(file==='js/main.js')return res.end(fs.readFileSync(file,'utf8')
.replace('function animate(now) {',"function animate(now) { log('animate',document.hidden);")
.replace('  beginWorldView(worldRoot, camera, shadows ? sunLight : null);', "  beginWorldView(worldRoot, camera, shadows ? sunLight : null);log('view',worldRoot.children.length);")
.replace('  composer.render();',"  log('draw');composer.render();log('drawn',renderer.info.render.calls,renderer.info.render.triangles);"))
if(file==='js/worldRuntime.js'){
 let t=fs.readFileSync(file,'utf8').replace(/^(  [^\n]*?;)[\r]?\n  await finalizeSlice\(\);/gm,(_,line)=>line+'\n  log('+JSON.stringify(line.slice(0,28))+');await finalizeSlice();')
 .replace('if (row && placeRow(row)) placedIds.add(id);','if(row && placeRow(row)) placedIds.add(id);log(id);')
 .replace('if (placeRow(row, parent)) built++;\n    await slice();','const start=performance.now();if(placeRow(row,parent))built++;if(performance.now()-start>150)log(row.id);await slice();');
 return res.end(t)
}
fs.createReadStream(file).pipe(res)
});
let child;function stop(){child.kill();process.exit()}
server.listen(0,'127.0.0.1',()=>{child=spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',['--headless','--no-first-run','--no-default-browser-check','--window-size=960,600','--user-data-dir='+fs.mkdtempSync(path.join(os.tmpdir(),'aura-test-')),'http://127.0.0.1:'+server.address().port],{windowsHide:true,stdio:'ignore'});child.on('exit',c=>{console.log('exit',c);process.exit()});setTimeout(stop,150000)})


