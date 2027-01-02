import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createCnc3018 } from './cnc3018.js';
import { surfaceFaces } from './cncSurfaceProbe.js';

function disposeRoot(root) {
  root.traverse((item) => { item.geometry?.dispose(); item.material?.dispose(); });
  root.clear();
}

function machineShadow() {
  const size = 48;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const index = (y * size + x) * 4;
    const distance = Math.hypot((x / (size - 1) - .5) * 2, (y / (size - 1) - .5) * 2);
    pixels.set([44, 60, 58, Math.round(54 * Math.max(0, 1 - distance ** 3) ** 2)], index);
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return new THREE.Mesh(new THREE.PlaneGeometry(580, 465),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }));
}

function fitReferenceMachine(machine, bounds, overlay, camera) {
  const center = bounds.getCenter(new THREE.Vector3());
  const back = new THREE.Vector3(.84, -1.12, .89).normalize();
  const right = new THREE.Vector3().crossVectors(camera.up, back).normalize();
  const up = new THREE.Vector3().crossVectors(back, right);
  const vertical = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * .84;
  const horizontal = vertical * camera.aspect;
  let left = -Infinity, rightEdge = Infinity, bottom = -Infinity, top = Infinity;
  let nearest = 0;
  const point = new THREE.Vector3();
  function include(box, matrix) {
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      point.set(x, y, z);
      if (matrix) point.applyMatrix4(matrix);
      point.sub(center);
      const depth = point.dot(back), across = point.dot(right), height = point.dot(up);
      left = Math.max(left, across + horizontal * depth);
      rightEdge = Math.min(rightEdge, across - horizontal * depth);
      bottom = Math.max(bottom, height + vertical * depth);
      top = Math.min(top, height - vertical * depth);
      nearest = Math.max(nearest, depth);
    }
  }
  // Fit each part's bounds so vacant corners around the frame do not dominate the view.
  machine.traverse((part) => {
    if (!part.geometry) return;
    if (!part.geometry.boundingBox) part.geometry.computeBoundingBox();
    include(part.geometry.boundingBox, part.matrixWorld);
  });
  if (!overlay.isEmpty()) include(overlay);
  const distance = Math.max(nearest + 10, (left - rightEdge) / (2 * horizontal), (bottom - top) / (2 * vertical));
  center.addScaledVector(right, (left + rightEdge) * .5).addScaledVector(up, (bottom + top) * .5);
  camera.position.copy(center).addScaledVector(back, distance);
  return center;
}

