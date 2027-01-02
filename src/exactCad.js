import { basicFaceExtrusion, drawCircle, exportSTEP, importSTEP, makePolygon, Plane, Vector,
  measureArea, measureDistanceBetween, measureShapeVolumeProperties, measureVolume, revolution } from 'replicad';
import { makeSketch, normalizeEngineering, resolveDimensions, surfaceBasis } from './engineeringModel.js';

const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const gap = (a, b) => Math.hypot(...a.map((value, i) => value - b[i]));
const centre = (shape) => {
  const box = shape.boundingBox;
  try { const [lo, hi] = box.bounds; return lo.map((n, i) => (n + hi[i]) / 2); }
  finally { box.delete(); }
};
const vector = (method) => {
  const value = method();
  try { return value.toTuple(); } finally { value.delete(); }
};
const move = (shape, delta) => shape.translate(...delta);

function combination(target, form, operation) {
  if (operation === 'join') return target.fuse(form);
  if (operation === 'cut') return target.cut(form);
  if (operation === 'intersect') return target.intersect(form);
  throw new Error('Choose a supported solid operation.');
}

function profileFace(profile) {
  if (profile.shape !== 'circle') return makePolygon(profile.points.map(({ x, y }) => [x, y, 0]));
  const sketch = drawCircle(profile.width / 2).translate(profile.x, profile.y).sketchOnPlane('XY');
  try { return sketch.face(); } finally { sketch.delete(); }
}

function onPlane(shape, plane, offset) {
  if (plane === 'XY') return move(shape, [0, 0, offset]);
  if (plane === 'XZ') return move(shape.rotate(90, [0, 0, 0], axes[0]), [0, offset, 0]);
  return move(shape.rotate(90, [0, 0, 0], axes[1]).rotate(90, [0, 0, 0], axes[0]), [offset, 0, 0]);
}

function matchFace(faces, selector) {
  const options = faces.filter((face) => face.geomType === 'PLANE').flatMap((face) => {
    const position = vector(() => face.center), normal = vector(() => face.normalAt());
    return gap(position, selector.center) < .02 && gap(normal, selector.normal) < .01 ? [face] : [];
  });
  if (options.length !== 1) throw new Error('The previous edit changed this face. Reselect it on the body.');
  return options[0];
}

function selector(value, face) {
  const data = JSON.parse(value);
  const position = data?.center;
  if (!Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite) ||
      (face ? !Array.isArray(data.normal) || data.normal.length !== 3 || !data.normal.every(Number.isFinite)
        : !Number.isFinite(data.length))) throw new Error('Pick a face or edge on the body.');
  return data;
}

function shapeInfo(part) {
  const options = { tolerance: .12, angularTolerance: .19 };
  const geometry = part.shape.mesh(options), boundaries = part.shape.meshEdges(options);
  const faces = part.shape.faces, edges = part.shape.edges;
  const properties = measureShapeVolumeProperties(part.shape);
  try {
    const planeById = new Map(faces.filter((face) => face.geomType === 'PLANE').map((face) => [face.hashCode, {
      center: vector(() => face.center), normal: vector(() => face.normalAt()),
    }]));
    const edgeById = new Map(edges.map((edge) => [edge.hashCode, { center: vector(() => edge.pointAt(.5)), length: edge.length,
      ...(edge.geomType === 'LINE' && { start: vector(() => edge.pointAt(0)), end: vector(() => edge.pointAt(1)) }) }]));
    return {
      id: part.id, name: part.name, material: part.material,
      vertices: Float32Array.from(geometry.vertices), triangles: Uint32Array.from(geometry.triangles),
      normals: Float32Array.from(geometry.normals), lines: Float32Array.from(boundaries.lines),
      faces: geometry.faceGroups.map(({ start, count, faceId }) => ({ start, count, pick: planeById.get(faceId) })),
      edges: boundaries.edgeGroups.map(({ start, count, edgeId }) => ({ start, count, pick: edgeById.get(edgeId) })),
      volume: properties.volume, center: properties.centerOfMass, bounds: bounds(part.shape), surface: measureArea(part.shape),
    };
  } finally { properties.delete(); for (const entity of [...faces, ...edges]) entity.delete(); }
}

function bounds(shape) {
  const box = shape.boundingBox;
  try { return box.bounds; } finally { box.delete(); }
}

