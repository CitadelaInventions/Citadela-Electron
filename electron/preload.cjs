const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('citadelaWindow', {
  customChrome: process.platform === 'win32',
  control: (action) => ipcRenderer.send('window:control', action),
});

let launchReveal;
let onLaunchReveal;
ipcRenderer.on('launch:reveal', (_event, state) => {
  launchReveal = state;
  onLaunchReveal?.(state);
});
contextBridge.exposeInMainWorld('citadelaStartup', {
  onMaintenance(callback) { ipcRenderer.on('startup:maintenance', (_event, message) => callback(message)); },
  report: (stage) => ipcRenderer.send('launch:progress', stage),
  onReveal: (callback) => {
    onLaunchReveal = callback;
    if (launchReveal !== undefined) callback(launchReveal);
  },
});

contextBridge.exposeInMainWorld('arduino', {
  compile: (source) => ipcRenderer.invoke('arduino:compile', source),
});

contextBridge.exposeInMainWorld('appUpdates', {
  command: (action) => ipcRenderer.invoke('updates:command', action),
  onProgress(callback) { ipcRenderer.on('updates:progress', (_event, state) => callback(state)); },
});
contextBridge.exposeInMainWorld('citadelaIde', {
  command: (name, data) => ipcRenderer.invoke('ide:command', name, data),
  draft: (data) => ipcRenderer.invoke('ide:ai', data),
  flashPython: (data) => ipcRenderer.invoke('ide:python-flash', data),
  onSerial(callback) { ipcRenderer.on('ide:serial', (_event, text) => callback(text)); },
  espControl(input) { ipcRenderer.send('ide:esp-control', input); },
  onEsp(callback) { ipcRenderer.on('ide:esp-event', (_event, message) => callback(message)); },
});
contextBridge.exposeInMainWorld('citadelaProjects', {
  local: () => ipcRenderer.invoke('project:local'),
  open: () => ipcRenderer.invoke('project:open'),
  recent: () => ipcRenderer.invoke('project:recent'),
  openRecent: (id) => ipcRenderer.invoke('project:open-recent', id),
  save: (name, bytes) => ipcRenderer.invoke('project:save', name, bytes),
  draftWrite: (id, name, bytes) => ipcRenderer.invoke('project:draft-write', id, name, bytes),
  draftForget: (id) => ipcRenderer.invoke('project:draft-forget', id),
  draftActive: (active) => ipcRenderer.send('project:draft-active', active),
  draftFlush: (token) => ipcRenderer.send('project:draft-flushed', token),
  onDraftFlush(callback) { ipcRenderer.on('project:draft-flush', (_event, token) => callback(token)); },
  request: (action, input) => ipcRenderer.invoke('project:request', action, input),
});
contextBridge.exposeInMainWorld('workspaceBrowser', {
  command: (name, value) => ipcRenderer.invoke('workspace-browser:command', name, value),
  onState(callback) { ipcRenderer.on('workspace-browser:state', (_event, state) => callback(state)); },
  onTransfer(callback) { ipcRenderer.on('workspace-browser:transfer', (_event, payload) => callback(payload)); },
  onDownload(callback) { ipcRenderer.on('workspace-browser:download', (_event, file) => callback(file)); },
});
contextBridge.exposeInMainWorld('cncMachine', {
  command: (action, request) => ipcRenderer.invoke('cnc:command', action, request),
  onEvent: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('cnc:event', handler);
    return () => ipcRenderer.removeListener('cnc:event', handler);
  },
});

contextBridge.exposeInMainWorld('circuitFiles', {
  save: (contents) => ipcRenderer.invoke('circuit:save', contents),
  saveCad: (filename, bytes) => ipcRenderer.invoke('cad:save', filename, bytes),
  savePcbSvg: (filename, contents) => ipcRenderer.invoke('pcb:save-svg', filename, contents),
  saveGcode: (filename, contents) => ipcRenderer.invoke('pcb:save-gcode', filename, contents),
  open: () => ipcRenderer.invoke('circuit:open'),
});

contextBridge.exposeInMainWorld('libraryDatabase', {
  export: (library) => ipcRenderer.invoke('library:export', library),
  import: () => ipcRenderer.invoke('library:import'),
});

