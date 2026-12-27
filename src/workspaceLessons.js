const lessons = {
  preview: ['3D View', [
    ['Orient the bench', 'Fit circuit', 'Fit circuit restores the starting camera. Drag empty space to orbit, scroll to zoom, and drag a component body to reposition it.'],
    ['Wire the circuit', 'Pins', 'Click one pin and then a destination pin. Hover over a pin to check its name before wiring.'],
    ['Follow the signal', 'Inspect electrons', 'Select a conductor to open the electron microscope. Compare signal motion with carrier drift, then use display settings to adjust visibility and time scale.'],
    ['Try a live input', 'Component controls', 'Select a supported interactive component and operate its switch, knob, sensor, or input from the control card.'],
  ]],
  pcb: ['PCB', [
    ['Bring in a layout', 'Import PCB', 'Import a board or build from the current schematic. Schematic connections appear as airwires until matching pads are routed.'],
    ['Arrange footprints', 'Fit Board to Parts', 'Drag footprints in 2D and rotate them before routing. Fit Board to Parts tightens the outline around placements and copper.'],
    ['Route and add vias', 'Auto Route All', 'Click two pads for a manual route or route all connections. The router checks spacing and can place vias to switch copper layers.'],
    ['Inspect clearance', 'Check board', 'Run the board checks and review remaining airwires and clearance errors. Switch to 3D to inspect the assembled placement.'],
    ['Prepare copper isolation', 'CNC Manufacturing', 'Set the isolation width and cutter details. Preview the paths before transferring the board to CNC Designer or exporting it.'],
  ]],
  ide: ['IDE', [
    ['Choose the target', 'Board', 'Select the real board or simulation target and choose Arduino C++ or Python. Install its board package in Board Manager when needed.'],
    ['Write the sketch', 'Sketch', 'Open a sketch or write one in the editor. Add libraries with Library Manager. Review any AI draft before applying it.'],
    ['Build and run', 'Verify', 'Verify Arduino C++ to compile it and read the output. In Simulation, place the board, wire parts, and choose Run sketch to exercise supported firmware.'],
    ['Connect by USB', 'Board port', 'Refresh ports after plugging in your board and choose its serial port. A port in use by the CNC connection is unavailable here.'],
    ['Send the program', 'Upload to board', 'Upload writes the compiled Arduino sketch. In Python mode, install supported MicroPython firmware and use Upload main.py. Open Serial Monitor to inspect output.'],
  ]],
  designer: ['CNC Designer', [
    ['Set up the stock', 'Stock and cutting tool', 'Enter actual stock dimensions and review the tool diameter, clearances, and cutting settings for the material and machine.'],
    ['Place and align', 'Object browser', 'Place a shape or import a board. Gears transferred from Mechanical arrive at full millimetre size with their bore geometry intact. Drag and rotate each object to align it.'],
    ['Choose the operation', 'Operation', 'Assign an inside, outside, on-path, pocket, or drill operation and set its depth. Enable holding tabs on profiles that need support.'],
    ['Review the simulated path', 'Preview toolpath', 'Generate a preview and check the outline, starting Z, machining order, and clearances. Use Preview PCB isolation to view isolation by itself.'],
    ['Save the machine job', 'Export G-code', 'Export G-code or enable a multi-operation job for a tool change sequence. Select the intended work offset before generating the program.'],
  ]],
  cnc: ['CNC', [
    ['Connect the controller', 'Serial port', 'Choose USB serial or a network driver in Options. Select the device and firmware, then confirm the live connection state.'],
    ['Home and check offsets', 'Home', 'Home the controller and verify the workspace limits. Review machine position and work position before setting the active work offset.'],
    ['Review before running', 'Load G-code', 'Load a local program or send a preview from CNC Designer. Inspect tool travel, start coordinates, and safe Z in Simulation.'],
    ['Control a live run', 'Start', 'Start becomes available after the sender checks the controller and job. Use Pause, Resume, and Stop to control the run and monitor live progress.'],
    ['Handle tool changes', 'Tool change', 'Wait for the prompt between operations. Set the replacement tool’s work Z or use the touch probe before continuing.'],
  ]],
  optical: ['Optical Inspection', [
    ['Open the camera', 'Start camera', 'Choose your inspection camera and start live video. Align the crosshair with the tool center reference.'],
    ['Find the board', 'Detect board', 'Run automatic placement detection. Review the outline, adjust corners if needed, and confirm the reference corner.'],
    ['Use the reviewed outline', 'Use outline', 'Check the detected orientation and work offset. Use the reviewed outline to align the program to the physical stock.'],
    ['Inspect the result', 'Inspect', 'Run inspection along the selected traces and review the recorded evidence. Check each repair candidate before generating a repair program.'],
  ]],
  mechanical: ['Mechanical', [
    ['Design the gear', 'Add gear', 'Set module, tooth count, face width and shaft bore. Roll the mouse wheel over a gear to change its tooth count directly.'],
    ['Mesh a pair', 'Mesh with selected', 'Mesh a new gear against the selection. Left-drag to rotate through a meshed train and right-drag to move a gear.'],
    ['Check contact', 'Stress overlay', 'Choose material and enter torque, RPM, and friction. Read the contact pressure, tooth bending, and sliding-loss estimates.'],
    ['Transfer a cut profile', 'Send gears to CNC', 'Send 1:1 profiles to CNC Designer and align them on the stock. Review the bore and outer cuts, material settings, and cutter fit before export.'],
  ]],
  model: ['3D Modeling', [
    ['Place a solid', 'Shape catalog', 'Choose an illustrated primitive or import a mesh. Move its preview over the workplane and click where you want it.'],
    ['Adjust dimensions', 'Resize', 'Drag axis handles or enter exact dimensions. Choose whether to resize about the center or keep a face fixed. Set Shape detail and check the resulting triangle count.'],
    ['Combine solids', 'Union', 'Select a body and a second operand. Union combines them, Subtract cuts the operand out, and Intersect keeps shared volume. Separate restores the original bodies.'],
    ['Edit vertices', 'Vertices', 'Select a corner and drag the arrows. Welded corners stay together. Changing topology detail is available before editing vertices.'],
    ['Export geometry', 'Export mesh', 'Review the model scale and pick a mesh format. The editable solid geometry is also stored with the project.'],
  ]],
  aero: ['Aerodynamics', [
    ['Bring in the model', '3D Modeling', 'Add solids in 3D Modeling and then open Aerodynamics. The tunnel uses those solids and their current transformations.'],
    ['Set airflow conditions', 'Airspeed', 'Change airspeed, yaw and pitch. Use temperature, pressure and humidity to change air density.'],
    ['Follow the flow', 'Particles', 'Raise Particle count for a denser view. Tracers turn near the model, and warm trails identify close contact. Pause particles to inspect a frame.'],
    ['Read the estimate', 'Drag coefficient', 'Enter a drag coefficient for the conditions being evaluated. Compare projected area, dynamic pressure, and estimated drag across orientations.'],
  ]],
  project: ['Project', [
    ['Save the workspace', 'Save CI2E', 'A CI2E archive stores schematic, PCB, sketches, gears, modeling, airflow settings, CNC design and attachments as one project.'],
    ['Attach source files', 'Add files', 'Use the file tree to inspect or download project files. Attach source drawings and data that should travel with the project.'],
    ['Connect an account', 'Accounts', 'Open Accounts and sign in to Contra. For another network, paste the private connection code from the host into Pair.'],
    ['Exchange revisions', 'Push revision', 'Share the project code. Pull a collaborator’s revision before pushing new edits. Save a local CI2E copy before replacing your workspace.'],
  ]],
};

