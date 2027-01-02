import { Box3, BufferAttribute, BufferGeometry, CylinderGeometry, DoubleSide, Matrix4, Quaternion, Ray, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ConvexHull } from 'three/addons/math/ConvexHull.js';
import { MeshBVH, SAH } from 'three-mesh-bvh';

const one = new Vector3(1, 1, 1), rayDirection = new Vector3(.637, .521, .569).normalize();
const distanceTolerance = .035;
const point = new Vector3(), facePoint = new Vector3();

export function assemblyTriangles(object) {
  const sections = [];
  object.updateMatrixWorld(true);
  object.traverseVisible((node) => {
    if (!node.isMesh || node.userData.assemblyDecoration || node.userData.modelLabel ||
        node.material?.map && node.material.transparent && node.geometry.type === 'PlaneGeometry' ||
        !node.geometry.attributes.position) return;
    const position = node.geometry.attributes.position;
    const section = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(position.count * 3), 3));
    const target = section.attributes.position;
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld);
      target.setXYZ(i, point.x, point.y, point.z);
    }
    const index = node.geometry.index;
    section.setIndex(new BufferAttribute(index ? Uint32Array.from(index.array) : Uint32Array.from({ length: position.count }, (_, i) => i), 1));
    sections.push(section);
  });
  if (!sections.length) return null;
  const geometry = mergeGeometries(sections);
  sections.forEach((section) => section.dispose());
  return geometry;
}

export function collisionMesh(asset) {
  if (Object.hasOwn(asset, 'collision')) return asset.collision;
  const geometry = asset.object && assemblyTriangles(asset.object);
  if (!geometry) return (asset.collision = null);
  geometry.computeBoundingBox();
  const bvh = new MeshBVH(geometry, { strategy: SAH, indirect: true });
  geometry.boundsTree = bvh;
  return (asset.collision = { geometry, bvh, bounds: geometry.boundingBox });
}

export function isConvexAssemblyMesh(mesh) {
  if (mesh.convex !== undefined) return mesh.convex;
  const { geometry } = mesh, positions = geometry.attributes.position, indices = geometry.index.array;
  if (positions.count < 4 || positions.count > 30_000) return (mesh.convex = false);
  const points = Array.from({ length: positions.count }, (_, i) => new Vector3().fromBufferAttribute(positions, i));
  const center = mesh.bounds.getCenter(new Vector3());
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  const tetrahedron = (one, two, three) =>
    a.copy(one).sub(center).dot(b.copy(two).sub(center).cross(c.copy(three).sub(center)));
  let actual = 0, convex = 0;
  for (let i = 0; i < indices.length; i += 3) actual += tetrahedron(points[indices[i]], points[indices[i + 1]], points[indices[i + 2]]);
  if (Math.abs(actual) < 1e-5) return (mesh.convex = false);
  try {
    const hull = new ConvexHull().setFromPoints(points);
    for (const { edge } of hull.faces) convex += tetrahedron(edge.head().point, edge.next.head().point, edge.next.next.head().point);
    return (mesh.convex = Math.abs(Math.abs(actual) - Math.abs(convex)) <= Math.abs(convex) * .0001);
  } catch { return (mesh.convex = false); }
}

const ray = new Ray(new Vector3(), rayDirection);
function containsVertex(outer, inner, matrix) {
  const coords = inner.geometry.attributes.position;
  for (const fraction of [0, .28, .58, .86]) {
    ray.origin.fromBufferAttribute(coords, Math.floor((coords.count - 1) * fraction)).applyMatrix4(matrix);
    if (!outer.bounds.containsPoint(ray.origin)) continue;
    const hit = outer.bvh.raycastFirst(ray, DoubleSide);
    if (hit && hit.distance > distanceTolerance && hit.face.normal.dot(rayDirection) > .0001) return true;
  }
  return false;
}

export function meshesInterfere(a, aWorld, b, bWorld) {
  const transform = aWorld.clone().invert().multiply(bWorld);
  return a.bvh.intersectsGeometry(b.geometry, transform) ||
    containsVertex(a, b, transform) || containsVertex(b, a, transform.clone().invert());
}

export function axialSweepEnvelope(mesh) {
  const coordinates = mesh.geometry.attributes.position;
  let radius = 0;
  for (let i = 0; i < coordinates.count; i++) radius = Math.max(radius, Math.hypot(coordinates.getX(i), coordinates.getY(i)));
  const { min, max } = mesh.bounds;
  const geometry = new CylinderGeometry(radius / Math.cos(Math.PI / 48) + .05, radius / Math.cos(Math.PI / 48) + .05,
    max.z - min.z + .1, 48).rotateX(Math.PI / 2).translate(0, 0, (max.z + min.z) / 2);
  geometry.computeBoundingBox();
  const bvh = new MeshBVH(geometry);
  geometry.boundsTree = bvh;
  return { geometry, bvh, bounds: geometry.boundingBox };
}

export const collisionPair = (a, b) => [a, b].sort().join('\u0000');
const worldAt = (pose) => new Matrix4().compose(pose.position, pose.rotation, one);
const boundsAt = (mesh, world) => mesh.bounds.clone().applyMatrix4(world);

function crossesFloor(mesh, world, bounds) {
  if (bounds.min.y > -distanceTolerance) return false;
  const coords = mesh.geometry.attributes.position;
  for (let index = 0; index < coords.count; index++) {
    if (facePoint.fromBufferAttribute(coords, index).applyMatrix4(world).y < -distanceTolerance) return true;
  }
  return false;
}

