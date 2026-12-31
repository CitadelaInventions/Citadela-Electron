import { playLesson, playNavigation } from './workspaceLessonPlayer.js';
import { navigationSteps } from './workspaceShortcuts.js';
import './workspaceTutorials.css';

const lessons = {
  planning: ['Planning', [
    ['Lay out the work', 'Add task', 'Start with a task or try the example. Drag blocks to arrange them and pull a corner to resize. Use a section to group related work.'],
    ['Connect two blocks', 'Connect', 'Drag from a block’s right port to another block. Use a Sequence arrow for a prerequisite or a Reference arrow for related work. Click the arrow to add its side note.'],
    ['See what comes next', 'Sequence', 'Check the first ready task and see which ones are waiting. Drag the handles to set priorities. Click the status on a block to update its progress.'],
    ['Jump to the relevant workspace', 'Linked workspace', 'Select a block, choose a workspace in Details, and click the link on the block to open it. Add context in Side note or drop reference images onto the board.'],
  ]],
  schematic: ['Schematic', [
    ['Place a part', 'Components', 'Open Components, choose a part, and click the canvas where you want it. The preview follows the cursor until you place it.'],
    ['Connect pins', 'Pins', 'Hover to see the pin name. Click the source pin and then click the destination pin to create a wire.'],
    ['Tidy the layout', 'Wires', 'Drag a part to reposition it. Drag a wire bend to route it around parts while keeping both endpoints connected.'],
    ['Edit and verify', 'Properties', 'Select a part and open Properties to change its values. Open 3D View to inspect how the resulting circuit behaves.'],
  ]],
  preview: ['3D View', [
    ['Orient the bench', 'Fit circuit', 'Fit circuit restores the starting camera. Drag empty space to orbit, scroll to zoom, and drag a component body to reposition it.'],
    ['Wire the circuit', 'Pins', 'Click one pin and then a destination pin. Hover over a pin to check its name before wiring.'],
    ['Follow the signal', 'Inspect electrons', 'Select a conductor to open the electron microscope. Compare signal motion with carrier drift, then use display settings to adjust visibility and time scale.'],
    ['Try a live input', 'Component controls', 'Select a supported interactive component and operate its switch, knob, sensor, or input from the control card.'],
  ]],
  pcb: ['PCB', [
    ['Bring in a layout', 'Import PCB', 'Import a board or build from the current schematic. Schematic connections appear as airwires until matching pads are routed.'],
    ['Arrange footprints', 'Compact Automagic', 'Compact Automagic packs footprints, tries routing at several spacings, and fits the board when all nets can be routed. You can also drag footprints in 2D and use Fit Board to Parts.'],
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
  plotter: ['Plotter Scribble', [
    ['Set up the paper', 'Paper and pen', 'Set the sheet size and your pen’s raised and writing Z positions. Align the lower-left corner to work zero.'],
    ['Draw or import artwork', 'Pen', 'Drag to draw freehand or choose Line. Use current schematic brings in the active circuit. Import accepts a saved schematic or SVG outlines.'],
    ['Add lettering', 'Place text', 'Type the text and choose the font and letter height. Select Place text and click the paper where the lettering belongs.'],
    ['Review the pen movement', 'Preview in CNC', 'Review the pen lifts, travel, and work offset in CNC. Export G-code to save the pen job.'],
  ]],
  mechanical: ['Mechanical', [
    ['Design the gear', 'Add gear', 'Pick a gear type from the catalog. Set the module, tooth count, face width, and shaft bore. A compound gear puts the small stage on the floor above and joins the stages with a shaft.'],
    ['Build a train', 'Mesh with selected', 'Add the next gear against the selection, or choose two existing gears to mesh. A compound gear lets you choose which stage to mesh.'],
    ['Drive the train', 'Run motor', 'Set a source gear, enter its RPM, and run the motor. Turn the handwheel to move the train by hand. A negative RPM runs the source in reverse.'],
    ['Drive a planetary set', 'Planetary roles', 'Add a Planetary set, then pick the fixed member, input, and output. Hold the ring fixed to see the planets orbit with the carrier. Gear speeds shows the spin of each member viewed from above.'],
    ['Build on another floor', 'Gear floors', 'Open the gear wheel and choose Floors. Floor up and Floor down change the active floor. Move up and Move down relocate the selected gear or planetary set. Link shafts couples two gears on separate floors.'],
    ['Set the floor heights', 'Floor visibility', 'In 3D, drag the floor handles up or down. The gears and their shafts follow. Right-click a handle and choose Floors, then Visibility, to hide, show, or isolate that floor.'],
    ['Turn a corner', 'Rotate gear', 'Open Gear edits, then Rotate gear. Add miter pair makes a 1:1 right-angle drive. Choose an X, Y, or Z shaft to orient a loose gear, or select Turn 15° to rotate the train.'],
    ['Check contact', 'Stress overlay', 'Choose material and enter torque, RPM, and friction. The overlay follows the working tooth flanks. In 3D, left-drag a gear to turn it, right-drag to move it, and drag empty space or use arrow keys to orbit.'],
    ['Transfer the gears', 'Send gears to 3D Modeling', 'Send solid gears with their shaft bores and dimensions to 3D Modeling. Use Send gears to CNC Designer for 1:1 cutting profiles.'],
  ]],
  engineering: ['Engineering', [
    ['Select a whole solid', 'Tab + click', 'Hold Tab and left-click a solid. Use arrows to move it in X or Y and Page Up or Page Down for Z. Hold Shift for 10 mm steps.'],
    ['Measure a side', 'Alt + hover', 'Hold Alt over a solid in 3D. A nearby edge shows its length. A flat face shows both dimensions.'],
    ['Retract a face', 'Forceback Colission', 'Select a flat face to retract it until it clears the neighboring solid. The 0.10 mm clearance is editable in the feature history.'],
    ['Mirror a solid', 'Mirror', 'Choose the mirror plane and its offset. Apply it to the selected solid or enable Mirror new solids. The dashed guide marks the reflection plane.'],
    ['Test a fitted slider', 'Force Physics', 'Open the Sliding rail example from New. Choose Pick rail edge and click a straight lengthwise edge on the track. Drag the selected slider along the highlighted rail. Edge endpoints and physical stops limit its travel. Apply pose saves the position.'],
    ['Draw an outline', 'Draw outline', 'Choose New for a blank outline or a practice model. Drag a rectangle or circle on the grid. Drag its center to move it or pull a handle to resize it. Close a freeform outline by clicking its first point.'],
    ['Give the sketch height', 'Solid height', 'Drag the height slider, then choose Make solid at this height. In 3D, scroll to zoom, right-drag to orbit, and use Fit to center the model.'],
    ['Shape a face', 'Right-click a face', 'Choose Push/Pull, Add pad, Cut pocket, Round edge, or Bevel edge from the tool wheel. For pads and pockets, drag the profile first, then drag up to give it depth. For a round or bevel, hover an edge and drag up.'],
    ['Edit a configuration', 'Parameters', 'Change a linked expression and compare configurations. Earlier edits rebuild the feature history and report missing dependencies.'],
    ['Review the assembly', 'Open model', 'Open a STEP file under Model files. Right-click a face for Move body, Rotate body, and Face view. Review mass and interference, then use Export STEP to share the result.'],
    ['Prepare a machining profile', 'Send profile to CNC Designer', 'Send the selected sketch at its original millimetre size. Review cutter, stock, and cutting depth before enabling the profile.'],
  ]],
  model: ['3D Modeling', [
    ['Place a solid', 'Shape catalog', 'Choose an illustrated primitive or import a mesh. Move its preview over the workplane and click where you want it.'],
    ['Adjust dimensions', 'Resize', 'Drag a face handle to resize one side. Hold Alt to move both opposite faces or Shift to scale uniformly. Shape detail controls the triangle count.'],
    ['Combine solids', 'Union', 'Ctrl-click bodies or hold Tab and drag a box to select several. Union combines them, Subtract cuts from the active body, and Separate restores the members of a combined body.'],
    ['Edit vertices', 'Vertices', 'Select a corner and drag the arrows. Welded corners stay together. Changing topology detail is available before editing vertices.'],
    ['Sculpt and carve a body', 'Sculpt', 'Hover over a brush in the catalog to see its effect. Brush across the body and release to apply. Use Add volume or Carve volume to build solid material or cut it away. Undo sculpt restores the previous shape.'],
    ['Morph a whole body', 'Morph wheel', 'Right-click the body or press M with the canvas focused to open the wheel. Choose a morph and an axis, then drag horizontally over the body to adjust it. Release to keep the result.'],
    ['Generate a model', 'AI Shape Builder', 'Describe your model to a local Ollama model. Review the generated shape program, change dimensions in the code, and validate the 3D preview before adding it.'],
    ['Export geometry', 'Export mesh', 'Review the model scale and pick a mesh format. The editable solid geometry is also stored with the project.'],
  ]],
  assembly: ['3D Assembly Core', [
    ['Import the workspaces', 'Import or refresh', 'Tick the project sources you want to assemble, then import. Open a source tab to make design changes and refresh the assembly when ready. Save the project as CI2E to keep the assembly and its source files together.'],
    ['Mount a drive', 'Couple shaft', 'Right-click a motor or PCB-mounted servo to highlight its shaft. Choose Couple shaft, then click a bore opening. The bore and shaft axes line up. Use Couple at pivot for a solid with no hole.'],
    ['Join and mount parts', 'Join parts', 'Glue and Weld hold pieces together. Hinge lets them turn around the chosen axis. Anchor a housing or fixture, then use the move or rotate handles to position it.'],
    ['Run the machine', 'Run', 'Include Citadela IDE to compile the active Arduino Uno or Nano C++ sketch. Run the simulation and use Live inputs to operate switches and sensors. Select a motor or gear to read RPM, current, and torque. Try the output brake to see its effect on the motor.'],
    ['Inspect an interference', 'Gear jam bench', 'Run the Gear jam bench and select the highlighted stop. Use Move to drag it clear while the simulation runs. Contacts marks the touching points and shows force in newtons. A stalled drive shows an estimated contact force.'],
    ['Fasten a PCB', 'Fastener catalog', 'Choose a screw or bolt diameter and length. Select Fasten and click the PCB mounting hole. Use Fasten again and select the backing part within reach of the bolt. The PCB motor example has four installed bolts.'],
  ]],
  aero: ['Aerodynamics', [
    ['Bring in the model', '3D Modeling', 'Add solids in 3D Modeling and then open Aerodynamics. The tunnel uses those solids and their current transformations.'],
    ['Set airflow conditions', 'Airspeed', 'Change airspeed, yaw and pitch. Use temperature, pressure and humidity to change air density.'],
    ['Aim particles', 'Particle Ray', 'Turn on Particle Ray and hold left-click on a surface. The ray approaches from the side you point at.'],
    ['Read the estimate', 'Drag coefficient', 'Enter a drag coefficient for the conditions being evaluated. Compare projected area, dynamic pressure, and estimated drag across orientations.'],
  ]],
  liquidity: ['Liquidity', [
    ['Immerse a model', 'Water tank', 'Create or import a body in 3D Modeling. Select it in Liquidity, then adjust the fill level and model height. The dots trace the surface as the immersed body displaces water.'],
    ['Watch the surface move', 'Make a ripple', 'Click the surface or choose Make a ripple. Look for ripples spreading across the tank and reflecting around the model.'],
    ['Align a passage with the flow', 'Through-flow', 'Choose Through-flow. Turn the model around its center with Yaw, Pitch and Roll. Adjust inlet speed and watch the particles pass through openings or divert around solid faces.'],
  ]],
  heat: ['Heat dissipation', [
    ['Set the environment', 'Material', 'Select a model and its material. Set the air temperature and atmospheric pressure to match the environment you want to explore.'],
    ['Heat a face', 'Hold left', 'Move the source ring over a face and hold the left mouse button. Power controls how much heat the source adds and Spot size controls the heated area.'],
    ['Follow the heat', 'Surface temperature', 'Release the mouse and watch the temperature spread across the model and cool toward room temperature. The readout shows the peak temperature in the model.'],
  ]],
  project: ['Project', [
    ['Save the workspace', 'Save CI2E', 'A CI2E archive stores schematic, PCB, sketches, gears, modeling, airflow settings, CNC design and attachments as one project.'],
    ['Attach source files', 'Add files', 'Use the file tree to inspect or download project files. Attach source drawings and data that should travel with the project.'],
    ['Connect an account', 'Accounts', 'Open Accounts and sign in to Contra. For another network, paste the private connection code from the host into Pair.'],
    ['Exchange revisions', 'Push revision', 'Share the project code. Pull a collaborator’s revision before pushing new edits. Save a local CI2E copy before replacing your workspace.'],
    ['Host a LAN session', 'Citadela Workflow', 'On the same private network, share the invitation with collaborators and admit them from Project. Each participant works on their own tab in the browser.'],
    ['Manage collaborators', 'Pause or Disconnect', 'Watch each participant’s tab and recent edits. Pause or disconnect anyone from the roster. Approve an AI task on the host when it asks.'],
  ]],
  documentation: ['Documentation', [
    ['Add a block', 'Right-click', 'Open the wheel on the document page. Add headings, notes, pictures, links, or code. Select a block and edit it in Properties.'],
    ['Import workspace content', 'Import', 'Open Import on the wheel to reveal the second ring. Pick a workspace or file tree. For a 3D view, orbit and zoom, then choose Capture view.'],
    ['Draft from your project', 'Draft with AI', 'Describe your project and its readers. The local model reads project file excerpts. Review its draft before you add it to the document.'],
    ['Share the result', 'Export', 'Select a format and export the document. Save a CI2E project to keep the document and its source workspaces together.'],
  ]],
  chat: ['Project Chat', [
    ['Open a room', 'Room chat', 'Start Citadela Workflow in Project. Use Room chat from a workbench tab to open its conversation, or choose another room in Project Chat.'],
    ['Share a file', 'Attach file', 'Attach a file up to 8 MB and send it with your message. Participants with access to that room can download it.'],
    ['Review conversations', 'All rooms', 'The host can open All rooms to view messages from every room together. Send from All rooms to post in the shared Project room.'],
  ]],
  browser: ['Browser', [
    ['Open a browser tab', '+', 'Use the plus button in the workbench tab bar. Click a shortcut or enter an address or search. Choose Edit shortcuts to add or change sites.'],
    ['Switch or close tabs', 'Site icons', 'Click a site icon in the workbench tab bar to return to its page. Hover for the page title and close button. Open tabs return when you restart Citadela.'],
    ['Use a web image', 'Right-click', 'Right-click an image to open its wheel. Copy it or send it to Planning, CNC Designer, Plotter Scribble, or the project files.'],
    ['Use selected text', 'Right-click', 'Highlight the text, then right-click the selection. Send code to the IDE to edit it, or send text to a workspace that can place lettering.'],
    ['Use page and link actions', 'Right-click', 'Right-click an ordinary page for navigation and its address, a link to open it in a new tab, or a text field for clipboard and editing commands.'],
  ]],
};

export function installWorkspaceLessons({ dialog, circuit, onCircuit, getWorkspace }) {
  const shell = document.createElement('div'), nav = document.createElement('div');
  const content = document.createElement('div'), panel = document.createElement('section');
  shell.className = 'tutorial-shell';
  content.className = 'tutorial-content';
  nav.className = 'lesson-tabs'; nav.setAttribute('role', 'tablist'); nav.setAttribute('aria-label', 'Tutorial workspaces');
  nav.setAttribute('aria-orientation', 'vertical');
  panel.className = 'workspace-lesson'; panel.id = 'workspaceLesson'; panel.setAttribute('role', 'tabpanel'); panel.hidden = true;
  panel.innerHTML = `<h2 class="lesson-title"></h2><div class="lesson-player"><nav class="lesson-mode" aria-label="Tutorial type">
    <button class="pcb-tool" type="button" data-lesson="workflow" aria-pressed="true">Workspace demo</button>
    <button class="pcb-tool" type="button" data-lesson="navigation" aria-pressed="false">Navigation &amp; shortcuts</button></nav>
    <div class="lesson-demo" aria-hidden="true">
    <div class="lesson-demo-toolbar"></div><svg viewBox="0 0 530 180" class="lesson-picture"></svg>
    <svg viewBox="0 0 24 30" class="lesson-cursor"><path d="m3 2 17 14-9 1-4 9Z"/></svg></div>
    <div class="lesson-caption"><h3></h3><p></p></div><div class="lesson-transport">
    <button class="pcb-tool" type="button" data-lesson="prev">Previous</button>
    <button class="pcb-tool" type="button" data-lesson="play">Play demo</button><button class="pcb-tool" type="button" data-lesson="replay">Replay step</button>
    <button class="pcb-tool" type="button" data-lesson="next">Next step</button></div></div>
    <ol class="lesson-steps"></ol>`;
  circuit.id = 'componentLessons';
  circuit.setAttribute('role', 'tabpanel');
  circuit.before(shell);
  shell.append(nav, content);
  content.append(circuit, panel);
  let current = 'circuit', step = 0, timer, mode = 'workflow';
  const stepsFor = () => mode === 'navigation' ? navigationSteps(current) : lessons[current]?.[1] ?? [];
  const pause = panel.querySelector('[data-lesson="play"]');
  const order = ['planning', 'documentation', 'assembly', 'schematic', 'preview', 'pcb', 'ide', 'engineering',
    'mechanical', 'model', 'aero', 'liquidity', 'heat', 'designer', 'cnc', 'optical', 'plotter', 'project', 'chat', 'browser'];
  for (const [id, title] of [['circuit', 'Circuit parts'], ...order.map((id) => [id, lessons[id][0]])]) {
    const tab = document.createElement('button');
    tab.type = 'button'; tab.id = `tutorial-tab-${id}`; tab.dataset.topic = id; tab.textContent = title;
    tab.setAttribute('role', 'tab'); tab.setAttribute('aria-controls', id === 'circuit' ? circuit.id : panel.id);
    nav.append(tab);
  }
  function draw() {
    const [title] = lessons[current], steps = stepsFor();
    panel.querySelector('h3').textContent = steps[step][0];
    panel.querySelector('.lesson-caption p').textContent = steps[step][2];
    panel.querySelector('.lesson-demo-toolbar').replaceChildren(...[
      ['Citadela', 'lesson-demo-brand'], [title, 'lesson-demo-view'], [steps[step][1], 'lesson-demo-target'],
    ].map(([label, name]) => Object.assign(document.createElement('span'), { className: name, textContent: label })));
    for (const button of panel.querySelectorAll('.lesson-mode button')) button.setAttribute('aria-pressed', String(button.dataset.lesson === mode));
    const picture = panel.querySelector('.lesson-picture');
    if (mode === 'navigation') playNavigation(picture, title, steps[step]);
    else playLesson(picture, current, step);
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
    cursor.hidden = mode === 'navigation';
    cursor.style.left = `${to.left - from.left + to.width * .7}px`;
    cursor.style.top = `${to.top - from.top + to.height * .65}px`;
    if (!cursor.hidden) cursor.animate([{ translate: '-38px 38px' }, { translate: '0px 0px' }, { scale: .88 }, { scale: 1 }],
      { duration: 720, easing: 'ease-out' });
  }
  function stop() {
    clearInterval(timer); timer = null;
    pause.textContent = 'Play demo';
  }
  function show(id) {
    stop(); current = id; mode = 'workflow'; step = 0;
    for (const tab of nav.children) {
      const selected = tab.dataset.topic === id;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected) tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    panel.hidden = id === 'circuit'; circuit.hidden = id !== 'circuit';
    const active = id === 'circuit' ? circuit : panel;
    active.setAttribute('aria-labelledby', `tutorial-tab-${id}`);
    active.classList.remove('tutorial-topic-enter');
    void active.offsetWidth;
    active.classList.add('tutorial-topic-enter');
    content.scrollTop = 0;
    onCircuit(id === 'circuit');
    if (!panel.hidden) {
      panel.querySelector('.lesson-title').textContent = lessons[id][0];
      draw();
    }
  }
  nav.addEventListener('click', (event) => {
    const id = event.target.closest('[data-topic]')?.dataset.topic;
    if (id && id !== current) show(id);
  });
  nav.addEventListener('keydown', (event) => {
    const tabs = Array.from(nav.children), index = tabs.indexOf(event.target);
    if (index < 0 || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + tabs.length) % tabs.length;
    show(tabs[next].dataset.topic);
    tabs[next].focus({ preventScroll: true });
  });
  panel.addEventListener('click', (event) => {
    const action = event.target.dataset.lesson, last = stepsFor().length - 1;
    if (['workflow', 'navigation'].includes(action)) { stop(); mode = action; step = 0; draw(); return; }
    if (action === 'replay') { stop(); draw(); }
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
