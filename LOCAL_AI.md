# Local AI scheme builder

## AI Project Builder on Windows

With Ollama running, install the Project Builder model once:

```powershell
python tools/install-project-builder.py
```

The script prepares the Q4_K_M model as `citadela-project-builder:18b`. It keeps
the generation layers and removes the incompatible optional prediction head.
On GPUs with less memory than the model needs, inference also uses system RAM.

Open **AI Project Builder** to the left of **Tutorials**, describe the project
or revision, and choose a priority. The builder uses the component catalog and
the project's current files. While it works, previews and check results appear
in the dialog. **Stop** keeps completed steps available for review. **Apply
draft** writes the reviewed files and adds project memory to the CI2E archive.
Room messages can be reviewed and posted individually while Workflow is live.

The 6 V motorized curtain reference includes a reversible motor circuit, an
Arduino sketch, a routed PCB, editable casing, and a rack-and-pinion assembly.
Its simulation follows both opening and closing limit switches and checks
that simultaneous commands stop the drive. The LED indicator reference is
available for prompts with a supply voltage and series resistor value.

The heart LED panel builds a parallel LED circuit with an individual resistor
for every LED. It preserves the heart pattern during routing, checks current
with the side switch open and closed, and assembles the PCB, faceplate and
pushbutton casing. A regulated 5 V supply is the default.

The Arduino compiler, circuit solver, PCB clearance check, exact CAD kernel,
and Assembly simulation validate different parts of a draft. Review each
result before hardware use. Uploads and machining are operated from their
workspaces by the local operator.

The Apple Silicon Mac package includes a local Qwen3.5 4B model (Q4_K_M
quantization) and the Ollama runtime. Open **Ask AI**, describe a circuit, and
choose **Build circuit**. For a change to the open board, say **add**, **change**,
or refer to **this circuit**; the button becomes **Apply change**. New circuit
requests go to the local model. For repeated direct loads, the model chooses
component groups, values, and control relationships; a generic compiler then
wires a new circuit. Other requests go to the full netlist model. Checked
builders remain available for offline callers, but Ask AI does not substitute
one of those circuits for a model draft that fails.

The bundled model describes the requested parts, quantities, power source,
arrangement, and controls. For grouped LED, lamp, buzzer, and motor branches,
the compiler turns those model choices into editable wires with individual
or shared switches. For circuits needing other topology, the model drafts
electrical nets directly. The model can infer ordinary missing choices, such as a
low-voltage supply and a current-limit resistor for each LED, while keeping
explicitly requested values. The app checks requested parts, values, controls,
connections, and solver behavior before inserting a circuit. A request it
cannot verify stays in the prompt dialog with an error. Successful results
are editable and can be undone as one change.

For example, “add 10 LEDs” keeps the open circuit and adds ten separate powered
LED branches with a current-limit resistor on each. “Add a voltmeter across the
motor” measures the existing motor without replacing its wiring. “Add an LED
indicator that lights only while the heater switch is closed” connects to the
switched node and is checked in both switch states. The model sees a bounded
summary of the current board and returns an edit goal and target IDs; the app
performs the wiring and tests the result before committing one Undo step.
Requests to build or make a new circuit start a new design. An edit that cannot
be connected and verified leaves the current board unchanged.

A request for two buttons that must both be
held uses series controls; “either button” uses parallel controls. Multiple
loads can share a control while using separate parallel branches. These are
assembled from the request and a component catalog rather than selected as a
complete stored schematic.

A reversible DC motor request with a speed resistor and indicator lamp builds
an H bridge with one forward/reverse control, a variable resistor for speed,
and the lamp across the motor terminals. The lamp follows motor drive voltage;
its brightness is an approximate speed cue, not a shaft speed measurement.
Common lamp plus resistor, lamp plus capacitor, and resistor plus capacitor
requests also compile when their series or parallel connection is clear.

