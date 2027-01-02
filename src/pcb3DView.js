import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { getPcbFootprints, movePcbComponent } from './pcbLayout.js';
import { getRemainingPcbAirwires, normalizePcbRouting } from './pcbRouting.js';
import { getPcbLayerGeometry } from './pcbIsolation.js';
import { createPcbComponentModel } from './pcbComponentModel.js';
import { getComponentDefinition } from './componentCatalog.js';
import { workspaceColor } from './appearance.js';

const COPPER = 0xc98b54;
const FR4 = 0xb69b61;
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

function boardShape(board, bores = [], cutouts = []) {
  const shape = new THREE.Shape();
  const points = board.points;
  shape.moveTo(points[0].x, points[0].y);
  for (const point of points.slice(1)) shape.lineTo(point.x, point.y);
  shape.closePath();
  for (const bore of bores) {
    shape.holes.push(borePath(bore));
  }
  for (const cutout of cutouts) {
    shape.holes.push(new THREE.Path(cutout.map(({ x, y }) => new THREE.Vector2(x, y))));
  }
  return shape;
}

function borePath({ x, y, radius, path }) {
  const hole = new THREE.Path();
  if (!path?.length) {
    hole.absarc(x, y, radius, 0, Math.PI * 2, true);
    return hole;
  }
  const first = path[0], end = path.at(-1), angle = Math.atan2(end.y - first.y, end.x - first.x);
  hole.absarc(first.x, first.y, radius, angle + Math.PI / 2, angle + Math.PI * 1.5, false);
  hole.absarc(end.x, end.y, radius, angle - Math.PI / 2, angle + Math.PI / 2, false);
  hole.closePath();
  return hole;
}

function padBore(pad) {
  return { x: pad.drillGeometry?.x ?? pad.x, y: pad.drillGeometry?.y ?? pad.y,
    radius: (pad.drill ?? .8) / 2, path: pad.drillGeometry?.path };
}

function shapedCopper(pad, ring, material) {
  const shape = new THREE.Shape(ring.map(({ x, y }) => new THREE.Vector2(x, y)));
  if (pad.drillGeometry) shape.holes.push(borePath(padBore(pad)));
  return new THREE.Mesh(new THREE.ShapeGeometry(shape), material);
}