function retreatFace(item, parts, input, number) {
  const pick = selector(input.selector, true), clearance = number(input.clearance), maximum = number(input.maximum);
  if (clearance < .02 || clearance > 10 || maximum < clearance || maximum > 250) throw new Error('Choose a clearance of 0.02–10 mm and travel up to 250 mm.');
  const faces = item.shape.faces;
  let best;
  try {
    const face = matchFace(faces, pick), [near, far] = bounds(face);
    const obstacles = [...parts.values()].filter((other) => {
      if (other === item || other.toolOnly) return false;
      const [min, max] = bounds(other.shape);
      return near.every((value, i) => value <= max[i] + clearance && far[i] >= min[i] - clearance) &&
        measureDistanceBetween(face, other.shape) < clearance - .00005;
    });
    if (!obstacles.length) throw new Error('This face already has the requested clearance from other solids.');
    const [min, max] = bounds(item.shape);
    const inwardLimit = pick.normal.reduce((sum, n, i) => sum + n * (pick.center[i] - (n >= 0 ? min[i] : max[i])), 0);
    const limit = Math.min(maximum, inwardLimit - .025);
    function test(distance) {
      const shift = pick.normal.map((n) => -n * distance), delta = new Vector(shift);
      let tool, moving, candidate;
      try {
        moving = move(face.clone(), shift);
        if (obstacles.some(({ shape }) => measureDistanceBetween(moving, shape) < clearance - .00005)) return null;
        tool = basicFaceExtrusion(face, delta);
        candidate = item.shape.cut(tool);
        if (measureVolume(candidate) <= 1e-7) return null;
        for (const { shape } of obstacles) {
          const collision = candidate.intersect(shape);
          try { if (measureVolume(collision) > .0001) return null; } finally { collision.delete(); }
        }
        const solved = candidate; candidate = null;
        return solved;
      } finally { delta.delete(); moving?.delete(); tool?.delete(); candidate?.delete(); }
    }
    let low = 0, high = Math.min(clearance, limit);
    while (high > 0) {
      best = test(high);
      if (best || high >= limit) break;
      low = high; high = Math.min(limit, high * 2);
    }
    if (!best) throw new Error('This face cannot reach the requested clearance within the allowed travel.');
    for (let i = 0; i < 13 && high - low > .001; i++) {
      const mid = (high + low) * .5, next = test(mid);
      if (next) { best.delete(); best = next; high = mid; }
      else low = mid;
    }
    const shape = best; best = null;
    return { shape, distance: high, clearance };
  } finally { best?.delete(); for (const face of faces) face.delete(); }
}

function surfaceTool(item, input, number) {
  const pick = selector(input.selector, true);
  const { x, y, z } = surfaceBasis(pick.normal);
  const width = number(input.width), height = number(input.height), depth = number(input.depth);
  const direction = input.operation === 'join' ? 1 : -1;
  if (width < .05 || height < .05 || depth < .02 || Math.max(width, height, depth) > 2000 ||
      !['join', 'cut'].includes(input.operation) || !['rectangle', 'circle'].includes(input.shape)) {
    throw new Error('Draw a closed profile and drag farther to give it depth.');
  }
  const origin = z.clone().set(...pick.center).addScaledVector(x, number(input.u)).addScaledVector(y, number(input.v));
  origin.addScaledVector(z, -.001 * direction);
  const faces = item.shape.faces;
  let face, tool, plane, sketch;
  try {
    matchFace(faces, pick);
    if (input.shape === 'circle') {
      plane = new Plane(origin.toArray(), x.toArray(), z.toArray());
      sketch = drawCircle(width / 2).sketchOnPlane(plane);
      face = sketch.face();
    } else {
      face = makePolygon([[-1,-1], [1,-1], [1,1], [-1,1]].map(([u, v]) =>
        origin.clone().addScaledVector(x, u * width / 2).addScaledVector(y, v * height / 2).toArray()));
    }
    const delta = new Vector(z.clone().multiplyScalar((depth + .001) * direction).toArray());
    try { tool = basicFaceExtrusion(face, delta); } finally { delta.delete(); }
    const candidate = combination(item.shape, tool, input.operation);
    const solids = candidate.solids;
    try {
      const difference = (measureVolume(candidate) - measureVolume(item.shape)) * direction;
      if (solids.length !== 1 || difference < 1e-6) {
        candidate.delete();
        throw new Error('Keep the profile on the chosen face and adjust its size or depth.');
      }
    } finally { for (const solid of solids) solid.delete(); }
    return candidate;
  } finally {
    for (const entity of [tool, face, sketch, plane, ...faces]) entity?.delete();
  }
}

