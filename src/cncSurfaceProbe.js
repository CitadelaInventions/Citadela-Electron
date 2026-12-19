export function surfaceFaces(points, nx, ny) {
  const index = new Map(points.map(({ row, col }, i) => [row * nx + col, i]));
  const faces = [];
  for (let row = 0; row < ny - 1; row += 1) {
    for (let col = 0; col < nx - 1; col += 1) {
      const start = row * nx + col;
      const [a, b, c, d] = [start, start + 1, start + nx, start + nx + 1].map((key) => index.get(key));
      if ([a, b, d].every(Number.isInteger)) faces.push([a, b, d]);
      if ([a, d, c].every(Number.isInteger)) faces.push([a, d, c]);
    }
  }
  return faces;
}

export function createCncSurfaceProbe({ command, show, fit }) {
  const field = (name) => document.getElementById(`cncSurface${name}`);
  const form = field('Settings');
  const error = field('Error');
  const status = field('Status');
  const progress = field('Progress');
  let live;
  let drawing;
  let scanning = false;
  let finished = false;

  function paint(state) {
    live = state;
    const workspace = Boolean(live?.workArea?.z && live.workSystem === 'G54');
    const ready = workspace && !live.busy && !live.positionUnverified && live.state === 'Idle' && !(live.spindle > 0);
    field('Workspace').disabled = !workspace || scanning;
    field('Start').disabled = !ready || scanning || Boolean(live?.probeTriggered);
    field('Stop').disabled = live?.operation !== 'surface-scan';
    field('Refresh').disabled = !live?.connected;
    field('Input').textContent = `Probe input · ${live?.probeTriggered === true ? 'triggered' : live?.probeTriggered === false ? 'open' : 'unavailable'}`;
    for (const element of form.querySelectorAll('input')) element.disabled = scanning;
    field('Fit').disabled = !drawing?.points.length;
    field('Clear').disabled = !drawing?.points.length || scanning;
    field('Export').disabled = !finished;
    if (!scanning && !drawing && !error.textContent) {
      status.textContent = workspace ? 'Set the scan bounds and a Safe Z above the highest point.' : 'Home the machine to use surface probing.';
    }
  }
  async function act(action, request) {
    try { return await command(action, request); }
    catch (failure) { error.textContent = failure.message.replace(/^Error invoking remote method .*?: Error: /, ''); return null; }
  }
  function sample(message) {
    if (!scanning) return;
    const { nx, ny, point, completed, total } = message;
    drawing ??= { nx, ny, points: [] };
    drawing.points.push(point);
    progress.max = total;
    progress.value = completed;
    status.textContent = `${completed} / ${total} points · X ${point.x} · Y ${point.y} · Z ${point.z} mm`;
    show(drawing);
    if (completed === 1) fit();
  }
  field('Workspace').addEventListener('click', () => {
    const area = live.workArea;
    const inset = Math.max(.5, Number(new Map(live.settings).get('27')) || 0);
    for (const axis of ['x', 'y']) {
      form.elements[`${axis}Min`].value = Math.ceil((area[axis].min + inset) * 1000) / 1000;
      form.elements[`${axis}Max`].value = Math.floor((area[axis].max - inset) * 1000) / 1000;
    }
    status.textContent = `Using workspace bounds with a ${inset} mm edge margin. Set Z and verify the scan area before starting.`;
  });
  field('Refresh').addEventListener('click', () => act('status'));
  field('Stop').addEventListener('click', () => act('stop-motion'));
  field('Fit').addEventListener('click', fit);
  field('Clear').addEventListener('click', () => {
    drawing = null;
    finished = false;
    error.textContent = '';
    progress.value = 0;
    show(null);
    paint(live);
  });
  field('Export').addEventListener('click', () => {
    const { nx, ny, points } = drawing;
    const obj = ['# Citadela measured surface, G54 millimetres', 'o Citadela_Surface',
      ...points.map(({ x, y, z }) => `v ${x} ${y} ${z}`),
      ...surfaceFaces(points, nx, ny).map((face) => `f ${face.map((index) => index + 1).join(' ')}`)].join('\n');
    void act('save-surface', { text: `${obj}\n` });
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (field('Start').disabled) return;
    const request = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, Number(value)]));
    if (!window.confirm(`Scan the G54 area from X ${request.xMin} to ${request.xMax}, Y ${request.yMin} to ${request.yMax} mm? Verify probe input, a clear path at Safe Z ${request.safe} mm, and travel down to Z ${request.limit} mm.`)) return;
    drawing = null;
    finished = false;
    scanning = true;
    progress.value = 0;
    show(null);
    error.textContent = '';
    status.textContent = 'Preparing to probe…';
    paint(live);
    const result = await act('surface-scan', request);
    scanning = false;
    if (result) {
      drawing = result;
      finished = true;
      show(drawing);
      fit();
      const heights = result.points.map(({ z }) => z);
      status.textContent = `${heights.length} points · surface Z ${Math.min(...heights).toFixed(3)} to ${Math.max(...heights).toFixed(3)} mm`;
    } else status.textContent = `Scan ended · ${drawing?.points.length ?? 0} points measured.`;
    paint(live);
  });
  paint(null);
  return { paint, sample };
}
