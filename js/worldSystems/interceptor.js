import { gameState, player, crime, pushFeed } from '../state.js';
import { removeSolidBox } from '../worldkit.js';

const gates = new Set();
const price = 100;
let dealer;
export function registerGate(gate) { gates.add(gate); }
export function retireGate(group) {
  for (const gate of gates) {
    if (gate.group!==group) continue;
    gates.delete(gate);
    gate.box.dead=true;
    removeSolidBox(gate.box);
  }
  group.visible=false;
}
export function registerSeller(pad, centerZ) {
  dealer = {x:pad.x, y:pad.y+.1, z:centerZ+3.4};
}
export function reset() {
  gates.clear();
  dealer = null;
}

function nearby() {
  if (gameState.inCar || gameState.inventoryOpen) return;
  if (dealer && Math.abs(player.y-dealer.y)<1.6 &&
      Math.hypot(player.x-dealer.x,player.z-dealer.z)<3.2) return dealer;
  for (const gate of gates) {
    if (Math.abs(player.y-gate.y)<2 && Math.abs(player.x-gate.x)<3 &&
        Math.abs(player.z-gate.z)<2.5) return gate;
  }
}

export function interceptorPrompt(pin) {
  const target=nearby();
  if (!target) return '';
  pin?.at(target,1.9);
  if (target===dealer) return gameState.interceptorChip ? 'INTERCEPTOR CHIP OWNED' : 'BUY INTERCEPTOR CHIP • $'+price;
  return gameState.interceptorChip ? 'OPEN GATE • INTERCEPTOR CHIP' : 'LOCKED • INTERCEPTOR CHIP REQUIRED';
}

function release(gate,impact) {
  gates.delete(gate);
  gate.box.dead=true;
  removeSolidBox(gate.box);
  if (impact) {
    gate.group.rotation.x=impact*Math.PI/2;
    gate.group.position.y+=.08;
    crime(2);
  } else {
    for (const leaf of gate.group.children) leaf.position.x*=2;
  }
  gate.group.updateMatrix();
  for(const leaf of gate.group.children) leaf.updateMatrix();
  gate.group.updateMatrixWorld(true);
}

export function useInterceptor() {
  const target=nearby();
  if (!target) return false;
  if (target===dealer) {
    if (gameState.interceptorChip) pushFeed('INTERCEPTOR CHIP ALREADY OWNED');
    else if (gameState.cash<price) pushFeed('INTERCEPTOR CHIP COSTS $'+price);
    else {
      gameState.cash-=price;
      gameState.interceptorChip=true;
      pushFeed('INTERCEPTOR CHIP ACQUIRED • E AT ESTATE GATES');
    }
  } else if (gameState.interceptorChip) release(target,0);
  else pushFeed('HARBOR COMMERCE • COMPUTER HARDWARE • FLOOR 2');
  return true;
}

// Test the leading edge before Rapier resolves the impact and stops the car.
export function strikeGate(v,dt,halfLength,halfWidth) {
  if (!gates.size || v.isBicycle || v.isMotorcycle) return;
  const c=Math.cos(v.yaw), s=Math.sin(v.yaw), vz=c*v.speed;
  if (Math.abs(vz)<5) return;
  const reach=Math.abs(c)*halfLength+Math.abs(s)*halfWidth;
  const width=Math.abs(s)*halfLength+Math.abs(c)*halfWidth;
  for (const gate of gates) {
    const gap=(gate.z-v.z)*Math.sign(vz);
    if (gap<=0 || gap>reach+.16+Math.abs(vz)*Math.min(.05,dt) ||
        Math.abs(v.x-gate.x)>2.8+width || Math.abs(v.y-gate.y)>2.4) continue;
    release(gate,Math.sign(vz));
    break;
  }
}
