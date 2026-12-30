import './projectHome.css';
import logo from './assets/citadela-logo.png';
import { motionEnabled } from './interfaceMotion.js';
import { createWorkflowLobby } from '../electron/workflow/join.js';

export function installProjectHome({ create, open }) {
  const shell = document.querySelector('.app-shell');
  const home = document.createElement('main');
  home.id = 'projectHome';
  home.className = 'project-home';
  home.setAttribute('aria-label', 'Citadela project home');
  home.innerHTML = `<div class="project-home-chrome" aria-label="Window controls"></div>
    <div class="project-home-center">
      <img class="project-home-logo" src="${logo}" alt="">
      <h1>Citadela Electron</h1>
      <div class="project-home-actions">
        <div class="project-home-new">
          <button type="button" class="project-home-start" aria-expanded="false">New project</button>
          <form inert>
            <input name="projectName" maxlength="90" aria-label="Project name" placeholder="Project name" autocomplete="off" required>
            <button type="submit" class="project-home-submit" aria-label="Create project">→</button>
          </form>
        </div>
        <button type="button" class="project-home-open">Open project</button>
        <button type="button" class="project-home-open" data-home-workflow hidden>Find Workflow hosts</button>
      </div>
      <details class="project-home-recent">
        <summary>Recent projects</summary>
        <div class="project-home-recent-list"></div>
      </details>
      <output role="status" class="project-home-status"></output>
      <input type="file" accept=".ci2e" aria-label="Choose a Citadela project" hidden>
    </div>`;
  shell.before(home);
  shell.inert = true;
  document.body.classList.add('on-launch');
  const find = (selector) => home.querySelector(selector);
  const api = window.citadelaProjects;
  const chrome = find('.project-home-chrome');
  if (window.citadelaWindow?.customChrome) {
    for (const control of shell.querySelectorAll('[data-window-action]')) chrome.append(control.cloneNode(true));
    chrome.addEventListener('click', (event) => {
      const action = event.target.closest('[data-window-action]')?.dataset.windowAction;
      if (action) window.citadelaWindow.control(action);
    });
  } else chrome.hidden = true;
  const form = find('form'), start = find('.project-home-start'), input = form.elements.projectName;
  const picker = find('input[type=file]'), recent = find('details'), list = find('.project-home-recent-list');
  const status = find('output');
  if (window.citadelaWorkflow) {
    const connect = find('[data-home-workflow]');
    connect.hidden = false;
    connect.addEventListener('click', () => {
      const dialog = document.createElement('dialog'), lobby = document.createElement('div'), close = document.createElement('button');
      dialog.className = 'workflow-native-lobby';
      dialog.setAttribute('aria-label', 'Find Workflow hosts');
      close.className = 'pcb-tool'; close.type = 'button'; close.textContent = 'Close';
      close.addEventListener('click', () => dialog.close());
      dialog.addEventListener('close', () => dialog.remove(), { once: true });
      dialog.append(lobby, close); document.body.append(dialog);
      createWorkflowLobby(lobby, { native: window.citadelaWorkflow });
      dialog.showModal();
    });
  }
  let busy = false;
  function expand(value) {
    home.classList.toggle('is-naming', value);
    start.setAttribute('aria-expanded', String(value));
    start.inert = value;
    form.inert = !value;
    (value ? input : start).focus({ preventScroll: true });
  }
  async function enter(task) {
    if (busy) return;
    busy = true;
    status.textContent = '';
    home.setAttribute('aria-busy', 'true');
    try {
      if (!await task()) return;
      home.inert = true;
      document.body.classList.replace('on-launch', 'leaving-launch');
      shell.inert = false;
      const leave = () => {
        home.hidden = true;
        home.inert = false;
        document.body.classList.remove('leaving-launch');
        document.querySelector('.view-tab.is-active')?.focus({ preventScroll: true });
      };
      if (!motionEnabled()) leave();
      else home.animate([{ opacity: 1 }, { opacity: 0, scale: 1.025 }], {
        duration: 370, easing: 'cubic-bezier(.22,.7,.25,1)', fill: 'forwards',
      }).finished.then(leave, leave);
    } catch (error) {
      status.textContent = error.message.replace(/^Error invoking remote method .*?: Error: /, '');
    } finally { busy = false; home.removeAttribute('aria-busy'); }
  }
  start.addEventListener('click', () => expand(true));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = input.value.trim();
    if (!name) { status.textContent = 'Enter a project name.'; return; }
    void enter(async () => { await create(name); return true; });
  });
  home.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && home.classList.contains('is-naming')) expand(false);
  });
  function openArchive(promise) {
    return enter(async () => {
      const result = await promise();
      if (result.canceled) return false;
      await open(result.bytes, result);
      return true;
    });
  }
  find('.project-home-open').addEventListener('click', () => {
    if (api) void openArchive(() => api.open());
    else picker.click();
  });
  picker.addEventListener('change', () => {
    const file = picker.files[0]; picker.value = '';
    if (file) void openArchive(async () => ({ bytes: await file.arrayBuffer() }));
  });
  recent.addEventListener('toggle', async () => {
    if (!recent.open) return;
    try {
      const entries = await api?.recent?.() ?? [];
      list.replaceChildren(...entries.map(({ id, name, folder }) => {
        const row = document.createElement('button');
        row.type = 'button'; row.className = 'project-home-recent-item'; row.title = folder;
        const title = document.createElement('strong'), location = document.createElement('span');
        title.textContent = name; location.textContent = folder;
        row.append(title, location);
        row.addEventListener('click', () => void openArchive(() => api.openRecent(id)));
        return row;
      }));
      if (!entries.length) list.textContent = 'No recent projects yet.';
    } catch (error) { list.textContent = error.message; }
  });
}
