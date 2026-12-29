import * as THREE from 'three';
import { MAX_MESH_COORDINATES } from './solidArchive.js';

export const brushes = {
  raise: 'Raise', dent: 'Indent', smooth: 'Smooth', flatten: 'Flatten', pinch: 'Pinch', spread: 'Spread',
  twist: 'Twist', bend: 'Bend', taper: 'Taper', bulge: 'Bulge',
};
export const globalBrush = (id) => ['twist', 'bend', 'taper', 'bulge'].includes(id);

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
  if (!globalBrush(tool)) while (out.length < 24_000) out = subdivide(out);
  return out;
}

export function sculptPositions(input, tool, { center = [0, 0, 0], normal = [0, 1, 0], radius = .32, strength = .4, scale = [1, 1, 1] } = {}) {
  const out = new Float32Array(input.length);
  const [cx, cy, cz] = center, [nx, ny, nz] = normal, [sx, sy, sz] = scale;
  const worldRadius = Math.max(.001, radius * Math.max(sx, sy, sz));
  const whole = globalBrush(tool);
  for (let i = 0; i < input.length; i += 3) {
    const x = input[i], y = input[i + 1], z = input[i + 2];
    let a = x, b = y, c = z;
    if (whole) {
      if (tool === 'twist') {
        const theta = y * strength * Math.PI, sin = Math.sin(theta), cos = Math.cos(theta);
        a = x * cos - z * sin; c = x * sin + z * cos;
      } else if (tool === 'bend') {
        const curvature = strength * 2.8;
        if (Math.abs(curvature) > .00001) {
          const theta = y * curvature, offset = 1 / curvature - x;
          a = 1 / curvature - Math.cos(theta) * offset; b = Math.sin(theta) * offset;
        }
      } else {
        const width = tool === 'taper' ? 1 + y * strength * 1.65 :
          1 + Math.max(0, 1 - 4 * y * y) * strength * .64;
        a *= width; c *= width;
      }
    } else {
      const dx = (x - cx) * sx, dy = (y - cy) * sy, dz = (z - cz) * sz;
      const distance = Math.hypot(dx, dy, dz) / worldRadius;
      if (distance < 1) {
        const weight = (1 - distance ** 2) ** 2 * strength;
        const height = dx * nx + dy * ny + dz * nz;
        let push = 0, slide = 0;
        if (tool === 'raise' || tool === 'dent') push = (tool === 'raise' ? 1 : -1) * weight * worldRadius * .55;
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
