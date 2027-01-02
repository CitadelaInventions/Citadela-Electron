import { fileText } from './documentationSources.js';
import { getComponentDefinition } from './componentCatalog.js';
import { builderCircuitType } from './projectBuilderCircuits.js';
import { assemblyFile } from './assemblyModel.js';

export const builderMemory = 'planning/ai-project-history.json';
export const builderPriorities = { balanced: 'Balanced', compact: 'Compact', complex: 'More features', serviceable: 'Easy to maintain' };
const schematicPath = 'circuits/schematic.json';
const engineeringPath = 'engineering/model.cieng';

export function readBuilderFile(files, name, fallback = null) {
  const raw = fileText(files[name]);
  return raw ? JSON.parse(raw) ?? fallback : fallback;
}

export function builderChanges(original, files) {
  return Object.fromEntries([...new Set(Object.keys(files))].filter((name) =>
    files[name] !== original[name] && fileText(files[name]) !== fileText(original[name]))
    .map((name) => [name, files[name]]));
}

export function checkBuilderConflicts(original, current, paths) {
  const conflicts = paths.filter((name) => fileText(original[name]) !== fileText(current[name]));
  if (conflicts.length) throw new Error('The project changed during the draft. Reopen or revise against the latest version: ' + conflicts.join(', '));
}

export function projectBuilderMemory(files, goal, priority, summary, paths, checks) {
  const existing = readBuilderFile(files, builderMemory, []);
  const previous = Array.isArray(existing) ? existing.slice(-9) : [];
  return JSON.stringify([...previous, { date: new Date().toISOString(), goal, priority, summary,
    files: paths, checks: checks.slice(-16).map(({ label }) => label) }], null, 2);
}

function commandFrom(response) {
  const raw = typeof response === 'string' ? response : response?.text;
  if (!raw) throw new Error('Ollama returned no workbench command. Return one compact JSON object.');
  const text = raw.trim().replace(/^```(?:json)?\s+|\s+```$/gi, '');
  let command;
  try { command = JSON.parse(text); }
  catch {
    if (response?.truncated) throw new Error('The model reached its output limit. Use a smaller command with only the required fields. For circuits use compact nets or an available reference command.');
    throw new Error('The model produced invalid JSON. Return one complete compact command object without Markdown or comments.');
  }
  if (!command || Array.isArray(command) || typeof command.action !== 'string') {
    throw new Error('Return one JSON object with an action field.');
  }
  return command;
}

function needsWork(goal) {
  if (!/\b(make|build|design|create|generate|route|draft|add)\b/i.test(goal)) return [];
  return [
    [/\b(pcb|printed circuit board)\b/i, 'pcb/', 'PCB'],
    [/\b(schematic|wiring diagram|circuit diagram)\b/i, 'circuits/', 'Schematic'],
    [/\b(casing|enclosure|housing|case)\b/i, 'engineering/|modeling/', 'Enclosure'],
    [/\b(arduino code|arduino sketch|firmware)\b/i, 'ide/', 'Firmware'],
    [/\b(?:gear train|gearbox)\b/i, 'mechanical/', 'Mechanical gear train'],
    [/\b(?:plotter drawing|pen plot)\b/i, 'plotter/', 'Plotter drawing'],
  ].filter(([pattern]) => pattern.test(goal));
}

function dimmerWorkflow(goal, original) {
  const text = goal.toLowerCase();
  if (!/\b(?:make|build|design|create)\b/.test(text) || !/\bled\b/.test(text) ||
      !/\b(?:dim\w*|brightness)\b/.test(text) || !/\b(?:potentiometer|rheostat)\b/.test(text) ||
      /\b(?:arduino|esp\w*|code|pwm|mosfet|transistor|ac|rgb|strip|mains|colors?|switch|battery|existing)\b/.test(text) ||
      /\d/.test(text) || readBuilderFile(original, 'circuits/schematic.json')?.components?.length) return null;
  return { enclosure: /\b(?:casing|enclosure|housing|case)\b/.test(text) };
}

