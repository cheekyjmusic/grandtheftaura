import * as T from 'three';
import { GPU } from './gpu.js';
import { renderThumbnail } from './renderCapture.js';
import { rim } from './mechanicParts.js';
import { wings } from './mechanicShop.js';

export function preview(renderer,environment,custom,key,index) {
  const scene=new T.Scene(), model=new T.Group();
  scene.environment=environment;
  scene.add(model,new T.HemisphereLight(0xffffff,0x8cb4ff,2.4));
  const light=new T.DirectionalLight(0xfff7ef,3.8);
  light.position.set(3,5,4);
  scene.add(light);
  const wheel=key==='rim';
  const parts=wheel ? (index?[rim(index)]:custom.wheels[1].stock)
    : (index?[wings[index-2]]:custom.factory);
  const displayAlloy=new T.MeshStandardMaterial({color:0xc1d4eb,metalness:.56,roughness:.31,side:T.DoubleSide});
  for(const source of parts) {
    const mesh=source.clone();
    mesh.visible=true;
    if(!index) mesh.material=displayAlloy;
    model.add(mesh);
  }
  if(wheel && !index) model.rotation.y=-Math.PI/2;
  if(!wheel && index) model.rotation.y=Math.PI;
  const bounds=new T.Box3().setFromObject(model,true);
  const size=bounds.getSize(new T.Vector3());
  model.position.sub(bounds.getCenter(new T.Vector3()));
  const span=Math.max(size.x/2,size.y,size.z/2)*1.26;
  const camera=new T.OrthographicCamera(-span,span,span/2,-span/2,.01,20);
  camera.position.set(wheel?1.6:2,wheel?.55:1.7,5);
  camera.lookAt(0,0,0);
  const canvas=document.createElement('canvas');
  canvas.width=240;
  canvas.height=120;
  if (GPU) {
    // The mechanic stylesheet flips WebGL's bottom-up pixel rows.
    canvas.style.transform='none';
    renderThumbnail(renderer,scene,camera,canvas)
      .catch(err=>console.warn('Mechanic thumbnail failed', key, index, err))
      .finally(()=>displayAlloy.dispose());
    return canvas;
  }
  const target=new T.WebGLRenderTarget(240,120,{samples:4});
  target.texture.colorSpace=T.SRGBColorSpace;
  const old=renderer.getRenderTarget(), alpha=renderer.getClearAlpha();
  const pixels=new Uint8Array(240*120*4);
  try {
    renderer.setClearAlpha(0);
    renderer.setRenderTarget(target);
    renderer.render(scene,camera);
    renderer.readRenderTargetPixels(target,0,0,240,120,pixels);
  } finally {
    renderer.setRenderTarget(old);
    renderer.setClearAlpha(alpha);
    target.dispose();
    displayAlloy.dispose();
  }
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer),240),0,0);
  return canvas;
}

export function colorControl(parent,value,change) {
  parent.innerHTML=`<div class="spectrum"><b></b></div>
    <input type="range" min="0" max="360" aria-label="Hue">
    <label><input type="color" aria-label="Custom color"><output></output></label>`;
  const [field,hue,label]=parent.children;
  const [picker,output]=label.children;
  let x,y;
  function draw(hex) {
    picker.value=hex;
    output.textContent=hex.toUpperCase();
    field.style.backgroundColor='hsl('+hue.value+' 100% 50%)';
    field.firstChild.style.left=x*100+'%';
    field.firstChild.style.top=y*100+'%';
  }
  function set(hex) {
    const {h,s,l}=new T.Color(hex).getHSL({},T.SRGBColorSpace);
    const v=l+s*Math.min(l,1-l);
    hue.value=h*360;
    x=v?2*(1-l/v):0;
    y=1-v;
    draw(hex);
  }
  function update(){
    const l=(1-y)*(1-x/2);
    const s=l>0&&l<1?(1-y-l)/Math.min(l,1-l):0;
    const hex='#'+new T.Color().setHSL(hue.value/360,s,l,T.SRGBColorSpace).getHexString();
    draw(hex);
    change(hex);
  }
  hue.oninput=update;
  picker.oninput=()=>{set(picker.value);change(picker.value);};
  field.onpointerdown=e=>{field.setPointerCapture(e.pointerId);field.onpointermove(e);};
  field.onpointermove=e=>{
    if(!field.hasPointerCapture(e.pointerId)) return;
    const r=field.getBoundingClientRect();
    x=T.MathUtils.clamp((e.clientX-r.left)/r.width,0,1);
    y=T.MathUtils.clamp((e.clientY-r.top)/r.height,0,1);
    update();
  };
  set(value||'#ff591a');
}