contextBridge.exposeInMainWorld('localAI', {
  models: () => ipcRenderer.invoke('ai:models'),
  integrity: () => ipcRenderer.invoke('ai:integrity'),
  onIntegrity(callback) { ipcRenderer.on('ai:integrity-progress', (_event, message) => callback(message)); },
  shapeProgram: (prompt, model, repair, requestId) => ipcRenderer.invoke('ai:shape-program', prompt, model, repair, requestId),
  cancelShape: (requestId) => ipcRenderer.invoke('ai:cancel-shape', requestId),
  onShapeProgress(callback) { ipcRenderer.on('ai:shape-progress', (_event, data) => callback(data)); },
  plan: (prompt, model) => ipcRenderer.invoke('ai:plan', prompt, model),
  planCompact: (prompt, model) => ipcRenderer.invoke('ai:compact-plan', prompt, model),
  planGroups: (prompt, feedback, model, requestId, catalog) => ipcRenderer.invoke('ai:group-plan', prompt, feedback, model, requestId, catalog),
  planEdit: (prompt, context, catalog, model, requestId) =>
    ipcRenderer.invoke('ai:edit-plan', prompt, context, catalog, model, requestId),
  generate: (prompt, catalog, repair, model, requestId, design) =>
    ipcRenderer.invoke('ai:generate', prompt, catalog, repair, model, requestId, design),
  design: (prompt, catalog, feedback, model, requestId) => ipcRenderer.invoke('ai:design', prompt, catalog, feedback, model, requestId),
  firmware: (prompt, context, model, requestId) => ipcRenderer.invoke('ai:firmware', prompt, null, context, model, requestId),
  onActivity: (callback) => {
    const handler = (_event, entry) => callback(entry);
    ipcRenderer.on('ai:activity', handler);
    return () => ipcRenderer.removeListener('ai:activity', handler);
  },
});
contextBridge.exposeInMainWorld('citadelaProjectBuilder', {
  model: () => ipcRenderer.invoke('project-builder:model'),
  step: (messages) => ipcRenderer.invoke('project-builder:step', messages),
  stop: () => ipcRenderer.invoke('project-builder:stop'),
  progress(callback) { ipcRenderer.on('project-builder:progress', (_event, entry) => callback(entry)); },
});

contextBridge.exposeInMainWorld('previewSync', {
  open: () => ipcRenderer.invoke('preview:open'),
  latest: () => ipcRenderer.invoke('preview:latest'),
  publish: (circuit) => ipcRenderer.send('preview:publish', circuit),
  publishSimulation: (snapshot) => ipcRenderer.send('preview:simulation', snapshot),
  onSimulation: (callback) => {
    const listener = (_event, snapshot) => callback(snapshot);
    ipcRenderer.on('preview:simulation', listener);
    return () => ipcRenderer.removeListener('preview:simulation', listener);
  },
  onObserving: (callback) => {
    const listener = (_event, observing) => callback(observing);
    ipcRenderer.on('preview:observing', listener);
    return () => ipcRenderer.removeListener('preview:observing', listener);
  },
  onDocument: (callback) => {
    const listener = (_event, circuit) => callback(circuit);
    ipcRenderer.on('preview:document', listener);
    return () => ipcRenderer.removeListener('preview:document', listener);
  },
});

contextBridge.exposeInMainWorld('appMenu', {
  onAction: (callback) => {
    const listener = (_event, action) => callback(action);
    ipcRenderer.on('menu:action', listener);
    return () => ipcRenderer.removeListener('menu:action', listener);
  },
});

contextBridge.exposeInMainWorld('citadelaFiles', {
  onPicker(callback) { ipcRenderer.on('files:picker', (_event, request) => callback(request)); },
  drives: (id) => ipcRenderer.invoke('files:drives', id),
  list: (id, location) => ipcRenderer.invoke('files:list', id, location),
  folder: (id, name) => ipcRenderer.invoke('files:new-folder', id, name),
  finish: (id, names, overwrite) => ipcRenderer.invoke('files:finish', id, names, overwrite),
  importFiles: (title, accept, multiple) => ipcRenderer.invoke('files:import', title, accept, multiple),
  exportFile: (name, bytes) => ipcRenderer.invoke('files:export', name, bytes),
});

contextBridge.exposeInMainWorld('engineeringCAD', { run: (model, action) => ipcRenderer.invoke('cad:exact', model, action) });
contextBridge.exposeInMainWorld('documentationAI', (request) => ipcRenderer.invoke('documentation:generate', request));
contextBridge.exposeInMainWorld('documentationPDF', (html) => ipcRenderer.invoke('documentation:pdf', html));
contextBridge.exposeInMainWorld('planningReminders', {
  sync: (plan, tasks) => ipcRenderer.invoke('planning-reminders:sync', plan, tasks),
  ready: () => ipcRenderer.send('planning-reminders:ready'),
  onOpen(callback) { ipcRenderer.on('planning-reminders:open', (_event, task) => callback(task)); },
  onNotice(callback) { ipcRenderer.on('planning-reminders:notice', (_event, task) => callback(task)); },
});
contextBridge.exposeInMainWorld('workbenchPhone', {
  control: (action, input) => ipcRenderer.invoke('phone:control', action, input),
  state: (data, surface) => ipcRenderer.send('phone:state', data, surface),
  pointer: (motion) => ipcRenderer.invoke('phone:pointer', motion),
  response: (id, result) => ipcRenderer.send('phone:response', id, result),
  onCommand(callback) { ipcRenderer.on('phone:command', (_event, id, command) => callback(id, command)); },
});
contextBridge.exposeInMainWorld('citadelaWorkflow', {
  host: (action, input) => ipcRenderer.invoke('workflow:host', action, input),
  onService(callback) { ipcRenderer.on('workflow:service', (_event, ...args) => callback(...args)); },
  onCncReview(callback) { ipcRenderer.on('workflow:cnc-review', (_event, name) => callback(name)); },
  reply: (id, value) => ipcRenderer.send('workflow:service-result', id, value),
  progress: (id, type, entry) => ipcRenderer.send('workflow:service-progress', id, type, entry),
});