function nextDimmerCommand(files, checks, workflow, original) {
  if (!workflow) return null;
  const document = readBuilderFile(files, 'circuits/schematic.json');
  if (!document?.components?.length) return { action: 'circuit_module', kind: 'led_dimmer' };
  if (!checks.some(({ evidence }) => evidence?.dimmerMilliamps)) {
    const control = document.components.find(({ type }) => type === 'potentiometer')?.id;
    const load = document.components.find(({ type }) => type === 'led')?.id;
    if (!control || !load) return null;
    return { action: 'circuit_check', dimmer: { control, load } };
  }
  if (!workflow.enclosure) return null;
  if (!checks.some(({ view, evidence }) => view === 'pcb' && evidence?.remaining === 0)) return { action: 'pcb', compact: true };
  if (fileText(files['engineering/model.cieng']) !== fileText(original['engineering/model.cieng'])) return null;
  const openings = document.components.flatMap(({ id: part, type }) => {
    if (type === 'potentiometer') return [{ part, diameter: 8 }];
    if (type === 'led') return [{ part, diameter: 5.4 }];
    return [];
  });
  return { action: 'enclosure', openings, height: 12 };
}

function fanWorkflow(goal) {
  if (!/\b(?:make|build|design|create|add|generate|fix|assemble|test)\b/i.test(goal) ||
      !/\bfans?\b/i.test(goal) || !/\b(?:potentiometer|airflow|assembl\w*)\b/i.test(goal)) return null;
  const voltage = Number(goal.match(/\b(\d+(?:\.\d+)?)\s*(?:v|volts?)\b/i)?.[1] ?? 6);
  const size = Number(goal.match(/\b(\d+)\s*mm\b/i)?.[1] ?? 80);
  const specialDrive = /\b(?:brushless|4[- ]?(?:wire|pin)|ac|esp\w*|555|nano|without (?:code|an arduino))\b/i.test(goal);
  const airflow = /\b(?:airflow|aerodynamics|wind tunnel)\b/i.test(goal);
  const assembly = airflow || /\b(?:assembl\w*|blades?\s+(?:change|turn|spin))\b/i.test(goal);
  return {
    casing: assembly || /\b(?:case|casing|housing|enclosure)\b/i.test(goal), assembly, airflow,
    pcb: /\b(?:pcb|printed circuit board)\b/i.test(goal),
    controller: !specialDrive && voltage >= 4.5 && voltage <= 9 ? { action: 'fan_speed', voltage } : null,
    housing: [60, 80, 92, 120].includes(size) ? { action: 'fan_housing', size } : null,
  };
}

function cadDeliverables(goal) {
  const engineering = /\bengineering\b/i.test(goal) || /\b(?:fillet|chamfer|CAD solid|parametric solid)\b/i.test(goal);
  const model = engineering && /\b(?:create|make|build|design|edit|add|fillet|chamfer|extrude)\b/i.test(goal);
  const triple = model && /\b(?:plate|panel|block)\b/i.test(goal) &&
    goal.match(/\b(\d+(?:\.\d+)?)\s*(?:mm)?\s*(?:by|x|×)\s*(\d+(?:\.\d+)?)\s*(?:mm)?\s*(?:by|x|×)\s*(\d+(?:\.\d+)?)\s*mm\b/i);
  const center = model && goal.match(/\bcent(?:er|re)ed\s+at\s+x\s*=\s*(-?\d+(?:\.\d+)?)\s*(?:mm)?\s*(?:and|,)\s*y\s*=\s*(-?\d+(?:\.\d+)?)/i);
  const size = triple ? triple.slice(1).map(Number) : null;
  const holes = size && /\bplate\b/i.test(goal) && !/\b(?:fillet|chamfer|counterbore|countersink|pocket|slot|rounded)\w*\b/i.test(goal) &&
    goal.match(/\b(one|two|three|four|[1-8])\s+(\d+(?:\.\d+)?)\s*mm\s+diameter\s+through[ -]holes?\b/i);
  const count = holes && ({ one: 1, two: 2, three: 3, four: 4 }[holes[1].toLowerCase()] ?? Number(holes[1]));
  const volume = holes ? (size[0] * size[1] - count * Math.PI * (Number(holes[2]) / 2) ** 2) * size[2] : null;
  return {
    model,
    step: /\b(?:export|save)\b.*\b(?:STP|STEP)\b/i.test(goal),
    measurement: size ? { size, ...(center && { center: [...center.slice(1).map(Number), null] }),
      ...(volume > 0 && { volume: Number(volume.toFixed(3)) }) } : null,
  };
}

const isMotor = (type) => {
  const resolved = builderCircuitType(type);
  return (getComponentDefinition(resolved)?.electricalModel ?? resolved) === 'dc_motor';
};

