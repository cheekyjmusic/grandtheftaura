import { toggleQuickTransport } from './quickTransport.js';
import { templeKey } from './worldSystems/sunTemple.js';
import { outsideHabitat } from "./moonBase.js";
import { useInterceptor } from './worldSystems/interceptor.js';
import { pawnPickup, tryTalkPawn, pawnIsOpen, closePawn, isCarryingPawnItem } from './pawn.js';
import { tryTalkToKingpin, kingpinKey } from './worldSystems/kingpin.js';
import { openTrailer } from './worldSystems/cargo.js';
import { levelData } from './levelData.js';
import { MAX_HOTDOG_AMMO, aura, climb, flashEdge, gameState, hooks, inputState, keys, manholeOpen, meteorDrop, npcs, player, pushFeed, sausageRefillZones, under } from './state.js';
import { canvas } from './engine.js';
import { sfx } from './audio.js';
import { RIGHT_WEAPONS, buySurfboard, tryToggleNearbyFridge, useLeftHandItem } from './items.js';
import { tryToggleNearbyDoor } from './doors.js';
import { shiftManual, enterVehicle, exitCurrentCar, getNearestVehicle, vehicles } from './vehicles.js';
import { tryStep, tryVault, findMantleTarget, getNearestElevatorPad, nearestManhole, startClimb, syncEquippedMeshes, triggerRightHandAttack, setWakeupSkipHeld } from './player.js';
import { swimState, toggleJet } from './water.js';
import { savePrefs } from './prefs.js';

export function applyLookDelta(dx, dy) {
  const mult = 0.0023 * gameState.settings.sensitivity * (gameState.isAiming ? 0.55 : 1.0);
  if (gameState.inCar && gameState.thirdPerson) {
    const vehicle = vehicles[gameState.activeCarIndex];
    if (vehicle) {
      vehicle.cameraYaw -= dx * mult;
      vehicle.cameraPitch = Math.max(-0.2, Math.min(1.05, vehicle.cameraPitch - dy * mult));
      vehicle.cameraLookIdle = 0;
    }
    return;
  }
  player.yaw -= dx * mult;
  player.pitch = Math.max(-1.42, Math.min(1.42, player.pitch - dy * mult));
}
function focusGame() {
  if (!canvas || document.pointerLockElement === canvas || gameState.screen !== 'playing' ||
      gameState.quickTransportOpen || gameState.inventoryOpen || gameState.settingsOpen || gameState.mapOpen || gameState.weaponWheelOpen) return;
  canvas.tabIndex = -1;
  canvas.focus({preventScroll:true});
  try { canvas.requestPointerLock?.()?.catch?.(()=>{}); } catch {}
}

