// node tools/bake-surfaces.mjs
// RGB is a tangent-space (OpenGL) unit normal. Alpha stores the matching
// height so the shader can vary finish, occlude joints and trace brick relief
// without a second sampler. All derivatives wrap at the edges of the tile.
import { mkdirSync } from 'node:fs';
import { readPNG, writePNG } from './png.mjs';

const root = new URL('../assets/textures/', import.meta.url);
const out = new URL('surfaces/', root);
mkdirSync(out, { recursive:true });
const clamp = x => Math.max(0, Math.min(1,x));
const smooth = x => (x = clamp(x), x*x*(3-2*x));
const fract = x => x-Math.floor(x);
const edge = x => .5-Math.abs(fract(x)-.5);
function hash(x,y) {
  let h = Math.imul(x+21, 374761393) ^ Math.imul(y+7, 668265263);
  h = Math.imul(h ^ (h>>>13), 1274126177);
  return ((h ^ (h>>>16)) >>> 0)/4294967296 - .5;
}
function noise(u,v,w,h=w) {
  const x = Math.floor(u*w), y = Math.floor(v*h);
  const s = smooth(u*w-x), t = smooth(v*h-y);
  const row = j => hash(x%w,j)*(1-s) + hash((x+1)%w,j)*s;
  return row(y%h)*(1-t) + row((y+1)%h)*t;
}

function bake(name, w, h, gain, sample) {
  const heights = new Float32Array(w*h);
  const pixels = new Uint8ClampedArray(w*h*4);
  for (let y=0;y<h;y++) for (let x=0;x<w;x++) heights[y*w+x] = clamp(sample(x,y,(x+.5)/w,(y+.5)/h));
  const at = (x,y) => heights[((y+h)%h)*w+(x+w)%w];
  for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
    // Scharr gradient, with the PNG's downward Y axis reversed.
    let dx=0, dy=0;
    for (let j=-1;j<=1;j++) {
      const weight = (j===0 ? 10 : 3)/16;
      dx += (at(x-1,y+j)-at(x+1,y+j))*weight;
      dy += (at(x+j,y+1)-at(x+j,y-1))*weight;
    }
    const z=1/gain, s=127.5/Math.hypot(dx,dy,z), i=(y*w+x)*4;
    pixels[i]=127.5+dx*s;
    pixels[i+1]=127.5+dy*s;
    pixels[i+2]=127.5+z*s;
    pixels[i+3]=Math.max(4,255*at(x,y));
  }
  writePNG(new URL(name+'.png',out),w,h,pixels);
}

// Area averages retain the grain when reducing high-resolution sources.
function source(name,w,h,measure=(r,g,b)=>.2126*r+.7152*g+.0722*b) {
  const {width,height,data}=readPNG(new URL(name+'.png',root));
  const field=new Float32Array(w*h), counts=new Uint16Array(w*h);
  for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
    const i=(y*width+x)*4, k=Math.floor(y*h/height)*w+Math.floor(x*w/width);
    field[k]+=measure(data[i],data[i+1],data[i+2]);
    counts[k]++;
  }
  for(let i=0;i<field.length;i++) field[i]/=counts[i];
  return (x,y)=>field[((y+h)%h)*w+(x+w)%w];
}
const road=source('road',640,480);
bake('road',640,480,.89,(x,y)=>.52+(road(x,y)-160)/188);
const plank=source('planks',400,400);
bake('planks',400,400,.89,(x,y)=>{
  const grain=plank(x,y);
  // Narrow dark horizontal joints sink further than knots and heartwood.
  const seam=(plank(x-3,y)+grain*2+plank(x+3,y))/4;
  return .62+(grain-140)/340-.38*smooth((109-seam)/44);
});
const brick=source('brick',512,512,(r,g,b)=>.14+.61*smooth((r-b-15)/26)+(g-65)/350);
bake('brick',512,512,1.2,brick);
const cloth=source('cloth',384,384);
bake('cloth',384,384,1.35,(x,y)=>.54+(cloth(x,y)-207)/142);
const marble=source('marble',256,256);
bake('marble',256,256,.12,(x,y)=>.64+(marble(x,y)-245)/67);
const metal=source('metal',256,256);
bake('metal',256,256,.29,(x,y,u,v)=>.53+.29*noise(u,v,5,256)+.16*hash(73,y)-metal(x,y)/355);
const cast=source('concrete',512,512);
const aggregate=(x,y)=>(cast(x,y)-110)/145;
bake('concrete',512,512,.68,(x,y)=>.54+aggregate(x,y)*.79);
bake('plaster',256,256,.57,(x,y,u,v)=>.53+aggregate(x*2,y*2)*.38+.16*hash(x,y)+.11*noise(u,v,10));
bake('paint',128,128,.24,(x,y,u,v)=>.5+.21*hash(x,y)+.18*noise(u,v,47));

// Recessed grout, battered arrises and tonal changes between individual units.
function paving(name,n,cols,rows,stagger,joint,weather,grain,gain) {
  bake(name,n,n,gain,(x,y,u,v)=>{
    const row=Math.floor(v*rows), col=u*cols+stagger*(row%2);
    const tone=hash(Math.floor(col)%cols,row);
    const grit=aggregate(x*512/n,y*512/n);
    const dist=Math.min(edge(col)*n/cols,edge(v*rows)*n/rows);
    const face=smooth((dist-joint+weather*(grit+noise(u,v,48)))/(1.1+weather));
    return .15+grit*.18 + face*(.5+tone*.14+grit*(grain-.18)+noise(u,v,9)*.09);
  });
}
paving('tile',256,4,4,0,.52,.06,.065,.81);
paving('sidewalk',512,3,3,0,.84,.73,.62,.94);
paving('stone',512,6,11,.5,1.2,1.6,.56,1.31);
paving('cobblestone',512,10,14,.5,1.6,2.45,.61,1.65);

// Longitudinal fibres and growth rings in a single cut of cabinet timber.
bake('wood',256,256,.42,(x,y,u,v)=>{
  const wave=v+.11*noise(u,v,3,6)+.008*noise(u,v,7,16);
  const ring=fract(wave*26);
  return .61+.23*noise(u,v,4,96)+.19*noise(u,v,9,212)
    -.2*smooth((ring-.65)/.32)+.1*hash(x,y)+.17*noise(u,v,2,14);
});
for (const roof of [true,false]) {
  bake(roof?'shingles':'siding',512,512,1.1,(x,y,u,v)=>{
    const row=Math.floor(v*8), col=u*4+(row%2)*.5;
    const lip=fract(v*8);
    const seam=roof ? smooth((edge(col)*128-.42)/1.2) : 1;
    const face=seam*smooth(lip*20)*smooth((1-lip)*27);
    const tone=hash(roof?Math.floor(col)%4:0,row);
    const grain=roof ? .41*aggregate(x,y) : .13*noise(u,v,8,212);
    return .18+face*(.5-.22*lip+.21*tone+grain);
  });
}
