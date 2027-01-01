import * as THREE from 'three';
import { buildPlayerRigMesh, disposeCharacterRig } from './characterModels.js';

const tones = [0xf1c8a5,0xe2a87e,0xbb7956,0x935636,0x693e2c,0x442920];
const tops = [
  ['Slate tank','tank',0x364956],['Ivory tee','tshirt',0xece4d4],
  ['Red hoodie','hoodie',0xad292e],['Navy jacket','jacket',0x253853],
  ['Sage thermal','longsleeve',0x55745b],['Black suit','suit',0x1b1b23]
];
const pants = [
  ['Denim','pants',0x293b55],['Khaki cargo','cargo',0xb69c73],
  ['Track pants','sweatpants',0x474953],['Olive shorts','shorts',0x47543a],
  ['Black jeans','pants',0x191b22]
];
const hair = ['Buzz','Fade','Short','Parted','Spiky','Pompadour','Curly','Afro','Mohawk','Long','Bun','None'];
const choices = [tones,hair,['Athletic','Heavy'],tops,pants];
const key = 'aura-online-style-v1';
export function styleCode(value) {
  return choices.map((options,i) => {
    const n = parseInt(value?.[i],36);
    return Number.isInteger(n) && n>=0 && n<options.length ? n : i===0 ? 2 : 0;
  }).map(n=>n.toString(36)).join('');
}
export function outfit(code) {
  const [tone,cut,build,top,leg] = styleCode(code).split('').map(n=>parseInt(n,36));
  const [,topStyle,bodyColor] = tops[top];
  const [,bottomStyle,accentColor] = pants[leg];
  return {id:'online',gender:'male',skinColor:tones[tone],hairstyle:hair[cut].toLowerCase(),
    hairColor:0x291c18,irisColor:0x472818,build:build?'heavy':'athletic',
    topStyle,bodyColor,bottomStyle,accentColor,pantsColor:accentColor,cuffColor:bodyColor};
}

export function createWardrobe() {
  let code = styleCode();
  try { code = styleCode(localStorage.getItem(key)); } catch {}
  const stage = document.querySelector('#net-avatar');
  const form = document.querySelector('#net-style');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30,1,.05,12);
  camera.position.set(0,1.07,3.65);
  camera.lookAt(0,.87,0);
  scene.add(new THREE.HemisphereLight(0xe4f4ff,0xe1bca2,1.65));
  const keyLight = new THREE.DirectionalLight(0xffeed8,2.35);
  keyLight.position.set(-2,3,3);
  const edge = new THREE.DirectionalLight(0x74e9ff,3);
  edge.position.set(2,2,-2);
  scene.add(keyLight,edge);
  let model, renderer, yaw = Math.PI-.26, dragging, active = false;
  function draw() {
    const w=stage.clientWidth,h=stage.clientHeight;
    if (!renderer || !model || !active || !w || !h) return;
    model.rotation.y = yaw;
    camera.aspect=w/h;
    camera.position.z=Math.max(3.65,1.88/camera.aspect);
    camera.updateProjectionMatrix();
    if (stage.width!==Math.floor(w*renderer.getPixelRatio()) || stage.height!==Math.floor(h*renderer.getPixelRatio()))
      renderer.setSize(w,h,false);
    renderer.render(scene,camera);
  }
  function release() {
    if (!model) return;
    model.removeFromParent();
    disposeCharacterRig(model);
    model = null;
  }
  async function rebuild() {
    release();
    const rig = buildPlayerRigMesh({...outfit(code),visible:true});
    model = rig.tpRig;
    scene.add(model);
    rig.tpArmL.rotation.z = -.1;
    rig.tpArmR.rotation.z = .1;
    await model.userData.characterReady;
    draw();
  }
  new ResizeObserver(draw).observe(stage);
  stage.onpointerdown = e => {dragging = e.clientX;stage.setPointerCapture(e.pointerId);};
  stage.onpointermove = e => {
    if (dragging == null) return;
    yaw += (e.clientX-dragging)*.017;
    dragging = e.clientX;
    draw();
  };
  stage.onlostpointercapture = () => {dragging=null;};
  const swatches = document.createElement('div');
  swatches.textContent='Skin';
  function change(i,n) {
    code = code.slice(0,i)+n.toString(36)+code.slice(i+1);
    try { localStorage.setItem(key,code); } catch {}
    for (const [j,button] of Array.from(swatches.children).entries())
      button.setAttribute('aria-pressed',j===Number(code[0]));
    rebuild();
  }
  tones.forEach((tone,i)=>{
    const button=document.createElement('button');
    button.style.backgroundColor='#'+tone.toString(16);
    button.setAttribute('aria-label','Skin tone '+(i+1));
    button.setAttribute('aria-pressed',i===Number(code[0]));
    button.onclick=()=>change(0,i);
    swatches.append(button);
  });
  form.append(swatches);
  ['Hair','Build','Shirt','Pants'].forEach((name,i)=>{
    const label=document.createElement('label'), select=document.createElement('select');
    label.textContent=name;
    for (const item of choices[i+1]) select.add(new Option(Array.isArray(item)?item[0]:item));
    select.selectedIndex=parseInt(code[i+1],36);
    select.onchange=()=>change(i+1,select.selectedIndex);
    label.append(select);
    form.append(label);
  });
  return {
    get code(){return code;},
    async show() {
      active=true;
      if (!renderer) {
        const Renderer = THREE.WebGLRenderer || THREE.WebGPURenderer;
        try {
          renderer=new Renderer({canvas:stage,alpha:true,antialias:true});
          renderer.setPixelRatio(Math.min(devicePixelRatio,1.75));
          await renderer.init?.();
        } catch {
          renderer=null;
          stage.nextElementSibling.textContent='Preview unavailable';
          return;
        }
      }
      if (active) rebuild();
    },
    hide(){ active=false; release(); renderer?.renderLists?.dispose(); }
  };
}
