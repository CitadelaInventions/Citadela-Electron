# Citadela Electron

**English** · [Български](README.bg.md)

Citadela Electron is a macOS and Windows circuit editor and simulator with a linked 2D schematic, PCB placement workspace, and orbitable 3D physics preview. It uses the Citadela clover logo and teal and white palette. It starts with a voltage source, resistor, and ground reference. The built-in library includes passives, diodes, transistors, logic gates, Arduino style boards, sensors, motors, connectors, displays, controls, loads, and instruments. You can also save your own named part variants.

## Run

Install Node.js 24 and run these commands from the project directory on either macOS or Windows:

```sh
npm ci
npm run build
npm start
```

Install dependencies on the machine where you will run the app. A `node_modules` directory copied from another operating system needs a fresh `npm ci`.

To verify or package the app:

```sh
npm run test:models
npm run test:field
npm run test:smoke
npm run test:pcb-ui
npm run test:access-db
npm run package:mac   # On macOS: build an Apple Silicon .dmg
```

## Windows 11 release workflow

Run the workflow from the project directory with Python 3 and Node.js 24 (including npm) on PATH.

```powershell
python tools/workflow.py                 # Test, package, and verify Windows x64
python tools/workflow.py test            # Model, AI pipeline, PCB logic, and field tests
python tools/workflow.py test pcb-ui     # Exercise the PCB editor in Electron
python tools/workflow.py test smoke      # Run the full app smoke test
python tools/workflow.py test packaged   # Smoke-test the existing unpacked release
python tools/workflow.py test ai         # Verify Ask AI with local Ollama
python tools/workflow.py test arduino    # Compile a sketch and test its simulated I/O
python tools/workflow.py test maintenance # Verify update, repair, and local AI setup
python tools/workflow.py watch           # Rebuild after source edits settle
python tools/publish_desktop.py          # Copy the current portable build to the desktop
```

### Automatic updates and repair

