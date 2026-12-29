export function installBrowserDownloadPrompt(importFile, report) {
  const api = window.workspaceBrowser;
  if (!api?.onDownload) return;
  const dialog = document.createElement('dialog');
  dialog.className = 'workspace-modal browser-model-download';
  dialog.setAttribute('aria-label', 'Downloaded 3D model');
  dialog.innerHTML = `<form method="dialog"><h2>Downloaded 3D model</h2><p></p>
    <div class="studio-actions"><button class="pcb-tool" value="keep">Keep download</button>
    <button class="pcb-tool" value="engineering">Engineering</button><button class="pcb-tool pcb-route-tool" value="model">3D Modeling</button></div></form>`;
  document.body.append(dialog);
  const queue = [];
  let current;
  function next() {
    if (dialog.open || !(current = queue.shift())) return;
    dialog.querySelector('p').textContent = current.name;
    dialog.querySelector('[value=model]').hidden = current.extension === 'cieng';
    dialog.returnValue = 'keep';
    dialog.showModal();
  }
  api.onDownload((file) => { queue.push(file); next(); });
  dialog.addEventListener('close', async () => {
    if (!current) return;
    const entry = current, destination = dialog.returnValue;
    current = undefined;
    try {
      if (destination === 'model' || destination === 'engineering') {
        const { name, bytes } = await api.command('take-download', entry.id);
        await importFile(new File([bytes], name), destination);
      } else await api.command('forget-download', entry.id);
    } catch (error) { report(error.message.replace(/^Error invoking remote method .*?: Error: /, ''), true); }
    finally { next(); }
  });
}