const visuals = {
  preview: '<path class="lesson-flow" d="M92 124h92l48-55h93l38 55h71"/><rect x="194" y="51" width="91" height="37" rx="6"/><circle cx="92" cy="124" r="13"/><circle cx="434" cy="124" r="12"/>',
  pcb: '<rect x="108" y="22" width="314" height="140" rx="15"/><path class="lesson-flow copper" d="M144 62h80l47 49h107 M144 120h62l55-51h116"/><circle cx="144" cy="62" r="14"/><circle cx="144" cy="120" r="14"/><circle cx="378" cy="69" r="14"/><circle cx="378" cy="111" r="14"/>',
  ide: '<rect x="105" y="23" width="318" height="135" rx="12"/><path class="lesson-code" d="M128 54h103m-103 18h222m-195 18h165m-192 18h58m-58 18h172"/><path class="lesson-flow" d="M363 115h17l8-8 18 18"/>',
  designer: '<rect x="111" y="18" width="308" height="146" rx="7"/><path class="lesson-flow" d="M141 118V53h245v65H141Z"/><circle cx="257" cy="86" r="30"/><circle class="lesson-tool" cx="141" cy="53" r="7"/>',
  cnc: '<path d="M139 151h262m-242-32h210M166 29h189m-173 0v92m156-92v92m-79-92v45l-14 14m63 33v30m-107-30v30"/><path class="lesson-flow" d="M181 119h65l13-31 31 31h58"/><circle class="lesson-tool" cx="259" cy="88" r="8"/>',
  optical: '<rect x="104" y="22" width="321" height="142" rx="12"/><path class="lesson-flow" d="m158 58 196-12 21 87-202 15Z"/><path d="M264 63v59m-30-29h60"/><circle class="lesson-tool" cx="264" cy="93" r="10"/>',
  mechanical: '<g class="lesson-gear-left"><circle cx="210" cy="86" r="47" stroke-dasharray="8 6" stroke-width="12"/><circle cx="210" cy="86" r="36"/><circle cx="210" cy="86" r="12"/><path d="M210 50v20"/></g><g class="lesson-gear-right"><circle cx="306" cy="86" r="37" stroke-dasharray="7 6" stroke-width="11"/><circle cx="306" cy="86" r="27"/><circle cx="306" cy="86" r="9"/><path d="M306 59v16"/></g><circle class="lesson-tool" cx="264" cy="86" r="7"/>',
  model: '<path class="lesson-solid" d="m180 56 85-35 88 35v75l-88 38-85-38V56Zm0 0 85 37 88-37m-88 37v76"/><path class="lesson-flow" d="M264 92h151m-151 0-58 56m58-56V9"/><circle cx="264" cy="92" r="8"/>',
  aero: '<path d="m216 78 52-30 65 34-56 38-61-32Z"/><path class="lesson-flow" d="M98 41h323M98 62h82q54-28 122-19l59 19h62M98 85h78q29 61 88 65 50 0 89-58h68M98 132h95m137 0h93"/>',
  project: '<path d="M137 41h100l24 24h131v77H137V41Z"/><path class="lesson-code" d="M158 92h107m-107 22h159"/><path class="lesson-flow" d="M325 113h52m-14-12 14 12-14 12"/>',
};