function fanStatus(files, checks, workflow) {
  const components = readBuilderFile(files, schematicPath)?.components ?? [];
  const control = components.find(({ type }) => type === 'potentiometer')?.id;
  const load = components.find(({ type }) => isMotor(type))?.id;
  const tested = checks.some(({ evidence, circuitVersion }) => evidence?.fanSpeed && circuitVersion === files[schematicPath]);
  const cad = readBuilderFile(files, engineeringPath)?.features ?? [];
  const housing = ['fan-shroud', 'fan-rear-guard'].every((id) => cad.some((feature) => feature.id === id && !feature.suppressed)) ||
    checks.some(({ evidence, engineeringHousing, engineeringVersion }) =>
      (evidence?.fanHousing || engineeringHousing) && engineeringVersion === files[engineeringPath]);
  const machine = readBuilderFile(files, assemblyFile), assembled = Boolean(machine?.fan);
  const assemblyTest = Boolean(machine?.fan?.rpmTests?.length);
  const airTest = checks.some(({ evidence }) => evidence?.openLanes > 0);
  let next;
  if (!components.length) next = workflow.controller;
  else if (control && load && !tested) next = { action: 'fan_check', control, load };
  // CAD depends on the physical fan dimensions, not on copper routing.
  else if (tested && workflow.casing && !housing) next = workflow.housing;
  else if (tested && workflow.assembly && !assembled) next = { action: 'fan_assembly', motor: load, control };
  else if (tested && workflow.assembly && !assemblyTest) next = { action: 'assembly_check' };
  else if (tested && workflow.airflow && !airTest) next = { action: 'fan_airflow' };
  return { circuit: Boolean(control && load), tested, housing, assembled, assemblyTest, airTest, next,
    instruction: control && load ? 'Use fan_check to verify the potentiometer actually controls motor RPM.' :
      'Use fan_speed when it fits, or schematic with a DC fan/motor, supply return and potentiometer. An LED check does not satisfy this goal.' };
}

