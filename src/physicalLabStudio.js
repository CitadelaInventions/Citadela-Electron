import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { airDefaults, fieldAt, heightAt, liquids, thermalMaterials } from './physicalLabMath.js';
import { modelLabScale, thermalDomain, tunnelDomain, voxelizeLabMesh } from './physicalLabVolume.js';
import { grabCanvas } from './workspaceMedia.js';
import './physicalLabStudio.css';

const waterTop = [96, 66], dotRows = [220, 158], initialFlowDots = 26500, maxFlowDots = 300000;
const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const options = (table) => Object.entries(table).map(([id, value]) => `<option value="${id}">${escape(value.label)}</option>`).join('');
const range = (id, label, min, max, step, value, unit) => `<label class="lab-slider"><span>${label} <output data-value="${id}">${value} ${unit}</output></span>
  <input name="${id}" aria-label="${label}" type="range" min="${min}" max="${max}" step="${step}" value="${value}" data-unit="${unit}"></label>`;
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
const initialPoint = () => new THREE.Vector3();

function heatMaterial(texture) {
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.DoubleSide,
    uniforms: { heatMap: { value: texture }, low: { value: new THREE.Vector3(...thermalDomain.min) },
      length3: { value: new THREE.Vector3(...thermalDomain.max.map((value, i) => value - thermalDomain.min[i])) } },
    vertexShader: `
      out vec3 sampleAt;
      out vec3 lightNormal;
      uniform vec3 low;
      uniform vec3 length3;
      void main() {
        sampleAt = (position - low) / length3;
        lightNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
      }`,
    fragmentShader: `
      precision highp float;
      precision highp sampler3D;
      in vec3 sampleAt;
      in vec3 lightNormal;
      uniform sampler3D heatMap;
      out vec4 paint;
      vec3 palette(float n) {
        if (n < 0.28) return mix(vec3(0.13,0.30,0.67),vec3(0.13,0.72,0.89),n/0.28);
        if (n < 0.54) return mix(vec3(0.13,0.72,0.89),vec3(0.96,0.87,0.26),(n-0.28)/0.26);
        if (n < 0.79) return mix(vec3(0.96,0.87,0.26),vec3(0.97,0.26,0.11),(n-0.54)/0.25);
        return mix(vec3(0.97,0.26,0.11),vec3(1.,0.93,0.72),(n-0.79)/0.21);
      }
      void main() {
        float s = texture(heatMap, clamp(sampleAt, vec3(0.), vec3(1.))).r;
        float light = 0.70 + 0.30 * abs(dot(normalize(lightNormal), normalize(vec3(0.4,1.0,0.5))));
        paint = vec4(palette(s) * light, 1.);
      }` });
}

function makePoints(count, size, renderOrder) {
  const geometry = new THREE.BufferGeometry(), positions = new Float32Array(count * 3), colors = new Float32Array(count * 3);
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3).setUsage(THREE.DynamicDrawUsage));
  const material = new THREE.PointsMaterial({ size, vertexColors: true, transparent: true,
    depthWrite: false, opacity: .70, sizeAttenuation: true });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <alphatest_fragment>',
      'diffuseColor.a *= 1.0 - smoothstep(0.20, 0.50, length(gl_PointCoord - vec2(0.5)));');
  };
  const mesh = new THREE.Points(geometry, material);
  mesh.frustumCulled = false; mesh.renderOrder = renderOrder;
  return { mesh, positions, colors, dirty() { geometry.attributes.position.needsUpdate = geometry.attributes.color.needsUpdate = true; } };
}

function waterSides() {
  const corners = [[-1.5, -1.05], [1.5, -1.05], [1.5, 1.05], [-1.5, 1.05]];
  const edges = new THREE.BufferGeometry(), indices = [], vertices = [];
  for (let side = 0; side < 4; side++) {
    const [x0, z0] = corners[side], [x1, z1] = corners[(side + 1) % 4];
    for (let segment = 0; segment <= 80; segment++) {
      const t = segment / 80, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      const n = vertices.length / 3;
      vertices.push(x, -.9, z, x, 0, z);
      if (segment) indices.push(n - 2, n, n + 1, n - 2, n + 1, n - 1);
    }
  }
  edges.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  edges.setIndex(indices); edges.computeBoundingSphere();
  return new THREE.Mesh(edges, new THREE.MeshBasicMaterial({ color: '#237f99',
    transparent: true, opacity: .22, depthWrite: false, side: THREE.DoubleSide }));
}

