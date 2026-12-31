// Shared by the furniture and the loose objects that sit on it.
export function houseLayout(w, d) {
  const partitionZ = Math.max(-d * .055, 3.85 - d / 2);
  const loungeZ = d / 2 - Math.min(2.65, d * .22);
  return {
    partitionZ, loungeZ,
    tableX: -w * .265,
    diningX: w / 2 - 1.12,
    diningZ: d / 2 - 1.65
  };
}