function gridMaterial(step, color, opacity) {
  return new THREE.ShaderMaterial({
    uniforms: { stepMm: { value: step }, ink: { value: new THREE.Color(color) }, strength: { value: opacity } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    vertexShader: `
      varying vec2 pcbPoint;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        pcbPoint = world.xy;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: `
      uniform float stepMm;
      uniform vec3 ink;
      uniform float strength;
      varying vec2 pcbPoint;

      float grid(float spacing) {
        vec2 point = pcbPoint / spacing;
        vec2 pixel = max(fwidth(point), vec2(0.00001));
        vec2 distanceInPixels = abs(fract(point + 0.5) - 0.5) / pixel;
        vec2 visible = 1.0 - smoothstep(0.26, 0.48, pixel);
        vec2 line = (1.0 - smoothstep(0.15, 0.90, distanceInPixels)) * visible;
        return max(line.x, line.y);
      }

      void main() {
        float coverage = max(grid(stepMm) * 0.46, grid(stepMm * 5.0));
        gl_FragColor = vec4(ink, coverage * strength);
        #include <colorspace_fragment>
      }
    `,
  });
}

function isolationMesh(polygons, z) {
  const shapes = polygons.map(({ outer, holes }) => {
    const shape = new THREE.Shape(outer.map(({ x, y }) => new THREE.Vector2(x, y)));
    shape.holes = holes.map((ring) => new THREE.Path(ring.map(({ x, y }) => new THREE.Vector2(x, y))));
    return shape;
  });
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shapes),
    new THREE.MeshBasicMaterial({ color: workspaceColor('pcb-isolation', 0xffc86c), side: THREE.DoubleSide }));
  mesh.position.z = z;
  return mesh;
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
  context.fillStyle = workspaceColor('pcb-silk', '#effffb');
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

export function createAssemblyPcb(document) {
  const pcb = normalizePcbRouting(document), footprints = getPcbFootprints(document, pcb);
  const thickness = pcb.options.boardThickness;
  const group = new THREE.Group(), moving = [];
  const bores = [
    ...footprints.flatMap(({ pads }) => pads.filter(({ drill }) => drill > 0).map(padBore)),
    ...pcb.vias.map(({ x, y, drill }) => ({ x, y, radius: drill / 2 })),
    ...pcb.holes.map(({ x, y, diameter }) => ({ x, y, radius: diameter / 2 })),
  ];
  const substrate = new THREE.Mesh(new THREE.ExtrudeGeometry(boardShape(pcb.board, bores, pcb.native?.cutouts),
    { depth: thickness, bevelEnabled: false, curveSegments: 16 }),
  new THREE.MeshStandardMaterial({ color: workspaceColor('pcb-mask', pcb.options.solderMaskColor), roughness: .48 }));
  substrate.position.z = -thickness;
  group.add(substrate);
  const copper = workspaceColor('pcb-copper', COPPER), tin = new THREE.MeshStandardMaterial({ color: copper, metalness: .7, roughness: .3 });
  for (const trace of pcb.traces) for (let index = 1; index < trace.points.length; index++) {
    const strip = copperSegment(trace.points[index - 1], trace.points[index], trace.width, copper,
      trace.layer === 'B.Cu' ? -thickness - .055 : .055);
    if (strip) { strip.traverse((node) => { node.userData.assemblyDecoration = true; }); group.add(strip); }
  }
  for (const pad of [...footprints.flatMap(({ pads }) => pads), ...pcb.vias]) {
    if (pad.layers && pad.rings) {
      for (const layer of pad.layers) for (const ring of pad.rings) {
        const mesh = shapedCopper(pad, ring, tin);
        mesh.position.z = layer === 'B.Cu' ? -thickness - .06 : .06;
        mesh.userData.assemblyDecoration = true;
        group.add(mesh);
      }
      continue;
    }
    const mesh = copperRing(pad.x, pad.y, (pad.diameter ?? 2.2) / 2, Math.max(.01, (pad.drill ?? .8) / 2), .06, tin);
    mesh.userData.assemblyDecoration = true;
    group.add(mesh);
  }
  for (const footprint of footprints) {
    const part = document.components.find(({ id }) => id === footprint.componentId);
    if (part) {
      const model = createPcbComponentModel(part, footprint, thickness, { live: true });
      const type = getComponentDefinition(part.type)?.visualModel ?? part.type;
      if (type === 'dc_motor' || type === 'servo') moving.push({ part, footprint, model, type });
      else { model.userData.assemblyPackage = part.id; group.add(model); }
    }
    else {
      const shell = new THREE.Mesh(new THREE.BoxGeometry(footprint.width * .74, footprint.height * .68, 1.8),
        new THREE.MeshStandardMaterial({ color: '#334651' }));
      shell.position.set(footprint.x, footprint.y, .95);
      shell.rotation.z = footprint.rotation * Math.PI / 180; group.add(shell);
    }
  }
  for (const label of pcb.texts) {
    const silk = silkscreenText(label, label.layer === 'B.SilkS' ? -thickness - .08 : .08);
    silk.userData.assemblyDecoration = true; group.add(silk);
  }
  group.rotation.x = -Math.PI / 2;
  const mounting = pcb.holes.map(({ id, x, y, diameter }) => ({ id, x, y, radius: diameter / 2 }));
  return { group, moving, mounting, thickness };
}

/** PCB placement preview using the app's existing component exterior models. */
export function createPcb3DView(container, { getDocument, onSelect = () => {}, onChange = () => {} }) {
  if (!container || typeof getDocument !== 'function') {
    throw new Error('The 3D PCB view needs a container and document getter.');
  }
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#e6eeed');
  const camera = new THREE.PerspectiveCamera(42, 1, 1, 3000);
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
  let bareBoard = false;
  let showIsolation = false;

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
    scene.background.set(workspaceColor('pcb-background', '#e6eeed'));
    const copperColor = workspaceColor('pcb-copper', null);
    const thickness = pcb.options.boardThickness;
    const step = pcb.options.gridSize;
    renderer.domElement.dataset.gridMm = String(step);
    renderer.domElement.dataset.bare = String(bareBoard);
    const bores = [
      ...footprints.flatMap((footprint) => footprint.pads.filter((pad) => pad.drill !== 0).map(padBore)),
      ...pcb.vias.map((via) => ({ x: via.x, y: via.y, radius: via.drill / 2 })),
      ...pcb.holes.map((hole) => ({ x: hole.x, y: hole.y,
        radius: hole.diameter / 2 })),
    ];

    const substrate = boardShape(pcb.board, bores, pcb.native?.cutouts);
    const boardMesh = new THREE.Mesh(
      new THREE.ExtrudeGeometry(substrate, {
        depth: thickness, bevelEnabled: false, curveSegments: 24,
      }),
      new THREE.MeshStandardMaterial({ color: workspaceColor('pcb-substrate', FR4), metalness: .03, roughness: .8 }),
    );
    boardMesh.position.z = -thickness;
    geometryRoot.add(boardMesh);
    const mask = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(workspaceColor('pcb-mask', pcb.options.solderMaskColor)).multiplyScalar(.59),
      roughness: .46, clearcoat: .26, clearcoatRoughness: .28, side: THREE.DoubleSide,
    });
    const bottomMask = new THREE.Mesh(new THREE.ShapeGeometry(substrate, 24), mask);
    bottomMask.position.z = -thickness - .012;
    geometryRoot.add(bottomMask);
    if (!bareBoard) {
      const topMask = new THREE.Mesh(new THREE.ShapeGeometry(substrate, 24), mask);
      topMask.position.z = .012;
      geometryRoot.add(topMask);
    }
    const groundGrid = new THREE.Mesh(new THREE.PlaneGeometry(3500, 3500),
      gridMaterial(step, workspaceColor('pcb-grid', 0x65908b), .45));
    groundGrid.position.set(pcb.board.width / 2, pcb.board.height / 2, -thickness - .15);
    const faceGrid = new THREE.Mesh(new THREE.ShapeGeometry(substrate, 24),
      gridMaterial(step, workspaceColor('pcb-grid', bareBoard ? 0x684d2d : 0xb7d2c4), .31));
    faceGrid.position.z = .022;
    geometryRoot.add(groundGrid, faceGrid);
    const edgePoints = pcb.board.points.map((point) =>
      new THREE.Vector3(point.x, point.y, 0.07));
    edgePoints.push(edgePoints[0].clone());
    geometryRoot.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(edgePoints),
      new THREE.LineBasicMaterial({ color: workspaceColor('pcb-outline', bareBoard ? 0x8c7046 : 0x294e44) }),
    ));

    const padMaterial = new THREE.MeshStandardMaterial({
      color: copperColor ?? COPPER, metalness: 0.78, roughness: 0.27,
      side: THREE.DoubleSide,
    });
    for (const footprint of footprints) {
      const movable = [];
      for (const pad of footprint.pads) {
        if (pad.layers) {
          for (const layer of pad.layers) {
            for (const ring of pad.rings) {
              const mesh = shapedCopper(pad, ring, padMaterial);
              mesh.position.z = layer === 'B.Cu' ? -thickness - .035 : .035;
              mesh.userData.pcbSelection = { kind: 'component', componentId: footprint.componentId };
              geometryRoot.add(mesh);
              movable.push(mesh);
            }
          }
          continue;
        }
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
      if ((!component && !footprint.imported) || bareBoard) {
        movableMeshes.set(footprint.componentId, movable);
        continue;
      }
      const model = component ? createPcbComponentModel(component, footprint, thickness) :
        new THREE.Mesh(new THREE.BoxGeometry(footprint.width * .74, footprint.height * .68,
          Math.max(.45, Math.min(3, footprint.height * .35))), new THREE.MeshStandardMaterial({ color: '#334651' }));
      if (!component) {
        model.rotation.z = footprint.rotation * Math.PI / 180;
        model.position.set(footprint.x, footprint.y, model.geometry.parameters.depth / 2 + .08);
      }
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
        new THREE.LineBasicMaterial({ color: workspaceColor('pcb-silk', 0xe9fffb), transparent: true, opacity: .8 }));
      geometryRoot.add(silk);
      movable.push(silk);
      const reference = silkscreenText({ text: footprint.reference || component?.id, size: 1.4, rotation: 0,
        x: footprint.x, y: footprint.y + footprint.height * .64 }, .075);
      geometryRoot.add(reference);
      movable.push(reference);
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
      if (bareBoard && label.layer !== 'B.SilkS') continue;
      const mesh = silkscreenText(label,
        label.layer === 'B.SilkS' ? -thickness - .07 : .07);
      mesh.userData.pcbSelection = { kind: 'feature', featureKind: 'text', featureId: label.id };
      geometryRoot.add(mesh);
    }

    let segments = 0;
    for (const trace of pcb.traces) {
      const traceZ = trace.layer === 'B.Cu' ? -thickness - .055 : .055;
      const bareTrace = bareBoard && trace.layer === 'F.Cu';
      const traceColor = bareTrace ? (copperColor ?? COPPER) : trace.color === '#27a3a8'
        ? (copperColor ?? new THREE.Color(workspaceColor('pcb-mask', pcb.options.solderMaskColor))
          .lerp(new THREE.Color('#9c993a'), .33)) : trace.color;
      for (let index = 1; index < trace.points.length; index += 1) {
        const mesh = copperSegment(trace.points[index - 1], trace.points[index],
          trace.width, traceColor, traceZ);
        if (!mesh) continue;
        mesh.userData.pcbSelection = { kind: 'trace', traceId: trace.id };
        geometryRoot.add(mesh);
        segments += 1;
      }
    }
    if (!bareBoard) {
      const points = getRemainingPcbAirwires(document, pcb).flatMap(({ from, to }) =>
        [new THREE.Vector3(from.x, from.y, .16), new THREE.Vector3(to.x, to.y, .16)]);
      if (points.length) {
        const rats = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points),
          new THREE.LineDashedMaterial({ color: workspaceColor('pcb-rats', '#cf9163'), dashSize: .9, gapSize: .65 }));
        rats.computeLineDistances();
        geometryRoot.add(rats);
      }
    }
    if (showIsolation) {
      const { isolation } = getPcbLayerGeometry(pcb, footprints, pcb.options.copperLayer);
      if (isolation.length) geometryRoot.add(isolationMesh(isolation,
        pcb.options.copperLayer === 'B.Cu' ? -thickness - .051 : .051));
    }
    summary = { footprints: footprints.length, models: bareBoard ? 0 : footprints.length,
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
      commit = onChange(normalizePcbRouting(document, { ...completed.pcb, ...layout })) !== false;
    }
    if (!commit) {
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
    setPresentation(presentation) {
      ({ bareBoard, showIsolation } = presentation);
      update();
    },
    getSummary: () => ({ ...summary }) };
}
