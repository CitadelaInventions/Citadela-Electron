import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export function createCncDesignView3d(container) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#e5eeec');
  const camera = new THREE.PerspectiveCamera(42, 1, .05, 20000);
  camera.up.set(0, 0, 1);
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-label', '3D CNC design');
  container.append(canvas);
  const controls = new OrbitControls(camera, canvas);
  controls.mouseButtons.LEFT = null;
  controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
  controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN;
  controls.maxPolarAngle = Math.PI * .48;
  const stockRoot = new THREE.Group();
  const objects = new THREE.Group();
  scene.add(stockRoot, objects);
  let stock;
  let stockKey;
  const ray = new THREE.Raycaster();
  const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1));
  const cursor = new THREE.Vector2();

  function clear(group) {
    for (const child of [...group.children]) {
      child.geometry.dispose();
      child.material.dispose();
      child.removeFromParent();
    }
  }

  function render() {
    if (!container.clientWidth || !container.clientHeight) return;
    renderer.render(scene, camera);
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = container;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    render();
  }

  function fit() {
    if (!stock) return;
    const { width, height } = stock;
    const span = Math.max(width, height, width / Math.max(.25, camera.aspect));
    controls.target.set(width / 2, height / 2, 0);
    camera.position.copy(controls.target).add(new THREE.Vector3(.6, -.78, 1.48).multiplyScalar(span));
    controls.update();
    render();
  }

  function update(settings, drawings) {
    stock = settings;
    const { width, height, thickness } = settings;
    const key = [width, height, thickness].join('/');
    const changed = key !== stockKey;
    if (changed) {
      stockKey = key;
      clear(stockRoot);
      const material = new THREE.MeshBasicMaterial({ color: '#b5c9b6', transparent: true, opacity: .43, depthWrite: false });
      const board = new THREE.Mesh(new THREE.BoxGeometry(width, height, thickness), material);
      board.position.set(width / 2, height / 2, -thickness / 2);
      stockRoot.add(board);
      const edge = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0), new THREE.Vector3(width, 0, 0),
        new THREE.Vector3(width, height, 0), new THREE.Vector3(0, height, 0),
      ]), new THREE.LineBasicMaterial({ color: '#42726a' }));
      stockRoot.add(edge);
    }
    clear(objects);
    for (const { item, layers, selected } of drawings) {
      const surfaceLines = [];
      const depthLines = [];
      for (const layer of layers) for (const path of layer.paths) {
        const z = -item.depth * layer.fraction;
        if (path.length === 1) {
          const [{ x, y }] = path;
          surfaceLines.push(x - .5, y, .025, x + .5, y, .025, x, y - .5, .025, x, y + .5, .025);
          depthLines.push(x, y, .025, x, y, z);
          continue;
        }
        const count = layer.closed ? path.length : path.length - 1;
        for (let i = 0; i < count; i += 1) {
          const from = path[i], to = path[(i + 1) % path.length];
          surfaceLines.push(from.x, from.y, .025, to.x, to.y, .025);
          depthLines.push(from.x, from.y, z, to.x, to.y, z);
        }
        depthLines.push(path[0].x, path[0].y, .025, path[0].x, path[0].y, z);
      }
      for (const [points, color, opacity] of [
        [surfaceLines, selected ? '#0c58af' : '#16766b', 1], [depthLines, selected ? '#0c58af' : '#a0582c', .66],
      ]) {
        if (!points.length) continue;
        const lines = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position',
          new THREE.Float32BufferAttribute(points, 3)),
        new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthTest: false }));
        objects.add(lines);
      }
    }
    if (changed) fit();
    else render();
  }

  function point(event) {
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return null;
    cursor.set(2 * (event.clientX - bounds.left) / bounds.width - 1,
      1 - 2 * (event.clientY - bounds.top) / bounds.height);
    ray.setFromCamera(cursor, camera);
    return ray.ray.intersectPlane(plane, new THREE.Vector3());
  }
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  controls.addEventListener('change', render);
  return { canvas, point, update, fit, resize,
    dispose() {
      observer.disconnect();
      controls.dispose();
      clear(stockRoot);
      clear(objects);
      renderer.dispose();
      canvas.remove();
    },
  };
}
