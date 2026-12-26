// Local coordinates shared by the shelf meshes, solids, pickups and staff.
export function storeLayout(width, depth) {
  const back = -depth / 2 + 4, front = depth / 2 - 6.2;
  const halfRun = Math.max(.9, (front - back) / 2);
  const center = (back + front) / 2;
  const lanes = Math.max(1, Math.min(4, Math.floor((width / 2 - 3) / 4)));
  const checkout = Array.from({ length: lanes }, (_, i) =>
    3 + (width / 2 - 4) * (i + .5) / lanes);
  return {
    aisles: [-.345, -.115, .115, .345].map(k => width * k),
    halfRun, center, checkout, tillZ: depth / 2 - 3.45,
    productZ: index => center + (index / 5 * 2 - 1) * (halfRun - .45)
  };
}

export function fridgeLayout(width, depth) {
  const z = -depth / 2 + 1.2;
  return { width: Math.min(20, width * .45), z, front: z + .63 };
}
