import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { getPcbFootprints, movePcbComponent } from './pcbLayout.js';
import { normalizePcbRouting } from './pcbRouting.js';
import { physicalComponentModel } from './physicalComponents.js';
import { UNO_BOARD } from './arduinoUno.js';

const COPPER = 0xc98b54;
const EPS = 1e-5;

function disposeTree(root) {
  root.traverse((node) => {
    node.geometry?.dispose?.();
    const materials = Array.isArray(node.material) ? node.material : node.material ? [node.material] : [];
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value?.isTexture) value.dispose();
      }
      material.dispose?.();
    }
  });
}

function boardShape(board, bores = []) {
  const shape = new THREE.Shape();
  const points = board.points;
  shape.moveTo(points[0].x, points[0].y);
  for (const point of points.slice(1)) shape.lineTo(point.x, point.y);
  shape.closePath();
  for (const bore of bores) {
    const hole = new THREE.Path();
    hole.absarc(bore.x, bore.y, bore.radius, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }
  return shape;
}

function copperSegment(start, end, width, color, z) {
  const length = Math.hypot(end.x - start.x, end.y - start.y);
  if (length < EPS) return null;
  const material = new THREE.MeshStandardMaterial({ color,
    metalness: .78, roughness: .28, side: THREE.DoubleSide });
  const group = new THREE.Group();
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(length, width), material);
  strip.position.set((start.x + end.x) / 2, (start.y + end.y) / 2, z);
  strip.rotation.z = Math.atan2(end.y - start.y, end.x - start.x);
  group.add(strip);
  for (const endpoint of [start, end]) {
    const cap = new THREE.Mesh(new THREE.CircleGeometry(width / 2, 20), material);
    cap.position.set(endpoint.x, endpoint.y, z);
    group.add(cap);
  }
  return group;
}

function copperRing(x, y, outer, inner, z, material) {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outer, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, inner, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape, 24), material);
  mesh.position.set(x, y, z);
  return mesh;
}

function platedBarrel(x, y, drill, thickness, material) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(drill / 2,
    drill / 2, thickness, 24, 1, true), material);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.set(x, y, -thickness / 2);
  return mesh;
}

