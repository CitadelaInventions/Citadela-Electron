import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createSchematicView } from './schematicView.js';
import { createDraftSimulation } from './aiCircuitChecks.js';
import { schematicDiff } from './schematicDiff.js';
import { designGeometry } from './cncDesignModel.js';
import { pcbDocumentImage, planningDocumentImage, mechanicalDocumentImage, toolpathDocumentImage } from './workspaceMedia.js';
import { fileText } from './documentationSources.js';
import { readBuilderFile as read } from './projectBuilderSession.js';

function node(tag, label, parent) {
  const element = document.createElement(tag); element.textContent = label;
  parent.append(element); return element;
}

function modelView(host, meshes) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  const world = new THREE.Scene(), group = new THREE.Group();
  const camera = new THREE.PerspectiveCamera(39, 1, .05, 100000);
  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enableDamping = false;
  world.add(group, new THREE.HemisphereLight('#ffffff', '#426b69', 2));
  const light = new THREE.DirectionalLight('#ffffff', 2.4); light.position.set(1, 2, 1);
  world.add(light);
  for (const [index, { positions, indices, zUp }] of meshes.entries()) {
    const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(zUp ? positions.slice() : positions, 3));
    if (indices) geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeVertexNormals();
    if (zUp) geometry.rotateX(-Math.PI / 2);
    group.add(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: ['#409b92', '#8caeb7', '#558397'][index % 3],
      roughness: .48, side: THREE.DoubleSide })));
  }
  const bounds = new THREE.Box3().setFromObject(group), center = bounds.getCenter(new THREE.Vector3());
  const distance = Math.max(12, bounds.getSize(new THREE.Vector3()).length() * 1.33);
  camera.position.copy(center).add(new THREE.Vector3(.9, .8, 1.4).normalize().multiplyScalar(distance));
  orbit.target.copy(center); orbit.update();
  renderer.domElement.setAttribute('aria-label', 'Interactive draft solid preview');
  host.append(renderer.domElement);
  const draw = () => renderer.render(world, camera);
  const observer = new ResizeObserver(() => {
    if (host.clientWidth < 2 || host.clientHeight < 2) return;
    camera.aspect = host.clientWidth / host.clientHeight; camera.updateProjectionMatrix();
    renderer.setSize(host.clientWidth, host.clientHeight); draw();
  });
  observer.observe(host); orbit.addEventListener('change', draw);
  return () => {
    observer.disconnect(); orbit.dispose();
    for (const child of group.children) { child.geometry.dispose(); child.material.dispose(); }
    renderer.dispose(); renderer.forceContextLoss();
  };
}

function visualizeAssembly(host, data) {
  if (!data?.parts?.length) return;
  const [canvas, ns] = [document.createElementNS('http://www.w3.org/2000/svg', 'svg'), 'http://www.w3.org/2000/svg'];
  const dots = new Map(data.parts.map((part) => [part.id, [part.position[0], part.position[2]]]));
  const x = [...dots.values()].map((item) => item[0]), y = [...dots.values()].map((item) => item[1]);
  const scale = Math.max(1, (Math.max(...x) - Math.min(...x)) / 500, (Math.max(...y) - Math.min(...y)) / 260);
  const display = (id) => [(dots.get(id)[0] - Math.min(...x)) / scale + 35, (dots.get(id)[1] - Math.min(...y)) / scale + 35];
  canvas.setAttribute('viewBox', '0 0 640 330'); canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', 'Assembly placement and joint map');
  const draw = (kind, attributes) => {
    const element = document.createElementNS(ns, kind);
    Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
    canvas.append(element); return element;
  };
  for (const joint of data.joints) {
    if (!dots.has(joint.a) || !dots.has(joint.b)) continue;
    const [x1, y1] = display(joint.a), [x2, y2] = display(joint.b);
    draw('line', { x1, y1, x2, y2, stroke: '#29857e', 'stroke-width': 3 });
  }
  for (const part of data.parts) {
    const [cx, cy] = display(part.id);
    draw('circle', { cx, cy, r: 7, fill: part.anchored ? '#1b5b59' : '#63a69c' });
    draw('text', { x: cx + 10, y: cy + 6, fill: '#173d3a', 'font-size': 14 }).textContent = part.name || part.ref;
  }
  host.append(canvas);
}

export function projectBuilderPreview(host, detail) {
  let release;
  return {
    clear() { release?.(); release = undefined; host.replaceChildren(); detail.replaceChildren(); },
    show(view, files, baseline, entry) {
      this.clear();
      const readCircuit = (source) => read(source, 'circuits/schematic.json', { components: [], wires: [] });
      if (view === 'schematic') {
        const draft = readCircuit(files);
        const stage = node('div', '', host); stage.className = 'builder-schematic';
        const diagram = createSchematicView(stage);
        diagram.setDocument(draft); diagram.resetView();
        const sim = createDraftSimulation(draft);
        const watch = setInterval(() => { try { diagram.setAnalysis(sim.step(1 / 60)); } catch { clearInterval(watch); } }, 120);
        release = () => { clearInterval(watch); diagram.dispose(); };
        for (const [kind, changes] of Object.entries(schematicDiff(readCircuit(baseline), draft))) {
          if (changes.length) node('p', kind + ' · ' + changes.slice(0, 7).map(({ text }) => text).join(' · '), detail);
        }
      } else if (entry?.meshes?.length) release = modelView(host, entry.meshes);
      else if (view === 'assembly') visualizeAssembly(host, read(files, 'assembly/machine.json'));
      else {
        const code = view === 'ide' && fileText(files[read(files, 'ide/settings.json')?.language === 'python' ? 'ide/main.py' : 'ide/Sketch.ino']);
        let image;
        if (view === 'pcb') image = pcbDocumentImage({ ...readCircuit(files), pcb: read(files, 'pcb/board.json') });
        if (view === 'planning') image = planningDocumentImage(read(files, 'planning/board.json'));
        if (view === 'mechanical') image = mechanicalDocumentImage(read(files, 'mechanical/gear-train.json')?.gears);
        if (view === 'plotter') image = toolpathDocumentImage(read(files, 'plotter/paper.json')?.strokes ?? []);
        if (view === 'designer') image = toolpathDocumentImage((read(files, 'cnc/design.json')?.items ?? []).flatMap((item) =>
          designGeometry(item).flatMap(({ paths, closed }) => paths.map((path) => closed ? [...path, path[0]] : path))));
        if (code) node('pre', code, host);
        else if (image) {
          const frame = node('img', '', host); frame.alt = 'Draft ' + view;
          void Promise.resolve(image).then((source) => { if (source && frame.isConnected) frame.src = source; }).catch(() => {
            frame.alt = 'Draft image unavailable';
          });
        }
        else if (view === 'documentation') {
          const article = node('article', '', host);
          for (const item of read(files, 'documentation/document.json')?.items ?? []) {
            if (item.kind === 'heading' || item.kind === 'text') node(item.kind === 'heading' ? 'h3' : 'p', item.title || item.text, article);
          }
        } else node('p', entry?.label || 'Select a workspace to inspect the draft.', host);
      }
    },
  };
}
