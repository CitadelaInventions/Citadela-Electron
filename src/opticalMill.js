import { parseGcode } from './gcodePreview.js';
import { planOpticalSweep } from './opticalSweep.js';
import { boardRectangle, detectBoardEdges, matchBoardEdges } from './opticalBoardEdges.js';
import { fitOpticalAlignment, unchangedAlignment, opticalPoint, opticalCameraOffset, opticalCutPaths, opticalFrame,
  sameOpticalFrame, inspectionSamples, inspectGroove, opticalSections, makeOpticalProgram } from './opticalMillModel.js';

const storageKey = 'citadela-optical-settings';
const svgNs = 'http://www.w3.org/2000/svg';
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const coord = (value) => Number.isFinite(value) ? value.toFixed(3) : '—';
const id = (name) => document.getElementById(`optical${name}`);
const inside = (value, range) => range && value >= range.min && value <= range.max;
const pointText = ({ x, y }) => `X ${coord(x)} · Y ${coord(y)}`;
const cancelMessage = 'Optical motion stopped.';

export function createOpticalMill({ command, subscribe, getProgram, previewProgram, openMachine }) {
  const video = id('Video'), overlay = id('Overlay'), viewfinder = id('Viewfinder'), map = id('Plan');
  const form = id('Settings');
  const controlButtons = [...document.querySelectorAll('[data-optical-control]')];
  function showControls(name) {
    id('Viewport').dataset.controls = name;
    for (const button of controlButtons) button.setAttribute('aria-pressed', String(button.dataset.opticalControl === name));
  }
  for (const button of controlButtons) button.addEventListener('click', () => showControls(button.dataset.opticalControl));
  const dialogs = [...document.querySelectorAll('[data-optical-dialog]')].map((button) => {
    const dialog = document.getElementById(button.dataset.opticalDialog);
    button.addEventListener('click', () => dialog.showModal());
    return dialog;
  });
  const distort = () => {
    if (!video.videoWidth || !viewfinder.clientWidth || !viewfinder.clientHeight) return;
    const scale = Math.min(viewfinder.clientWidth / video.videoWidth, viewfinder.clientHeight / video.videoHeight);
    viewfinder.style.setProperty('--video-width', Math.floor(video.videoWidth * scale) + 'px');
    viewfinder.style.setProperty('--video-height', Math.floor(video.videoHeight * scale) + 'px');
  };
  new ResizeObserver(distort).observe(viewfinder);
  video.addEventListener('loadedmetadata', distort);
  for (const action of ['Sweep', 'PickA', 'PickB']) id(action).addEventListener('click', () => {
    for (const dialog of dialogs) if (dialog.open) dialog.close();
  });

  const pixels = document.createElement('canvas');
  const camera = pixels.getContext('2d', { willReadFrequently: true });
  const cross = overlay.getContext('2d');
  const reference = ['A', 'B'].map((key) => ({ key, x: id(`${key}X`), y: id(`${key}Y`), capture: null }));
  const axisJog = [...document.querySelectorAll('[data-optical-jog]')];
  const keepDisabled = ['CameraToggle', 'UseLoaded', 'File', 'Center', 'PickA', 'PickB', 'CaptureA', 'CaptureB', 'Align',
    'UseWorkSystem', 'JogCursor', 'Test', 'Start', 'Repair', 'Mill', 'DetectEdges', 'NextCorner', 'AcceptEdges',
    'EdgeX', 'EdgeY', 'EdgeAngle', 'StockW', 'StockH', 'StockX', 'StockY', 'Sweep', 'SweepBounds', 'CurrentScanZ',
    'SweepMinX', 'SweepMinY', 'SweepMaxX', 'SweepMaxY'].map(id);
  let state, stream, cameraAttempt = 0, visible = false, drawing, alignment, frame, pick = null, target = null;
  let alignedView = false, clipDot, cameraDot;
  let crosshair = { x: .5, y: .5 };
  let active, calibration, review = [], completed = false;
  let detected, proposed, acceptedStock, edgeError = '', corner = 0;
  const selected = new Set();
  const unroll = (error) => String(error?.message ?? error).replace(/^Error invoking remote method .*?: Error: /, '');

  function report(message, error = false) {
    const output = id('Status');
    output.textContent = message;
    output.classList.toggle('is-error', error);
  }

  function fields(validate = false) {
    if (validate && !form.reportValidity()) throw new Error('Review the optical settings.');
    return Object.fromEntries([...form.elements].map((input) => [input.name, input.type === 'checkbox'
      ? input.checked : input.type === 'number' ? input.valueAsNumber : input.value]));
  }

  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || '{}');
    for (const [key, value] of Object.entries(saved)) {
      const input = form.elements.namedItem(key);
      if (!input || value == null) continue;
      if (input.type === 'checkbox') input.checked = value;
      else input.value = value;
    }
  } catch { /* use initial calibration fields */ }

  function clearReview() {
    review = [];
    completed = false;
    selected.clear();
    id('Evidence').hidden = true;
    id('Results').replaceChildren();
    id('Progress').value = 0;
  }

  function clearEdges() {
    detected = proposed = null;
    acceptedStock = null;
    edgeError = '';
  }

  function clearAlignment() {
    clearEdges();
    alignment = null;
    alignedView = false;
    calibration = null;
    frame = null;
    target = null;
    pick = null;
    for (const marker of reference) marker.capture = null;
    clearReview();
    repaint();
  }

  function cameraAt(work, setup = fields()) {
    if (!work) return null;
    const offset = opticalCameraOffset(setup, crosshair, overlay.width, overlay.height);
    return { x: work.x + offset.x, y: work.y + offset.y };
  }

  function transformedPlanPoint(point) {
    return alignment ? opticalPoint(alignment, point) : point;
  }

  function updateMachine() {
    const setup = fields();
    id('Position').textContent = state?.connected
      ? `${state.state} · ${state.workSystem ?? 'Work'} · X ${coord(state.work?.x)} Y ${coord(state.work?.y)} Z ${coord(state.work?.z)}`
      : 'CNC disconnected';
    const valid = state?.work && alignedView;
    if (clipDot) {
      clipDot.style.display = valid ? '' : 'none';
      clipDot.setAttribute('cx', state?.work?.x ?? 0);
      clipDot.setAttribute('cy', -(state?.work?.y ?? 0));
    }
    if (cameraDot) {
      const at = cameraAt(state?.work, setup);
      cameraDot.style.display = valid ? '' : 'none';
      cameraDot.setAttribute('cx', at?.x ?? 0);
      cameraDot.setAttribute('cy', -(at?.y ?? 0));
    }
  }

  function updateActions() {
    const locked = Boolean(active);
    for (const element of [...keepDisabled, ...axisJog, ...form.elements]) element.disabled = locked;
    id('Review').disabled = locked || !review.length;
    id('Review').textContent = review.length ? `Review flagged points (${review.length})` : 'Review flagged points';
    const ready = Boolean(!locked && opticalFrame(state) && state?.state === 'Idle' && !state?.busy && state?.spindle === 0);
    for (const button of axisJog) button.disabled ||= !ready;
    id('Stop').disabled = !active;
    id('UseLoaded').disabled ||= !getProgram();
    id('Device').disabled = locked;
    id('Center').disabled ||= !stream;
    for (const mark of reference) {
      id(`Pick${mark.key}`).disabled ||= !drawing;
      id(`Capture${mark.key}`).disabled ||= !ready || !stream || !drawing;
      id(`Read${mark.key}`).textContent = mark.capture ? pointText(mark.capture.point) : '—';
    }
    id('Align').disabled ||= reference.some(({ capture }) => !capture);
    const activeSystem = opticalFrame(state)?.workSystem;
    id('UseWorkSystem').textContent = activeSystem ? `Use current ${activeSystem}` : 'Use current work offset';
    id('UseWorkSystem').disabled ||= !drawing || !ready || Boolean(drawing?.workSystem && drawing.workSystem !== activeSystem);
    id('UseWorkSystem').title = drawing?.workSystem && drawing.workSystem !== activeSystem
      ? `This file uses ${drawing.workSystem}. Detect the board edges or capture reference marks to align it in the active work offset.` : '';
    const alignedSystem = frame?.workSystem ?? activeSystem;
    id('PlanAligned').textContent = alignedSystem ? `Aligned ${alignedSystem}` : 'Aligned workspace';
    id('DetectEdges').disabled ||= !ready;
    id('Sweep').disabled ||= !ready;
    id('SweepBounds').disabled ||= !ready;
    id('CurrentScanZ').disabled ||= !ready;
    id('DetectEdges').title = ready ? '' : 'Connect an idle, homed controller and stop the spindle.';
    id('NextCorner').disabled ||= !detected;
    id('AcceptEdges').disabled ||= !ready || !proposed || !sameOpticalFrame(detected?.frame, opticalFrame(state));
    id('EdgeStatus').textContent = edgeError || (detected
      ? `Detected ${coord(detected.rectangle.width)} × ${coord(detected.rectangle.height)} mm · corner ${corner + 1} of 4. Review the orange outline before accepting.`
      : 'Fit all four edges in the camera view. Use a plain, contrasting background.');
    id('JogCursor').disabled ||= !ready || !target || !stream;
    id('Test').disabled ||= !stream || !drawing;
    id('Start').disabled ||= !ready || !alignment || !stream || !calibration;
    id('Repair').disabled ||= !ready || !completed || !selected.size || !alignment;
    id('Mill').disabled ||= !ready || !alignment || !drawing;
    id('PlanAligned').disabled = !alignment && !detected;
    id('AlignmentState').textContent = alignment ? alignment === unchangedAlignment
      ? `Using current ${frame?.workSystem} program coordinates.`
      : `Rotated ${(alignment.angle * 180 / Math.PI).toFixed(2)}° · mark spacing error ${alignment.error.toFixed(2)} mm`
      : 'No alignment applied.';
    id('PlanHint').textContent = pick ? `Click the programmed location for mark ${pick}.`
      : target ? `Camera target · ${pointText(target)}`
        : drawing ? alignedView ? 'Click the aligned plan to choose a camera target.' : 'Programmed isolation paths and board marks.'
          : 'Use the program loaded in CNC or open an isolation file.';
  }

  function svg(name, attributes) {
    const node = document.createElementNS(svgNs, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    map.append(node);
    return node;
  }

  function renderPlan() {
    map.replaceChildren();
    clipDot = cameraDot = null;
    if (!drawing && (!detected || !alignedView)) { map.setAttribute('viewBox', '0 0 160 80'); return; }
    const transform = proposed?.alignment ?? alignment;
    const aligned = alignedView && transform;
    const planTransform = aligned ? (point) => opticalPoint(transform, point) : (point) => point;
    const outline = (proposed?.stock.corners ?? acceptedStock ?? drawing?.outline ?? []).map(planTransform);
    const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    const addToBounds = ({ x, y }) => {
      bounds.minX = Math.min(bounds.minX, x); bounds.maxX = Math.max(bounds.maxX, x);
      bounds.minY = Math.min(bounds.minY, y); bounds.maxY = Math.max(bounds.maxY, y);
    };
    for (const point of outline) addToBounds(point);
    const observed = alignedView ? detected?.rectangle.corners : null;
    for (const point of observed ?? []) addToBounds(point);
    const paths = (drawing?.paths ?? []).map(({ points }) => points.map((point) => {
      const world = planTransform(point);
      addToBounds(world);
      return world;
    }));
    const frameWidth = Math.max(bounds.maxX - bounds.minX, 2);
    const frameHeight = Math.max(bounds.maxY - bounds.minY, 2);
    const margin = Math.max(frameWidth, frameHeight) * .075 + .65;
    map.setAttribute('viewBox', [bounds.minX - margin, -bounds.maxY - margin, frameWidth + margin * 2, frameHeight + margin * 2].join(' '));
    if (outline.length > 2) svg('polygon', { class: 'optical-outline', points: outline.map(({ x, y }) => `${x},${-y}`).join(' ') });
    if (observed) svg('polygon', { class: 'optical-detected-edge', points: observed.map(({ x, y }) => `${x},${-y}`).join(' ') });
    const trail = paths.map((points) => points.map(({ x, y }, index) => `${index ? 'L' : 'M'}${coord(x)} ${coord(-y)}`).join(' ')).join('');
    svg('path', { class: 'optical-toolpath', d: trail });
    const dotSize = Math.max(frameWidth, frameHeight) * .008 + .18;
    if (observed) svg('circle', { class: 'optical-corner', cx: observed[corner].x, cy: -observed[corner].y, r: dotSize * 1.15 });
    for (const mark of reference) {
      if (!Number.isFinite(mark.x.valueAsNumber) || !Number.isFinite(mark.y.valueAsNumber)) continue;
      const point = aligned && mark.capture?.point || planTransform({ x: mark.x.valueAsNumber, y: mark.y.valueAsNumber });
      svg('circle', { class: 'optical-fiducial', cx: point.x, cy: -point.y, r: dotSize * 1.15 });
      svg('text', { class: 'optical-reference-label', x: point.x + dotSize * 1.65, y: -point.y - dotSize * .45,
        'font-size': dotSize * 2.0 }).textContent = mark.key;
    }
    for (const item of review) {
      if (item.state === 'pass') continue;
      const point = planTransform(item.sample);
      svg('circle', { class: selected.has(item.sample.id) ? 'optical-selected' : 'optical-flag',
        cx: point.x, cy: -point.y, r: dotSize * .65 });
    }
    if (aligned && target) svg('circle', { class: 'optical-target', cx: target.x, cy: -target.y, r: dotSize });
    clipDot = svg('circle', { class: 'optical-tool-position', r: dotSize * .7 });
    cameraDot = svg('circle', { class: 'optical-camera-position', r: dotSize });
    updateMachine();
  }

  function drawCrosshair() {
    const { width, height } = overlay;
    cross.clearRect(0, 0, width, height);
    const x = width * crosshair.x, y = height * crosshair.y;
    cross.strokeStyle = '#42f7ce';
    cross.lineWidth = Math.max(1.7, width / 650);
    cross.shadowColor = '#102023';
    cross.shadowBlur = 3;
    cross.beginPath();
    const arm = Math.max(22, width * .042);
    for (const sign of [-1, 1]) {
      cross.moveTo(x + sign * 5, y); cross.lineTo(x + sign * arm, y);
      cross.moveTo(x, y + sign * 5); cross.lineTo(x, y + sign * arm);
    }
    cross.stroke();
    if (detected?.image && state?.work && Math.hypot(state.work.x - detected.work.x, state.work.y - detected.work.y) < .02) {
      cross.strokeStyle = '#ffbf69';
      cross.beginPath();
      for (const [index, point] of detected.image.corners.entries()) {
        if (index) cross.lineTo(point.x, point.y); else cross.moveTo(point.x, point.y);
      }
      cross.closePath();
      cross.stroke();
    }
  }

  function repaint() {
    id('PlanNormal').setAttribute('aria-pressed', String(!alignedView));
    id('PlanAligned').setAttribute('aria-pressed', String(alignedView));
    id('PlanNormal').classList.toggle('is-active', !alignedView);
    id('PlanAligned').classList.toggle('is-active', alignedView);
    renderPlan();
    if (stream) drawCrosshair();
    updateActions();
  }

  function importProgram({ file, program, surface, outline }) {
    const measured = detected;
    drawing = { file, ...opticalCutPaths(program, surface), outline: Array.isArray(outline) ? outline : [], workSystem: program.workSystem };
    alignedView = false;
    clearAlignment();
    if (measured && sameOpticalFrame(measured.frame, opticalFrame(state))) {
      detected = measured;
      frame = measured.frame;
      proposeEdges();
    }
    reference.forEach((mark) => { mark.x.value = mark.y.value = ''; });
    const count = drawing.paths.length;
    id('Source').textContent = `${file} · ${count} passes${drawing.skipped ? ` · ${drawing.skipped} ramp or drill moves skipped` : ''}`;
    repaint();
    report('Detect board edges, capture reference marks, or confirm the existing work offset.');
  }
  id('UseLoaded').addEventListener('click', () => {
    try { importProgram(getProgram()); } catch (error) { report(unroll(error), true); }
  });
  id('File').addEventListener('change', async (event) => {
    try {
      const file = event.target.files[0];
      if (!file) return;
      const { fileSurface: surface } = fields(true);
      if (file.size > 10_000_000) throw new Error('Choose a G-code file up to 10 MB.');
      const program = parseGcode(await file.text(), { start: { x: 0, y: 0, z: surface } });
      importProgram({ program, file: file.name, surface });
    } catch (error) { report(unroll(error), true); }
    finally { event.target.value = ''; }
  });

  async function devices() {
    const picker = id('Device');
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const preferred = picker.value || stream?.getVideoTracks()[0]?.getSettings().deviceId;
    const list = (await navigator.mediaDevices.enumerateDevices()).filter(({ kind }) => kind === 'videoinput');
    picker.replaceChildren(new Option('Default camera', ''), ...list.map(({ label, deviceId }, index) =>
      new Option(label || `Camera ${index + 1}`, deviceId)));
    if (list.some(({ deviceId }) => deviceId === preferred)) picker.value = preferred;
  }

  function stopCamera() {
    cameraAttempt += 1;
    const previous = stream;
    stream = null;
    video.srcObject = null;
    previous?.getTracks().forEach((track) => track.stop());
    id('CameraToggle').textContent = 'Start camera';
    id('CameraEmpty').hidden = false;
    viewfinder.classList.remove('has-camera');
    calibration = null;
    updateActions();
  }

  async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Open the desktop app and enable camera access in Windows.');
    const device = id('Device').value;
    const attempt = ++cameraAttempt;
    const capture = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
      ...(device && { deviceId: { exact: device } }), width: { ideal: 1280 }, height: { ideal: 720 },
    } });
    if (attempt !== cameraAttempt || !visible) { capture.getTracks().forEach((track) => track.stop()); return; }
    stream = capture;
    video.srcObject = capture;
    stream.getVideoTracks()[0].addEventListener('ended', () => {
      if (stream !== capture) return;
      stopOperation();
      stopCamera();
      report('The camera disconnected. The inspection was stopped.', true);
    });
    await video.play();
    if (attempt !== cameraAttempt) return;
    overlay.width = video.videoWidth;
    overlay.height = video.videoHeight;
    drawCrosshair();
    viewfinder.classList.add('has-camera');
    distort();
    id('CameraEmpty').hidden = true;
    id('CameraToggle').textContent = 'Stop camera';
    await devices();
    updateActions();
  }
  id('CameraToggle').addEventListener('click', async () => {
    if (stream) { stopCamera(); return; }
    try { await startCamera(); } catch (error) { stopCamera(); report(`Camera · ${unroll(error)}`, true); }
  });
  id('Device').addEventListener('change', async () => {
    if (!stream) return;
    stopCamera();
    clearAlignment();
    try { await startCamera(); } catch (error) { stopCamera(); report(`Camera · ${unroll(error)}`, true); }
  });
  navigator.mediaDevices?.addEventListener('devicechange', () => { if (visible) void devices().catch(() => {}); });
  function setCrosshair(x, y) {
    if (!stream || active) return;
    crosshair = { x: Math.max(.03, Math.min(.97, x)), y: Math.max(.03, Math.min(.97, y)) };
    drawCrosshair();
    calibration = null;
    repaint();
    report('Crosshair moved. Test a known cut again before scanning.');
  }
  overlay.addEventListener('pointerdown', (event) => {
    const bounds = overlay.getBoundingClientRect();
    setCrosshair((event.clientX - bounds.left) / bounds.width, (event.clientY - bounds.top) / bounds.height);
  });
  overlay.addEventListener('keydown', (event) => {
    const shift = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!shift) return;
    event.preventDefault();
    setCrosshair(crosshair.x + shift[0] / overlay.width, crosshair.y + shift[1] / overlay.height);
  });
  id('Center').addEventListener('click', () => setCrosshair(.5, .5));

  function checkIdle(current, setup) {
    const currentFrame = opticalFrame(current);
    if (!currentFrame || current.state !== 'Idle' || current.busy) throw new Error('Home the CNC and wait for an idle position in G54 through G59.');
    if (current.spindle !== 0 || current.probeTriggered) throw new Error('Stop the spindle and release the probe.');
    if (setup && (!inside(setup.scanZ, current.workArea.z) || Math.abs(current.work.z - setup.scanZ) > .02)) {
      throw new Error(`Jog Z in the CNC tab to the camera’s confirmed clearance of ${coord(setup.scanZ)} mm.`);
    }
    return currentFrame;
  }

  function programmedStock() {
    if (!drawing) throw new Error('Board corners detected. Load an isolation program to preview the alignment.');
    if (drawing.outline.length >= 4) {
      const fit = boardRectangle(drawing.outline);
      const area = Math.abs(drawing.outline.reduce((sum, p, i, all) => {
        const q = all[(i + 1) % all.length];
        return sum + p.x * q.y - q.x * p.y;
      }, 0)) / 2;
      if (area / fit.area >= .97) return fit;
    }
    const [w, h, x, y] = ['StockW', 'StockH', 'StockX', 'StockY'].map((name) => id(name).valueAsNumber);
    if (!(w >= 1 && h >= 1 && Number.isFinite(x) && Number.isFinite(y))) {
      throw new Error('Enter programmed stock width, height and lower-left position for this file.');
    }
    return { width: w, height: h, angle: 0, center: { x: x + w / 2, y: y + h / 2 },
      corners: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] };
  }

  function proposeEdges() {
    if (!detected) return;
    proposed = null;
    acceptedStock = null;
    alignment = null;
    target = null;
    clearReview();
    calibration = null;
    let stock;
    try {
      stock = programmedStock();
      const [x, y, angle] = ['EdgeX', 'EdgeY', 'EdgeAngle'].map((name) => id(name).valueAsNumber);
      if (![x, y, angle].every(Number.isFinite)) throw new Error('Enter numeric outline adjustments.');
      const fit = matchBoardEdges(stock, detected.rectangle, corner, { x, y, angle: angle * Math.PI / 180 });
      proposed = { stock, alignment: fit };
      edgeError = '';
    } catch (error) { edgeError = unroll(error); }
    alignedView = true;
    repaint();
  }

  id('DetectEdges').addEventListener('click', () => {
    showControls('alignment');
    const setup = fields();
    void withOperation(async (token) => {
      clearAlignment();
      const initial = await command('snapshot');
      const edgeFrame = checkIdle(initial);
      if (!stream) await startCamera();
      if (!stream || ![setup.offsetX, setup.offsetY, setup.angle, setup.pixelsPerMm].every(Number.isFinite) || setup.pixelsPerMm <= 0) {
        throw new Error('Start the camera and verify its calibration.');
      }
      await waitForCameraFrame();
      if (token.cancelled || !stream) return;
      const current = await command('snapshot');
      if (!sameOpticalFrame(edgeFrame, checkIdle(current)) ||
          Math.hypot(current.work.x - initial.work.x, current.work.y - initial.work.y) > .005) {
        throw new Error('The board image moved. Stop the machine and detect the edges again.');
      }
      pixels.width = video.videoWidth;
      pixels.height = video.videoHeight;
      camera.drawImage(video, 0, 0);
      let image;
      try { image = detectBoardEdges(camera.getImageData(0, 0, pixels.width, pixels.height)); }
      catch (error) { edgeError = unroll(error); throw error; }
      const rectangle = boardRectangle(image.corners.map((point) => {
        const offset = opticalCameraOffset(setup, { x: point.x / pixels.width, y: point.y / pixels.height }, pixels.width, pixels.height);
        return { x: current.work.x + offset.x, y: current.work.y + offset.y };
      }));
      acceptDetection({ image, rectangle, frame: edgeFrame, work: { ...current.work } });
      report('Detected board edges. Review the overlay before applying the alignment.');
    });
  });

  function acceptDetection(result) {
    detected = result;
    frame = result.frame;
    corner = 0;
    for (const name of ['EdgeX', 'EdgeY', 'EdgeAngle']) id(name).value = '0';
    proposeEdges();
    if (drawing && !proposed && edgeError.startsWith('Detected size')) { corner = 1; proposeEdges(); }
  }

  id('CurrentScanZ').addEventListener('click', () => {
    if (!Number.isFinite(state?.work?.z)) return;
    form.elements.scanZ.value = coord(state.work.z);
    form.elements.scanZ.dispatchEvent(new Event('change', { bubbles: true }));
    report(`Camera travel set to work Z ${coord(state.work.z)} mm. Confirm clearance before scanning.`);
  });
  const sweepFields = { minX: 'SweepMinX', minY: 'SweepMinY', maxX: 'SweepMaxX', maxY: 'SweepMaxY' };
  id('SweepBounds').addEventListener('click', () => {
    if (!state?.workArea?.x || !state.workArea.y) return;
    const setup = fields();
    const inset = Math.min(20, Math.min(overlay.width, overlay.height) / Math.max(1, setup.pixelsPerMm) / 4);
    const region = { minX: state.workArea.x.min + setup.offsetX + inset, maxX: state.workArea.x.max + setup.offsetX - inset,
      minY: state.workArea.y.min + setup.offsetY + inset, maxY: state.workArea.y.max + setup.offsetY - inset };
    for (const [key, name] of Object.entries(sweepFields)) id(name).value = coord(region[key]);
  });
  id('Sweep').addEventListener('click', () => {
    const setup = fields();
    void withOperation(async (token) => {
      const initial = await command('snapshot');
      const sweepFrame = checkIdle(initial);
      if (!stream) await startCamera();
      if (!stream || token.cancelled) return;
      if (!Number.isFinite(setup.scanZ) || Math.abs(initial.work.z - setup.scanZ) > .02) {
        throw new Error('Jog Z to a height that clears the board and clamps, then choose Use current Z for camera travel.');
      }
      const region = Object.fromEntries(Object.entries(sweepFields).map(([key, name]) => [key, id(name).valueAsNumber]));
      const image = { width: video.videoWidth, height: video.videoHeight };
      const offsetAt = (x, y) => opticalCameraOffset(setup, { x, y }, image.width, image.height);
      const settings = planOpticalSweep(region, image, setup.pixelsPerMm, offsetAt(.5, .5), initial.workArea, setup.angle);
      const frames = settings.stops.length;
      const settling = Math.ceil(frames * setup.settle / 60000);
      const duration = frames > 100 && settling > 0 ? ` Allow at least ${settling} min for camera settling, plus travel time.` : '';
      if (!window.confirm(`Capture ${frames} images at ${sweepFrame.workSystem} Z ${coord(setup.scanZ)} mm?${duration} Verify cutter, camera and clamp clearance before the machine moves.`)) return;
      clearAlignment();
      pixels.width = settings.width;
      pixels.height = settings.height;
      const origin = offsetAt(0, 0), right = offsetAt(1, 0), bottom = offsetAt(0, 1);
      const scale = settings.pixelsPerMm;
      for (const [index, stop] of settings.stops.entries()) {
        report(`Scanning workspace · ${index + 1} of ${settings.stops.length} images`);
        await move(token, moveRequest(stop, setup, sweepFrame));
        await delay(setup.settle);
        await waitForCameraFrame();
        if (token.cancelled || !stream) return;
        const current = await command('snapshot');
        if (!sameOpticalFrame(sweepFrame, checkIdle(current, setup))) throw new Error('The active work offset changed during the workspace scan.');
        camera.setTransform((right.x - origin.x) * scale / image.width, (origin.y - right.y) * scale / image.width,
          (bottom.x - origin.x) * scale / image.height, (origin.y - bottom.y) * scale / image.height,
          (current.work.x + origin.x - region.minX) * scale, (region.maxY - current.work.y - origin.y) * scale);
        camera.drawImage(video, 0, 0);
      }
      camera.resetTransform();
      try {
        const found = detectBoardEdges(camera.getImageData(0, 0, pixels.width, pixels.height), { mosaic: true });
        const corners = found.corners.map(({ x, y }) => ({ x: region.minX + x / scale, y: region.maxY - y / scale }));
        acceptDetection({ rectangle: boardRectangle(corners), frame: sweepFrame });
        report('Workspace scan found the board corners. Review the detected outline.');
      } catch (error) { edgeError = unroll(error); throw error; }
    });
  });
  id('NextCorner').addEventListener('click', () => { corner = (corner + 1) % 4; proposeEdges(); });
  for (const name of ['EdgeX', 'EdgeY', 'EdgeAngle', 'StockW', 'StockH', 'StockX', 'StockY']) {
    id(name).addEventListener('input', proposeEdges);
  }
  id('AcceptEdges').addEventListener('click', async () => {
    try {
      const currentFrame = checkIdle(await command('snapshot'));
      if (!proposed || !sameOpticalFrame(detected?.frame, currentFrame)) throw new Error('Detect the outline again in the active work offset.');
      alignment = proposed.alignment;
      acceptedStock = drawing.outline.length ? drawing.outline : proposed.stock.corners;
      proposed = null;
      frame = currentFrame;
      alignedView = true;
      repaint();
      report('Reviewed board outline applied. Preview the aligned isolation to send it to CNC.');
    } catch (error) { report(unroll(error), true); }
  });

  for (const mark of reference) {
    id(`Pick${mark.key}`).addEventListener('click', () => { clearEdges(); pick = mark.key; alignedView = false; repaint(); });
    id(`Capture${mark.key}`).addEventListener('click', async () => {
      try {
        const setup = fields(true);
        const current = await command('snapshot');
        const captureFrame = checkIdle(current, setup);
        if (!stream) throw new Error('Start the camera before capturing a mark.');
        clearEdges();
        mark.capture = { point: cameraAt(current.work, setup), frame: captureFrame };
        alignment = null;
        clearReview();
        alignedView = false;
        repaint();
      } catch (error) { report(unroll(error), true); }
    });
    for (const field of [mark.x, mark.y]) field.addEventListener('input', () => {
      clearEdges(); alignment = null; alignedView = false; clearReview(); repaint();
    });
  }
  function applyAlignment(next, currentFrame) {
    clearEdges();
    alignment = next;
    frame = currentFrame;
    target = null;
    alignedView = true;
    clearReview();
    repaint();
  }
  id('Align').addEventListener('click', async () => {
    try {
      const currentFrame = checkIdle(await command('snapshot'), fields(true));
      if (reference.some(({ capture }) => !sameOpticalFrame(capture?.frame, currentFrame))) throw new Error(`Capture both marks in the current ${currentFrame.workSystem} frame.`);
      applyAlignment(fitOpticalAlignment(reference.map(({ x, y }) => ({ x: x.valueAsNumber, y: y.valueAsNumber })),
        reference.map(({ capture }) => capture.point)), currentFrame);
      report('Board alignment applied. Review the aligned paths before inspection or milling.');
    } catch (error) { report(unroll(error), true); }
  });
  id('UseWorkSystem').addEventListener('click', async () => {
    try {
      const currentFrame = checkIdle(await command('snapshot'));
      if (drawing?.workSystem && drawing.workSystem !== currentFrame.workSystem) throw new Error('Align the loaded program to the active work offset first.');
      if (!window.confirm(`Use the loaded program’s XY coordinates in the current ${currentFrame.workSystem} frame? Confirm the board is still in that position.`)) return;
      applyAlignment(unchangedAlignment, currentFrame);
      report(`Current ${currentFrame.workSystem} selected. Verify the physical board location in the camera.`);
    } catch (error) { report(unroll(error), true); }
  });
  id('PlanNormal').addEventListener('click', () => { alignedView = false; repaint(); });
  id('PlanAligned').addEventListener('click', () => { alignedView = Boolean(alignment || detected); pick = null; repaint(); });
  map.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || active) return;
    const matrix = map.getScreenCTM();
    if (!matrix) return;
    const position = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    if (pick) {
      const mark = reference.find(({ key }) => key === pick);
      mark.x.value = position.x.toFixed(3);
      mark.y.value = (-position.y).toFixed(3);
      pick = null;
      alignment = null;
      clearReview();
    } else if (alignedView && alignment) target = { x: position.x, y: -position.y };
    repaint();
  });

  function capture(sample, setup, saveImage = false) {
    if (!stream || !video.videoWidth || video.readyState < 2) throw new Error('Wait for a live camera image.');
    pixels.width = video.videoWidth;
    pixels.height = video.videoHeight;
    camera.drawImage(video, 0, 0);
    const center = { x: crosshair.x * pixels.width, y: crosshair.y * pixels.height };
    const direction = sample.angle + (alignment?.angle ?? 0) - setup.angle * Math.PI / 180;
    const image = camera.getImageData(0, 0, pixels.width, pixels.height);
    const result = inspectGroove(image, { center, angle: direction, pixelsPerMm: setup.pixelsPerMm,
      width: setup.width, span: sample.end - sample.start, threshold: setup.threshold,
      coverage: setup.coverage / 100, polarity: setup.polarity, mirror: setup.mirror });
    if (saveImage && result.state === 'review') {
      camera.drawImage(overlay, 0, 0);
      const thumbnail = document.createElement('canvas');
      thumbnail.width = 480;
      thumbnail.height = Math.round(pixels.height / pixels.width * thumbnail.width);
      thumbnail.getContext('2d').drawImage(pixels, 0, 0, thumbnail.width, thumbnail.height);
      result.image = thumbnail.toDataURL('image/jpeg', .72);
    }
    return { ...result, sample };
  }

  function firstSample() {
    return inspectionSamples([drawing.paths[0]], 100)[0];
  }
  function waitForCameraFrame() {
    if (!video.requestVideoFrameCallback) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const callback = video.requestVideoFrameCallback(() => { clearTimeout(timeout); resolve(); });
      const timeout = setTimeout(() => {
        video.cancelVideoFrameCallback(callback);
        reject(new Error('The camera stopped delivering frames. Check the connection and restart the inspection.'));
      }, 2000);
    });
  }
  id('Test').addEventListener('click', () => {
    try {
      const result = capture(firstSample(), fields(true));
      calibration = result.state === 'pass';
      updateActions();
      report(`Calibration · ${result.reason}${Number.isFinite(result.score) ? ` ${Math.round(result.score * 100)}% coverage.` : ''}`, !calibration);
    } catch (error) { report(unroll(error), true); }
  });

  function moveRequest(point, setup, moveFrame) {
    return { target: point, z: setup.scanZ, feed: setup.cameraFeed, frame: moveFrame };
  }
  function stopOperation() {
    if (!active) return;
    active.cancelled = true;
    if (active.moving) void Promise.resolve(command('stop-motion')).catch(() => {});
    updateActions();
  }
  async function withOperation(task) {
    if (active) return;
    const token = active = { cancelled: false, moving: false };
    updateActions();
    try { await task(token); }
    catch (error) { report(token.cancelled ? cancelMessage : unroll(error), !token.cancelled); }
    finally { active = null; repaint(); }
  }
  async function move(token, request) {
    if (token.cancelled) throw new Error(cancelMessage);
    token.moving = true;
    try { await command('optical-step', request); }
    finally { token.moving = false; }
    if (token.cancelled) throw new Error(cancelMessage);
  }
  axisJog.forEach((button) => button.addEventListener('click', () => {
    void withOperation(async (token) => {
      const setup = fields();
      const current = await command('snapshot');
      const moveFrame = checkIdle(current, setup);
      if (!(setup.jogStep >= .01 && setup.jogStep <= 25)) throw new Error('Enter a camera jog step from 0.01 to 25 mm.');
      const [x, y] = button.dataset.opticalJog.split(',').map(Number);
      await move(token, moveRequest({ x: current.work.x + x * setup.jogStep, y: current.work.y + y * setup.jogStep }, setup, moveFrame));
      report('Camera jog complete.');
    });
  }));
  id('JogCursor').addEventListener('click', () => {
    void withOperation(async (token) => {
      const setup = fields(), moveFrame = checkIdle(await command('snapshot'), setup);
      if (!sameOpticalFrame(moveFrame, frame) || !target || !stream) throw new Error('Start the camera and select a target in the current aligned workspace.');
      const offset = opticalCameraOffset(setup, crosshair, overlay.width, overlay.height);
      const destination = { x: target.x - offset.x, y: target.y - offset.y };
      if (!window.confirm(`Move the camera to ${pointText(target)} at the confirmed scan Z?`)) return;
      await move(token, moveRequest(destination, setup, moveFrame));
      report('Camera reached the selected point.');
    });
  });
  id('Stop').addEventListener('click', stopOperation);

  function reviewRow(result) {
    const p = transformedPlanPoint(result.sample);
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    const span = document.createElement('span');
    span.textContent = pointText(p);
    span.title = result.reason;
    const inspect = document.createElement('button');
    inspect.textContent = 'View';
    inspect.className = 'pcb-tool';
    inspect.type = 'button';
    box.addEventListener('change', () => {
      if (box.checked) selected.add(result.sample.id); else selected.delete(result.sample.id);
      repaint();
    });
    inspect.addEventListener('click', () => {
      target = p;
      id('Evidence').hidden = false;
      id('EvidenceImage').hidden = !result.image;
      if (result.image) id('EvidenceImage').src = result.image;
      id('EvidenceNote').textContent = `${pointText(p)} · ${result.reason}`;
      repaint();
    });
    label.append(box, span);
    const row = document.createElement('div');
    row.append(label, inspect);
    id('Results').append(row);
  }

  id('Start').addEventListener('click', () => {
    showControls('inspection');
    let setup;
    try { setup = fields(true); } catch (error) { report(unroll(error), true); return; }
    void withOperation(async (token) => {
      const current = await command('snapshot'), scanFrame = checkIdle(current, setup);
      if (!drawing || !stream || !sameOpticalFrame(scanFrame, frame) || !calibration) throw new Error('Align the board and test a known cut in the current camera view.');
      const samples = inspectionSamples(drawing.paths, Math.min(setup.spacing, 120 / setup.pixelsPerMm));
      const offset = opticalCameraOffset(setup, crosshair, overlay.width, overlay.height);
      const requests = samples.map((sample) => {
        const point = opticalPoint(alignment, sample);
        return moveRequest({ x: point.x - offset.x, y: point.y - offset.y }, setup, scanFrame);
      });
      if (requests.some(({ target }) => !inside(target.x, current.workArea.x) || !inside(target.y, current.workArea.y))) {
        throw new Error('A camera stop falls outside homed travel. Check the camera offset and board alignment.');
      }
      if (!window.confirm(`Scan ${samples.length} points at ${scanFrame.workSystem} Z ${coord(setup.scanZ)} mm? Verify cutter, camera and clamp clearance before the machine moves.`)) return;
      clearReview();
      alignedView = true;
      id('Progress').max = samples.length;
      let flagged = 0;
      for (let index = 0; index < samples.length; index += 1) {
        report(`Inspecting point ${index + 1} of ${samples.length}`);
        await move(token, requests[index]);
        await delay(setup.settle);
        await waitForCameraFrame();
        if (token.cancelled) throw new Error(cancelMessage);
        const item = capture(samples[index], setup, flagged < 80);
        if (item.state === 'review') {
          review.push(item);
          flagged += 1;
          reviewRow(item);
        }
        id('Progress').value = index + 1;
      }
      completed = true;
      report(`Inspected ${samples.length} points · ${flagged} flagged for review.`);
    });
  });

  async function preview(repair) {
    const setup = fields();
    const current = await command('snapshot');
    const currentFrame = checkIdle(current);
    if (!sameOpticalFrame(currentFrame, frame)) throw new Error('Align the board in the current homed work offset.');
    if (repair && (!completed || !selected.size)) throw new Error('Complete the inspection and select flagged locations to re-cut.');
    if (!repair && drawing.skipped) throw new Error('Load a dedicated isolation stage with level milling paths before previewing aligned milling.');
    const chosen = repair ? review.filter(({ sample }) => selected.has(sample.id)).map(({ sample }) => sample) : null;
    const sections = opticalSections(drawing.paths, chosen);
    const text = makeOpticalProgram(sections, alignment, { ...setup, workSystem: currentFrame.workSystem }, current.workArea);
    const file = repair ? 'Citadela-Optical-Repair.nc' : 'Citadela-Aligned-Isolation.nc';
    previewProgram({ file, text, surface: setup.surface, startZ: setup.safe, start: current.work,
      outline: (acceptedStock ?? drawing.outline).map((point) => opticalPoint(alignment, point)),
      optical: { frame: currentFrame, spindle: setup.spindle },
      notice: `${repair ? 'Selected repairs' : 'Aligned isolation'} · ${currentFrame.workSystem} · ${sections.length} passes · confirm cutter, board top and clearance before starting.` });
  }
  id('Repair').addEventListener('click', () => { void preview(true).catch((error) => report(unroll(error), true)); });
  id('Mill').addEventListener('click', () => { void preview(false).catch((error) => report(unroll(error), true)); });
  id('Machine').addEventListener('click', openMachine);
  id('ClearEvidence').addEventListener('click', () => { id('Evidence').hidden = true; });
  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('change', (event) => {
    localStorage.setItem(storageKey, JSON.stringify(fields()));
    if (['offsetX', 'offsetY', 'scanZ', 'pixelsPerMm', 'angle', 'mirror'].includes(event.target.name)) {
      clearAlignment();
    } else if (['width', 'polarity', 'threshold', 'coverage'].includes(event.target.name)) {
      calibration = null;
      clearReview();
      repaint();
    }
  });
  subscribe?.((message) => {
    if (message.type !== 'state') return;
    state = message;
    const statusFrame = opticalFrame(state);
    if (visible && frame && statusFrame && !sameOpticalFrame(frame, statusFrame)) {
      stopOperation();
      alignedView = false;
      clearAlignment();
      report('The controller or work offset changed. Align the board again.', true);
    }
    if (visible) { updateMachine(); if (stream && detected) drawCrosshair(); updateActions(); }
  });
  return {
    setVisible(value) {
      if (visible === value) return;
      visible = value;
      id('Viewport').hidden = !visible;
      if (!visible) { stopOperation(); stopCamera(); return; }
      void Promise.resolve(command('snapshot')).then((current) => { state = current; updateMachine(); updateActions(); }).catch(() => {});
      void devices().catch(() => {});
      repaint();
    },
    fit: renderPlan,
  };
}
