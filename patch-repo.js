const fs = require('fs');
const path = require('path');

function patchFile(relPath, edits) {
  const fullPath = path.join(__dirname, relPath);
  if (!fs.existsSync(fullPath)) {
    console.error(`[ERR]  Missing file: ${relPath}`);
    return;
  }

  const raw = fs.readFileSync(fullPath, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  let text = raw.replace(/\r\n/g, '\n');

  for (const { name, find, replace } of edits) {
    if (text.includes(find)) {
      text = text.split(find).join(replace);
      console.log(`[OK]   ${relPath}: ${name}`);
    } else if (text.includes(replace)) {
      console.log(`[SKIP] ${relPath}: ${name} (already applied)`);
    } else {
      console.warn(`[WARN] ${relPath}: ${name} (target block not found)`);
    }
  }

  fs.writeFileSync(fullPath, text.replace(/\n/g, eol), 'utf8');
}

patchFile('js/npcs.js', [
  {
    name: 'Remove duplicate NPC_CHAT_REPLIES declarations (SyntaxError)',
    find: `const NPC_CHAT_REPLIES = [
  '"Tell me about it! Always something going on around here."',
  '"Yeah, I was just thinking the exact same thing."',
  '"For real? Keep your head on a swivel out here."',
  '"Haha, no kidding! Have a good one."',
  '"Honestly, I just hope traffic clears up before evening."',
  '"Right? Best to stay out of trouble in this part of town."'
];

const NPC_CHAT_REPLIES = [
  '"Tell me about it! Always something going on around here."',
  '"Yeah, I was just thinking the exact same thing."',
  '"For real? Keep your head on a swivel out here."',
  '"Haha, no kidding! Have a good one."',
  '"Honestly, I just hope traffic clears up before evening."',
  '"Right? Best to stay out of trouble in this part of town."'
];

const NPC_CHAT_REPLIES = [
  '"Tell me about it! Always something going on around here."',
  '"Yeah, I was just thinking the exact same thing."',
  '"For real? Keep your head on a swivel out here."',
  '"Haha, no kidding! Have a good one."',
  '"Honestly, I just hope traffic clears up before evening."',
  '"Right? Best to stay out of trouble in this part of town."'
];`,
    replace: `const NPC_CHAT_REPLIES = [
  '"Tell me about it! Always something going on around here."',
  '"Yeah, I was just thinking the exact same thing."',
  '"For real? Keep your head on a swivel out here."',
  '"Haha, no kidding! Have a good one."',
  '"Honestly, I just hope traffic clears up before evening."',
  '"Right? Best to stay out of trouble in this part of town."'
];`
  },
  {
    name: 'Mark removed building NPCs in resetBuildingNPCs() to prevent orphan spawns',
    find: `export function resetBuildingNPCs() {
  for (const npc of buildingNPCs) {
    despawnNpc(npc);
    const index = npcs.indexOf(npc);
    if (index >= 0) npcs.splice(index, 1);
  }
  buildingNPCs.length = 0;
}`,
    replace: `export function resetBuildingNPCs() {
  for (const npc of buildingNPCs) {
    npc._removed = true;
    despawnNpc(npc);
    const index = npcs.indexOf(npc);
    if (index >= 0) npcs.splice(index, 1);
  }
  buildingNPCs.length = 0;
}`
  },
  {
    name: 'Skip removed building NPCs when draining npcSpawnQueue',
    find: `    const npc = npcSpawnQueue.shift();
    npc.queued = false;
    if (npc.spawned) continue;`,
    replace: `    const npc = npcSpawnQueue.shift();
    npc.queued = false;
    if (npc._removed || npc.spawned) continue;`
  },
  {
    name: 'Clear phoneTimer, npcTarget, and chatTarget on elder knockdown',
    find: `  if (npc.age === 'elder') {
    npc.hp = 0;
    npc.asleep = true;
    npc.hostile = false;
    npc.alertState = 'patrol';
    npc.sleepTimer = 18.0;
    npc.stunTimer = 0;
    npc.isKnockedElder = true;
    removeRapierEntity(npc);`,
    replace: `  if (npc.age === 'elder') {
    npc.hp = 0;
    npc.asleep = true;
    npc.hostile = false;
    npc.alertState = 'patrol';
    npc.sleepTimer = 18.0;
    npc.stunTimer = 0;
    npc.phoneTimer = 0;
    npc.npcTarget = null;
    npc.chatTarget = null;
    npc.isKnockedElder = true;
    removeRapierEntity(npc);`
  },
  {
    name: 'Clear phoneTimer, npcTarget, and chatTarget on standard NPC knockout',
    find: `  if (npc.hp <= 0) {
    npc.asleep = true;
    npc.hostile = false;
    npc.alertState = 'patrol';
    npc.sleepTimer = 22.0;
    npc.stunTimer = 0;
    removeRapierEntity(npc);`,
    replace: `  if (npc.hp <= 0) {
    npc.asleep = true;
    npc.hostile = false;
    npc.alertState = 'patrol';
    npc.sleepTimer = 22.0;
    npc.stunTimer = 0;
    npc.phoneTimer = 0;
    npc.npcTarget = null;
    npc.chatTarget = null;
    removeRapierEntity(npc);`
  },
  {
    name: 'Fix inverted player melee knockback direction on NPCs',
    find: `      if (d2 < 6.25 && Math.abs(player.y - (npc.y || 0.18)) < 2.2
        && (dx * fx + dz * fz) / Math.max(0.1, Math.sqrt(d2)) > 0.2) {
        damageNpc(npc, wDef.damage, player.yaw);
        break;
      }`,
    replace: `      if (d2 < 6.25 && Math.abs(player.y - (npc.y || 0.18)) < 2.2
        && (dx * fx + dz * fz) / Math.max(0.1, Math.sqrt(d2)) > 0.2) {
        damageNpc(npc, wDef.damage, player.yaw + Math.PI);
        break;
      }`
  },
  {
    name: 'Tick chatTimer while NPCs approach each other to prevent obstacle soft-locks',
    find: `    } else if (npc.chatTarget) {
      const o = npc.chatTarget;
      const cdx = o.x - npc.x, cdz = o.z - npc.z;
      const cd = Math.hypot(cdx, cdz);
      if (!o.spawned || o.asleep || o.hostile || o.npcTarget || o.phoneTimer > 0 || o.fleeTimer > 0 || cd > 8.5) {
        npc.chatTarget = null;
        npc.chatCooldown = 8 + Math.random() * 8;
      } else {
        npc.yaw = Math.atan2(cdx, cdz);
        if (cd > 1.65) {
          moveYaw = npc.yaw;
          moveSpeed = 1.45;
        }
      }`,
    replace: `    } else if (npc.chatTarget) {
      const o = npc.chatTarget;
      const cdx = o.x - npc.x, cdz = o.z - npc.z;
      const cd = Math.hypot(cdx, cdz);
      npc.chatTimer -= dt;
      if (!o.spawned || o.asleep || o.hostile || o.npcTarget || o.phoneTimer > 0 || o.fleeTimer > 0 || cd > 8.5 || npc.chatTimer <= 0) {
        npc.chatTarget = null;
        npc.chatCooldown = 8 + Math.random() * 8;
        if (o.chatTarget === npc) {
          o.chatTarget = null;
          o.chatCooldown = 8 + Math.random() * 8;
        }
      } else {
        npc.yaw = Math.atan2(cdx, cdz);
        if (cd > 1.65) {
          moveYaw = npc.yaw;
          moveSpeed = 1.45;
        }
      }`
  },
  {
    name: 'Avoid full-world wall box scan when spatial hash cell is empty',
    find: `function npcWallCandidates(x, z, radius = 0.4) {
  const candidates = querySolidBoxes(x - radius, x + radius, z - radius, z + radius);
  if (!candidates.length) return npcWallBoxes();
  return candidates;
}`,
    replace: `function npcWallCandidates(x, z, radius = 0.4) {
  return querySolidBoxes(x - radius, x + radius, z - radius, z + radius);
}`
  },
  {
    name: 'Remove duplicate updateCarcassPrompt() call in copFrame()',
    find: `  const jack = nearestJackableCar(3.4);
  jackPrompt(Boolean(jack), 'PULL OFFICER OUT & TAKE CRUISER');

  updateWantedHud(t);
  updateCarcassPrompt();
}`,
    replace: `  const jack = nearestJackableCar(3.4);
  jackPrompt(Boolean(jack), 'PULL OFFICER OUT & TAKE CRUISER');

  updateWantedHud(t);
}`
  },
  {
    name: 'Lay wildlife carcasses on their side instead of vertical pitch',
    find: `  animal.mesh = null;
  bodyMesh.position.set(0, 0, 0);
  bodyMesh.rotation.set(0, 0, 0);
  carcassGroup.add(bodyMesh);
  carcassGroup.rotation.x = -Math.PI / 2;
  carcassGroup.rotation.z = (Math.random() - 0.5) * 0.5;
  carcassGroup.position.set(animal.x, animal.y + 0.1, animal.z);
  worldRoot.add(carcassGroup);`,
    replace: `  animal.mesh = null;
  bodyMesh.position.set(0, 0, 0);
  bodyMesh.rotation.set(0, 0, 0);
  carcassGroup.add(bodyMesh);
  carcassGroup.rotation.z = Math.PI / 2;
  carcassGroup.rotation.y = animal.yaw || 0;
  carcassGroup.position.set(animal.x, animal.y + 0.25, animal.z);
  worldRoot.add(carcassGroup);`
  },
  {
    name: 'Reset dead wildlife state when despawned out of range',
    find: `  if (animal.carcass) {
    const idx = carcasses.indexOf(animal.carcass);
    if (idx !== -1) {
      worldRoot.remove(animal.carcass.mesh);
      freeGeo(animal.carcass.mesh);
      carcasses.splice(idx, 1);
    }
    animal.carcass = null;
  }
  animal.spawned = false;
}`,
    replace: `  if (animal.carcass) {
    const idx = carcasses.indexOf(animal.carcass);
    if (idx !== -1) {
      worldRoot.remove(animal.carcass.mesh);
      freeGeo(animal.carcass.mesh);
      carcasses.splice(idx, 1);
    }
    animal.carcass = null;
  }
  if (animal.state === 'dead') {
    animal.state = animal.kind === 'bear' ? 'roam' : 'graze';
    animal.hp = animal.maxHp;
    animal.extraPitch = 0;
    animal.extraRoll = 0;
    animal.x = animal.homeX;
    animal.z = animal.homeZ;
  }
  animal.spawned = false;
}`
  },
  {
    name: 'Remove Rapier capsule immediately when wildlife dies in damageWildlife()',
    find: `    if (animal.hp <= 0) {
      animal.state = 'dead';
      animal.deadTimer = 2.0;
      animal.extraRoll = Math.PI / 2;`,
    replace: `    if (animal.hp <= 0) {
      animal.state = 'dead';
      animal.deadTimer = 2.0;
      animal.extraRoll = Math.PI / 2;
      removeRapierEntity(animal);`
  },
  {
    name: 'Prevent dead deer from respawning upright mesh over carcass',
    find: `  for (let i = 0; i < deer.length; i++) {
    const d = deer[i];
    const { tgt, dist: distToPlayer, distSq: distSqToPlayer } = nearestTo(d.x, d.z, targets);

    if (!d.spawned && distSqToPlayer < SPAWN_DIST * SPAWN_DIST) {`,
    replace: `  for (let i = 0; i < deer.length; i++) {
    const d = deer[i];
    const { tgt, dist: distToPlayer, distSq: distSqToPlayer } = nearestTo(d.x, d.z, targets);

    if (!d.spawned && d.state !== 'dead' && distSqToPlayer < SPAWN_DIST * SPAWN_DIST) {`
  },
  {
    name: 'Fix inverted melee knockYaw on deer so herds flee away from player',
    find: `      if (meleeActive && distToPlayer < 2.6 && Math.abs(player.y - d.y) < 2.2) {
        const dx = d.x - player.x, dz = d.z - player.z;
        if ((dx * fx + dz * fz) / Math.max(0.1, distToPlayer) > 0.2) {
          player._wildlifeHit = true;
          damageWildlife(d, wDef.damage, player.yaw);
        }
      }`,
    replace: `      if (meleeActive && distToPlayer < 2.6 && Math.abs(player.y - d.y) < 2.2) {
        const dx = d.x - player.x, dz = d.z - player.z;
        if ((dx * fx + dz * fz) / Math.max(0.1, distToPlayer) > 0.2) {
          player._wildlifeHit = true;
          damageWildlife(d, wDef.damage, player.yaw + Math.PI);
        }
      }`
  },
  {
    name: 'Prevent dead bears from respawning upright mesh over carcass',
    find: `  for (let i = 0; i < bears.length; i++) {
    const b = bears[i];
    const { tgt, dist: distToPlayer, distSq: distSqToPlayer } = nearestTo(b.x, b.z, targets);

    if (!b.spawned && distSqToPlayer < SPAWN_DIST * SPAWN_DIST) {`,
    replace: `  for (let i = 0; i < bears.length; i++) {
    const b = bears[i];
    const { tgt, dist: distToPlayer, distSq: distSqToPlayer } = nearestTo(b.x, b.z, targets);

    if (!b.spawned && b.state !== 'dead' && distSqToPlayer < SPAWN_DIST * SPAWN_DIST) {`
  },
  {
    name: 'Fix inverted melee knockYaw on bears',
    find: `      if (meleeActive && distToPlayer < 2.8 && Math.abs(player.y - b.y) < 2.4) {
        const dx = b.x - player.x, dz = b.z - player.z;
        if ((dx * fx + dz * fz) / Math.max(0.1, distToPlayer) > 0.2) {
          player._wildlifeHit = true;
          damageWildlife(b, wDef.damage, player.yaw);
        }
      }`,
    replace: `      if (meleeActive && distToPlayer < 2.8 && Math.abs(player.y - b.y) < 2.4) {
        const dx = b.x - player.x, dz = b.z - player.z;
        if ((dx * fx + dz * fz) / Math.max(0.1, distToPlayer) > 0.2) {
          player._wildlifeHit = true;
          damageWildlife(b, wDef.damage, player.yaw + Math.PI);
        }
      }`
  },
  {
    name: 'Remove Rapier capsule when a bear kills a deer in hunt_deer',
    find: `        } else {
          target.state = 'dead';
          target.deadTimer = 45 + Math.random() * 25;
          target.extraRoll = Math.PI / 2;
          spawnParticles(target.x, target.y + 0.6, target.z, 0xb91c1c, 9, 4.5);`,
    replace: `        } else {
          target.state = 'dead';
          target.deadTimer = 45 + Math.random() * 25;
          target.extraRoll = Math.PI / 2;
          removeRapierEntity(target);
          spawnParticles(target.x, target.y + 0.6, target.z, 0xb91c1c, 9, 4.5);`
  }
]);

console.log('PATCH COMPLETE');