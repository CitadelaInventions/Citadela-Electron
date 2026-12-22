import { createSchematicView } from './schematicView.js';
import { analyzeCircuit } from './circuitModel.js';
import { schematicDiff } from './schematicDiff.js';

export function createSchemeAiActivity() {
  const activity = document.getElementById('schemeAiActivity');
  const list = document.getElementById('schemeAiLog');
  const canvas = document.getElementById('schemeAiPreview');
  const caption = document.getElementById('schemeAiCaption');
  const simulation = document.getElementById('schemeAiSimulation');
  const playback = document.getElementById('schemeAiPlayback');
  const telemetry = document.getElementById('schemeAiTelemetry');
  const review = document.getElementById('schemeAiReview');
  const diff = document.getElementById('schemeAiDiff');
  let view;
  let selected;
  let running = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let visible = false;
  let timer;
  let draft;
  let state;
  let steps = 0;

  function solve() {
    if (!draft) return;
    try {
      let analysis;
      for (let frame = 0; frame < 5; frame += 1) {
        analysis = analyzeCircuit(draft, 1 / 60, state);
        state = analysis.state;
      }
      view.setAnalysis(analysis);
      steps += 5;
      const current = Math.max(0, ...Object.values(analysis.componentCurrents).filter(Number.isFinite).map(Math.abs));
      telemetry.textContent = `${(steps / 60).toFixed(2)} s · peak branch ${(current * 1000).toPrecision(3)} mA · ${analysis.converged ? 'solver converged' : 'solver settling'}`;
      if (analysis.warnings.length) telemetry.title = analysis.warnings.join('\n');
      else telemetry.removeAttribute('title');
    } catch (error) { telemetry.textContent = `Simulation unavailable · ${error.message}`; }
  }

  function schedule() {
    clearInterval(timer);
    playback.textContent = running ? 'Pause' : 'Play';
    playback.setAttribute('aria-pressed', String(running));
    if (visible && running && draft) timer = setInterval(solve, 85);
  }
  playback.addEventListener('click', () => { running = !running; schedule(); });

  function show(entry, snapshot, focusId, wireId) {
    selected?.removeAttribute('aria-current');
    selected = entry;
    selected.setAttribute('aria-current', 'step');
    simulation.hidden = false;
    caption.textContent = entry.textContent;
    view ??= createSchematicView(canvas);
    view.canvas.setAttribute('aria-label', 'AI schematic preview');
    draft = structuredClone(snapshot);
    state = null;
    steps = 0;
    view.setDocument(draft);
    view.setSelection(focusId ? { kind: 'component', componentId: focusId } : wireId ? { kind: 'wire', wireId } : null);
    view.resetView();
    solve();
    schedule();
  }

  function record(message, snapshot, focusId) {
    activity.hidden = false;
    const row = document.createElement('li');
    if (snapshot) {
      const saved = structuredClone(snapshot);
      const entry = document.createElement('button');
      entry.type = 'button';
      entry.textContent = message;
      entry.addEventListener('click', () => show(entry, saved, focusId));
      row.append(entry);
      list.append(row);
      show(entry, saved, focusId);
    } else {
      row.textContent = message;
      list.append(row);
    }
    list.scrollTop = list.scrollHeight;
  }

  function renderReview(before, after) {
    review.hidden = false;
    diff.replaceChildren();
    const changes = schematicDiff(before, after);
    for (const [kind, items] of Object.entries(changes)) {
      const section = document.createElement('details');
      section.className = `scheme-diff-${kind}`;
      section.open = Boolean(items.length);
      const heading = document.createElement('summary');
      heading.textContent = `${kind[0].toUpperCase()}${kind.slice(1)} · ${items.length}`;
      section.append(heading);
      if (items.length) {
        const rows = document.createElement('ul');
        for (const item of items) {
          const row = document.createElement('li');
          const entry = document.createElement('button');
          entry.type = 'button';
          entry.textContent = item.text;
          entry.addEventListener('click', () => show(entry, kind === 'removed' ? before : after, item.componentId, item.wireId));
          row.append(entry);
          for (const detail of item.details) {
            const line = document.createElement('div');
            line.textContent = detail;
            row.append(line);
          }
          rows.append(row);
        }
        section.append(rows);
      }
      diff.append(section);
    }
    return Object.values(changes).some((items) => items.length);
  }

  return { record, renderReview, hideReview() { review.hidden = true; },
    setVisible(value) { visible = value; schedule(); }, reset() {
    list.replaceChildren();
    selected = null;
    simulation.hidden = true;
    review.hidden = true;
    draft = null;
    schedule();
    activity.open = true;
  } };
}
