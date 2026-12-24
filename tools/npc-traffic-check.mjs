import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { Group, Vector3 } from '../vendor/three.module.js';

const motionSource = fs.readFileSync('js/npcMotion.js', 'utf8');
const { poseNpcGuard, jogHeading } = await import(`data:text/javascript,${encodeURIComponent(motionSource)}`);
const source = fs.readFileSync('js/npcs.js', 'utf8').replaceAll('\r\n', '\n');
const residents = vm.runInNewContext(source.slice(source.indexOf('export function makeRegionResidents()'),
  source.indexOf('export function makeSunnyvaleResidents()')).replace('export ', '') + ';makeRegionResidents()',
  { hash01: () => 0.5, villages: [], hamlets: [], LOS_AURA_DZ: 900 });
assert.equal(residents.filter(n => n.name.startsWith('EASTGATE LOCAL')).length, 20);
const runners = residents.filter(n => n.role === 'jogger');
assert.equal(runners.length, 24);
for (const runner of runners) {
  let turns = 0;
  for (let frame = 0; frame < 18000 && turns < 8; frame++) {
    const previous = runner.jogWaypoint;
    const yaw = jogHeading(runner);
    if (previous !== runner.jogWaypoint) turns++;
    runner.x += Math.sin(yaw) * 3.8 / 60;
    runner.z += Math.cos(yaw) * 3.8 / 60;
    assert(Number.isFinite(runner.x + runner.z));
  }
  assert.equal(turns, 8, runner.name + ' completes two loops');
}

function rig() {
  const u = { torso: new Group(), head: new Group(), legL: new Group(), legR: new Group(), kneeL: new Group(), kneeR: new Group() };
  for (const side of ['L', 'R']) {
    u['arm' + side] = new Group();
    u['elbow' + side] = new Group();
    u['hand' + side] = new Group();
    u['elbow' + side].position.y = -0.28;
    u['hand' + side].position.y = -0.26;
    u.torso.add(u['arm' + side]);
    u['arm' + side].add(u['elbow' + side]);
    u['elbow' + side].add(u['hand' + side]);
  }
  return u;
}
function forwardHands(u) {
  u.torso.updateMatrixWorld(true);
  for (const side of ['L', 'R']) {
    assert(u['hand' + side].getWorldPosition(new Vector3()).z < -0.04, 'hands stay in front of body: ' + side + ' ' + u['hand' + side].getWorldPosition(new Vector3()).toArray());
    assert(u['elbow' + side].rotation.x >= 0, 'elbows bend forward');
  }
}
const strikeStart = source.indexOf('    if (npc.punchTimer > 0) {\n      // 3-phase');
assert(strikeStart > 0);
const strikeEnd = source.indexOf('\n    if (npc.crackhead)', strikeStart);
const strike = new Function('u', 'npc', 'elapsed', 'poseNpcGuard', source.slice(strikeStart, strikeEnd));
for (const stanceSide of [-1, 1]) {
  for (let phase = 0; phase < 7; phase += 0.25) {
    const u = rig();
    poseNpcGuard(u, stanceSide, phase);
    forwardHands(u);
  }
  for (const punchType of ['jab', 'cross', 'hook', 'uppercut', 'kick']) {
    for (const punchSide of [0, 1]) for (const progress of [0, 0.21, 0.52, 0.8, 0.99]) {
      const u = rig();
      strike(u, { stanceSide, punchType, punchSide, punchDuration: 0.4, punchTimer: 0.4 * (1 - progress), id: 0 }, 0, poseNpcGuard);
      try { forwardHands(u); } catch (error) { console.error({punchType,punchSide,progress}); throw error; }
    }
  }
}

const traffic = fs.readFileSync('js/traffic.js', 'utf8');
const routes = vm.runInNewContext(traffic.slice(traffic.indexOf('const EXTRA_ROUTES ='),
  traffic.indexOf('function* extraRegionTraffic()')) + ';EXTRA_ROUTES');
assert.equal(routes.filter(r => r.name.startsWith('EASTGATE')).reduce((n, r) => n + r.n, 0), 32);
for (const route of routes) {
  for (let i = 0; i < route.pts.length; i++) {
    const a = route.pts[i], b = route.pts[(i + 1) % route.pts.length];
    assert(Math.hypot(a[0] - b[0], a[1] - b[1]) > 0, route.name + ' has valid segments');
    if (route.name.startsWith('EASTGATE')) {
      assert(a[0] === b[0] || a[1] === b[1]);
      if (a[0] === b[0]) assert([212, 296, 380, 464].includes(a[0]));
      else assert([-122, -206, -290, -374, -458, -542].includes(a[1]));
    }
  }
}
console.log('Passed: 32 Eastgate cars, 20 Eastgate residents, 24 jogging loops, both guards, all five attacks.');