export function createPhysicalLab(host, kind, models) {
  const fluid = kind === 'liquidity';
  host.classList.add('physics-lab');
  host.innerHTML = `<main class="lab-viewport"><div class="lab-reading"><span></span><output aria-live="off"></output></div></main>
    <aside class="studio-tools lab-tools"><h2>${fluid ? 'Liquidity' : 'Heat dissipation'}</h2>
    <label>3D model <select aria-label="Simulation model" name="model"><option value="">Select a model</option></select></label>
    <button class="pcb-tool" type="button" data-lab="pick-library">Open 3D Modeling</button>
    ${fluid ? `<label>Mode <select aria-label="Liquidity mode" name="mode"><option value="tank">Water tank</option><option value="flow">Through-flow</option></select></label>
      <label>Fluid <select aria-label="Fluid" name="fluid">${options(liquids)}</select></label>
      <fieldset data-lab-mode="tank"><legend>Tank</legend>
        ${range('level', 'Fill level', 24, 86, 1, 62, '%')}${range('immersion', 'Model height', -50, 50, 1, 2, '%')}
        <button class="pcb-tool" type="button" data-lab="disturb">Make a ripple</button>
      </fieldset>
      <fieldset data-lab-mode="flow" hidden><legend>Channel</legend>${range('inlet', 'Inlet speed', .05, 2.5, .05, .45, 'm/s')}
        ${range('particles', 'Inlet particles', 1000, maxFlowDots, 500, initialFlowDots, 'particles')}</fieldset>
      <fieldset><legend>Rotate about center</legend>${range('yaw', 'Yaw', -180, 180, 1, 0, '°')}
        ${range('pitch', 'Pitch', -180, 180, 1, 0, '°')}${range('roll', 'Roll', -180, 180, 1, 0, '°')}</fieldset>` :
    `<label>Material <select aria-label="Thermal material" name="material">${options(thermalMaterials)}</select></label>
      <fieldset><legend>Environment</legend>
        <label>Ambient temperature (°C) <input aria-label="Ambient temperature" name="ambient" type="number" min="-60" max="140" step=".1" value="${airDefaults.ambient}"></label>
        <label>Atmospheric pressure (kPa) <input aria-label="Atmospheric pressure" name="pressure" type="number" min="0" max="150" step=".001" value="${airDefaults.pressure}"></label>
      </fieldset><fieldset><legend>Heat source</legend>${range('power', 'Power', 1, 250, 1, 38, 'W')}
        ${range('spot', 'Spot size', 3, 35, 1, 12, '%')}${range('speed', 'Simulation speed', 1, 18, 1, 5, '×')}</fieldset>`}
    <div class="studio-actions"><button class="pcb-tool" type="button" data-lab="pause" aria-pressed="false">Pause</button>
    <button class="pcb-tool" type="button" data-lab="reset">Reset</button><button class="pcb-tool" type="button" data-lab="fit">Fit view</button></div>
    <div class="lab-legend"><i></i><small><span></span><b></b></small></div>
    <p class="lab-guide">${fluid ? 'Click the tank surface to create ripples. Rotate the model to align it with the stream.' :
      'Hold the left mouse button over the model to apply heat. Release to watch it spread. Right-drag to orbit.'}</p>
    <output class="studio-readout" role="status"></output></aside>`;
  const find = (selector) => host.querySelector(selector);
  const field = (name) => find(`[name="${name}"]`);
  const projectFields = () => host.querySelectorAll('input[name], select[name]:not([name=model])');
  const val = (name) => field(name)?.valueAsNumber;
  const surface = find('.lab-viewport'), readout = find('.lab-reading output'), report = (message = '') => { find('aside output[role=status]').textContent = message; };
  surface.tabIndex = 0;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(fluid ? '#dcefeb' : '#e5f1ed');
  const camera = new THREE.PerspectiveCamera(42, 1, .05, 80);
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
  renderer.domElement.className = 'lab-canvas';
  surface.prepend(renderer.domElement);
  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enableDamping = true; orbit.maxDistance = 11; orbit.minDistance = 1.3;
  if (!fluid) { orbit.mouseButtons.LEFT = null; orbit.mouseButtons.RIGHT = THREE.MOUSE.ROTATE; }
  const light = new THREE.DirectionalLight('#fff8e9', 2.2); light.position.set(1, 3, 2);
  const grid = new THREE.GridHelper(8, 24, '#95b9ac', '#bed8ce'); grid.position.y = -1.02;
  scene.add(light, new THREE.HemisphereLight('#fcfffe', '#416e65', 2), grid);
  const worker = new Worker(new URL('./physicalLabWorker.js', import.meta.url), { type: 'module' });
  let version = 0, running = false, drawing, timer, awaiting, last = 0, paused = false, mode = fluid ? 'tank' : 'heat';
  let part, partInfo, partId, cachedModel, currentMask, result, impulse, heatPoint, leftPressed = false, selection = 0, selectedModelContext;
  const [hx, hy, hz] = thermalDomain.dimensions;
  const heatTex = new THREE.Data3DTexture(new Uint8Array(hx * hy * hz), hx, hy, hz);
  heatTex.format = THREE.RedFormat; heatTex.type = THREE.UnsignedByteType;
  heatTex.minFilter = heatTex.magFilter = THREE.LinearFilter; heatTex.unpackAlignment = 1; heatTex.needsUpdate = true;
  const spot = new THREE.Mesh(new THREE.RingGeometry(.87, 1, 32),
    new THREE.MeshBasicMaterial({ color: '#ffc45a', transparent: true, opacity: .95, side: THREE.DoubleSide, depthTest: false }));
  spot.visible = false; spot.renderOrder = 8; scene.add(spot);
  function box(width, height, depth, colour) {
    const shape = new THREE.BoxGeometry(width, height, depth);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(shape), new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity: .52 }));
    shape.dispose();
    return edges;
  }
  const tank = new THREE.Group(), channel = new THREE.Group();
  tank.add(box(3, 1.8, 2.1, '#4e8688'));
  channel.add(box(3.2, 1.84, 1.92, '#649394'));
  const arrows = [new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1.6, .99, -.85), .58, '#177b87', .15, .12),
    new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(1.1, .99, -.85), .50, '#177b87', .15, .12)];
  channel.add(...arrows);
  const volume = waterSides();
  const top = new THREE.Mesh(new THREE.PlaneGeometry(3, 2.1, 100, 72).rotateX(-Math.PI / 2),
    new THREE.MeshPhysicalMaterial({ color: '#55b6cf', transparent: true, opacity: .44, roughness: .19,
      clearcoat: 1, clearcoatRoughness: .14, depthWrite: false, side: THREE.DoubleSide }));
  volume.renderOrder = 1; top.renderOrder = 2;
  const dots = makePoints(dotRows[0] * dotRows[1], .011, 4);
  let stream, flowCount = 0, flowElapsed = 0;
  tank.add(volume, top, dots.mesh);
  tank.visible = channel.visible = false;
  scene.add(tank, channel);
  const ray = new THREE.Raycaster(), cursor = new THREE.Vector2(), hitPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  function fit() {
    camera.position.set(fluid ? 3.6 : 2.45, fluid ? 2.7 : 1.95, fluid ? 4.0 : 2.6);
    orbit.target.set(0, -.05, 0); orbit.update();
  }
  fit();
  function resize() {
    if (!surface.clientWidth || !surface.clientHeight) return;
    camera.aspect = surface.clientWidth / surface.clientHeight; camera.updateProjectionMatrix();
    renderer.setSize(surface.clientWidth, surface.clientHeight, false);
  }
  new ResizeObserver(resize).observe(surface);
  const lower = () => -.9;
  const waterLine = () => lower() + 1.8 * val('level') / 100;
  function updateTank(data) {
    const [nx, nz] = waterTop, [ex, ez] = dotRows;
    const base = waterLine() + (currentMask?.rise ?? 0), pos = top.geometry.attributes.position;
    const sample = (x, z) => base + (data ? heightAt(data, nx, nz, (x + 1.5) / 3 * (nx - 1), (z + 1.05) / 2.1 * (nz - 1)) : 0);
    const side = volume.geometry.attributes.position;
    for (let i = 1; i < side.count; i += 2) side.setY(i, sample(side.getX(i), side.getZ(i)));
    side.needsUpdate = true;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, sample(pos.getX(i), pos.getZ(i)));
    }
    pos.needsUpdate = true; top.geometry.computeVertexNormals();
    for (let z = 0; z < ez; z++) for (let x = 0; x < ex; x++) {
      const a = x / (ex - 1), b = z / (ez - 1), i = (x + z * ex) * 3;
      const hx = a * (nx - 1), hz = b * (nz - 1), variation = data ? heightAt(data, nx, nz, hx, hz) : 0;
      const solidSurface = currentMask?.wall[Math.round(hx) + Math.round(hz) * nx];
      dots.positions[i] = a * 3 - 1.5; dots.positions[i + 1] = solidSurface ? -8 : base + variation + .018;
      dots.positions[i + 2] = b * 2.1 - 1.05;
      const tint = clamp(.31 + variation * 6.5, .08, .95);
      dots.colors[i] = .055 + tint * .42; dots.colors[i + 1] = .32 + tint * .64; dots.colors[i + 2] = .47 + tint * .48;
    }
    dots.dirty();
  }
  function seedStreams(whole) {
    resizeStream();
    for (let i = 0; i < flowCount; i++) resetPoint(i * 3, whole);
    stream.dirty();
  }
  function resizeStream() {
    const count = val('particles');
    if (!stream) { stream = makePoints(maxFlowDots, .017, 5); channel.add(stream.mesh); }
    for (let i = flowCount; i < count; i++) resetPoint(i * 3, true);
    flowCount = count;
    stream.mesh.geometry.setDrawRange(0, count);
    stream.mesh.material.opacity = clamp(1.1 - count / 325000, .24, .76);
    stream.dirty();
  }
  function resetPoint(i, whole = false) {
    stream.positions[i] = -1.59 + Math.random() * (whole ? 3.17 : .11);
    stream.positions[i + 1] = -.87 + Math.random() * 1.74;
    stream.positions[i + 2] = -.91 + Math.random() * 1.82;
    stream.colors[i] = .03; stream.colors[i + 1] = .52; stream.colors[i + 2] = .68;
  }
  function updateStream(frame, dt) {
    const { dimensions: [nx, ny, nz], min, max } = tunnelDomain;
    const { positions, colors } = stream;
    const worldStep = dt / Math.max(.005, partInfo?.metrePerUnit ?? .055);
    const ranges = max.map((value, i) => value - min[i]);
    const inlet = Math.max(.08, val('inlet'));
    for (let i = 0; i < flowCount * 3; i += 3) {
      const x = (positions[i] - min[0]) * nx / ranges[0] - .5;
      const y = (positions[i + 1] - min[1]) * ny / ranges[1] - .5;
      const z = (positions[i + 2] - min[2]) * nz / ranges[2] - .5;
      const u = fieldAt(frame.u, nx, ny, nz, x, y, z), v = fieldAt(frame.v, nx, ny, nz, x, y, z),
        w = fieldAt(frame.w, nx, ny, nz, x, y, z);
      const index = clamp(Math.round(x), 0, nx - 1) + nx * (clamp(Math.round(y), 0, ny - 1) + ny * clamp(Math.round(z), 0, nz - 1));
      if (currentMask?.solid[index] || positions[i] > 1.59 || positions[i] < -1.6 ||
          positions[i + 1] < -.92 || positions[i + 1] > .92 || positions[i + 2] < -.96 || positions[i + 2] > .96 ||
          Math.random() < .0017 && u < .025) { resetPoint(i); continue; }
      positions[i] += u * worldStep; positions[i + 1] += v * worldStep; positions[i + 2] += w * worldStep;
      const tint = clamp(Math.sqrt(u*u + v*v + w*w) / inlet * .65, .05, 1);
      colors[i] = .035 + tint * .25; colors[i + 1] = .23 + tint * .67; colors[i + 2] = .52 + tint * .45;
    }
    stream.dirty();
  }
  function reset(splash = false) {
    ++version; awaiting = false; result = undefined; impulse = undefined; heatPoint = undefined;
    const domain = fluid ? tunnelDomain : thermalDomain;
    const [nx, ny, nz] = domain.dimensions;
    tank.visible = mode === 'tank'; channel.visible = mode === 'flow';
    const solid = voxelizeLabMesh(partInfo?.geometry, domain, part?.quaternion, part?.position);
    currentMask = { solid };
    const metrePerUnit = partInfo?.metrePerUnit ?? .05;
    let config, splashAt;
    if (mode === 'tank') {
      const [xCount, zCount] = waterTop;
      const wall = new Uint8Array(xCount * zCount);
      const level = waterLine(), yi = clamp(Math.floor((level - domain.min[1]) * ny / (domain.max[1] - domain.min[1])), 0, ny - 1);
      let held = 0;
      for (let i = 0; i < solid.length; i++) if (solid[i] && Math.floor(i / nx) % ny <= yi) held++;
      const voxel = domain.max.reduce((value, max, axis) => value * (max - domain.min[axis]) / domain.dimensions[axis], 1);
      currentMask.rise = clamp(held * voxel / (3 * 2.1), 0, .35);
      const surf = clamp(yi + Math.floor(currentMask.rise * ny / 1.84), 0, ny - 1);
      for (let z = 0; z < zCount; z++) for (let x = 0; x < xCount; x++) {
        const qx = Math.round(x / (xCount - 1) * (nx - 1)), qz = Math.round(z / (zCount - 1) * (nz - 1));
        wall[x + z * xCount] = solid[qx + surf * nx + qz * nx * ny];
      }
      currentMask.wall = wall;
      if (splash && part) splashAt = [xCount * .67, zCount * .54, .046];
      config = { nx: xCount, nz: zCount, wall }; updateTank();
    } else if (mode === 'heat') {
      heatTex.image.data.fill(0); heatTex.needsUpdate = true;
      config = { nx, ny, nz, solid, cellMetres: 1.98 * metrePerUnit / nx, initial: val('ambient') || 0 };
    } else { config = { nx, ny, nz, solid }; seedStreams(true); }
    worker.postMessage({ kind: 'reset', version, mode, config, splash: splashAt });
    updateReadout();
  }
  function displayTemperature(state) {
    const ambient = val('ambient'), span = Math.max(12, state.peak - ambient);
    const data = heatTex.image.data, mask = currentMask.solid;
    const [nx, ny, nz] = thermalDomain.dimensions, slab = nx * ny;
    for (let i = 0; i < data.length; i++) {
      let value = state.data[i];
      if (!mask[i]) {
        let total = 0, count = 0;
        for (const near of [i - 1, i + 1, i - nx, i + nx, i - slab, i + slab]) if (mask[near]) {
          total += state.data[near]; count++;
        }
        if (count) value = total / count;
      }
      data[i] = Math.round(clamp((value - ambient) / span, 0, 1) * 255);
    }
    heatTex.needsUpdate = true;
    find('.lab-legend b').textContent = `${(ambient + span).toFixed(0)} °C`;
  }
  function updateReadout() {
    find('.lab-reading span').textContent = mode === 'tank' ? 'Free surface' : mode === 'flow' ? 'Flow channel' : 'Surface temperature';
    const time = result ? ` · ${result.seconds.toFixed(2)} s` : '';
    if (mode === 'tank') {
      const rise = (currentMask?.rise ?? 0) * (partInfo?.metrePerUnit ?? .05) * 1000;
      readout.textContent = `${(dotRows[0] * dotRows[1]).toLocaleString()} surface dots · rise ${rise.toFixed(2)} mm${time}`;
      find('.lab-legend small span').textContent = 'Trough'; find('.lab-legend b').textContent = 'Crest';
    } else if (mode === 'flow') {
      const liquid = liquids[field('fluid').value] ?? liquids.water;
      const re = liquid.density * val('inlet') * ((partInfo?.millimetres ?? 100) / 1000) / liquid.viscosity;
      readout.textContent = `${val('inlet').toFixed(2)} m/s · ${val('particles').toLocaleString()} particles · Re ≈ ${Math.round(re).toLocaleString()}${time}`;
      find('.lab-legend small span').textContent = 'Slow'; find('.lab-legend b').textContent = 'Fast';
    } else {
      readout.textContent = `Peak ${(result?.peak ?? val('ambient')).toFixed(1)} °C${time}`;
      find('.lab-legend small span').textContent = `${val('ambient')} °C`;
      if (!result) find('.lab-legend b').textContent = `${val('ambient') + 12} °C`;
    }
  }
  worker.onmessage = ({ data }) => {
    if (data.version !== version) return;
    awaiting = false;
    if (data.error) { report(data.error); return; }
    result = data;
    if (mode === 'tank') updateTank(data.data);
    if (mode === 'heat') displayTemperature(data);
    updateReadout();
  };
  function step(now) {
    drawing = undefined;
    if (!running || host.hidden) return;
    orbit.update(); renderer.render(scene, camera);
    const dt = last ? (now - last) / 1000 : .016; last = now;
    if (!paused && result && mode === 'flow') {
      flowElapsed += dt;
      if (flowElapsed >= (flowCount > 80000 ? 1/30 : 1/60)) {
        updateStream(result, Math.min(.07, flowElapsed) * .32); flowElapsed = 0;
      }
    }
    if (!paused && !awaiting && now > (timer || 0) && (mode !== 'heat' || part)) {
      timer = now + 37; awaiting = true;
      const metrePerUnit = partInfo?.metrePerUnit ?? .05;
      const settings = mode === 'tank' ? {
        metrePerUnit, depth: waterLine() - lower(), dx: 3 / (waterTop[0] - 1), dz: 2.1 / (waterTop[1] - 1), impulse,
        damping: .012 + Math.min(.12, (liquids[field('fluid').value]?.viscosity ?? .001) * .08),
      } : mode === 'flow' ? { ...liquids[field('fluid').value], inlet: val('inlet'), cellMetres: (3.2 / tunnelDomain.dimensions[0]) * metrePerUnit }
        : { ambient: val('ambient'), pressure: val('pressure'), material: field('material').value,
          power: leftPressed && heatPoint ? val('power') : 0, source: heatPoint, radius: val('spot') * .22, speed: val('speed') };
      impulse = undefined;
      worker.postMessage({ kind: 'step', version, settings });
    }
    drawing = requestAnimationFrame(step);
  }
  function pose() {
    if (!part || !fluid) return;
    part.rotation.set(THREE.MathUtils.degToRad(val('pitch')), THREE.MathUtils.degToRad(val('yaw')), THREE.MathUtils.degToRad(val('roll')), 'YXZ');
    part.position.y = mode === 'tank' ? val('immersion') / 100 : 0;
    part.updateMatrixWorld(true);
  }
  async function setModel(id, force = false) {
    if (id === partId && part && !force) { pose(); return; }
    const token = ++selection;
    try {
      const geometry = id ? await models.geometry(id) : null;
      if (token !== selection) { geometry?.dispose(); return; }
      if (part) { scene.remove(part); part.geometry.dispose(); part.material.dispose(); }
      part = partInfo = undefined; partId = id;
      if (geometry) {
        partInfo = modelLabScale(geometry);
        part = new THREE.Mesh(partInfo.geometry, fluid ?
          new THREE.MeshStandardMaterial({ color: '#5b7f7b', roughness: .45, metalness: .12, side: THREE.DoubleSide }) : heatMaterial(heatTex));
        scene.add(part); pose();
      }
      reset(Boolean(geometry)); report(geometry || fluid ? '' : 'Select a model from 3D Modeling.');
    } catch (error) { report(error.message); }
  }
  async function refresh() {
    try {
      const current = await models.list();
      const select = field('model');
      select.replaceChildren(new Option('Select a model', ''), ...current.bodies.map(({ id, name }) => new Option(name, id)));
      selectedModelContext = current.revision;
      const id = current.bodies.some((body) => body.id === cachedModel) ? cachedModel :
        current.bodies.some((body) => body.id === partId) ? partId : current.selected || current.bodies[0]?.id || '';
      select.value = id;
      const refreshGeometry = refresh.lastRevision !== selectedModelContext;
      refresh.lastRevision = selectedModelContext;
      await setModel(id, refreshGeometry);
    } catch (error) { report(error.message); }
  }
  function hit(event) {
    const r = renderer.domElement.getBoundingClientRect();
    cursor.set(2 * (event.clientX - r.left) / r.width - 1, 1 - 2 * (event.clientY - r.top) / r.height);
    ray.setFromCamera(cursor, camera);
    return part && ray.intersectObject(part, false)[0];
  }
  function aim(event) {
    const target = hit(event);
    spot.visible = Boolean(target);
    if (!target || !part) { heatPoint = undefined; return; }
    const local = part.worldToLocal(target.point.clone());
    heatPoint = local.toArray().map((n, axis) => (n - thermalDomain.min[axis]) * thermalDomain.dimensions[axis] /
      (thermalDomain.max[axis] - thermalDomain.min[axis]) - .5);
    const normal = target.face.normal.clone().transformDirection(part.matrixWorld);
    const radius = val('spot') * .011;
    spot.position.copy(target.point).addScaledVector(normal, .013);
    spot.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    spot.scale.setScalar(radius);
  }
  let pointerStart;
  const canvas = renderer.domElement;
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    pointerStart = [event.clientX, event.clientY];
    if (fluid) return;
    aim(event); leftPressed = Boolean(heatPoint);
    if (leftPressed) { canvas.setPointerCapture(event.pointerId); event.stopImmediatePropagation(); }
  }, true);
  canvas.addEventListener('pointermove', (event) => { if (!fluid) aim(event); });
  canvas.addEventListener('pointerleave', () => { if (!leftPressed) spot.visible = false; });
  canvas.addEventListener('pointerup', (event) => {
    leftPressed = false;
    if (!fluid || mode !== 'tank' || event.button || !pointerStart ||
        Math.hypot(event.clientX - pointerStart[0], event.clientY - pointerStart[1]) > 5) return;
    hit(event);
    hitPlane.constant = -(waterLine() + (currentMask?.rise ?? 0));
    const point = ray.ray.intersectPlane(hitPlane, initialPoint());
    if (point && Math.abs(point.x) < 1.5 && Math.abs(point.z) < 1.05) impulse = [
      (point.x + 1.5) / 3 * (waterTop[0] - 1), (point.z + 1.05) / 2.1 * (waterTop[1] - 1), .076,
    ];
  });
  for (const event of ['pointercancel', 'lostpointercapture']) canvas.addEventListener(event, () => { leftPressed = false; });
  window.addEventListener('blur', () => { leftPressed = false; });

  function syncFields() {
    for (const input of host.querySelectorAll('input[data-unit]')) find(`[data-value="${input.name}"]`).textContent = input.value + ' ' + input.dataset.unit;
    for (const node of host.querySelectorAll('[data-lab-mode]')) node.hidden = node.dataset.labMode !== mode;
    host.dataset.labMode = mode;
    updateReadout();
  }
  let rebuildDelay;
  host.addEventListener('input', ({ target }) => {
    if (target.type !== 'range') return;
    if (fluid && target.name === 'particles' && mode === 'flow') resizeStream();
    syncFields();
    if (!fluid || !['yaw', 'pitch', 'roll', 'level', 'immersion'].includes(target.name)) return;
    pose();
    clearTimeout(rebuildDelay); rebuildDelay = setTimeout(() => reset(mode === 'tank' && Boolean(part)), 140);
  });
  host.addEventListener('change', ({ target }) => {
    if (target.name === 'model') { cachedModel = target.value; void setModel(target.value); }
    if (target.name === 'mode') { mode = target.value; pose(); syncFields(); reset(true); }
    if (target.type === 'number' && !target.checkValidity()) target.value = target.name === 'ambient' ? airDefaults.ambient : airDefaults.pressure;
    updateReadout();
  });
  function pause() {
    paused = !paused;
    const control = find('[data-lab=pause]');
    control.textContent = paused ? 'Resume' : 'Pause'; control.setAttribute('aria-pressed', String(paused));
  }
  host.addEventListener('click', (event) => {
    const action = event.target.closest('[data-lab]')?.dataset.lab;
    if (action === 'pick-library') models.open();
    if (action === 'pause') pause();
    if (action === 'reset') reset(false);
    if (action === 'fit') fit();
    if (action === 'disturb') { impulse = [waterTop[0] * .32, waterTop[1] * .46, .086]; if (paused) pause(); }
  });
  host.addEventListener('keydown', (event) => {
    if (event.code === 'Space' && !event.target.matches('button,input,textarea,select')) { event.preventDefault(); pause(); }
  });
  return {
    show() {
      running = true; resize(); syncFields();
      if (!currentMask) reset();
      void refresh();
      if (!drawing) drawing = requestAnimationFrame(step);
    },
    hide() { running = false; leftPressed = false; spot.visible = false; cancelAnimationFrame(drawing); drawing = undefined; },
    refreshModel() { if (running) void refresh(); },
    capture() { renderer.render(scene, camera); return grabCanvas(renderer.domElement); },
    snapshot() { return { selection: partId ?? cachedModel, controls: Object.fromEntries([...projectFields()]
      .map((input) => [input.name, input.value])) }; },
    load(data) {
      cachedModel = data?.selection;
      for (const input of projectFields()) {
        const previous = input.defaultValue || input.options?.[0]?.value;
        input.value = typeof data?.controls?.[input.name] === 'string' ? data.controls[input.name] : previous;
        if (!input.value || !input.checkValidity()) input.value = previous;
      }
      mode = fluid ? field('mode').value : 'heat'; syncFields();
      partId = undefined; ++selection; if (running) void refresh();
    },
  };
}