export async function buildExactCad(input, action = 'build') {
  const doc = normalizeEngineering(input);
  const { number } = resolveDimensions(doc);
  const parts = new Map(), profiles = new Map(), errors = {}, edits = {};
  const lookup = (id) => {
    const part = parts.get(id);
    if (!part) throw new Error('Select an available earlier solid.');
    return part;
  };
  function update(part, candidate, allowEmpty = false) {
    if (!allowEmpty && measureVolume(candidate) <= 1e-7) { candidate.delete(); throw new Error('The operation would leave an empty solid.'); }
    part.shape.delete();
    part.shape = candidate;
  }
  try {
    for (const feature of doc.features) {
      if (feature.suppressed) continue;
      const { id, input, kind, name } = feature;
      try {
        if (kind === 'sketch') profiles.set(id, makeSketch(input, number));
        if (kind === 'step') {
          const data = doc.stepFiles[id];
          if (!data) throw new Error('This feature has no STEP source attached.');
          const imported = await importSTEP(new Blob([data]));
          const solids = imported.solids;
          imported.delete();
          if (!solids.length || solids.length > 72 || parts.size + solids.length > 100) {
            for (const part of solids) part.delete();
            throw new Error('STEP imports must contain 1–72 solid parts in the assembly.');
          }
          for (const [index, shape] of solids.entries()) {
            const key = solids.length === 1 ? id : id + ':' + (index + 1);
            parts.set(key, { id: key, name: solids.length === 1 ? name : name + ' · Part ' + (index + 1), material: input.material, shape });
          }
        }
        if (kind === 'extrude' || kind === 'revolve') {
          const profile = profiles.get(input.sketch);
          if (!profile) throw new Error('Select a closed earlier sketch.');
          const face = profileFace(profile);
          let draft;
          try {
            if (kind === 'extrude') {
              const amount = number(input.depth);
              if (Math.abs(amount) < .05 || Math.abs(amount) > 2000) throw new Error('Enter an extrusion depth between 0.05 and 2,000 mm.');
              const displacement = new Vector([0, 0, amount]);
              try { draft = basicFaceExtrusion(face, displacement); } finally { displacement.delete(); }
            } else {
              if (profile.points.some(({ x }) => x <= .01)) throw new Error('The revolve section must be to the right of U = 0.');
              draft = revolution(face, [0, 0, 0], axes[1]);
            }
          } finally { face.delete(); }
          const shape = onPlane(draft, profile.plane, profile.offset);
          if (input.operation === 'new') parts.set(id, { id, name, material: input.material, shape });
          else {
            try {
              const target = lookup(input.target);
              update(target, combination(target.shape, shape, input.operation));
            } finally { shape.delete(); }
          }
        }
        if (kind === 'pattern') {
          const tool = lookup(input.source), target = lookup(input.target);
          const count = Math.round(number(input.count)), spacing = number(input.spacing), axis = 'XYZ'.indexOf(input.axis);
          if (tool === target || count < 1 || count > 16 || Math.abs(spacing) < .05 || Math.abs(spacing * count) > 2500 || axis < 0) {
            throw new Error('Choose different bodies and a pattern of 1–16 instances with valid spacing.');
          }
          let result = target.shape.clone();
          try {
            for (let i = 0; i < count; i++) {
              const offset = axes[axis].map((n) => n * spacing * i);
              const instance = move(tool.shape.clone(), offset);
              let next;
              try { next = combination(result, instance, input.operation); } finally { instance.delete(); }
              result.delete(); result = next;
            }
            if (measureVolume(result) <= 1e-7) throw new Error('The pattern would leave an empty solid.');
            update(target, result, true); tool.toolOnly = true; result = null;
          } finally { result?.delete(); }
        }
        if (kind === 'mate') {
          const item = lookup(input.body), reference = lookup(input.reference);
          if (item === reference || !['fixed','hinge'].includes(input.type)) throw new Error('Choose two different solids and a supported mate.');
          const pivot = centre(item.shape), origin = centre(reference.shape);
          const shift = [input.x, input.y, input.z].map((s, i) => origin[i] + number(s) - pivot[i]);
          const rotation = input.type === 'fixed' ? 0 : number(input.angle);
          const turned = item.shape.clone().rotate(rotation, pivot, axes[2]);
          update(item, move(turned, shift));
        }
        if (kind === 'fillet' || kind === 'chamfer') {
          const item = lookup(input.target), amount = number(input.amount);
          if (amount < .02 || amount > 200) throw new Error('Use an edge treatment of 0.02–200 mm.');
          const pick = input.selector ? selector(input.selector, false) : null;
          let shape;
          if (!pick) shape = item.shape[kind](amount);
          else {
            const edges = item.shape.edges;
            try {
              const hits = edges.filter((edge) => Math.abs(edge.length - pick.length) < .03 &&
                gap(vector(() => edge.pointAt(.5)), pick.center) < .02);
              if (hits.length !== 1) throw new Error('The selected edge changed. Reselect it on the current solid.');
              const edgeId = hits[0].hashCode;
              shape = item.shape[kind]((edge) => edge.hashCode === edgeId ? amount : null);
            } finally { for (const edge of edges) edge.delete(); }
          }
          update(item, shape);
        }
        if (kind === 'face') {
          const item = lookup(input.target), pick = selector(input.selector, true), amount = number(input.amount);
          if (Math.abs(amount) < .02 || Math.abs(amount) > 1000) throw new Error('Enter a push or pull distance of 0.02–1,000 mm.');
          const faces = item.shape.faces;
          try {
            const face = matchFace(faces, pick);
            const delta = new Vector(pick.normal.map((n) => n * amount));
            let tool;
            try { tool = basicFaceExtrusion(face, delta); } finally { delta.delete(); }
            try { update(item, combination(item.shape, tool, amount > 0 ? 'join' : 'cut')); } finally { tool.delete(); }
          } finally { for (const face of faces) face.delete(); }
        }
        if (kind === 'surface') {
          const item = lookup(input.target);
          update(item, surfaceTool(item, input, number));
        }
        if (kind === 'pose') {
          const item = lookup(input.target), axis = JSON.parse(input.axis);
          if (!Array.isArray(axis) || axis.length !== 3 || !axis.every(Number.isFinite) || Math.hypot(...axis) < .001) {
            throw new Error('Pick a rotation axis on the solid.');
          }
          const shift = [input.x, input.y, input.z].map(number);
          const angle = number(input.angle);
          const pivot = centre(item.shape);
          update(item, move(item.shape.clone().rotate(angle, pivot, axis), shift));
        }
        if (kind === 'mirror') {
          const item = lookup(input.target), axis = 'XYZ'.indexOf(input.axis), offset = number(input.offset);
          if (axis < 0 || Math.abs(offset) > 2500) throw new Error('Choose a mirror plane within 2,500 mm of the origin.');
          const shape = item.shape.clone().mirror(['YZ', 'XZ', 'XY'][axis], axes[axis].map((n) => n * offset));
          parts.set(id, { id, name, material: item.material, shape });
        }
        if (kind === 'forceback') {
          const item = lookup(input.target), { shape, distance, clearance } = retreatFace(item, parts, input, number);
          update(item, shape);
          edits[id] = { distance, clearance };
        }
      } catch (error) {
        errors[id] = typeof error?.message === 'string' ? error.message : 'OpenCascade could not complete this operation. Reduce the amount or review adjoining geometry.';
      }
    }
    const visible = [...parts.values()].filter((part) => !part.toolOnly);
    if (action === 'export') {
      if (Object.keys(errors).length || !visible.length) throw new Error('Resolve feature errors and build at least one solid before exporting STEP.');
      const blob = exportSTEP(visible.map(({ name, shape }) => ({ name, shape })), { unit: 'MM', modelUnit: 'MM' });
      return { file: await blob.text() };
    }
    if (action === 'interference') {
      const collisions = [];
      if (visible.length > 24) throw new Error('Check interference for up to 24 active solids.');
      for (let i = 0; i < visible.length; i++) for (let j = i + 1; j < visible.length; j++) {
        const a = visible[i], b = visible[j], boxA = a.shape.boundingBox, boxB = b.shape.boundingBox;
        let overlaps;
        try {
          const [aMin, aMax] = boxA.bounds, [bMin, bMax] = boxB.bounds;
          overlaps = aMin.every((n, axis) => Math.min(aMax[axis], bMax[axis]) > Math.max(n, bMin[axis]) + .0005);
        } finally { boxA.delete(); boxB.delete(); }
        if (!overlaps) continue;
        const intersection = a.shape.intersect(b.shape);
        try {
          const volume = measureVolume(intersection);
          if (volume > .001) collisions.push({ a: a.name, b: b.name, volume });
        } finally { intersection.delete(); }
      }
      return { collisions, bodies: visible.length, errors };
    }
    const result = visible.map(shapeInfo);
    if (result.reduce((count, part) => count + part.triangles.length, 0) > 1_800_000) {
      throw new Error('This assembly exceeds the viewport tessellation limit. Suppress some imported solids or use a smaller subassembly.');
    }
    return { parts: result, errors, edits };
  } finally {
    for (const part of parts.values()) part.shape.delete();
  }
}