export function createCncScene(container, onContext) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#e9f2f1');
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100000);
  camera.up.set(0, 0, 1);
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.domElement.setAttribute('aria-label', '3D CNC toolpath and simulated cutter position');
  container.append(renderer.domElement);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = false;
  const root = new THREE.Group();
  const machineEnvelope = new THREE.Group();
  const measured = new THREE.Group();
  const aiPreview = new THREE.Group();
  aiPreview.visible = false;
  const machine = createCnc3018();
  const shadow = machineShadow();
  const keyLight = new THREE.DirectionalLight('#fff3df', 2.45);
  keyLight.position.set(115, -150, 260);
  const fillLight = new THREE.DirectionalLight('#d1f1ff', 1.15);
  fillLight.position.set(-100, 160, 180);
  const workFrame = new THREE.Group();
  workFrame.add(root, machineEnvelope, measured, aiPreview);
  scene.add(workFrame, machine.root, shadow, keyLight, fillLight,
    new THREE.HemisphereLight('#f0fafb', '#89959e', 1.55));
  let showMachine = true;
  let anchorY = true;
  let displayedPosition;
  let simulatedPosition;
  let actualPosition;
  const liveTip = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10),
    new THREE.MeshBasicMaterial({ color: '#0864bf', depthTest: false }));
  liveTip.renderOrder = 5;
  liveTip.visible = false;
  workFrame.add(liveTip);
  let completed;
  let partial;
  let tip;
  let liveMode = false;
  let focus = new THREE.Vector3();
  let span = 15;
  let visible = false;
  let surfaceZ = 0;
  let grid;
  let programBounds;
  let areaBounds;
  let areaKey;
  let fittedHome;
  let machineArea;
  let machineFrame;
  let renderFrame = 0;
  let surfaceVisible = false;
  let surfaceBounds;
  let aiBounds;

  function visualizeTip(point = displayedPosition) {
    displayedPosition = point ?? { x: 150, y: 90, z: surfaceZ + 6 };
    workFrame.position.y = machine.root.visible ? machine.setTip(displayedPosition, anchorY) : 0;
    shadow.visible = machine.root.visible;
    shadow.position.copy(machine.root.position).add(machine.frame.position);
    shadow.position.x += 150;
    shadow.position.y += 99;
    shadow.position.z -= 54;
  }

  function resize() {
    const { width, height } = container.getBoundingClientRect();
    if (width < 2 || height < 2) return false;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    return true;
  }

  function render() {
    if (!visible || renderFrame) return;
    renderFrame = requestAnimationFrame(() => {
      renderFrame = 0;
      if (visible && container.clientWidth > 1) renderer.render(scene, camera);
    });
  }

  function fit() {
    const focusedBounds = (surfaceVisible && surfaceBounds) || (aiPreview.visible && aiBounds);
    const bounds = focusedBounds ? focusedBounds.clone() : programBounds?.clone() ?? new THREE.Box3();
    if (areaBounds && !focusedBounds) bounds.union(areaBounds);
    if (!bounds.isEmpty()) bounds.translate(new THREE.Vector3(0, workFrame.position.y, 0));
    const showReference = machine.root.visible && !focusedBounds;
    const overlay = showReference ? bounds.clone() : null;
    if (showReference) bounds.expandByObject(machine.root);
    if (!bounds.isEmpty()) {
      focus = bounds.getCenter(new THREE.Vector3());
      const { x, y, z } = bounds.getSize(new THREE.Vector3());
      span = Math.max(6, x, y, z);
    }
    controls.target.copy(focus);
    if (showReference) controls.target.copy(fitReferenceMachine(machine.root, bounds, overlay, camera));
    else camera.position.copy(focus).add(new THREE.Vector3(.65, -.8, 1.65).multiplyScalar(span / Math.min(1, camera.aspect)));
    camera.near = Math.max(0.02, span / 300);
    camera.far = Math.max(250, span * 30);
    camera.updateProjectionMatrix();
    controls.update();
    render();
  }

  function setProgram(program, { surface, outline }) {
    disposeRoot(root);
    surfaceZ = surface;
    const bounds = new THREE.Box3();
    const moves = program?.moves ?? [];
    const vertices = new Float32Array(moves.length * 6);
    const colors = new Float32Array(vertices.length);
    const palette = { rapid: new THREE.Color('#95a4b7'), cut: new THREE.Color('#23837b'),
      complete: new THREE.Color('#de791c') };
    const start = new THREE.Vector3();
    for (const [index, move] of moves.entries()) {
      vertices.set([move.from.x, move.from.y, move.from.z, move.to.x, move.to.y, move.to.z], index * 6);
      const color = move.rapid ? palette.rapid : palette.cut;
      colors.set([color.r, color.g, color.b, color.r, color.g, color.b], index * 6);
      bounds.expandByPoint(start.set(move.from.x, move.from.y, move.from.z));
      bounds.expandByPoint(start.set(move.to.x, move.to.y, move.to.z));
    }
    const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const planned = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, opacity: .8,
    }));
    root.add(planned);

    const finished = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    finished.setDrawRange(0, 0);
    const completedMaterial = new THREE.LineBasicMaterial({ color: palette.complete, depthTest: false });
    completed = new THREE.LineSegments(finished, completedMaterial);
    completed.renderOrder = 2;
    root.add(completed);
    partial = new THREE.Line(new THREE.BufferGeometry().setAttribute('position',
      new THREE.BufferAttribute(new Float32Array(6), 3)), completedMaterial);
    partial.renderOrder = 3;
    partial.frustumCulled = false;
    root.add(partial);

    if (outline?.length) {
      const border = outline.map(({ x, y }) => new THREE.Vector3(x, y, surface));
      border.forEach((point) => bounds.expandByPoint(point));
      root.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(border),
        new THREE.LineBasicMaterial({ color: '#365e5c' })));
    }
    programBounds = bounds.isEmpty() ? null : bounds.clone();
    machine.place(machineArea, programBounds, surfaceZ);
    machine.setStock(outline, surface, programBounds);
    simulatedPosition = program?.start;
    const position = liveMode ? actualPosition ?? simulatedPosition : simulatedPosition ?? actualPosition;
    visualizeTip(position ?? { x: 150, y: 90, z: surfaceZ + 6 });
    if (bounds.isEmpty()) {
      bounds.expandByPoint(new THREE.Vector3(-15, -15, surface));
      bounds.expandByPoint(new THREE.Vector3(35, 35, surface));
    }
    focus = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    span = Math.max(6, size.x, size.y, size.z);
    const gridLength = 2 * span;
    grid = new THREE.GridHelper(gridLength, Math.max(4, Math.min(50, Math.ceil(span / 2))), '#709f99', '#c4d9d4');
    grid.rotation.x = Math.PI / 2;
    grid.position.set(focus.x, focus.y, surface - Math.max(.002, span / 100000));
    grid.visible = !machine.root.visible;
    root.add(grid);
    updateEnvelope();

    const radius = Math.max(.22, span * .008);
    liveTip.scale.setScalar(radius);
    tip = null;
    if (!program) { fit(); return; }
    const cutter = new THREE.ConeGeometry(radius, 3 * radius, 18);
    cutter.rotateX(-Math.PI / 2);
    cutter.translate(0, 0, 1.5 * radius);
    tip = new THREE.Mesh(cutter, new THREE.MeshBasicMaterial({ color: '#ab5207', depthTest: false }));
    tip.renderOrder = 4;
    tip.position.copy(start.set(program.start.x, program.start.y, program.start.z));
    tip.visible = !liveMode;
    root.add(tip);
    fit();
  }

  function updateEnvelope() {
    const key = machineArea && [machineArea.x.min, machineArea.x.max,
      machineArea.y.min, machineArea.y.max, surfaceZ].map((number) => number.toFixed(3)).join(',');
    if (key === areaKey) return;
    areaKey = key;
    disposeRoot(machineEnvelope);
    areaBounds = null;
    if (!machineArea) return;
    const { x, y } = machineArea;
    const corner = (a, b) => new THREE.Vector3(a, b, surfaceZ);
    const points = [corner(x.min, y.min), corner(x.max, y.min), corner(x.max, y.max), corner(x.min, y.max)];
    areaBounds = new THREE.Box3().setFromPoints(points);
    const outline = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineDashedMaterial({ color: '#0864bf', dashSize: Math.max(x.max - x.min, y.max - y.min) / 75,
        gapSize: Math.max(x.max - x.min, y.max - y.min) / 125, depthTest: false }));
    outline.computeLineDistances();
    machineEnvelope.add(outline);
    liveTip.scale.setScalar(Math.max(.22, Math.min(3, Math.max(x.max - x.min, y.max - y.min) * .007)));
  }

  let rightClick;
  const canvas = renderer.domElement;
  const ray = new THREE.Raycaster();
  const point = new THREE.Vector2();
  const rayPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1));
  function rememberRightClick(event) {
    if (event.button === 2) rightClick = { x: event.clientX, y: event.clientY };
  }
  function context(event) {
    event.preventDefault();
    if (rightClick && Math.hypot(event.clientX - rightClick.x, event.clientY - rightClick.y) > 5) return;
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    point.set((event.clientX - bounds.left) / bounds.width * 2 - 1,
      1 - (event.clientY - bounds.top) / bounds.height * 2);
    ray.setFromCamera(point, camera);
    rayPlane.constant = -surfaceZ;
    const world = ray.ray.intersectPlane(rayPlane, new THREE.Vector3());
    if (world) { world.y -= workFrame.position.y; onContext?.(event, world); }
  }
  canvas.addEventListener('pointerdown', rememberRightClick);
  canvas.addEventListener('contextmenu', context);

  function setPosition(position, move) {
    if (!tip) return;
    simulatedPosition = position;
    visualizeTip(position);
    tip.position.set(position.x, position.y, position.z);
    completed.geometry.setDrawRange(0, position.moveIndex * 2);
    const attribute = partial.geometry.attributes.position;
    attribute.setXYZ(0, move.from.x, move.from.y, move.from.z);
    attribute.setXYZ(1, position.x, position.y, position.z);
    attribute.needsUpdate = true;
    render();
  }

  function displayLive(progress, program) {
    liveMode = Boolean(progress);
    if (liveMode && actualPosition) visualizeTip(actualPosition);
    if (!tip) return;
    tip.visible = !liveMode;
    const color = liveMode ? '#08769e' : '#de791c';
    completed.material.color.set(color);
    if (progress && program) {
      completed.geometry.setDrawRange(0, progress.cursor * 2);
      const move = program.moves[progress.cursor];
      partial.visible = Boolean(move && progress.part);
      if (partial.visible) {
        const attribute = partial.geometry.attributes.position;
        const { from, to } = move;
        attribute.setXYZ(0, from.x, from.y, from.z);
        attribute.setXYZ(1, from.x + (to.x - from.x) * progress.part,
          from.y + (to.y - from.y) * progress.part, from.z + (to.z - from.z) * progress.part);
        attribute.needsUpdate = true;
      }
    } else partial.visible = true;
    render();
  }

  const observer = new ResizeObserver(() => { if (visible && resize()) render(); });
  observer.observe(container);
  controls.addEventListener('change', render);
  function setMeasuredVisibility(value) {
    surfaceVisible = value;
    measured.visible = value;
    root.visible = machineEnvelope.visible = !(value && surfaceBounds);
    machine.root.visible = showMachine && root.visible;
    if (grid) grid.visible = !machine.root.visible;
    visualizeTip();
    render();
  }
  return {
    setProgram, setPosition, displayLive, fit,
    showMachine(value) {
      showMachine = value;
      machine.root.visible = showMachine && root.visible;
      if (grid) grid.visible = !machine.root.visible;
      visualizeTip();
      fit();
    },
    setAnchorY(value) { anchorY = value; visualizeTip(); fit(); },
    setMeasuredVisibility,
    setAiVisibility(value) { aiPreview.visible = value; render(); },
    setAiPath(path) {
      disposeRoot(aiPreview);
      aiBounds = null;
      if (path?.length > 1) {
        const points = path.map(({ x, y, z }) => new THREE.Vector3(x, y, z));
        aiBounds = new THREE.Box3().setFromPoints(points);
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points),
          new THREE.LineBasicMaterial({ color: '#733caa', depthTest: false }));
        const markers = new THREE.Points(new THREE.BufferGeometry().setFromPoints(points),
          new THREE.PointsMaterial({ size: 7, color: '#733caa', sizeAttenuation: false, depthTest: false }));
        line.renderOrder = markers.renderOrder = 6;
        aiPreview.add(line, markers);
        fit();
      } else render();
    },
    setMeasuredSurface(drawing) {
      disposeRoot(measured);
      surfaceBounds = null;
      if (drawing?.points.length) {
        const { points, nx, ny } = drawing;
        const vertices = points.map(({ x, y, z }) => new THREE.Vector3(x, y, z));
        surfaceBounds = new THREE.Box3().setFromPoints(vertices);
        const { min, max } = surfaceBounds;
        const low = new THREE.Color('#116495');
        const high = new THREE.Color('#edb653');
        const palette = vertices.flatMap(({ z }) => low.clone().lerp(high, (z - min.z) / Math.max(max.z - min.z, .0001)).toArray());
        const geometry = new THREE.BufferGeometry().setFromPoints(vertices);
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(palette, 3));
        const faces = surfaceFaces(points, nx, ny);
        measured.add(new THREE.Points(geometry.clone(), new THREE.PointsMaterial({ size: 5, sizeAttenuation: false, vertexColors: true })));
        geometry.setIndex(faces.flat());
        geometry.computeVertexNormals();
        measured.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, vertexColors: true,
          polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
        if (faces.length) measured.add(new THREE.LineSegments(new THREE.WireframeGeometry(geometry),
          new THREE.LineBasicMaterial({ color: '#143f4b', transparent: true, opacity: .48 })));
      }
      setMeasuredVisibility(surfaceVisible);
    },
    setSurface(value) {
      if (!Number.isFinite(value)) return;
      surfaceZ = value;
      machine.place(machineArea, programBounds, surfaceZ);
      visualizeTip();
      if (grid) grid.position.z = surfaceZ - Math.max(.002, span / 100000);
      updateEnvelope();
      render();
    },
    setMachineState(state) {
      const position = state.work;
      actualPosition = position;
      liveTip.visible = Boolean(position);
      if (position) liveTip.position.set(position.x, position.y, position.z);
      if (!state.connected) fittedHome = null;
      const frame = state.connected && state.homed ? `${state.connectionId}/${state.homeId}` : null;
      // The controller can briefly omit WCO while reporting a fixture change.
      // Keep the last bed placement until it can supply the new work bounds.
      const nextArea = state.workArea ?? (frame && frame === machineFrame ? machineArea : null);
      if (JSON.stringify(nextArea) !== JSON.stringify(machineArea)) {
        machineArea = nextArea;
        machine.place(machineArea, programBounds, surfaceZ);
      }
      machineFrame = frame;
      if (liveMode || !tip || !simulatedPosition) visualizeTip(position ?? simulatedPosition);
      else visualizeTip(simulatedPosition);
      updateEnvelope();
      if (state.workArea && fittedHome !== state.homeId) {
        fittedHome = state.homeId;
        fit();
      }
      render();
    },
    setVisible(value) { visible = value; if (visible && resize()) render(); },
    dispose() {
      cancelAnimationFrame(renderFrame);
      observer.disconnect();
      controls.dispose();
      canvas.removeEventListener('pointerdown', rememberRightClick);
      canvas.removeEventListener('contextmenu', context);
      disposeRoot(root);
      disposeRoot(machineEnvelope);
      disposeRoot(measured);
      disposeRoot(aiPreview);
      machine.dispose();
      shadow.geometry.dispose();
      shadow.material.map.dispose();
      shadow.material.dispose();
      liveTip.geometry.dispose();
      liveTip.material.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
