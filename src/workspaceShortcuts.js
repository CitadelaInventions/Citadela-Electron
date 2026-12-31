const tabs = ['Switch workspaces', '← / →', 'Focus a workspace tab and press Left or Right. Home and End jump to the first and last tabs.', 'Next workspace opened'];
export const shortcuts = {
  planning: [
    ['Undo a board edit', 'Ctrl + Z', 'Focus the board. Undo the latest edit with Ctrl+Z, or redo it with Ctrl+Y.', 'Previous board restored'],
    ['Cancel a connection', 'Esc', 'Press Escape when drawing an arrow to cancel the connection in progress.', 'Connection cancelled'],
  ],
  documentation: [
    ['Open the block wheel', 'Shift + F10', 'Focus the document page or a block. Press Shift+F10, then use arrow keys and Enter to choose an action.', 'Block wheel opened'],
    ['Close the wheel', 'Esc', 'Press Escape to dismiss the wheel and return to the document.', 'Block wheel closed'],
  ],
  schematic: [
    ['Rotate a part', 'R', 'Select a component and press R to rotate it.', 'Part rotated'],
    ['Remove a selection', 'Delete', 'Select a part or wire and press Delete to remove it. Ctrl+Z undoes the edit.', 'Selection removed'],
  ],
  preview: [
    ['Orbit the circuit', 'Drag', 'Drag empty space to orbit. Scroll to zoom around the circuit.', 'Camera orbited'],
    ['Operate a focused control', 'Space', 'Focus an interactive control such as a push button and press Space or Enter to operate it.', 'Control operated'],
  ],
  pcb: [
    ['Cancel a route', 'Esc', 'Press Escape to cancel placement or finish moving the route preview before selecting another tool.', 'Route preview cleared'],
    ['Undo an edit', 'Ctrl + Z', 'Undo the last board edit with Ctrl+Z. Use Ctrl+Y to redo it.', 'Board edit reversed'],
  ],
  ide: [
    ['Resize the output area', '↑ / ↓', 'Focus the divider above Output and Serial Monitor. Up increases its height, Down reduces it.', 'Output area resized'],
    ['Use the command bar', 'Tab', 'Tab to Verify or Upload on the command bar, then activate the button with Enter.', 'Focused action activated'],
  ],
  designer: [
    ['Cancel placement', 'Esc', 'Press Escape to leave the current placement tool.', 'Placement cancelled'],
    ['Remove an object', 'Delete', 'Select a design object and press Delete outside a text field.', 'Object removed'],
  ],
  cnc: [
    ['Jog on X or Y', 'Arrow keys', 'Enable keyboard jog, connect and home the machine, then use an arrow key for the configured XY step.', 'XY jog command'],
    ['Jog on Z', 'PgUp / PgDn', 'With keyboard jog enabled, Page Up raises Z and Page Down lowers it by the configured step.', 'Z jog command'],
  ],
  plotter: [
    ['Draw on the page', 'Left drag', 'Choose Pen and drag across the sheet to add a stroke.', 'Stroke drawn'],
    ['Activate a plotter command', 'Tab', 'Tab to a button in the Plotter toolbar. Press Enter to activate it.', 'Focused action activated'],
  ],
  optical: [
    ['Nudge the crosshair', 'Arrow keys', 'Focus the camera overlay and use the arrow keys to move the crosshair one step at a time.', 'Crosshair nudged'],
    ['Activate a camera command', 'Tab', 'Tab to Detect board or Use outline on the command bar. Press Enter to activate it.', 'Focused action activated'],
  ],
  mechanical: [
    ['Open the gear wheel', 'M', 'With the gear canvas focused, press M or right-click. Use arrow keys to browse a wheel and Enter to choose.', 'Gear wheel opened'],
    ['Change floors', 'Page Up / Down', 'Focus the 2D or 3D canvas and press Page Up or Page Down to change floors. Use Move up or Move down on the wheel to move the selection.', 'Floor changed'],
    ['Turn the handwheel', 'Arrow keys', 'Focus the Rotation knob and use the arrow keys to turn the source gear. Hold Shift for larger steps. You can also drag around the knob.', 'Gear train turned'],
    ['Orbit the 3D gears', 'Arrow keys', 'In 3D preview, focus the gear canvas and use the arrow keys to circle the assembly.', 'Gear camera orbited'],
    ['Move a gear in 3D', 'Right drag', 'Right-drag a gear to move it on the workplane. Left-drag to turn the gear train.', 'Gear moved'],
    ['Change the tooth count', 'Wheel', 'Roll the mouse wheel over a gear to change its tooth count.', 'Tooth count changed'],
  ],
  engineering: [
    ['Move a complete solid', 'Tab + click', 'Hold Tab and left-click the solid. Use the arrow keys for the X and Y axes and Page Up or Page Down for Z. Hold Shift for larger steps.', 'Solid selected'],
    ['Read a side length', 'Alt + hover', 'Hold Alt as you hover over a face or edge to show its dimensions.', 'Side measured'],
    ['Open the face wheel', 'Shift + F10', 'Focus the 3D canvas and point at a face. Shift+F10 opens the face wheel. Use arrows to choose and Enter to activate.', 'Face wheel opened'],
    ['Cancel a shape edit', 'Esc', 'Press Escape while dragging or while a face tool is active to discard the preview.', 'Original solid restored'],
  ],
  model: [
    ['Select a group', 'Tab + drag', 'Hold Tab with the pointer over the modeling canvas and drag a box around items.', 'Objects selected'],
    ['Add or remove from selection', 'Ctrl + click', 'Hold Ctrl and click an object to toggle its membership in the selection.', 'Selection updated'],
    ['Open the morph wheel', 'M', 'With the modeling canvas focused, press M or right-click a body. Use the arrow keys to move around the wheel and Enter to choose.', 'Sculpt wheel opened'],
  ],
  assembly: [
    ['Open machine tools', 'M', 'Focus the assembly canvas and press M or right-click. Choose Join parts or Edit parts for more tools.', 'Assembly wheel opened'],
    ['Position a part', 'T / R', 'Select a part and press T to move it or R to rotate it. Drag the handles in the viewport.', 'Transform handle active'],
    ['Join two parts', 'Shift + Click', 'Select the first part, then Shift-click the second part. Choose a joint from the wheel or Properties.', 'Joint targets selected'],
    ['Run or pause', 'Space', 'With the assembly canvas focused, press Space to run or pause. Press F to fit all parts.', 'Simulation paused'],
  ],
  aero: [
    ['Freeze the particles', 'Space', 'Press Space while the wind tunnel is active to pause. Press it again to resume. Sliders and text fields keep their normal controls.', 'Particles paused'],
    ['Fire the particle ray', 'Hold left', 'Enable Particle Ray and hold the left mouse button on the model. Move over its surface to aim as you fire.', 'Continuous particle ray'],
    ['Orbit without firing', 'Right drag', 'Drag with the right mouse button to inspect the model and recorded particle paths.', 'Camera orbited'],
  ],
  liquidity: [
    ['Pause the fluid', 'Space', 'With the tank or channel canvas focused, press Space to pause or resume the simulation.', 'Fluid paused'],
    ['Inspect the surface', 'Left drag', 'Drag on the viewport to orbit the tank or channel. Click the tank surface without dragging to make a ripple.', 'Tank orbited'],
  ],
  heat: [
    ['Apply heat', 'Hold left', 'Aim the ring at a face and hold the left mouse button. Release it to let the model cool.', 'Heat applied'],
    ['Inspect another face', 'Right drag', 'Right-drag on the viewport to orbit while the temperature map stays on the model.', 'Model orbited'],
    ['Freeze the temperature', 'Space', 'With the model canvas focused, press Space to freeze or resume the thermal field.', 'Temperature held'],
  ],
  project: [
    ['Open a file from the tree', 'Tab + Enter', 'Tab to the file in the project tree and press Enter to export a copy through Citadela File Manager.', 'File browser opened'],
    ['Navigate the file picker', '↑ / ↓', 'In Citadela File Manager, focus the file list and use Up or Down to move between entries.', 'Next file highlighted'],
    ['Jump to a preview', 'Shift + F10', 'Focus a file in the tree. Right-click it or press Shift+F10 to scroll the preview stack to its workspace.', 'Workspace preview revealed'],
  ],
  browser: [
    ['Navigate to a website', 'Enter', 'Press Enter after typing in the address bar to open the website or search.', 'Page opened'],
    ['Reach the browser controls', 'Tab', 'Use Tab in the browser toolbar to reach Back, Forward, Reload and the address field.', 'Next control focused'],
  ],
  chat: [
    ['Write a multiline message', 'Enter', 'Press Enter inside the message field to add a line.', 'New line'],
    ['Reach the room list', 'Tab', 'Use Tab to reach room buttons and Enter to open the focused conversation.', 'Room opened'],
  ],
};

export function navigationSteps(workspace) { return [...(shortcuts[workspace] ?? []), tabs]; }
