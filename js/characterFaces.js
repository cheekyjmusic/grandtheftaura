import * as THREE from 'three';

// Each reference is an original, evenly lit fictional portrait. Map its
// forehead, eyes, nose, mouth and chin onto the game's existing face atlas.
const references = [
  {column:0,row:0,center:259,eyeOffset:54,landmarks:[396,376,321,275,197,166,103,70]},
  {column:1,row:0,center:257,eyeOffset:52,landmarks:[389,370,322,276,201,175,96,62]},
  {column:2,row:0,center:257,eyeOffset:54,landmarks:[384,365,322,275,209,179,112,75]},
  {column:0,row:1,center:260,eyeOffset:55,landmarks:[391,374,302,265,190,161,89,53]},
  {column:1,row:1,center:259,eyeOffset:54,landmarks:[380,362,310,267,190,162,93,62]},
  {column:2,row:1,center:258,eyeOffset:52,landmarks:[385,362,315,268,199,174,92,60]}
];

let pixels;
const pending = [];
const image = new Image();
image.onload = () => {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d', {willReadFrequently:true});
  ctx.drawImage(image,0,0);
  pixels = ctx.getImageData(0,0,image.width,image.height);
  for (const apply of pending.splice(0)) apply();
};
image.src = new URL('../assets/models/characters/face-references.png', import.meta.url).href;

const smooth = THREE.MathUtils.smoothstep;
function luminance(x,y) {
  const i = (Math.round(y)*pixels.width+Math.round(x))*4;
  return pixels.data[i]*.2126+pixels.data[i+1]*.7152+pixels.data[i+2]*.0722;
}

export function addPhotoDetail(texture, frameSize, face, tex, variant) {
  function apply() {
    const column = tex==='c' ? 2 : tex==='f'||tex==='sf' ? 1 : 0;
    const row = Math.abs(variant)%2;
    const ref = references[row*3+column];
    const baseX = ref.column*512+ref.center;
    const baseY = ref.row*512;
    const levels = [-.035,-.015,face.mouthY,face.noseY,face.eyeY,face.browY,.166,.215];
    const cheek = (luminance(baseX-68,baseY+248)+luminance(baseX+68,baseY+248))/2;
    const {data,width,height} = texture.image;
    for (let v=0;v<height;v++) {
      const y = .085+(v/(height-1)-.5)*.26;
      let rowIndex = 0;
      while (rowIndex<levels.length-2 && y>levels[rowIndex+1]) rowIndex++;
      const blend = THREE.MathUtils.clamp((y-levels[rowIndex])/(levels[rowIndex+1]-levels[rowIndex]),0,1);
      const py = baseY+THREE.MathUtils.lerp(ref.landmarks[rowIndex],ref.landmarks[rowIndex+1],blend);
      for (let u=0;u<frameSize;u++) {
        const x = (u/(frameSize-1)-.5)*.22;
        const edge = .074-.022*Math.pow((y-.085)/.12,2);
        const mask = (1-smooth(Math.abs(x),edge-.016,edge))*smooth(y,-.025,.006)*(1-smooth(y,.145,.18));
        if (mask<=0) continue;
        const px = baseX+x/face.eyeX*ref.eyeOffset;
        const shade = THREE.MathUtils.clamp(luminance(px,py)/Math.max(cheek,1),.42,1.14);
        const eyelid = Math.exp(-Math.pow((y-face.eyeY)/.015,2)-Math.pow((Math.abs(x)-face.eyeX)/.021,2));
        const lip = Math.exp(-Math.pow((y-face.mouthY)/.013,2)-Math.pow(x/.03,2));
        const strength = mask*.72*(1-Math.max(eyelid,lip)*.9);
        // Keep all expression/iris layers. Photo luminance adds individual
        // complexion detail without changing the selected skin color.
        for(let frame=0;frame<width/frameSize;frame++){
          const i=(v*width+frame*frameSize+u)*4;
          const factor = 1+(shade-1)*strength*(1-data[i+3]/255);
          for(let c=0;c<3;c++) data[i+c]=Math.min(255,data[i+c]*factor);
        }
      }
    }
    texture.needsUpdate = true;
  }
  if (pixels) apply();
  else pending.push(apply);
}