The model runs on your computer without an account or paid API.
New circuit requests can take several minutes while the model designs and
repairs a circuit. The generator is limited to the simulator's
component catalog and behaviors it can verify; it cannot reliably design
every electronic circuit. It rejects a request when it cannot verify the
result. A passing circuit can still use a different topology or component
value than you intended.
The current edit compiler supports powered load additions, switch and load
indicators, voltage/current meters, a supply fuse, and parameter changes.
It does not yet support arbitrary rewiring or deletion through a prompt.
Review the schematic and measurements before using a design for hardware.
This is a component-level educational simulator, not a SPICE signoff tool.
A two-bit asynchronous counter uses discrete NMOS transistor switching stages
and an automatic power-on reset. Its timing and device physics are educational
approximations; other counter sizes and types are not checked built-in designs.
The switched heater uses a low-voltage DC resistor as a heating-load equivalent,
not a mains appliance or a room-heating model. The keyboard matrix uses 2–4
manually selected rows and columns, pushbuttons, and column pull-down resistors;
it does not scan or decode keys automatically. The audio amplifier example uses a
slowed AC source so its behavior can be seen and an 8 Ω resistor as a speaker
equivalent. It does not generate sound or model a real speaker or audio
waveform. Its op-amp and supply are simplified, so it is not a build-ready
power amplifier.

## Windows 11

Install [Ollama for Windows](https://ollama.com/download/windows), let it run in
the background, and download the model Citadela selects first.

```powershell
ollama pull qwen3.5:4b-q4_K_M
python tools/workflow.py test ai
```

The packaged Windows app connects to Ollama at `127.0.0.1:11434`. The AI test
uses the built app in `release/win-unpacked/` and verifies the behavior of a
circuit created through Ask AI. After the one-time download, inference runs
offline. See the [Ollama local-only configuration](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features) for the cloud setting.

The **Model** dropdown in Ask AI lists the installed local Ollama models and
remembers your choice. When installed, `qwen3.5:9b-q3_K_M` is the default.
Choose `qwen3.5:4b-q4_K_M` for faster responses. The 9B setup uses the text
weights from [Unsloth's Q3_K_M GGUF](https://huggingface.co/unsloth/Qwen3.5-9B-GGUF/blob/main/Qwen3.5-9B-Q3_K_M.gguf).

## Prepare a Mac build

On the **build machine**, install [Ollama for macOS](https://ollama.com/download/mac)
and pull the free local model:

```sh
ollama pull qwen3.5:4b-q4_K_M
npm ci
npm run prepare:local-ai
npm run package:mac
```

`package:mac` runs the preparation step automatically. The preparation script
copies Ollama's universal Mac runtime and only the blobs referenced by the
`qwen3.5:4b-q4_K_M` manifest into `build/local-ai/`, verifies each model blob
with SHA-256, and adds license notices. The model weights alone are about 3.3 GB;
the staging folder is
ignored by Git. The installed Citadela Electron app then runs its own bundled
runtime and model; end users do not need to install Ollama. It keeps a small
writable index in the app data folder and reads the bundled model weights
without copying them. The Apple Silicon package needs macOS 14 or later.
The checked builders remain in the source for offline use and tests.

For a custom official Ollama installation or extracted
[Mac CLI runtime](https://github.com/ollama/ollama/releases), set
`CITADELA_OLLAMA_RESOURCES` to its runtime Resources directory. Set
`CITADELA_OLLAMA_MODELS` if the Ollama model directory is elsewhere. These
variables affect the build preparation only; packaged inference stays local.
When running from source, the Electron development app uses an already running
local Ollama service if one is available. The packaged Mac app starts the bundled
runtime and model itself.

The runtime is [MIT licensed](https://github.com/ollama/ollama/blob/main/LICENSE)
and the [Qwen model](https://huggingface.co/Qwen/Qwen3.5-4B)
is Apache 2.0 licensed. See `licenses/` and the notices in the package.
