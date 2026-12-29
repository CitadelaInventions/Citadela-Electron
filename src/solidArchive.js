import { deflateSync, inflateSync } from 'fflate';

export const MAX_MESH_TRIANGLES = 400_000;
export const MAX_MESH_COORDINATES = MAX_MESH_TRIANGLES * 9;
export const solidWorkspaceStorage = 'citadela-solid-studio-v1';
const packed = new WeakMap();
const encodedFormat = 'deflated-f32le';
let database;
const isMesh = (coordinates) => Array.isArray(coordinates) || coordinates instanceof Float32Array;
export const validMeshCoordinates = (coordinates) => isMesh(coordinates) && coordinates.length >= 9 &&
  coordinates.length <= MAX_MESH_COORDINATES && coordinates.length % 9 === 0 &&
  coordinates.every((value) => Number.isFinite(value) && Math.abs(value) < .51);

function toBase64(bytes) {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
  const strings = [];
  for (let at = 0; at < bytes.length; at += 24_576) strings.push(btoa(String.fromCharCode(...bytes.subarray(at, at + 24_576))));
  return strings.join('');
}
function fromBase64(encoded) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(encoded);
  return Uint8Array.from(atob(encoded), (letter) => letter.charCodeAt(0));
}
export function archiveMesh(mesh) {
  if (!isMesh(mesh)) return mesh;
  if (packed.has(mesh)) return packed.get(mesh);
  let encoded;
  if (mesh.length <= 216000) encoded = Array.isArray(mesh) ? mesh : Array.from(mesh);
  else {
    const values = mesh instanceof Float32Array ? mesh : new Float32Array(mesh);
    const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
    encoded = { format: encodedFormat, count: values.length, data: toBase64(deflateSync(bytes, { level: 2 })) };
  }
  packed.set(mesh, encoded);
  return encoded;
}
export function restoreMesh(input) {
  if (input?.format !== encodedFormat) return validMeshCoordinates(input) ? input : null;
  const { count, data } = input;
  if (!Number.isInteger(count) || count < 9 || count > MAX_MESH_COORDINATES || count % 9 || typeof data !== 'string' ||
      data.length > Math.ceil(count * 5.5) || !/^[a-z0-9+/]+={0,2}$/i.test(data)) return null;
  try {
    const bytes = inflateSync(fromBase64(data), { out: new Uint8Array(count * 4) });
    if (bytes.length !== count * 4) return null;
    const coordinates = new Float32Array(bytes.buffer, bytes.byteOffset, count);
    if (!validMeshCoordinates(coordinates)) return null;
    packed.set(coordinates, input);
    return coordinates;
  } catch { return null; }
}
export function archiveSolidBodies(bodies) {
  return bodies.map((body) => {
    if (body.mesh) return { ...body, mesh: archiveMesh(body.mesh) };
    if (body.parts) return { ...body, parts: archiveSolidBodies(body.parts) };
    return body;
  });
}
const workingMarker = '{"storage":"indexeddb"}';
function openWorkspaceDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('Citadela models', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('workspace');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Large model storage is unavailable.'));
  });
  return database;
}
export async function readSolidWorkspace() {
  const meta = localStorage.getItem(solidWorkspaceStorage);
  if (meta !== workingMarker) return JSON.parse(meta);
  const db = await openWorkspaceDatabase();
  return new Promise((resolve, reject) => {
    const read = db.transaction('workspace').objectStore('workspace').get('current');
    read.onsuccess = () => resolve(read.result);
    read.onerror = () => reject(read.error);
  });
}
export async function writeSolidWorkspace(data) {
  const serialized = JSON.stringify(data);
  if (serialized.length < 1_500_000) {
    try { localStorage.setItem(solidWorkspaceStorage, serialized); return; } catch {}
  }
  localStorage.setItem(solidWorkspaceStorage, workingMarker);
  const db = await openWorkspaceDatabase();
  return new Promise((resolve, reject) => {
    if (localStorage.getItem(solidWorkspaceStorage) !== workingMarker) { resolve(); return; }
    const write = db.transaction('workspace', 'readwrite');
    write.objectStore('workspace').put(data, 'current');
    write.oncomplete = () => resolve();
    write.onabort = () => reject(write.error);
  });
}