export function initInput() {
hooks.focusGame = focusGame;

window.addEventListener('contextmenu', (e) => {
  if (gameState.screen === 'playing') {
    e.preventDefault();
  }
});

window.addEventListener('mousedown', e => {
  if (!gameState.weaponWheelOpen) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (e.button === 2) hooks.hideWeaponWheel();
}, true);

window.addEventListener('click', e => {
  if (!gameState.weaponWheelOpen) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  hooks.confirmWeaponWheel(e.target.closest?.('#weapon-wheel button'));
}, true);

canvas.addEventListener('mousedown', (e) => {
  if (gameState.screen !== 'playing' || gameState.introActive || gameState.templeActive || gameState.kingpinDialogueActive) return;
  if (gameState.quickTransportOpen || gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen) return;
  sfx.unlock();

  if (swimState.jet) return;
  if (e.button !== 0 && e.button !== 2) return;
  focusGame();
  if (e.button === 2) {
    e.preventDefault();
    if (!gameState.inCar && !meteorDrop.active && !isCarryingPawnItem() && RIGHT_WEAPONS[gameState.activeRightWeapon]?.isRanged) {
      gameState.isAiming = !gameState.isAiming;
      hooks.updateHUD();
    }
    return;
  }

  inputState.isDraggingLook = true;
  inputState.lastMouseX = e.clientX;
  inputState.lastMouseY = e.clientY;

  if (e.button === 0 && !meteorDrop.active && !isCarryingPawnItem()) {
    if(player.stepTime>0||player.mantle.active||climb.on||player.ragdoll)return;
    if (gameState.activeRightWeapon === 'dynamite' && !gameState.inCar) {
      triggerRightHandAttack();
      return;
    }

    inputState.fireTap=gameState.activeRightWeapon;
    inputState.isPrimaryFireHeld = true;
    if (gameState.inCar) sfx.horn();
    else triggerRightHandAttack();
  }
});

window.addEventListener('mousemove', (e) => {
  if (gameState.weaponWheelOpen) return hooks.aimWeaponWheel(e);
  if (gameState.screen !== 'playing' || gameState.introActive || gameState.templeActive || gameState.kingpinDialogueActive) return;
  if (gameState.quickTransportOpen || gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen) return;

  if (document.pointerLockElement === canvas) {
    applyLookDelta(e.movementX || 0, e.movementY || 0);
  } else if (inputState.isDraggingLook) {
    applyLookDelta(e.clientX - inputState.lastMouseX, e.clientY - inputState.lastMouseY);
    inputState.lastMouseX = e.clientX;
    inputState.lastMouseY = e.clientY;
  }
});

window.addEventListener('mouseup', (e) => {
  if (e.button !== 0) return;
  inputState.isPrimaryFireHeld = false;
  inputState.isDraggingLook = false;
});

window.addEventListener('wheel', (e) => {
  if (gameState.screen !== 'playing' || gameState.introActive || gameState.templeActive || gameState.kingpinDialogueActive) return;
  if (gameState.quickTransportOpen || gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen || gameState.inCar || meteorDrop.active) return;
  hooks.cycleRightWeapon(e.deltaY > 0 ? 1 : -1);
}, { passive: true });

window.addEventListener('keydown', (e) => {
  if (gameState.quickTransportOpen) return;
  if (e.code === 'KeyT' && gameState.screen === 'playing' && !pawnIsOpen()) {
    e.preventDefault();
    if (!e.repeat) toggleQuickTransport();
    return;
  }
  if (gameState.weaponWheelOpen) {
    e.preventDefault();
    if (e.repeat) return;
    if (e.code === 'KeyQ') hooks.cycleRightWeapon(1);
    else if (e.code === 'Enter' || e.code === 'NumpadEnter') hooks.confirmWeaponWheel();
    else if (e.code === 'Escape' || e.code === 'Tab') hooks.hideWeaponWheel();
    return;
  }
  if (e.code === 'Space' && gameState.introActive && !e.repeat) setWakeupSkipHeld(true);
  if (gameState.templeActive) {
    e.preventDefault();
    if (!e.repeat) templeKey(e.code);
    return;
  }
  if (gameState.kingpinDialogueActive) {
    e.preventDefault();
    if (!e.repeat || e.code.startsWith('Arrow')) kingpinKey(e.code);
    return;
  }
  if (gameState.introActive) { e.preventDefault(); return; }
  const code = e.code;
  if (pawnIsOpen()) { if (code === 'Escape' || code === 'Tab' || code === 'KeyE') { e.preventDefault(); closePawn(); } return; }
  if(gameState.screen==='playing' && !gameState.inventoryOpen && !gameState.mapOpen && !gameState.settingsOpen) {
    if ((code === 'KeyI' || code === 'KeyK') && gameState.inCar && gameState.settings.drivingMode === 'manual') {
      const car = vehicles[gameState.activeCarIndex];
      if (car && !car.isBicycle) {
        if (!e.repeat) shiftManual(car, code === 'KeyI' ? 1 : -1);
        return;
      }
    }
    keys[code] = true;
  }

  if(code==='Space' && gameState.screen==='playing') e.preventDefault();
  if (code === 'Tab' || code === 'Escape') {
    if (gameState.screen === 'playing') {
      e.preventDefault();
      if (gameState.settingsOpen) hooks.closeSettingsModal();
      else if (gameState.inventoryOpen) hooks.closeInventoryModal();
      else if (gameState.mapOpen) hooks.closeMapModal();
      else hooks.setScreen('paused');
      return;
    } else if (gameState.screen === 'paused') {
      e.preventDefault();
      if (gameState.settingsOpen) hooks.closeSettingsModal();
      else hooks.setScreen('playing');
      return;
    }
  }

  if (gameState.screen !== 'playing' || gameState.introActive || gameState.templeActive || gameState.kingpinDialogueActive) return;
  sfx.unlock();

  if (swimState.jet && code !== 'KeyV' && code !== 'KeyM') {
    if (code === 'KeyE' && !e.repeat && !gameState.mapOpen && !gameState.settingsOpen) tryTalkToKingpin();
    if (code === 'KeyF' && !e.repeat && !gameState.mapOpen && !gameState.settingsOpen) toggleJet();
    return;
  }
  if (code === 'KeyE') {
    if (gameState.mapOpen || gameState.settingsOpen) return;
    if (!e.repeat && (useInterceptor() || tryTalkPawn() || tryTalkToKingpin())) return;

    if (!gameState.inventoryOpen && !gameState.inCar && !meteorDrop.active) {
      for (const zone of sausageRefillZones) {
        if (Math.hypot(player.x - zone.x, player.z - zone.z) < 3.1 && Math.abs(player.y - zone.y) < 1.8) {
          if (!gameState.rightWeapons.includes('hotdog_shooter')) {
            gameState.rightWeapons.push('hotdog_shooter');
            gameState.activeRightWeapon = 'hotdog_shooter';
          }
          gameState.hotdogAmmo = MAX_HOTDOG_AMMO;
          sfx.pickup();
          flashEdge('rgba(245, 158, 11, 0.35)');
          pushFeed(`SAUSAGE HOPPER REFILLED (${MAX_HOTDOG_AMMO}/${MAX_HOTDOG_AMMO})!`, 'border-l-amber-400');
          syncEquippedMeshes();
          hooks.updateHUD();
          return;
        }
      }
    }

    if (!gameState.inventoryOpen && !gameState.inCar && !meteorDrop.active) {
      for (const npc of npcs) {
        if (!npc.spawned || npc.asleep) continue;
        if (Math.hypot(player.x - npc.x, player.z - npc.z) < 2.5 && Math.abs(player.y - (npc.y ?? 0.18)) < 1.8) {
          if (npc.pawnOwner) {
            if (!e.repeat) tryTalkPawn(npc);
            return;
          }
          if (npc.surfVendor) {
            if (!e.repeat) buySurfboard();
            return;
          }
          const dlg = document.getElementById('npc-dialogue');
          document.getElementById('npc-dialogue-name').textContent = npc.name;
          document.getElementById('npc-dialogue-text').textContent = npc.line;
          dlg.style.display = 'block';
          gameState.dialogueTimer = 4.2;
          sfx.uiClick();
          return;
        }
      }
    }

    if (gameState.inventoryOpen) hooks.closeInventoryModal();
    else hooks.openInventoryModal();
    return;
  }

  if (code === 'KeyM') {
    if (gameState.mapOpen) hooks.closeMapModal();
    else hooks.openMapModal();
    return;
  }

  if (gameState.quickTransportOpen || gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen) return;

  if (code === 'KeyP' && !e.repeat) { pawnPickup(); return; }
  if(code==='KeyX' && !e.repeat){tryStep();return;}
  if(code==='KeyZ' && !e.repeat && !gameState.inCar && !meteorDrop.active){hooks.streetUse?.();return;}
  if (code === 'KeyV') {
    gameState.thirdPerson = !gameState.thirdPerson;
    if (gameState.thirdPerson && !gameState.inCar) {
      gameState.isAiming = false;
    }
    sfx.uiClick();
    hooks.updateHUD();
    savePrefs({ thirdPerson: gameState.thirdPerson });
  } else if (code === 'KeyQ') {
    if (!e.repeat) hooks.showWeaponWheel();
  } else if (code === 'KeyU') {
    if (!e.repeat && !gameState.inCar && !meteorDrop.active && !player.ragdoll && !isCarryingPawnItem()) {
      gameState.isAiming = false;
      useLeftHandItem(gameState.activeLeftSlot);
    }
  } else if (code === 'KeyC') {
    if (!gameState.inCar && !meteorDrop.active) {
      player.crouching = !player.crouching;
      sfx.uiClick();
    }
  } else if (code === 'Space') {
    if (gameState.inCar || player.mantle.active || meteorDrop.active) return;
    if(e.repeat || player.stepTime>0 || climb.on || player.ragdoll) return;
    if(!gameState.tigerForm && !gameState.gorillaForm && tryVault()) return;
    const mTarget = !gameState.tigerForm && !gameState.gorillaForm && findMantleTarget();
    if (mTarget) {
      player.mantle.vault=false; player.mantle.duration=.45;
      player.mantle.active = true;
      player.mantle.timer = 0;
      player.mantle.startX = player.x;
      player.mantle.startY = player.y;
      player.mantle.startZ = player.z;
      player.mantle.endX = mTarget.x;
      player.mantle.endY = mTarget.y;
      player.mantle.endZ = mTarget.z;
      player.vy = 0;
      player.grounded = false;
      player.crouching = false;
      sfx.mantle();
      pushFeed('MANTLED LEDGE', 'border-l-sky-400');
    } else if ((player.grounded || player.coyote > 0) && gameState.stamina >= 5) {
      player.jumpBuffer=0;
      if(player.crouching || player.slideTimer>0){player.crouchJumped=true;player.slideTimer=0;}
      player.vy = outsideHabitat(player.x, player.z) ? 2.35 : gameState.tigerForm ? 19 : gameState.gorillaForm ? 15.5 : levelData.params.player.jumpForce;
      player.coyote = 0;
      player.grounded = false;
      player.peakAirY = player.y;
      gameState.stamina = Math.max(0, gameState.stamina - 5);
    } else if(!player.grounded)player.jumpBuffer=.15;
  } else if (code === 'KeyF') {
    if (e.repeat) return;
    if (!climb.on && openTrailer()) return;
    if (!gameState.inCar && !climb.on && !meteorDrop.active && toggleJet()) return;
    if (!gameState.inCar && !climb.on && tryToggleNearbyDoor()) {
      e.preventDefault();
      return;
    }
    if (!gameState.inCar && !climb.on && tryToggleNearbyFridge()) {
      e.preventDefault();
      return;
    }
    if (gameState.inCar) {
      exitCurrentCar();
    } else if (!climb.on) {
      const u = under();
      const mi = nearestManhole(u ? 3.2 : 2.4);
      if (mi >= 0) {
        if (u) {
          startClimb(1, mi);
        } else if (!manholeOpen[mi]) {
          manholeOpen[mi] = true;
          sfx.mantle();
          pushFeed('MANHOLE COVER OPENED — [F] TO CLIMB DOWN', 'border-l-amber-400');
          hooks.mpWorldEvent({ t: 'manhole', i: mi });
        } else {
          startClimb(-1, mi);
        }
      } else if (aura.ahF && aura.ahHint && aura.ahHint()) {
        aura.ahF();
      } else {
        const elev = getNearestElevatorPad();
        if (elev) {
          player.x = elev.dest.x;
          player.y = elev.dest.y;
          player.z = elev.dest.z;
          player.vy = 0;
          player.grounded = true;
          player.peakAirY = elev.dest.y;
          sfx.elevatorDing();
          flashEdge('rgba(56, 189, 248, 0.35)');
          pushFeed(
            elev.toRoof ? `ROOFTOP HELIPAD — ${elev.sk.name}` : `GROUND LOBBY — ${elev.sk.name}`,
            'border-l-sky-400'
          );
          hooks.updateHUD();
        } else {
          const near = getNearestVehicle(4.2);
          if (near) enterVehicle(near.idx);
        }
      }
    }
  } else if (code === 'Digit5') {
    if (!e.repeat) hooks.showWeaponWheel();
  } else if (['Digit1', 'Digit2', 'Digit3', 'Digit4'].includes(code)) {
    gameState.activeLeftSlot = Number(code.replace('Digit', '')) - 1;
    syncEquippedMeshes();
    hooks.updateHUD();
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') setWakeupSkipHeld(false);
  keys[e.code] = false;
});

document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement !== canvas) hooks.releaseControls();
});
hooks.releaseControls=()=>{
  gameState.isAiming = false;
  setWakeupSkipHeld(false);
  player.jumpBuffer=player.stepTime=0;
  inputState.fireTap=null;player.pulseCharge=0;
  for (const code of Object.keys(keys)) keys[code] = false;
  inputState.isDraggingLook = false;
  inputState.isPrimaryFireHeld = false;
};
window.addEventListener('blur', () => {
  hooks.releaseControls();
  hooks.hideWeaponWheel?.();
});
}