On Windows x64, Citadela checks its [official GitHub releases](https://github.com/CitadelaInventions/Citadela-Electron/releases) during startup. Both the installed and portable editions verify the release checksum, replace the current version, and reopen. The startup check also verifies bundled files, including the Arduino compiler and serial driver, and can reinstall the current release to repair them.

Citadela starts or installs Ollama when needed. Missing 4B and 9B models download in the background. The status bar shows progress, and the workspace opens when GitHub is unreachable. Install or open **0.51.0** once to enable these updates.

### Publish Windows builds to GitHub

Run `python tools/publish_github.py --setup` in a terminal. It opens GitHub CLI sign-in when needed, uses `CitadelaInventions/Citadela-Electron` by default, and creates a private repository if needed. The script commits project source and attaches the portable app and installer to a versioned GitHub release. Pass `--repo OWNER/REPOSITORY` to set a different destination.

After setup, `python tools/workflow.py` and `python tools/workflow.py watch` publish after the Windows smoke test passes. Use `python tools/publish_github.py` to retry an upload of the completed build. Bump the package version when publishing a new download.

The release workflow installs dependencies if needed and writes an installer and a portable `.exe` to `release/`. After the packaged smoke test passes, it copies the portable app to your desktop as `Citadela Electron.exe`. If Windows has locked the previous desktop copy, the workflow saves the new build with its version and timestamp in the filename. Use `Ctrl+C` to stop the watcher. Ask AI connects to a local Ollama installation on Windows. The setup and verification commands are in [LOCAL_AI.md](LOCAL_AI.md). The Windows package currently needs an Access database runtime for `.accdb` import and export.

## Citadela IDE

Open **Citadela IDE** next to PCB. Select the exact board and its USB port, install a board package if needed, then use **Verify** and **Upload to board**. The Library Manager searches Arduino’s index and can add the installed library’s include to the sketch. **Ask AI** uses local Qwen 9B and shows a draft for review.

The **Simulation** tab shares your circuit and 3D workspace. It executes AVR firmware for Uno R3 and the ATmega328P Nano. On supported ESP32 boards, **Compiled firmware** builds the sketch with the selected Arduino board package and runs it in Espressif’s emulator. The circuit can drive GPIO and ADC inputs, read firmware GPIO and PWM outputs, and connect an SHT31 temperature and humidity sensor over I²C. Changing I²C wiring takes effect on the next run. [Espressif emulator peripheral support](https://github.com/espressif/esp-emulator/blob/v1.6.0/docs/guides/FEATURES.md).

Use **Virtual Wi-Fi** for association and DHCP. Match the sketch’s SSID and password to the virtual access point. **Virtual Bluetooth LE** can scan for advertising firmware, connect, and read a GATT attribute by handle. The radios operate inside the emulator. On ESP32-S2 and ESP8266, the IDE offers the quick GPIO sketch bench. [Espressif’s browser emulation guide](https://github.com/espressif/esp-emulator/blob/v1.6.0/docs/guides/BROWSER.md).

Drag the divider above **Output and serial monitor** to resize it, or focus the divider and use the arrow keys. Use **Options → IDE Colors** to change the editor, console, and syntax colors.

## Apple Silicon build notes

Mac packaging also bundles a free local language model and an arm64 Java runtime for Access database export/import. Install Ollama on the build Mac and run `ollama pull qwen3.5:4b-q4_K_M` first; see [LOCAL_AI.md](LOCAL_AI.md). People using the packaged app do not need to install Ollama, Java, or create an account. When running from source, run `npm run prepare:access-db` before using the library database buttons.

The 0.22.0 release for this laptop is an Apple Silicon `.dmg` under `release/`. Open the disk image and drag **Citadela Electron** to Applications. The Mac build is unsigned. If macOS blocks it, attempt to open the app once, then use **System Settings → Privacy & Security → Open Anyway** if offered.

Version 0.22.0 bundles Qwen3.5 4B Q4 for Apple Silicon.

The smoke test launches Electron, checks copper electron readouts and both editors, opens a separate preview window, exercises native save/open, loads the examples, checks the Ask AI prompt UI, and writes screenshots under `qa/`. It also checks moving component interior markers in the starter resistor, winding examples, and capacitor plate leads. `npm run test:glow` checks visible motion around the Ask AI rim and a still reduced-motion version. `tools/packaged-smoke.mjs` verifies a packaged app; `tools/packaged-ai-smoke.mjs` verifies a unique circuit through the bundled model and Ask AI form. `tools/ai-unique-acceptance.mjs` tests additional held-out prompts with simulated switch behavior.

## Edit a circuit

1. Switch between **Schematic** and **3D view**. Both show the same circuit. **Pop out** keeps a separate 3D view alongside the editor.
2. Search the component library and click a part, then click either view to place it. You can also drag a part from the library onto a view.
3. Click a component to select it, or drag it to move it. Wires follow its terminals. Use **Rotate** or `R` to turn the selected part by 90°.
4. Click one terminal dot and then another to connect them. Wiring starts from the pin you click; no mode switch is needed. Wires run in horizontal and vertical segments with right-angle bends. Drag a wire in either view to reposition its route while its ends stay attached.
5. Click a component or wire to select it. A selected resistor shows a magnified spiral with larger moving particles; choose **Inspect inside** or double-click the resistor to bring it close. Choose **Inspect electrons** on a wire for its magnified copper sample. Edit values in **Properties**; extra settings, live values, and terminals expand when needed. Press `Delete` or `Backspace`, or use **Remove** in **Properties**, to remove the selection.
6. Under **Display controls**, move the **Workspace size** width and height sliders to resize the field in both views. **Fit circuit** shrinks it around the placed parts and wire bends. Board size is saved in circuit JSON and participates in undo/redo. Use **Examples** to load a capacitor charge/release circuit, an inductor field circuit, an LED junction circuit, a motor and magnetic field circuit, or an Arduino board driving an LED and servo. Use `⌘Z` / `⌘⇧Z` on Mac or `Ctrl+Z` / `Ctrl+Y` on Windows to undo or redo. **New** starts a blank board; **Open** and **Save** use JSON circuit files.
7. Choose **Ask AI** to build a new circuit or change the current one. A moving, multicolour edge light surrounds the prompt; reduced-motion mode keeps the colours still. The prompt has no project preset buttons. **Build/Make** requests use the bundled local model to design from the full request. For repeated direct loads, the model specifies groups, values, and controls and a generic compiler wires the new circuit; more complex requests use model-authored nets. A failed model design is not silently replaced with a saved template. **Add/Change** requests keep the open board and apply a checked edit. The model can infer parts, quantities, arrangement, control behavior, and targets on the existing board. The compiler wires the result and the simulator checks it before committing one Undo step. New AI circuits are spaced across an automatically sized board, with right-angle routes that avoid part bodies where possible. Parallel branches align their loads and share supply and return rails. AI edits preserve existing positions and put new parts in a separate section or near their target. Supported edits include adding powered loads, meters, switch-state indicators, a supply fuse, and parameter changes. Dense 68-part transistor logic still needs zooming to inspect individual stages. See [LOCAL_AI.md](LOCAL_AI.md) for scope and limits.

### Pick a MOSFET

Choose **N-channel MOSFET** or **P-channel MOSFET** from the component library to open the corresponding side picker. Search by model, maker, package, or catalog ID. Choose a part and place it on the canvas, or use **Use generic MOSFET** for the editable generic model. Dragging a MOSFET onto the canvas also opens the picker and keeps the drop position.

The picker comes with the 107 parts in `mosfets_populares.xlsx`. A chosen part starts with the midpoint magnitude of its listed gate threshold range, or the available bound if only one is listed. Its maximum on-resistance is converted from milliohms to ohms. The remaining ratings and the source note appear under **MOSFET datasheet** in Properties. To refresh the bundled catalog from a workbook with the same columns, run `python tools/import_mosfets.py PATH_TO_WORKBOOK` with `openpyxl` available, then rebuild.

**NPN transistor** and **PNP transistor** open a separate picker with 400 bipolar transistors from `transistores_bipolares_populares.xlsx`. Selection fills in the part number and hFE gain using the midpoint of the listed range or the minimum when it is the only bound. Properties shows the other ratings and marks rows flagged for review. Refresh the bipolar catalog with `python tools/import_bjts.py PATH_TO_WORKBOOK`.

### Pick a diode, relay, servo, or inductor

The side picker searches 1,100 parts from the component catalog workbook. Pick a model or use **Use generic part**. The chosen part retains its catalog identity in the saved circuit. Open **Part specifications** in Properties for ratings, operating notes, and the source. Standard and fast silicon rectifiers share the **Rectifier diode** picker.

The simulator seeds supported parameters from the catalog, including forward drop and breakdown, relay coil and contact resistance, servo supply and current where published, and inductance and DC resistance. Contact arrangements, recovery time, saturation, and other listed ratings describe the physical part. Refresh the bundled catalog with `python tools/import_electrical_parts.py PATH_TO_WORKBOOK` and rebuild.

The connector pickers include USB Type A, B and C, Micro and Mini USB, VGA, RS-232, RCA, HDMI, ATX and AUX. The hardware catalog also includes RF antennas, Peltier modules, LED displays with seven segments and a decimal point, I²C screens and capacitive touch modules. Open **Part specifications** to see a model’s ratings and manufacturer documentation. The simulator drives individual LED segments and touch outputs, estimates Peltier heat pumping and shows I²C screen power state. Connector protocol performance, antenna radiation and I²C display graphics are reference features.

Select an interactive component in **3D view** to turn its potentiometer, adjust illumination or temperature, flip a switch, hold a pushbutton or touch a capacitive pad. Keyboard focus on a momentary control supports holding Space or Enter. **Component shells** uses bundled KiCad CAD meshes for supported packages. License and model credits ship with the assets. [KiCad 3D library license](https://www.kicad.org/libraries/license/).

### Connect named terminals

Click the first terminal dot and then the destination terminal dot. The selected part's inspector lists the pin name, physical side, and connected neighbors; **Wire from** starts from that exact pin. A wire stays connected when either part moves or rotates. Drag a wire to move its bends; its endpoints remain on the terminals. Wire routes are stored in the circuit JSON file.

Circuit JSON files saved by Electron Field still open in Citadela Electron; the saved circuit format remains compatible.

## PCB placement and CAD export

Choose **PCB** to transfer the schematic's parts and electrical connections into a board layout. Drag footprints to align them, rotate a selected footprint with **Rotate** or `R`, and use **Draw board** or the width and height fields to set a physical outline in millimetres. **Arrange** provides a starting placement. Dashed airwires show connections that still need copper routing.

The **Grid** selector in the lower-right corner sets the spacing and snap in both PCB views. Open **CNC Manufacturing** beside **Properties** and **Options** to access **Bare FR-4**, **Show isolation**, and **Export SVG**. Set a default isolation width there, or select a trace to set its isolation per side. Select **Front copper** or **Back copper** for preview and export. The SVG uses millimetres at 1:1 scale and includes separate closed paths for copper, isolation, drills, and the board outline.

To mill isolation, set the bit name, shape and dimensions in **CNC Manufacturing**. The cut width uses the V-bit angle and tip or the ball-end radius at the requested depth. Set the board's surface Z, depth, step-down, stepover, clearance, feeds and spindle speed. **Preview toolpath** opens the **CNC** workspace and enables **Export G-code** for the previewed settings. Generated jobs use G54 work coordinates in millimetres, with XY at the lower-left of the machining side. **Mirror back copper in X** is enabled initially for a left-to-right board flip. Match the job's coordinates to the work zero on the controller. [LinuxCNC G-code reference](https://linuxcnc.org/docs/stable/html/gcode/g-code.html).

Use **Load G-code** in **CNC** to preview a local program. **Simulate** moves the tip through the program and colors completed lines. Set preview start X/Y/Z and the surface plane, then choose **Apply start position**. Imported files are previewed locally. The simulator reads XYZ rapid and feed moves, XY arcs, metric and inch units, and absolute and incremental coordinates. It reports unsupported instructions with their source line.

Open **CNC → Machine** to connect by USB serial. Choose the COM port, baud rate and either **Grbl 1.1** or **grblHAL**. Use **Home machine** for the controller's homing cycle. **Active work offset** selects G54 through G59, and **Set work zero** applies to the selected offset and axes. The Machine panel shows the firmware's **Soft limits** setting ($20) and axis travel. The console sends individual commands and shows controller replies. [Grbl settings](https://github.com/gnea/grbl/blob/master/doc/markdown/settings.md) · [grblHAL commands](https://github.com/grblHAL/grblhal_docs/blob/main/content/markdown/04-Reference/01-system-commands-reference.md).

Single-operation G-code follows the active work offset unless the file declares its own. If the file declares another offset, select it and verify its origin before pressing **Start**. **Check job** validates the loaded file without sending moves. After homing in Citadela, the sender can check the planned coordinates against the firmware travel bounds and report the first line outside them before streaming.

Use the axis buttons for step jogging. Right-click the CNC grid to copy work coordinates or confirm a jog to XY. An XY target from the grid keeps Z at its current height and requires an idle controller reporting work coordinates above the configured jog clearance. The blue marker shows the reported live tool location. The orange marker follows simulation playback. [Grbl jogging](https://github.com/gnea/grbl/wiki/Grbl-v1.1-Jogging).

After homing, the visualizer fits the estimated XY travel envelope using the homed machine position, the active work offset and the configured axis travels. Your work zero stays in effect. The top-left readout shows live XYZ, machine and work positions, feed rate and spindle speed as reported by the controller. [Grbl status reports](https://github.com/gnea/grbl/blob/master/doc/markdown/interface.md#real-time-status-reports).

**CNC Designer** opens a stock layout where you can place shapes, text and artwork in 2D or 3D. Set the stock and cutter dimensions. For each object, choose a path cut, inside or outside profile, pocket, or drill operation and set its depth. Closed profiles support holding tabs with adjustable count, width and height. **Image** traces supported image files to SVG and lets you set the threshold, smoothness and number of depth layers. **Preview toolpath** opens the simulation. For single-operation work, select **Job work offset** in CNC Designer or PCB Manufacturing. The job uses millimetres, with the XY origin at the lower-left and Z0 on the stock surface in CNC Designer.

The **Object browser** shows transferred PCB traces, vias and pads by net on the imported copper side. Check objects and give them a group name to preview them together. **Show selection only** changes the preview.

Enable **Multi-operation job** to schedule milling, drill sizes and the outside profile in one Citadela CNC job. **Job work offset** sets the fixture for every operation. Preview each operation or save the complete job as a `.citadela-cnc` file. For an older G54 job with G55 active, choose **Use G55 for this job** and confirm the stock is set to the G55 origin. Between operations, the sender waits for the spindle to stop and shows the next bit, Z jog controls and live work Z. Touch off, retract above clearance, and choose **Run next operation**. The selected fixture and XY work origin stay in effect throughout the job.

For automatic touch-off, open **Automatic Z touch probe** in the tool-change window. Place the plate on the stock, verify that the controller sees the input change, then release the probe and enter the plate thickness, maximum downward travel, probe feed and retract work Z. **Probe, zero and retract** sets Z in the job’s active fixture from the measured contact and moves to the specified height. Remove the plate and lead before confirming **Run next operation**.

In **CNC → Surface probe**, home the machine and enter a G54 scan rectangle or use the homed workspace bounds with an edge margin. Set the sample spacing, Safe Z above the highest obstruction, lowest permitted probe Z, and separate travel and probe feeds. Use a probe that can detect the surface at every sample location. A small fixed touch plate can only measure the area it covers. The sender traverses XY at Safe Z, probes down slowly, retracts and repeats. The measured surface is shown in 3D and can be saved as a Wavefront OBJ in G54 millimetres.

Open **Optical inspection** beside **CNC** and load a single level copper isolation operation. Select your USB camera, home the controller, and jog to a clear work Z in the active fixture with the spindle stopped. Set the camera’s pixels per millimetre, angle, and XY offset from the cutter to the centre of the image at that height.

Place the entire rectangular FR4 board in the camera view against a contrasting backing and choose **Detect board edges**. In the aligned view, labelled **Aligned G55** when G55 is active, compare the orange physical outline with the programmed outline and paths. For plain G-code, enter the programmed stock width, height, and lower-left coordinates. Verify the reference corner, make any fine X, Y, or angle adjustments, and select **Use reviewed outline**. The **Manual reference marks** controls remain available for other setups.

Test a known-good groove before scanning. The camera checks visible isolation at intervals and saves frames for suspect locations. Select the locations you want to re-cut and use **Preview selected repairs**. For a newly aligned board, choose **Send aligned job to CNC**. Both previews use the alignment’s work offset and open in **CNC** for review before **Start**. Set the physical board top Z, mill clearance, RPM, and feeds for your cutter. Check electrical isolation separately.

### Component labs and live input

Choose a part and move the cursor over the schematic or 3D workspace to preview where it will be placed. The part picker shows reference photos for supported packages. Photo sources and licenses are listed in [reference photo credits](src/public/reference-photos/CREDITS.md).

**Explore examples** includes combined ranging, environmental sensing, input controls, and signals demos, plus catalog labs built from the included part types. **Tutorials** shows live wire pulses and traces the selected device’s readings. In the 3D simulation, select **Microphone signal** and click **Use laptop microphone** to drive its terminals from the default Windows input. Capture stops when you select another part, leave the 3D view, or press **Stop microphone**.

In **CNC → Machine**, enter G54 XYZ triplets for **Min Pos** and **Max Pos**. The machine moves Z to clearance before crossing in XY, then moves to the selected Z at the Z jog feed. **Spindle** lets you set the commanded RPM and direction while idle and apply a speed override when the controller reports override values. Open **Options → Macro Editing** to create and save named G-code macros. In **CNC → Macros**, review a saved macro, then run it through the sender. The sender uses supported XYZ G-code in G54 and provides the regular pause, resume and stop controls.

In **Options → Macro Editing → Block code**, build a macro with movement, spindle, wait, and repeat blocks. Drag a block within its stack or use the arrow buttons to reorder it. **Convert to G-code** shows the generated program. Save from the block tab to keep the visual source editable. Home the machine before running a saved macro from **CNC → Macros**.

**CNC → CNC AI** uses local Ollama with `qwen3.5:4b-q4_K_M`. Home the machine, stop the spindle, and set a Safe G54 Z above stock and clamps. Enter a positioning or retract request, for example “Move to G54 X20 Y15.” The assistant previews XY positioning at clearance and upward Z retraction on the CNC viewport. Review the G-code and approve **Run reviewed plan** to move. The app checks live XYZ limits and rejects a preview if the machine position, homing, or G54 reference has changed. **Stop motion** cancels the operation and requires homing again.

You can also ask CNC AI to run the loaded file or a saved block macro by name. Review the exact commands and use the operation picker for a multi-operation job. The sender checks homing, the current G54 reference, and travel limits before starting each operation. Multi-operation jobs still pause for a verified tool change. **Stop motion** interrupts the active operation. The AI activity panel shows the selection, preflight checks, and controller progress.

In **Ask AI**, inspect the live **Draft simulation** and expand **AI activity and preview** to see plans, repairs and checks. Select a step to inspect its draft and highlighted component. For edits, review the **Added**, **Removed**, and **Changed** lists before choosing **Approve and apply** or **Reject edit**. The editor applies an approved draft as one undoable change. The **AI activity** button reopens the previous preview and any pending review.

The schematic assistant gets an index of the installed component types and detailed records for relevant parts. Name a manufacturer part number or custom library part in the request to retrieve its available pin names, simulation parameters, ratings and sources. With Ollama, the optional `hf.co/CanadaDiver/KiCad-Gemma4-E2B-v2:Q8_0` model is selectable in **Ask AI** for local non-commercial use under its [model license](https://huggingface.co/CanadaDiver/KiCad-Gemma4-E2B-v2). The app uses locally installed weights.

For more complex requests, Ask AI plans the functional stages, looks up the parts needed by those stages, wires the draft, and executes electrical test cases. The notes show measurements and failed expectations. A failed initial topology can trigger a new plan for the affected stages. The schematic preview sits beside the activity notes and runs the same circuit simulator as the editor.

Ask for an **Arduino Uno** and describe its inputs, outputs, and behavior. The assistant generates the sketch from the real connections, compiles it, and runs its firmware in the virtual Uno. Accepted sketches open in the Arduino code editor and are saved with the circuit. For an existing Uno, ask to update its sketch and use the normal edit review to approve it.

Open **Options** beside **Explore examples** to change the colors in **PCB Designer**, **Simulation Colors** or **Schematic Colors**. Each tab can reset its own colors.

In **CNC → Simulation**, load or preview the G-code, then connect a controller in **Machine**. **Start** streams a supported XYZ program to an idle controller in G54. **Pause** requests feed hold, **Resume** continues, and **Stop** holds and resets the controller to clear queued moves. Home the machine again before restarting a stopped job. The live tip follows reported work coordinates. Cutting progress uses controller line numbers when available and estimates progress from the reported position otherwise. Block acknowledgements indicate acceptance, and the sender waits for Idle before marking the job complete. [Grbl streaming and status](https://github.com/gnea/grbl/blob/master/doc/markdown/interface.md).

**Options → Sender Options** switches between USB serial and network TCP/Telnet, sets the status interval, and enables single-step send/response or a manual pause after each block. When idle polling is off, **Refresh status** requests an update. Live jobs continue polling. For supported grblHAL boards, set the Wi-Fi network over USB, restart the controller, and enter its hostname or IP and TCP port. The optional web pendant serves read-only status at the chosen port and can share its link on the local network. [grblHAL networking](https://github.com/grblHAL/ESP32/blob/master/main/wifi.c).

**Route trace** finds a shortest clear path within the configured 45° or 90° routing mode and search grid. Trace edits preserve clearance from other traces on the same copper layer. Routes on the same net can meet at a shared pad or via.

**Auto Route All** starts with the shortest unrouted connections on the selected copper layer. If a route is blocked, it can place net-assigned vias and cross on the other layer. The result keeps existing tracks, reports any remaining connections, and can be undone in one step.

**PCB → CNC Manufacturing → Open in CNC Designer** imports the selected side's isolation geometry, copper reference, outline and drill groups. The outline and drill groups start excluded from the toolpath. Include them when setting up the matching profile or drill job.

**PCB → Fit Board to Parts** fits a rectangular outline around the placed parts, traces, vias, holes and silkscreen. It keeps their relative positions and can be undone.

In **PCB → CNC Manufacturing**, enable **Use fixed isolation for all traces** and enter the width in millimetres per side. The preview, SVG and milling toolpaths use the width on both copper layers. Turn the option off to restore each trace’s own width.

**PCB → Import PCB** opens native KiCad and EasyEDA boards as editable Citadela projects. Move or rotate footprints to carry their connected track ends, and double-click an imported track to add a bend. Save the edits with **Save**, or send the edited outer copper to **CNC Manufacturing → Open in CNC Designer**. Imports with incomplete copper or fixed fills remain available for reference. Refill and verify those layers in the source CAD before generating milling paths.

**Tutorials** opens interactive circuits for the built-in components and demos based on the electrical models used by custom parts. Hover or click a schematic or 3D terminal to see its full pin name.

In **CNC → Machine**, use the directional pad for XY and the rocker for Z. The keyboard button enables one jog step per keypress. Arrows move XY, PgUp and PgDn move Z, and Esc turns keyboard jogging off. Set the step and feed separately for XY and Z.

**CNC Designer → Import PCB** accepts Gerber and Excellon files together or in a ZIP, KiCad `.kicad_pcb` boards, EasyEDA Standard PCB JSON, and EasyEDA Pro archives with readable board data, including `.epro` and `.epro2`. For Altium, Eagle, OrCAD, DipTrace and other PCB editors, use their Gerber and drill export. Preview the copper, outline and holes, select a milling side, and confirm the stock thickness and isolation width. When the importer flags missing copper or unsupported shapes, export the board as Gerbers before generating toolpaths.

Use **CNC Designer → Preview PCB isolation** to generate just the imported isolation using the bit, feeds, and clearance from **PCB → CNC Manufacturing**. The cut width uses the actual pocket depth for tapered bits. If the standard Designer preview cannot fit the stock tool inside a pocket, it names the blocked object and estimates the widest region when possible.

Click two pads on the same electrical net to draw a copper trace. The router finds a short 45° or 90° path around other pads, copper, holes, and board edges using the selected width and clearance. Click the board between pads to add manual bends. Select a trace to edit its width, display color, copper layer, and bend mode in **Properties**; drag its bend handles to reshape it. Overlapping copper on different nets and traces crossing unrelated pads are rejected. **Options** sets default trace width, bends, routing grid, clearance, copper layer, trace color, board thickness, and solder mask color. Traces follow their pads when footprints move; choose **Check board** to inspect clearances and remaining airwires after placement changes.

Use the **Place** menu for a via, mounting hole, plated drill hole, silkscreen text, rectangular outline, or polygon outline. A polygon is finished with a double-click. Select or drag a placed item in 2D; its dimensions, side, and via net are editable in **Properties**. Assign a via to a schematic net, then connect a front-layer trace and a back-layer trace to that via to bridge the layers. Vias, holes, text, board outlines, trace routes, and options save with the circuit and participate in undo and redo. Switch between **2D** and **3D** to see board thickness, drilled openings, copper rings and tracks, silkscreen, and component models. Footprints can also be dragged in 3D.

**Export CAD** saves a KiCad project ZIP containing the schematic, board, routed copper segments, vias, drill holes, silkscreen text, and supporting symbol and footprint libraries. EasyEDA can import KiCad project files through its format converter. Trace color is a display setting and is not embedded as a physical copper color in KiCad. The exported board is a design draft: the in-app clearance check does not replace manufacturing DRC. Inspect package dimensions and pad assignments, choose verified manufacturer footprints, and complete fabrication checks in a CAD editor. The 3D models are visual approximations, and simulation-only parts use provisional footprints where no exact physical package is known.

| Part | Typical connection |
| --- | --- |
| Voltage source or battery | `+` (`p`) to a load; `−` (`n`) to the return path |
| Resistor, capacitor, inductor, motor | `A` (`a`) and `B` (`b`) are the two ends |
| Diode, LED | `A` (`a`) is the anode; `B` (`b`) is the cathode |
| MOSFET | `G` controls the channel, `D` is drain, `S` is source |
| Arduino Uno R3 | `D0`–`D13` digital I/O, `A0`–`A5` analog or digital I/O, `5V`, `VIN`, and `GND` power headers |
| Arduino Nano style board | `5V` and `GND` power it, `A0` reads an analog node, and `D2`/`D3` drive outputs |
| Servo | Connect `5V`, `GND`, and `SIG` (`signal`) to a control output |
| RGB LED | `R`, `G`, and `B` are channel anodes; `K` is the common cathode |

### Program an Arduino Uno

Place **Arduino Uno R3**, select the board, and open **Arduino code** in Properties. Edit a sketch or open an `.ino` file, then choose **Upload**. On Windows the bundled Arduino toolchain compiles the code locally, and the simulated ATmega328P executes the result. You can also load a compiled Uno `.hex` file directly. Compiler output, Reset Uno, and a bidirectional Serial monitor are available in the code editor. Uploaded firmware and its source are saved with the circuit.

The Uno matches the R3 board proportions and exposes the digital, analog, and power headers in the schematic and 3D views. New boards placed from the library start with virtual USB power. Turn that off in Properties when using an external supply on the 5V or VIN header. Uploaded code controls D0–D13 and A0–A5, including ADC, PWM, the D13 indicator, timers, interrupts, and simulated servo pulses. The included Arduino example and older circuits retain their manual I/O controls until you upload a sketch.

Circuit voltages are sampled at solver steps. High-speed signals and electrical timing are approximate, and connected I²C or SPI devices need their own simulation models. The bundled core includes the Arduino AVR Boards libraries and Servo. [Arduino Uno R3](https://docs.arduino.cc/hardware/uno-rev3/) · [Arduino CLI](https://github.com/arduino/arduino-cli/releases/tag/v1.6.0) · [AVR8js](https://github.com/wokwi/avr8js)

In 3D, drag empty space to orbit, scroll to zoom, and right drag to pan. In the schematic, scroll to zoom and right drag to pan. The reset button restores the active view. Space pauses or resumes simulation.

## 3D appearance and model time

The 3D canvas uses a pale white and Citadela blue board, grid, and frame that match the surrounding controls. **Component shells** shows recognizable housings. Select any part to open its cutaway, or double-click it to zoom in. Every built-in part has a behavior card with readings from the solver and an illustration of how it interacts with the circuit. Catalog models and custom parts use the presentation of their electrical model with their own parameters. The 3D parts illustrate component families at approximate dimensions.

Carrier groups grow as they leave the leads and enter a component. Select **Electron drift (3D)** for carrier direction, with amber groups for holes inside PNP and P-channel devices. In **Signal pulses**, the pulses also enlarge inside the parts. The cutaways keep capacitor plates and insulated gates separate. Follow the coil and contacts in a relay, the alternating junction pairs in a bridge rectifier, or the logic output indicators on gates and Arduino boards. Heat, fields, light and sound are shown as separate visual effects driven by the circuit model. [OpenStax on AC components](https://openstax.org/books/university-physics-volume-2/pages/15-2-simple-ac-circuits) · [OpenStax on semiconductor devices](https://openstax.org/books/university-physics-volume-3/pages/9-7-semiconductor-devices) · [Arduino Uno R3 documentation](https://docs.arduino.cc/hardware/uno-rev3/).

In **Electron drift (3D)**, scattered groups move between wires and conducting components at their terminals. Each group keeps its scattering pattern as it enters and grows inside a component. Groups choose among branches according to the solved currents. Open switches and capacitor plates end their respective paths.

In the capacitor cutaway, blue electron groups build up on the face of the negative plate and gold plus signs mark the matching electron deficit on the positive plate. The blue groups stay on the plate while the capacitor holds charge, then move toward the lead during discharge. When voltage reverses, the plates swap roles. The behavior panel reports plate A’s signed charge in coulombs. [OpenStax on capacitor plates and charge](https://openstax.org/books/university-physics-volume-2/pages/8-1-capacitors-and-capacitance).

Each schematic and 3D workspace grid square is 1 cm on a side, with a 4 cm perimeter. **Simulation speed** changes how fast modeled circuit time passes, from 0.01× to 100×. Click **Real time** to target one simulated second per elapsed second. The status bar shows the time actually solved. Transients, heat, motor angle, electron drift, and the detached 3D preview follow the same clock. The solver takes shorter steps after a circuit change and for faster AC or clock signals. Edits preserve stored charge, inductor current, and motor state. Capacitors, inductors, and motor windings use second-order transient integration when consecutive steps support it.

**Signal pulses** is the default **Flow view**. In the schematic, pulses follow live wires. The 3D view traces current paths inside components and shows capacitor plates separately. The pulse display follows current direction and stretches estimated wire transit time by 600 million so the motion is visible. Its timing uses the wire permittivity and leaves the circuit solver's time scale intact. Choose **Electron drift (3D)** for physical copper drift based on solved current, wire area, carrier density, and model time. **Particle size** adjusts marker diameter.

**Charging colors** tint grouped markers and their conductors using solved voltage relative to the circuit reference. Teal is neutral, amber is positive, and violet is negative. On wires touching a capacitor, a sky-blue tint distinguishes falling stored charge from rising charge; those wires can show a phase tint even at 0 V. The phase uses the magnitude of voltage **across the capacitor**, so a shared voltage shift does not masquerade as charging. The **Capacitor charge and release** example visibly changes color during its cycle. Turning this layer off restores the original teal markers. Electrons themselves always carry the same negative charge; the colors describe conductor potential and connected capacitor behavior, not electrons gaining or losing charge. [OpenStax on RC charging](https://openstax.org/books/university-physics-volume-2/pages/10-5-rc-circuits).

Click **Inspect electrons** above the canvas. It uses the selected wire, or picks the wire carrying the most current when you haven't selected one. The GPU draws zigzag free flights and recent collision trails in a 2 nm statistical copper sample. The model estimates a mean interval of about 25 femtoseconds in copper and slows down scattering for display. In **Electron drift (3D)**, groups show scattering around the solved mean drift throughout the circuit. A separate 50 µm filament magnifies that net motion. At 0.5 A through a 1 mm² wire, the mean drift crosses that window in about 1.36 modeled seconds. [OpenStax conduction model](https://openstax.org/books/university-physics-volume-2/pages/9-2-model-of-conduction-in-metals).

Set **Copper area** under **Advanced wire settings** to match the conductor's cross section. The app uses that area and the routed length to calculate resistance, voltage drop, current division, electron inventory, and drift. The default is 1 mm², with 1 scene unit representing 1 cm. The resistance uses standard annealed copper at 20 °C. With 0.5 A through a 1 mm² wire, the estimated drift is 36.8 µm per modeled second and about 3.12 × 10¹⁸ electrons cross a section per second. Properties shows wire resistance and voltage drop. Measurements includes a one-millimeter ruler for net drift. [OpenStax on drift](https://openstax.org/books/university-physics-volume-2/pages/9-2-model-of-conduction-in-metals), [NIST copper wire tables](https://nvlpubs.nist.gov/nistpubs/Legacy/circ/nbscircular31e4.pdf#page=33).

**Signal speed estimate** and **Longest wire delay estimate** use the rendered wire length and editable **Wire εeff**. The default 2.77 gives roughly 1.8 × 10⁸ m/s. Those measurements estimate field propagation. Circuit voltages and currents use a lumped resistance model. Simulating wavefronts and reflections requires a transmission-line or field model with known conductor and return-path geometry. [MIT OpenCourseWare on wire propagation](https://ocw.mit.edu/courses/6-004-computation-structures-spring-2017/pages/c20/c20s1/).

## Component library

The built-in library covers:

- DC and AC voltage sources, current source, logic input, clock, and ground
- Resistor, capacitor, inductor, and potentiometer
- Silicon, Schottky, Zener, and photo diodes, plus LED
- NPN and PNP transistors, N-channel and P-channel MOSFETs
- AND, OR, NOT, NAND, NOR, XOR, and XNOR gates; comparator and op-amp
- Switch, fuse, relay, lamp, buzzer, voltmeter, and ammeter
- Battery, push button, NTC thermistor, photoresistor, and DC motor
- Arduino Uno and Nano style boards, servo motor, and common-cathode RGB LED
- Bench supply, function generator, microphone signal, PWM source, current shunt, heating element, supercapacitor, variable capacitor, ferrite bead, rectifier and TVS diodes, laser and infrared LEDs, reed switch, loudspeaker, piezo transducer, electromagnet, cooling fan, and Darlington NPN variants
- PTC thermistor, RTD temperature sensor, strain gauge, varistor, solar cell, thermocouple, SPDT switch, bridge rectifier, and phototransistor

Use **Add your part** above the library to make a named, searchable variant with an optional part number, based on a supported electrical model. Select and configure a placed part, then choose **Save to library** to reuse those exact parameter values. Use **Edit** on a saved library part to change its name, number, model, or parameter values. Your custom library is stored on this Mac; placed parts keep their name, part number, and values in saved circuit files. This supports real part numbers that fit an existing model. Parts with fundamentally different behavior require a new model; no finite built-in catalog can cover every manufacturer device or specification.

### Export and import the library database

Choose **Export database** below the component library to save the complete library as a Microsoft Access `.accdb` file. You can send this file to a teacher or open it in Access on a Windows computer. Choose **Import database** to merge the editable custom parts from a Citadela `.accdb` into this Mac's library. Imported parts with the same ID update existing entries; other local parts remain. Existing circuits are not changed. Export again after editing parts in Citadela to make an updated database file.

The database has six related tables:

| Table | Contents | Editable for import |
| --- | --- | --- |
| `ComponentTypes` | All built-in part types, names, categories, and model IDs | No |
| `Pins` | Terminal IDs, labels, order, and schematic positions | No |
| `DefaultParameters` | Built-in default values and value types | No |
| `CustomParts` | Your part names, numbers, and selected built-in model | Yes |
| `CustomParameters` | Typed values for each custom part's model parameters | Yes |
| `BehaviorModules` | Electrical, visual, flow, thermal, PCB, and property-control bindings | No |

In Access, edit `CustomParts` and `CustomParameters` while preserving their IDs and relationships. A custom part must use one of the exported `ComponentTypes.type` model IDs and provide all of that model's default parameter keys. Numeric values go in `numberValue`, text in `textValue`, and booleans in `booleanValue` (`1` or `0`), with the matching `valueType`. The other tables document built-in models and are checked against the app on import. `BehaviorModules` records which built-in code handles each part and control; it does not contain executable simulation code. The app rejects invalid or changed built-in rows instead of loading untrusted code from the database.

Definitions and default values live in `src/componentCatalog.js`. Electrical behavior lives in `src/circuitModel.js`.

## Simulation model

The circuit engine connects terminals into nodes and solves component-level nodal equations on the CPU. Capacitors, inductors, and motor windings carry transient state. The motor uses winding resistance and inductance, back EMF, torque proportional to current, inertia, viscous friction, and opposing load torque; **Winding inductance** is editable. Diodes have piecewise forward-drop models; transistors are simplified switch models. Logic gates, the comparator, and op-amp use idealized implicit supplies. A voltage source's **current limit (A)** caps its output; the connected load determines the actual current below that limit. Battery charge, motor speed, Arduino board I/O/PWM, servo angle, and RGB LED channel currents have simplified live state. The buzzer is an electrical load without generated sound. This is an interactive component-level approximation, not full SPICE signoff or quantum transport.

### Powered parts and magnetic field

The LED and RGB LED emit visible 3D light only when their solved forward current is positive; the lamp brightens with dissipated power. These are normalized visual brightnesses, not calibrated lumens or a spectral model. The DC motor windings receive a teal current highlight, and its rotor turns at the solved RPM and pauses with the simulation. The highlight identifies energized coils; it does not represent physical incandescence. A larger winding inductance makes current build and decay more slowly. The **Motor and magnetic field** example shows a powered motor, inductor, and relay coil together.

Enable **Magnetic field** under display controls to see current-driven arrows over the 3D board. Teal `⊙` points out of the board; amber `⊗` points into it. Every current-carrying conductor creates a field, and coils concentrate it. A charging capacitor contributes an equivalent displacement-current field estimate; no carriers cross its dielectric. The overlay sums finite conductor-segment contributions using the Biot–Savart law and the [2022 CODATA vacuum permeability](https://physics.nist.gov/cuu/pdf/JPCRD2022CODATA.pdf). It assumes **1 scene unit = 1 cm** and samples above simplified wire, coil, and plate geometry; **Peak field estimate** is the largest sampled magnitude, not a measured device specification. Field work is capped at 384 source segments; the count shows `+` when more are omitted. The field does not feed magnetic coupling, material permeability, hysteresis, or eddy currents back into the circuit solver. Accurate field strength for a real device needs its dimensions, winding turns, materials, and measured current distribution. At branched ideal-wire junctions, the solver's displayed wire current path is one representative allocation, so local magnetic arrows there are qualitative.

Capacitor paths end on separate metal plates; no conduction electron crosses the dielectric. Inside a battery or source, the view stops at the metal terminals rather than drawing electrons through an electrolyte or an unspecified power stage. The inductor and motor views follow their windings while visible field rings respond to current. The built-in components have 3D representations; semitransparent cases reveal applicable device interiors, including board traces and an Arduino style central chip. Electrons are not consumed in a resistor; energy is transferred to heat. The density view represents the whole wire conductor, grouped markers show current direction and illustrative interior transport, and the microscope's static cube draws individual points only in its explicitly sized sample.

### Temperature layer

Switch on **Temperature layer** to see a false-color overlay on components and wires, a scale, the hottest part's temperature, and the selected part's value. Set ambient temperature in the display controls. Each part exposes editable thermal resistance (°C/W) and thermal capacity (J/°C). The lumped thermal model advances temperature from dissipated electrical power and cooling toward ambient. Source heating uses current squared times internal resistance; wire warmth uses an assumed small resistance. The layer estimates warmth and does not yet change electrical parameters as parts heat up.

The app supports up to 500 parts and 1,000 wires in a saved document. WebGL 2 is required for the 3D view; the status bar reports a software renderer if one is detected.

## References

- [OpenStax, the Biot–Savart law](https://openstax.org/books/university-physics-volume-2/pages/12-1-the-biot-savart-law)
- [OpenStax, motor back EMF](https://openstax.org/books/university-physics-volume-2/pages/13-6-electric-generators-and-back-emf)
- [MIT OpenCourseWare, DC motor winding and torque model](https://ocw.mit.edu/courses/2-12-introduction-to-robotics-fall-2005/9158f91fc935aae58345446fc110f6e7_chapter2.pdf)
- [US Department of Energy, LED light output and efficacy](https://www1.eere.energy.gov/buildings/publications/pdfs/ssl/led_energy_efficiency.pdf)
- [OpenStax, Ohm's law and current direction](https://openstax.org/books/physics/pages/19-1-ohms-law)
- [OpenStax, electric power and energy](https://openstax.org/books/college-physics-ap-courses/pages/20-4-electric-power-and-energy)
- [MIT OpenCourseWare, signal propagation on wires and when a lumped model applies](https://ocw.mit.edu/courses/6-004-computation-structures-spring-2017/pages/c20/c20s1/)
- [OpenStax, electric current and electron drift](https://openstax.org/books/college-physics/pages/20-1-current)
- [NIST, speed of light in vacuum](https://physics.nist.gov/cuu/Constants/Value/c.html)
- [Vishay, resistor color code](https://www.vishay.com/docs/49411/resistor_color_code_calculator.pdf)
## Project workspaces

Use the icon tabs to open Mechanical, 3D Modeling, Aerodynamics, and Project. Titles expand on hover or keyboard focus. **Project → Save CI2E** stores the editable circuit and board, simulation settings, both IDE languages, gears, modeling and wind tunnel settings, CNC design and loaded G-code. Imported PCB source files and files added through **Add files** appear in the project browser.

The active tab keeps its title expanded. The top toolbar follows the active workspace. Tutorials, Options and Accounts stay accessible across the app. **Tutorials** opens the current workspace’s miniature walkthrough, with a topic selector, step-by-step controls and an animated pointer. The Circuit parts topic retains the live circuit demonstrations.

In Mechanical, left-drag rotates equal-module spur gears, right-drag moves them, and scrolling over a gear changes its tooth count. Enter the shaft bore and choose **Send gears to CNC Designer** to transfer the tooth profiles and bores at 1:1 scale. Review the stock, bit, depth, and alignment there before previewing the toolpath.

In 3D Modeling, choose **Shape catalog** or **Import model**. The importer accepts STL, OBJ, GLB, glTF, PLY, 3MF, FBX, DAE, AMF, 3DS and VTK triangle meshes. For a glTF model with external resources, select its model and resources together. Choose a resize anchor to hold either face or scale around the center. Shape detail changes primitive tessellation and shows the actual triangle count. Set it before moving welded corners in **Vertices**. Export as STL, OBJ, PLY or GLB.

Aerodynamics shows up to 2,800 moving tracers that deflect around the model’s surface. It estimates drag using projected area, air properties, and a user-entered drag coefficient. [NASA Glenn drag equation](https://www.nasa.gov/aeronautics/aeronautics-stem/bga/drag-equation/).

Select **Python** in Citadela IDE to edit and upload `main.py` on a supported ESP32 or Arduino Nano ESP32. Install the selected board tools before choosing **Install MicroPython**, and use the official firmware image for that exact board. The Arduino Uno R3 and other classic AVR boards use the Arduino C++ editor. [MicroPython firmware downloads](https://micropython.org/download/).

Run **Citadela Contra** on the host and start the local server. **Accounts**, next to Export CAD, discovers Contra on this computer. For private access from another network, sign in to [Tailscale](https://tailscale.com/download) on the host and client computers, authorize the clients to reach the host, and enable MagicDNS and HTTPS in Tailscale. Click **Enable private remote access** in Contra, copy its connection code and paste it into **Accounts → Pair** on each client. The code identifies the host. Each collaborator still signs in with a Contra account. [Tailscale Serve documentation](https://tailscale.com/docs/reference/tailscale-cli/serve).

On a new Windows host, run **Citadela Contra Remote Setup.exe**. It starts the Contra host, installs Tailscale through Windows Package Manager when needed, opens the sign-in or approval prompt, and configures private Serve when the tailnet allows it. Complete any sign-in, tailnet approval or Windows elevation prompt. Leave the host window open while collaborators use it. [Tailscale on Windows](https://tailscale.com/docs/install/windows).

Use the **Project** tab to share a project code and exchange changes with **Pull revision** and **Push revision**. A push based on an older revision is rejected. Each account can own up to 5 GB of projects, with a 64 MiB limit per archive.

Run `python tools/workflow.py test studio` for the workspace and Contra checks or `python tools/workflow.py contra` to build the standalone Windows server.
