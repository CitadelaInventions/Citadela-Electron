export function vertexGroups(positions) {
  const found = new Map();
  for (let i = 0; i < positions.count; i += 1) {
    const key = [positions.getX(i), positions.getY(i), positions.getZ(i)].map((value) => Math.round(value * 100000)).join('/');
    if (!found.has(key)) found.set(key, []);
    found.get(key).push(i);
  }
  return [...found.values()];
}

export function writeVertex(positions, indices, [x, y, z]) {
  for (const index of indices) positions.setXYZ(index, x, y, z);
  positions.needsUpdate = true;
}

export function applyVertexEdits(geometry, edits, capture) {
  if (!edits?.length && !capture) return;
  const position = geometry.getAttribute('position'), groups = vertexGroups(position);
  for (const [index, ...point] of edits ?? []) {
    if (groups[index]) writeVertex(position, groups[index], point);
  }
  if (edits?.length) {
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
  }
  if (capture) geometry.userData.vertexGroups = groups;
}