function contactAt(mesh, world, candidate, candidateWorld) {
  if (!candidate.mesh) {
    const coordinates = mesh.geometry.attributes.position, lowest = new Vector3(0, Infinity, 0);
    for (let i = 0; i < coordinates.count; i++) {
      facePoint.fromBufferAttribute(coordinates, i).applyMatrix4(world);
      if (facePoint.y < lowest.y) lowest.copy(facePoint);
    }
    lowest.y = 0;
    return { point: lowest.toArray(), normal: [0, 1, 0] };
  }
  const a = {}, b = {};
  const transform = world.clone().invert().multiply(candidateWorld);
  if (!mesh.bvh.closestPointToGeometry(candidate.mesh.geometry, transform, a, b)) return {};
  const first = a.point.applyMatrix4(world), second = b.point.applyMatrix4(candidateWorld);
  let normal = first.clone().sub(second);
  if (normal.lengthSq() < 1e-10) {
    const { geometry } = candidate.mesh, index = b.faceIndex * 3;
    const vertices = [0, 1, 2].map((i) => new Vector3().fromBufferAttribute(geometry.attributes.position, geometry.index.getX(index + i)));
    normal = vertices[1].sub(vertices[0]).cross(vertices[2].sub(vertices[0])).transformDirection(candidateWorld);
  }
  return { point: first.lerp(second, .5).toArray(), normal: normal.normalize().toArray() };
}

export function sweptAssemblyInterference(drivers, obstacles, floor, ignored, details = true) {
  let stop = 1, hit;
  const position = new Vector3(), rotation = new Quaternion(), world = new Matrix4();
  const peerPosition = new Vector3(), peerRotation = new Quaternion(), peerWorld = new Matrix4();
  for (const { id, mesh, from, to } of drivers) {
    const angle = from.rotation.angleTo(to.rotation), length = from.position.distanceTo(to.position);
    if (angle < 1e-7 && length < 1e-6) continue;
    const size = mesh.bounds.getSize(new Vector3());
    const radius = Math.max(mesh.bounds.min.length(), mesh.bounds.max.length());
    const travel = length + radius * angle;
    const steps = Math.min(42, Math.max(1, Math.ceil(travel / Math.max(.22, Math.min(...size.toArray()) * .16))));
    const broad = new Box3().setFromPoints([from.position, to.position]).expandByScalar(radius);
    const candidates = obstacles.filter((obstacle) => obstacle.id !== id && !ignored.has(collisionPair(id, obstacle.id)) &&
      broad.intersectsBox(obstacle.bounds));
    const floorPossible = floor && broad.min.y <= 0;
    if (!candidates.length && !floorPossible) continue;
    const test = (fraction) => {
      position.lerpVectors(from.position, to.position, fraction);
      rotation.slerpQuaternions(from.rotation, to.rotation, fraction);
      world.compose(position, rotation, one);
      const bounds = boundsAt(mesh, world);
      if (floorPossible && crossesFloor(mesh, world, bounds)) return { id: 'floor', name: 'Ground plane' };
      return candidates.find((candidate) => {
        let frame = candidate.world, otherBounds = candidate.bounds;
        if (candidate.motion) {
          peerPosition.lerpVectors(candidate.motion.from.position, candidate.motion.to.position, fraction);
          peerRotation.slerpQuaternions(candidate.motion.from.rotation, candidate.motion.to.rotation, fraction);
          frame = peerWorld.compose(peerPosition, peerRotation, one);
          otherBounds = boundsAt(candidate.mesh, frame);
        }
        return bounds.intersectsBox(otherBounds) && meshesInterfere(mesh, world, candidate.mesh, frame);
      });
    };
    const stepsToTest = Math.ceil(steps * stop);
    for (let index = 1; index <= stepsToTest; index++) {
      const upper = Math.min(stop, index / steps), contact = test(upper);
      if (!contact) continue;
      let lower = (index - 1) / steps, high = upper;
      for (let i = 0; i < 7; i++) {
        const mid = (lower + high) / 2;
        if (test(mid)) high = mid;
        else lower = mid;
      }
      stop = lower;
      position.lerpVectors(from.position, to.position, lower);
      rotation.slerpQuaternions(from.rotation, to.rotation, lower);
      world.compose(position, rotation, one);
      let frame = contact.world;
      if (contact.motion) {
        peerPosition.lerpVectors(contact.motion.from.position, contact.motion.to.position, lower);
        peerRotation.slerpQuaternions(contact.motion.from.rotation, contact.motion.to.rotation, lower);
        frame = peerWorld.compose(peerPosition, peerRotation, one);
      }
      hit = { part: id, obstacle: contact.id, name: contact.name, ...(details ? contactAt(mesh, world, contact, frame) : {}) };
      break;
    }
  }
  return { fraction: stop, hit };
}

export function collisionObstacle(id, name, mesh, pose) {
  const world = worldAt(pose);
  return { id, name, mesh, world, bounds: boundsAt(mesh, world) };
}

export function movingCollisionObstacle(motion, name) {
  const { id, mesh, from, to } = motion;
  const radius = Math.max(mesh.bounds.min.length(), mesh.bounds.max.length());
  return { id, name, mesh, motion, bounds: new Box3().setFromPoints([from.position, to.position]).expandByScalar(radius) };
}