export async function buildProjectDraft({ goal, priority, original, files, prompt, context, step, execute, update, signal, refine, checks, verified, referenceError }) {
  let feedback = verified ? JSON.stringify(verified.evidence)
    : referenceError ?? 'No commands run yet. Use a matching suggested command, or inspect the applicable workspace or catalog.';
  const toolResults = new Map();
  const rejected = new Map(), recovered = new Set();
  const dimmer = dimmerWorkflow(goal, original);
  const fan = fanWorkflow(goal);
  const cadGoal = cadDeliverables(goal);
  const gearGoal = /\b(?:gear train|gearbox)\b/i.test(goal) && /\b(?:check|test|verify|calculate|measure|show|report)\b/i.test(goal);
  const gearRpm = gearGoal && goal.match(/(-?\d+(?:\.\d+)?)\s*rpm\b/i);
  const outputProgram = /\b(?:export|save|generate)\b[^.\n]{0,60}\b(?:g-code|gcode)\b/i.test(goal);
  const ledAllowed = /\bleds?\b|\blight-emitting diode\b/i.test(goal);
  const targets = needsWork(goal).filter(([, , label]) => !fan || label !== 'Enclosure');
  if (dimmer) targets.push([null, 'circuits/', 'Schematic']);
  let summary = '', failures = 0, idle = 0, plannerWritten = false, previousFinish = false;
  let failedMeasurement;
  for (;;) {
    signal.throwIfAborted();
    const changedFiles = Object.keys(builderChanges(original, files));
    const missing = targets.filter(([, namespaces, label]) => {
      if (!changedFiles.some((file) => namespaces.split('|').some((prefix) => file.startsWith(prefix)))) return true;
      if (label === 'PCB') return !checks.some(({ view, evidence }) => view === 'pcb' && evidence?.remaining === 0);
      return false;
    }).map(([, , label]) => label);
    if (cadGoal.model && !changedFiles.includes(engineeringPath)) missing.push('Editable Engineering model');
    if (cadGoal.step && !changedFiles.some((file) => /\.(?:stp|step)$/i.test(file))) missing.push('STEP export');
    const gearFile = 'mechanical/gear-train.json';
    const gearCheck = gearGoal && !checks.some(({ evidence, mechanicalVersion }) =>
      evidence?.gearsRpm && mechanicalVersion === files[gearFile]);
    if (gearCheck) missing.push('Gear ratios and RPM check');
    if (outputProgram && !changedFiles.includes('cnc/program.nc')) missing.push('G-code export');
    const gearSource = gearCheck && readBuilderFile(files, gearFile)?.sourceId;
    const gearNext = gearSource ? { action: 'gear_check', sourceId: gearSource, rpm: Number(gearRpm?.[1] ?? 60) } : null;
    const dimensionsUnverified = cadGoal.measurement && !checks.some(({ evidence, engineeringVersion }) =>
      evidence?.measurements && engineeringVersion === files[engineeringPath]);
    if (dimensionsUnverified) missing.push('Requested Engineering dimensions check');
    const measurementNext = dimensionsUnverified && changedFiles.includes(engineeringPath) &&
      failedMeasurement !== files[engineeringPath] ? { action: 'engineering_check', expect: [cadGoal.measurement] } : null;
    const fanState = fan && fanStatus(files, checks, fan);
    const suggestedNext = fanState?.next ?? nextDimmerCommand(files, checks, dimmer, original) ?? measurementNext ?? gearNext;
    if (fanState) {
      if (!fanState.circuit) missing.unshift('Fan speed circuit');
      else if (!fanState.tested) missing.push('Fan RPM test');
      if (fan.casing && !fanState.housing && !missing.includes('Enclosure')) missing.push('Enclosure');
      if (fan.assembly && !fanState.assembled) missing.push('Fan assembly');
      else if (fan.assembly && !fanState.assemblyTest) missing.push('Live knob sweep');
      if (fan.airflow && !fanState.airTest) missing.push('Fan airflow test');
    }
    if (dimmer && !checks.some(({ evidence }) => evidence?.dimmerMilliamps) && !missing.includes('Schematic')) missing.push('Dimming check');
    const messages = [
      { role: 'system', content: verified ? prompt + '\nThe project contains a tested reference design. Use finish to report the verified evidence, mention any requested checks that remain, and preserve the working draft.' : prompt },
      { role: 'user', content: JSON.stringify({ goal, priority: builderPriorities[priority],
        ...(await context()), recentCheckResults: checks.slice(-6).map(({ label }) => label),
        changedFiles, remainingDeliverables: missing, suggestedNext, ...(fanState && { fanInstruction: fanState.instruction }),
        ...(cadGoal.measurement && { requiredEngineeringMeasurements: cadGoal.measurement }),
        previousResult: feedback, plannerAlreadyUpdated: plannerWritten,
        recentToolResults: [...toolResults.values()].slice(-4) }) },
    ];
    let response, attempted, fingerprint, inputs;
    const useRecovery = suggestedNext && (failures >= 2 || idle >= 6) && !recovered.has(suggestedNext.action);
    try {
      if (useRecovery) {
        recovered.add(suggestedNext.action);
        update({ label: 'Recovering with the documented ' + suggestedNext.action.replaceAll('_', ' ') + ' command.' });
        response = JSON.stringify(suggestedNext);
      } else response = await step(messages);
    }
    catch (error) {
      signal.throwIfAborted();
      if (verified) return verified.label;
      throw error;
    }
    signal.throwIfAborted();
    idle++;
    try {
      const { action, ...params } = commandFrom(response);
      attempted = action;
      inputs = JSON.stringify(params).slice(0, 1700);
      if (verified && action !== 'finish') return verified.label;
      if (action === 'finish') {
        if (!verified && (missing.length || suggestedNext)) {
          throw new Error((missing.length ? 'The draft is still missing ' + missing.join(', ') + '. ' : '') +
            (suggestedNext ? 'Continue with ' + suggestedNext.action + '.' : 'Continue in those workspaces or use a matching reference command.'));
        }
        summary = typeof params.summary === 'string' ? params.summary.slice(0, 1000) : 'Review the draft and check results.';
        if (verified || !refine || previousFinish || !Object.keys(builderChanges(original, files)).length) return summary;
        previousFinish = true;
        feedback = 'Review the goal against your current files and the actual check results. Make another improvement if helpful, then finish with the limitations.';
        update({ label: 'Reviewing the draft against the project goal.' });
        continue;
      }
      if (action === 'planning' && plannerWritten && (targets.length || fan)) {
        throw new Error('The Planner has been updated. Continue with the remaining project deliverables: ' + (missing.join(', ') || 'verify the draft') + '.');
      }
      if (fan && !ledAllowed && ['circuit_module', 'led_panel', 'led_indicator'].includes(action)) {
        throw new Error('This goal calls for a fan speed controller. Use fan_speed or a motor circuit with a wired potentiometer, then fan_check.');
      }
      if (fan && ['pcb', 'enclosure'].includes(action) && !fan.pcb) {
        throw new Error('The requested fan casing uses Engineering. Use fan_housing or Engineering features based on the fan dimensions.');
      }
      if (fanState && ['fan_housing', 'engineering'].includes(action) && fan.casing && !fanState.tested) {
        throw new Error('Build and verify the fan speed circuit first. Continue with fan_speed or fan_check, then create the casing in Engineering.');
      }
      if (fan && action === 'schematic' && Array.isArray(params.components) && !params.components.some((part) => isMotor(part?.type ?? part?.kind))) {
        throw new Error('The schematic needs a fan load. Look up cooling_fan or dc_motor in catalog.');
      }
      if (action === 'engineering_export' && dimensionsUnverified) {
        throw new Error('Verify the requested Engineering dimensions with engineering_check before exporting STEP.');
      }
      // Prerequisite errors can become valid with the same input after a check.
      fingerprint = JSON.stringify([action, params]);
      if (!useRecovery && rejected.has(fingerprint)) throw new Error('The same input already failed. ' + rejected.get(fingerprint));
      const inputsToRun = action === 'engineering_check' && cadGoal.measurement
        ? { ...params, expect: [{ ...cadGoal.measurement, ...(params.expect?.[0]?.body && { body: params.expect[0].body }) }] }
        : action === 'gear_check' && gearGoal
          ? { ...params, requireConnected: true, ...(gearRpm && { rpm: Number(gearRpm[1]) }) } : params;
      const result = await execute(action, inputsToRun);
      signal.throwIfAborted();
      if (result.evidence?.fanSpeed) result.circuitVersion = files[schematicPath];
      if (action === 'engineering' && fan && result.evidence?.some(({ name, volume }) =>
          volume > 0 && /\b(?:fan|motor)\b.*\b(?:housing|case|casing|shroud|duct|enclosure)\b/i.test(name))) {
        const history = readBuilderFile(files, engineeringPath)?.features ?? [];
        result.engineeringHousing = history.some(({ kind, input, suppressed }) => !suppressed && kind === 'extrude' && input.operation === 'cut');
      }
      if (result.evidence?.fanHousing || result.engineeringHousing || result.evidence?.measurements) {
        result.engineeringVersion = files[engineeringPath];
      }
      if (result.evidence?.gearsRpm) result.mechanicalVersion = files[gearFile];
      if (action === 'planning') plannerWritten = true;
      feedback = JSON.stringify(result.evidence ?? { status: result.label }).slice(0, 6800);
      toolResults.delete(action);
      toolResults.set(action, { action, result: feedback.slice(0, ['guide', 'catalog'].includes(action) ? 2500 : 1350) });
      if (result.paths?.length && (action !== 'planning' || !targets.length)) { failures = 0; idle = 0; rejected.clear(); }
      if (result.label) update(result);
      if (fan?.airflow && action === 'fan_airflow' && result.evidence?.openLanes > 0 &&
          missing.every((item) => ['Live knob sweep', 'Fan airflow test'].includes(item))) {
        return 'Verified the assembled rotor and live speed control, and prepared the casing airflow test in Aerodynamics.';
      }
      if (gearGoal && action === 'gear_check' && result.evidence?.gearsRpm && !result.evidence.locked &&
          missing.every((item) => item === 'Gear ratios and RPM check')) {
        return 'Verified the gear train · ' + result.evidence.gearsRpm.map(({ id, rpm }) =>
          id + ' ' + rpm + ' RPM' + (rpm ? (rpm > 0 ? ' clockwise' : ' counterclockwise') : '')).join(' · ') + '.';
      }
      if (cadGoal.measurement && cadGoal.step && action === 'engineering_export' && result.paths?.length &&
          missing.every((item) => item === 'STEP export')) {
        return 'Verified the requested Engineering geometry and exported the editable design as STEP.';
      }
    } catch (error) {
      signal.throwIfAborted();
      if (verified) return verified.label;
      const diagnostic = String(error.message).slice(0, 1100);
      if (attempted === 'engineering_check' && cadGoal.measurement) failedMeasurement = files[engineeringPath];
      if (fingerprint && !rejected.has(fingerprint)) rejected.set(fingerprint, diagnostic);
      feedback = 'Command could not be completed: ' + diagnostic;
      if (attempted) {
        toolResults.delete(attempted);
        toolResults.set(attempted, { action: attempted, rejectedInputs: inputs, error: diagnostic });
      }
      update({ label: feedback });
      failures++;
    }
    if (failures >= 5 || idle >= 14) return verified?.label ?? (missing.length
      ? 'Draft incomplete. Still missing ' + missing.join(', ') + '. Review the latest diagnostic before revising.'
      : 'The builder made no further progress. Review the draft and the latest diagnostic before revising.');
  }
}
