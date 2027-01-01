export const streets = [];

export function clearStreets() {
  streets.length = 0;
}

// Keep the surveyed turns, but drop the extra vertices used to drape the
// pavement over terrain. Both the map and the junction search use this line.
function simplify(points) {
  const result = [points[0]];
  function span(first, last) {
    const [x,z] = points[first], [u,v] = points[last];
    const dx = u-x, dz = v-z, lengthSq = dx*dx + dz*dz;
    let split = -1, maxError = .09;
    for (let i=first+1; i<last; i++) {
      const px = points[i][0]-x, pz = points[i][1]-z;
      const t = lengthSq ? Math.max(0, Math.min(1, (px*dx+pz*dz)/lengthSq)) : 0;
      const error = (px-t*dx)**2 + (pz-t*dz)**2;
      if (error > maxError) {
        split = i;
        maxError = error;
      }
    }
    if (split !== -1) {
      span(first, split);
      span(split, last);
    } else if (lengthSq) result.push(points[last]);
  }
  span(0, points.length-1);
  return result;
}

export function addStreet(name, points, width, row) {
  if (!name || points.length < 2) return;
  const line = simplify(points);
  const distances = [0];
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const [i,[x,z]] of line.entries()) {
    minX = Math.min(minX,x);
    minZ = Math.min(minZ,z);
    maxX = Math.max(maxX,x);
    maxZ = Math.max(maxZ,z);
    if (i) distances.push(distances[i-1] + Math.hypot(x-line[i-1][0],z-line[i-1][1]));
  }
  if (line.length < 2) return;
  streets.push({name, line, width, row, distances, length:distances.at(-1), minX, minZ, maxX, maxZ});
}

export function pointAlong(street, distance) {
  const {line, distances} = street;
  let i = 1;
  while (i < line.length-1 && distances[i] < distance) i++;
  const [x,z] = line[i-1], [u,v] = line[i];
  const t = (distance-distances[i-1])/(distances[i]-distances[i-1]);
  return [x+(u-x)*t, z+(v-z)*t];
}

// Draw at the current zoom so narrow roads and their lettering stay sharp
// even when the underlying satellite image is magnified.
export function drawStreets(ctx, W, H, scale, refX, refZ, labels) {
  const left = refX-W/(2*scale), top = refZ-H/(2*scale);
  const right = left+W/scale, bottom = top+H/scale;
  const visible = streets.filter(s => s.maxX >= left-20 && s.minX <= right+20 &&
    s.maxZ >= top-20 && s.minZ <= bottom+20);
  ctx.save();
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(230, 221, 193, .78)';
  for (const s of visible) {
    ctx.beginPath();
    for (const [x,z] of s.line) ctx.lineTo((x-left)*scale,(z-top)*scale);
    ctx.lineWidth = Math.max(1, s.width*scale);
    ctx.stroke();
  }
  if (labels) drawLabels(ctx, visible, W, H, scale, left, top);
  ctx.restore();
}

function drawLabels(ctx, visible, W, H, scale, left, top) {
  ctx.font = 'bold 12px "Archivo Narrow", sans-serif';
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#16212c';
  ctx.lineWidth = 3.5;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const occupied = [];
  const last = new Map();
  visible.sort((a,b) => b.width-a.width || b.length-a.length);
  for (const s of visible) {
    const width = ctx.measureText(s.name).width;
    const length = s.length*scale;
    if (length < Math.min(48, width*.65) && scale < 1.5) continue;
    // Search each stretch from its midpoint outwards. A bend, another
    // label or the viewport edge can rule out the first position.
    const count = Math.max(1,Math.ceil(length/300));
    const span = s.length/count;
    for (let i=0; i<count; i++) {
      for (const fraction of [.5,.35,.65,.2,.8,.08,.92]) {
        const center = (i+fraction)*span;
        const [x,z] = pointAlong(s,center);
        const px = (x-left)*scale, py = (z-top)*scale;
        if (px<0 || px>W || py<0 || py>H) continue;
        const reach = Math.min(center,s.length-center,width/(2*scale));
        const [a,b] = pointAlong(s,center-reach), [u,v] = pointAlong(s,center+reach);
        const angle = Math.atan2(u<a ? b-v : v-b, Math.abs(u-a));
        const rx = Math.abs(Math.cos(angle))*width/2 + 9;
        const ry = Math.abs(Math.sin(angle))*width/2 + 9;
        // The expanded map fades out at its rounded edges.
        const edgeX = (Math.abs(px-W/2)+rx)/(W/2);
        const edgeY = (Math.abs(py-H/2)+ry)/(H/2);
        if (edgeX**4 + edgeY**4 > .84**4) continue;
        if (px+rx > W-190 && py-ry < 46) continue;
        const prev = last.get(s.name);
        if (prev && Math.hypot(px-prev.px,py-prev.py)<Math.max(320,Math.min(W,H)*.6)) continue;
        if (occupied.some(p => Math.abs(p.px-px)<p.rx+rx && Math.abs(p.py-py)<p.ry+ry)) continue;
        occupied.push({px,py,rx,ry});
        last.set(s.name,{px,py});
        ctx.save();
        ctx.translate(px,py);
        ctx.rotate(angle);
        ctx.strokeText(s.name,0,0);
        ctx.fillText(s.name,0,0);
        ctx.restore();
        break;
      }
    }
  }
}
