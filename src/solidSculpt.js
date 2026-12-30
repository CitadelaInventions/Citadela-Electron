import * as THREE from 'three';
import { MAX_MESH_COORDINATES } from './solidArchive.js';

export const brushes = {
  raise: 'Raise', dent: 'Indent', smooth: 'Smooth', flatten: 'Flatten', pinch: 'Pinch', spread: 'Spread',
  clay: 'Build up', crease: 'Crease', scrape: 'Scrape',
  add: 'Add volume', carve: 'Carve volume',
  twist: 'Twist', bend: 'Bend', taper: 'Taper', bulge: 'Bulge', shear: 'Shear', stretch: 'Stretch',
  waist: 'Waist', ripple: 'Ripple',
};
export const brushGroups = {
  Surface: ['raise', 'dent', 'smooth', 'flatten', 'pinch', 'spread', 'clay', 'crease', 'scrape'],
  Volume: ['add', 'carve'],
  Morph: ['twist', 'bend', 'taper', 'bulge', 'shear', 'stretch', 'waist', 'ripple'],
};
export const globalBrush = (id) => brushGroups.Morph.includes(id);
export const volumeBrush = (id) => brushGroups.Volume.includes(id);

function subdivide(points) {
  const result = new Float32Array(points.length * 4);
  let write = 0;
  for (let at = 0; at < points.length; at += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = points.subarray(at, at + 9);
    const a = [ax, ay, az], b = [bx, by, bz], c = [cx, cy, cz];
    const ab = [(ax + bx) / 2, (ay + by) / 2, (az + bz) / 2];
    const bc = [(bx + cx) / 2, (by + cy) / 2, (bz + cz) / 2];
    const ca = [(cx + ax) / 2, (cy + ay) / 2, (cz + az) / 2];
    for (const point of [a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca]) {
      result.set(point, write); write += 3;
    }
  }
  return result;
}

export function sculptMesh(geometry, tool) {
  const { position } = geometry.attributes, index = geometry.index;
  const count = index?.count ?? position.count;
  if (count * 3 > MAX_MESH_COORDINATES) throw new Error('Sculpting supports meshes up to 400,000 triangles.');
  let out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const at = index ? index.getX(i) : i;
    out.set([position.getX(at), position.getY(at), position.getZ(at)], i * 3);
  }
  if (!globalBrush(tool) && !volumeBrush(tool)) while (out.length < 24_000) out = subdivide(out);
  return out;
}

export function sculptPositions(input, tool, { center = [0, 0, 0], normal = [0, 1, 0], radius = .32,
  strength = .4, scale = [1, 1, 1], axis = 1 } = {}, out = new Float32Array(input.length)) {
  const [cx, cy, cz] = center, [nx, ny, nz] = normal, [sx, sy, sz] = scale;
  const worldRadius = Math.max(.001, radius * Math.max(sx, sy, sz));
  const radiusSquared = worldRadius * worldRadius;
  const whole = globalBrush(tool);
  const across = (axis + 2) % 3, depth = (axis + 1) % 3;
  for (let i = 0; i < input.length; i += 3) {
    const x = input[i], y = input[i + 1], z = input[i + 2];
    let a = x, b = y, c = z;
    if (whole) {
      const u = input[i + across], v = input[i + axis], w = input[i + depth];
      let nextU = u, nextV = v, nextW = w;
      if (tool === 'twist') {
        const theta = v * strength * Math.PI, sin = Math.sin(theta), cos = Math.cos(theta);
        nextU = u * cos - w * sin; nextW = u * sin + w * cos;
      } else if (tool === 'bend') {
        const curvature = strength * 2.8;
        if (Math.abs(curvature) > .00001) {
          const theta = v * curvature, offset = 1 / curvature - u;
          nextU = 1 / curvature - Math.cos(theta) * offset; nextV = Math.sin(theta) * offset;
        }
      } else if (tool === 'shear') nextU = u + v * strength * 1.3;
      else if (tool === 'stretch') {
        const ratio = 2 ** (strength * 1.7);
        nextV = v * ratio;
        nextU = u / Math.sqrt(ratio); nextW = w / Math.sqrt(ratio);
      } else {
        const middle = Math.max(0, 1 - 4 * v * v);
        let width;
        if (tool === 'taper') width = 1 + v * strength * 1.65;
        else if (tool === 'ripple') width = 1 + Math.sin(v * Math.PI * 6) * strength * .24;
        else width = 1 + middle * strength * (tool === 'waist' ? -.74 : .64);
        nextU = u * width; nextW = w * width;
      }
      out[i + across] = nextU; out[i + axis] = nextV; out[i + depth] = nextW;
      continue;
    } else {
      const dx = (x - cx) * sx, dy = (y - cy) * sy, dz = (z - cz) * sz;
      const distanceSquared = (dx * dx + dy * dy + dz * dz) / radiusSquared;
      if (distanceSquared < 1) {
        const weight = (1 - distanceSquared) ** 2 * strength;
        const height = dx * nx + dy * ny + dz * nz;
        let push = 0, slide = 0;
        if (tool === 'raise' || tool === 'dent') push = (tool === 'raise' ? 1 : -1) * weight * worldRadius * .55;
        if (tool === 'clay') push = Math.max(0, worldRadius * .31 - height) * weight;
        if (tool === 'scrape') push = -Math.max(0, height + worldRadius * .08) * weight;
        if (tool === 'crease') { push = -weight * worldRadius * .75 * (1 - Math.sqrt(distanceSquared)); slide = -weight * .39; }
        if (tool === 'flatten' || tool === 'smooth') push = -height * weight * (tool === 'smooth' ? .48 : .95);
        if (tool === 'pinch' || tool === 'spread') slide = (tool === 'pinch' ? -1 : 1) * weight * .72;
        a += (nx * push + (dx - nx * height) * slide) / sx;
        b += (ny * push + (dy - ny * height) * slide) / sy;
        c += (nz * push + (dz - nz * height) * slide) / sz;
      }
    }
    out[i] = a; out[i + 1] = b; out[i + 2] = c;
  }
  return out;
}

export function volumeStamp(point, tool, { scale, radius, strength }) {
  const size = radius * Math.max(...scale);
  const depth = (.72 - Math.abs(strength) * .59) * size * (tool === 'add' ? -1 : 1);
  return { radius: size, center: point.center.map((value, axis) => value * scale[axis] + point.normal[axis] * depth) };
}

export function bakeSculpt(coordinates, part, body) {
  const attribute = new THREE.BufferAttribute(coordinates, 3), bounds = new THREE.Box3().setFromBufferAttribute(attribute);
  const center = bounds.getCenter(new THREE.Vector3()), span = bounds.getSize(new THREE.Vector3());
  const lengths = span.toArray().map((length, axis) => Math.max(.1, length * body.size[axis]));
  if (lengths.some((length) => !Number.isFinite(length) || length > 500)) throw new Error('The sculpted body must fit within 500 mm per axis.');
  const centerValues = center.toArray();
  const packed = coordinates.map((value, index) => {
    const axis = index % 3;
    return (value - centerValues[axis]) * body.size[axis] / lengths[axis];
  });
  return { id: body.id, shape: 'Imported mesh', name: body.name || body.shape + ' · sculpted', mesh: packed,
    position: part.localToWorld(center).toArray(), size: lengths, angles: [...body.angles], color: body.color, texture: body.texture };
}