function silkscreenText(label, z) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, 512, 128);
  context.fillStyle = '#effffb';
  context.font = '700 84px Arial, sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(label.text, 256, 64, 500);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(
    Math.min(42, Math.max(label.size, label.text.length * label.size * .62)),
    label.size * 1.5), new THREE.MeshBasicMaterial({ map: texture,
    transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  mesh.position.set(label.x, label.y, z);
  mesh.rotation.z = label.rotation * Math.PI / 180;
  return mesh;
}

/** PCB placement preview using the app's existing component exterior models. */
export function createPcb3DView(container, { getDocument, onSelect = () => {}, onChange = () => {} }) {
  if (!container || typeof getDocument !== 'function') {
    throw new Error('The 3D PCB view needs a container and document getter.');
  }
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#edf8f7');
  const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 3000);
  camera.up.set(0, 1, 0);
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'pcb-3d-canvas';
  renderer.domElement.setAttribute('aria-label', '3D PCB board with component models and copper traces');
  container.append(renderer.domElement);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.minDistance = 10;
  controls.maxDistance = 1500;
  controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
  controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb6d0cf, 2.2));
  const key = new THREE.DirectionalLight(0xffffff, 2.0);
  key.position.set(-70, -100, 160);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xb7e6e5, 0.8);
  fill.position.set(100, 70, 70);
  scene.add(fill);
  let geometryRoot = new THREE.Group();
  scene.add(geometryRoot);
  let summary = { footprints: 0, models: 0, pads: 0, traces: 0,
    segments: 0, vias: 0, holes: 0, texts: 0 };
  let currentBoard = null;
  let firstUpdate = true;
  let renderWidth = 0;
  let renderHeight = 0;
  let movableMeshes = new Map();

  function resize() {
    const rect = container.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    if (Math.abs(rect.width - renderWidth) < 1 && Math.abs(rect.height - renderHeight) < 1) return true;
    renderWidth = rect.width;
    renderHeight = rect.height;
    camera.aspect = rect.width / rect.height;
    camera.updateProjectionMatrix();
    renderer.setSize(rect.width, rect.height, false);
    return true;
  }

  function resetView() {
    const board = currentBoard;
    if (!board) return;
    const cx = board.width / 2;
    const cy = board.height / 2;
    const span = Math.max(board.width, board.height, 30);
    controls.target.set(cx, cy, 0);
    camera.position.set(cx + span * 0.42, cy - span * 0.64, span * 1.17);
    camera.lookAt(controls.target);
    controls.update();
  }

  function update() {
    const document = getDocument();
    const pcb = normalizePcbRouting(document, document?.pcb);
    const footprints = getPcbFootprints(document, pcb);
    scene.remove(geometryRoot);
    disposeTree(geometryRoot);
    geometryRoot = new THREE.Group();
    scene.add(geometryRoot);
    movableMeshes = new Map();
    currentBoard = pcb.board;
    const thickness = pcb.options.boardThickness;
    const bores = [
      ...footprints.flatMap((footprint) => footprint.pads.map((pad) => ({
        x: pad.x, y: pad.y, radius: (pad.drill ?? .8) / 2,
      }))),
      ...pcb.vias.map((via) => ({ x: via.x, y: via.y, radius: via.drill / 2 })),
      ...pcb.holes.map((hole) => ({ x: hole.x, y: hole.y,
        radius: hole.diameter / 2 })),
    ];

    const boardMesh = new THREE.Mesh(
      new THREE.ExtrudeGeometry(boardShape(pcb.board, bores), {
        depth: thickness, bevelEnabled: false, curveSegments: 24,
      }),
      new THREE.MeshPhysicalMaterial({ color: pcb.options.solderMaskColor,
        metalness: 0.04, roughness: 0.36, clearcoat: .45,
        clearcoatRoughness: .32, side: THREE.DoubleSide }),
    );
    boardMesh.position.z = -thickness;
    geometryRoot.add(boardMesh);
    const edgePoints = pcb.board.points.map((point) =>
      new THREE.Vector3(point.x, point.y, 0.07));
    edgePoints.push(edgePoints[0].clone());
    geometryRoot.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(edgePoints),
      new THREE.LineBasicMaterial({ color: 0x9fe0dd }),
    ));

    const padMaterial = new THREE.MeshStandardMaterial({
      color: COPPER, metalness: 0.78, roughness: 0.27,
      side: THREE.DoubleSide,
    });
    for (const footprint of footprints) {
      const movable = [];
      for (const pad of footprint.pads) {
        for (const z of [.035, -thickness - .035]) {
          const ring = copperRing(pad.x, pad.y, (pad.diameter ?? 2.2) / 2,
            (pad.drill ?? .8) / 2, z, padMaterial);
          ring.userData.pcbSelection = { kind: 'component', componentId: footprint.componentId };
          geometryRoot.add(ring);
          movable.push(ring);
        }
        const barrel = platedBarrel(pad.x, pad.y, pad.drill ?? .8, thickness, padMaterial);
        barrel.userData.pcbSelection = { kind: 'component', componentId: footprint.componentId };
        geometryRoot.add(barrel);
        movable.push(barrel);
      }
      const component = document.components.find((part) => part.id === footprint.componentId);
      if (!component) continue;
      const model = physicalComponentModel(component);
      const uno = component.type === 'arduino_uno';
      const scaleX = Math.max(1, footprint.width / (uno ? UNO_BOARD.width : 1.35));
      const scaleY = Math.max(1, footprint.height / (uno ? UNO_BOARD.height : 1.12));
      model.scale.set(scaleX, scaleY, uno ? scaleX : Math.min(6, Math.max(2, Math.min(scaleX, scaleY) * 0.75)));
      model.position.set(footprint.x, footprint.y, 0.15);
      model.rotation.z = footprint.rotation * Math.PI / 180;
      model.userData.pcbSelection = { kind: 'component', componentId: footprint.componentId };
      geometryRoot.add(model);
      movable.push(model);
      const silkPoints = [
        [-footprint.width / 2, -footprint.height / 2],
        [footprint.width / 2, -footprint.height / 2],
        [footprint.width / 2, footprint.height / 2],
        [-footprint.width / 2, footprint.height / 2],
      ].map(([x, y]) => {
        const theta = footprint.rotation * Math.PI / 180;
        return new THREE.Vector3(footprint.x + x * Math.cos(theta) - y * Math.sin(theta),
          footprint.y + x * Math.sin(theta) + y * Math.cos(theta), .07);
      });
      const silk = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(silkPoints),
        new THREE.LineBasicMaterial({ color: 0xe9fffb, transparent: true, opacity: .8 }));
      geometryRoot.add(silk);
      movable.push(silk);
      movableMeshes.set(footprint.componentId, movable);
    }

    for (const via of pcb.vias) {
      for (const z of [.043, -thickness - .043]) {
        const ring = copperRing(via.x, via.y, via.diameter / 2,
          via.drill / 2, z, padMaterial);
        ring.userData.pcbSelection = { kind: 'feature', featureKind: 'via', featureId: via.id };
        geometryRoot.add(ring);
      }
      const barrel = platedBarrel(via.x, via.y, via.drill, thickness, padMaterial);
      barrel.userData.pcbSelection = { kind: 'feature', featureKind: 'via', featureId: via.id };
      geometryRoot.add(barrel);
    }
    for (const hole of pcb.holes) {
      const selection = { kind: 'feature', featureKind: 'hole', featureId: hole.id };
      if (hole.plated) {
        for (const z of [.04, -thickness - .04]) {
          const ring = copperRing(hole.x, hole.y, hole.diameter / 2 + .6,
            hole.diameter / 2, z, padMaterial);
          ring.userData.pcbSelection = selection;
          geometryRoot.add(ring);
        }
        const barrel = platedBarrel(hole.x, hole.y, hole.diameter, thickness, padMaterial);
        barrel.userData.pcbSelection = selection;
        geometryRoot.add(barrel);
      } else {
        const rim = copperRing(hole.x, hole.y, hole.diameter / 2 + .18,
          hole.diameter / 2, .055,
          new THREE.MeshStandardMaterial({ color: 0xd7e9e6, roughness: .8,
            side: THREE.DoubleSide }));
        rim.userData.pcbSelection = selection;
        geometryRoot.add(rim);
      }
    }
    for (const label of pcb.texts) {
      const mesh = silkscreenText(label,
        label.layer === 'B.SilkS' ? -thickness - .07 : .07);
      mesh.userData.pcbSelection = { kind: 'feature', featureKind: 'text', featureId: label.id };
      geometryRoot.add(mesh);
    }

    let segments = 0;
    for (const trace of pcb.traces) {
      const traceZ = trace.layer === 'B.Cu' ? -thickness - .055 : .055;
      for (let index = 1; index < trace.points.length; index += 1) {
        const mesh = copperSegment(trace.points[index - 1], trace.points[index],
          trace.width, trace.color, traceZ);
        if (!mesh) continue;
        mesh.userData.pcbSelection = { kind: 'trace', traceId: trace.id };
        geometryRoot.add(mesh);
        segments += 1;
      }
    }
    summary = { footprints: footprints.length, models: footprints.length,
      pads: footprints.reduce((sum, footprint) => sum + footprint.pads.length, 0),
      traces: pcb.traces.length, segments, vias: pcb.vias.length,
      holes: pcb.holes.length, texts: pcb.texts.length };
    if (firstUpdate) { firstUpdate = false; resetView(); }
    resize();
  }

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const placementPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -0.15);
  let interaction = null;
  function pointRay(event) {
    const rect = renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    pointer.set((event.clientX - rect.left) / rect.width * 2 - 1,
      -(event.clientY - rect.top) / rect.height * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    return true;
  }
  function pick(event) {
    if (!pointRay(event)) return null;
    for (const hit of raycaster.intersectObjects(geometryRoot.children, true)) {
      let node = hit.object;
      while (node && !node.userData.pcbSelection) node = node.parent;
      if (node?.userData.pcbSelection) return node.userData.pcbSelection;
    }
    return null;
  }
  function planePoint(event) {
    if (!pointRay(event)) return null;
    return raycaster.ray.intersectPlane(placementPlane, new THREE.Vector3());
  }
  const onPointerDown = (event) => {
    if (event.button !== 0) return;
    const selection = pick(event);
    if (selection?.kind !== 'component') return;
    const document = getDocument();
    const pcb = normalizePcbRouting(document, document?.pcb);
    const placement = pcb.placements.find((item) => item.componentId === selection.componentId);
    const start = planePoint(event);
    if (!placement || !start) return;
    controls.enabled = false;
    renderer.domElement.setPointerCapture(event.pointerId);
    onSelect(selection);
    interaction = { pointerId: event.pointerId, selection, start,
      clientX: event.clientX, clientY: event.clientY, pcb, placement,
      x: placement.x, y: placement.y, moved: false,
      meshes: (movableMeshes.get(selection.componentId) || []).map((mesh) => ({
        mesh, x: mesh.position.x, y: mesh.position.y,
      })) };
  };
  const onPointerMove = (event) => {
    if (!interaction || event.pointerId !== interaction.pointerId) return;
    if (Math.hypot(event.clientX - interaction.clientX,
      event.clientY - interaction.clientY) < 3 && !interaction.moved) return;
    const point = planePoint(event);
    if (!point) return;
    const { pcb, placement, selection, start } = interaction;
    const grid = pcb.options.gridSize;
    const snap = (value) => Math.round(value / grid) * grid;
    const document = getDocument();
    const next = movePcbComponent(document, pcb, selection.componentId,
      snap(placement.x + point.x - start.x),
      snap(placement.y + point.y - start.y));
    const actual = next.placements.find((item) => item.componentId === selection.componentId);
    if (!actual) return;
    interaction.x = actual.x;
    interaction.y = actual.y;
    interaction.moved = true;
    for (const { mesh, x, y } of interaction.meshes) {
      mesh.position.x = x + actual.x - placement.x;
      mesh.position.y = y + actual.y - placement.y;
    }
  };
  const finishInteraction = (event, commit) => {
    if (!interaction || event.pointerId !== interaction.pointerId) return false;
    const completed = interaction;
    interaction = null;
    controls.enabled = true;
    if (renderer.domElement.hasPointerCapture(event.pointerId)) {
      renderer.domElement.releasePointerCapture(event.pointerId);
    }
    if (commit && completed.moved &&
        (completed.x !== completed.placement.x || completed.y !== completed.placement.y)) {
      const document = getDocument();
      const layout = movePcbComponent(document, completed.pcb,
        completed.selection.componentId, completed.x, completed.y);
      onChange(normalizePcbRouting(document, { ...completed.pcb, ...layout }));
    } else if (!commit) {
      for (const { mesh, x, y } of completed.meshes) {
        mesh.position.x = x;
        mesh.position.y = y;
      }
    }
    return true;
  };
  const onPointerUp = (event) => {
    if (finishInteraction(event, true)) return;
    onSelect(pick(event));
  };
  const onPointerCancel = (event) => { finishInteraction(event, false); };
  renderer.domElement.addEventListener('pointerdown', onPointerDown, true);
  renderer.domElement.addEventListener('pointermove', onPointerMove);
  renderer.domElement.addEventListener('pointerup', onPointerUp);
  renderer.domElement.addEventListener('pointercancel', onPointerCancel);

  function render() {
    if (!resize()) return;
    controls.update();
    renderer.render(scene, camera);
  }

  function dispose() {
    renderer.domElement.removeEventListener('pointerdown', onPointerDown, true);
    renderer.domElement.removeEventListener('pointermove', onPointerMove);
    renderer.domElement.removeEventListener('pointerup', onPointerUp);
    renderer.domElement.removeEventListener('pointercancel', onPointerCancel);
    controls.dispose();
    scene.remove(geometryRoot);
    disposeTree(geometryRoot);
    renderer.dispose();
    renderer.domElement.remove();
  }

  update();
  return { update, render, resize, resetView, dispose,
    getSummary: () => ({ ...summary }) };
}