export function installWorkspaceLessons({ dialog, circuit, onCircuit, getWorkspace }) {
  const nav = document.createElement('div'), panel = document.createElement('section');
  nav.className = 'lesson-tabs'; nav.setAttribute('role', 'tablist'); nav.setAttribute('aria-label', 'Tutorial workspaces');
  panel.className = 'workspace-lesson'; panel.id = 'workspaceLesson'; panel.setAttribute('role', 'tabpanel'); panel.hidden = true;
  panel.innerHTML = `<div class="lesson-player"><div class="lesson-demo" aria-hidden="true">
    <div class="lesson-demo-toolbar"></div><svg viewBox="0 0 530 180" class="lesson-picture"></svg>
    <svg viewBox="0 0 24 30" class="lesson-cursor"><path d="m3 2 17 14-9 1-4 9Z"/></svg></div>
    <div class="lesson-caption"><h3></h3><p></p></div><div class="lesson-transport">
    <button class="pcb-tool" type="button" data-lesson="prev">Previous</button>
    <button class="pcb-tool" type="button" data-lesson="play">Play demo</button>
    <button class="pcb-tool" type="button" data-lesson="next">Next step</button></div></div>
    <ol class="lesson-steps"></ol>`;
  circuit.id = 'componentLessons';
  circuit.setAttribute('role', 'tabpanel');
  dialog.querySelector('header').after(nav);
  circuit.after(panel);
  let current = 'circuit', step = 0, timer;
  const pause = panel.querySelector('[data-lesson="play"]');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  for (const [id, title] of [['circuit', 'Circuit parts'], ...Object.entries(lessons).map(([id, [title]]) => [id, title])]) {
    const tab = document.createElement('button');
    tab.type = 'button'; tab.id = `tutorial-tab-${id}`; tab.dataset.topic = id; tab.textContent = title;
    tab.setAttribute('role', 'tab'); tab.setAttribute('aria-controls', id === 'circuit' ? circuit.id : panel.id);
    nav.append(tab);
  }
  function draw() {
    const [title, steps] = lessons[current];
    panel.querySelector('h3').textContent = steps[step][0];
    panel.querySelector('.lesson-caption p').textContent = steps[step][2];
    panel.querySelector('.lesson-demo-toolbar').replaceChildren(...[
      ['Citadela', 'lesson-demo-brand'], [title, 'lesson-demo-view'], [steps[step][1], 'lesson-demo-target'],
    ].map(([label, name]) => Object.assign(document.createElement('span'), { className: name, textContent: label })));
    panel.querySelector('.lesson-picture').innerHTML = visuals[current];
    panel.querySelector('.lesson-demo').dataset.workspace = current;
    panel.querySelector('ol').replaceChildren(...steps.map(([name], index) => {
      const row = document.createElement('li'), button = document.createElement('button');
      button.type = 'button'; button.className = 'pcb-tool'; button.textContent = name;
      if (index === step) button.setAttribute('aria-current', 'step');
      button.addEventListener('click', () => { step = index; draw(); });
      row.append(button); return row;
    }));
    panel.querySelector('[data-lesson="prev"]').disabled = step === 0;
    panel.querySelector('[data-lesson="next"]').disabled = step === steps.length - 1;
    const demo = panel.querySelector('.lesson-demo'), target = demo.querySelector('.lesson-demo-target');
    const cursor = demo.querySelector('.lesson-cursor');
    const from = demo.getBoundingClientRect(), to = target.getBoundingClientRect();
    cursor.style.left = `${to.left - from.left + to.width * .7}px`;
    cursor.style.top = `${to.top - from.top + to.height * .65}px`;
    if (!reduce.matches) cursor.animate([{ translate: '-38px 38px' }, { translate: '0px 0px' }, { scale: .88 }, { scale: 1 }],
      { duration: 720, easing: 'ease-out' });
  }
  function stop() {
    clearInterval(timer); timer = null;
    pause.textContent = 'Play demo';
  }
  function show(id) {
    stop(); current = id; step = 0;
    for (const tab of nav.children) tab.setAttribute('aria-selected', String(tab.dataset.topic === id));
    panel.hidden = id === 'circuit'; circuit.hidden = id !== 'circuit';
    (id === 'circuit' ? circuit : panel).setAttribute('aria-labelledby', `tutorial-tab-${id}`);
    onCircuit(id === 'circuit');
    if (!panel.hidden) draw();
  }
  nav.addEventListener('click', (event) => {
    const id = event.target.closest('[data-topic]')?.dataset.topic;
    if (id) show(id);
  });
  panel.addEventListener('click', (event) => {
    const action = event.target.dataset.lesson, last = lessons[current]?.[1].length - 1;
    if (action === 'prev' && step > 0) { step -= 1; draw(); }
    if (action === 'next' && step < last) { step += 1; draw(); }
    if (action === 'play') {
      if (timer) { stop(); return; }
      if (step === last) { step = 0; draw(); }
      pause.textContent = 'Pause demo';
      timer = setInterval(() => {
        if (step >= last) { stop(); return; }
        step += 1; draw();
      }, 5200);
    }
  });
  dialog.addEventListener('close', stop);
  return { open() { show(Object.hasOwn(lessons, getWorkspace()) ? getWorkspace() : 'circuit'); } };
}
