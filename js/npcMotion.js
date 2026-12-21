// Character rigs face local -Z: positive X rotation brings hands forward.
export function poseNpcGuard(u, stanceSide, phase) {
  const side = stanceSide || 1;
  const lead = side > 0 ? u.armL : u.armR;
  const rear = side > 0 ? u.armR : u.armL;
  const leadElbow = side > 0 ? u.elbowL : u.elbowR;
  const rearElbow = side > 0 ? u.elbowR : u.elbowL;
  const bounce = Math.sin(phase);
  lead.rotation.set(0.8 + bounce * 0.04, 0.12 * side, 0.14 * side, 'YXZ');
  rear.rotation.set(0.65 - bounce * 0.04, -0.12 * side, -0.14 * side, 'YXZ');
  if (leadElbow) leadElbow.rotation.set(1.65, 0, 0);
  if (rearElbow) rearElbow.rotation.set(1.9, 0, 0);
}

export function jogHeading(npc) {
  const route = npc.jogRoute;
  let goal = route[npc.jogWaypoint];
  if (Math.hypot(goal[0] - npc.x, goal[1] - npc.z) < 1.2) {
    npc.jogWaypoint = (npc.jogWaypoint + 1) % route.length;
    goal = route[npc.jogWaypoint];
  }
  return Math.atan2(goal[0] - npc.x, goal[1] - npc.z);
}
