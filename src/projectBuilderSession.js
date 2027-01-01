import { fileText } from './documentationSources.js';

export const builderMemory = 'planning/ai-project-history.json';
export const builderPriorities = { balanced: 'Balanced', compact: 'Compact', complex: 'More features', serviceable: 'Easy to maintain' };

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

export async function buildProjectDraft({ goal, priority, original, files, prompt, context, step, execute, update, signal, refine, checks, verified, referenceError }) {
  let feedback = verified ? JSON.stringify(verified.evidence)
    : referenceError ?? 'No commands run yet. Use a matching suggested command, or inspect the applicable workspace or catalog.';
  const toolResults = new Map();
  const rejected = new Map(), recovered = new Set();
  const dimmer = dimmerWorkflow(goal, original);
  const targets = needsWork(goal);
  if (dimmer) targets.push([null, 'circuits/', 'Schematic']);
  let summary = '', failures = 0, idle = 0, plannerWritten = false, previousFinish = false;
  for (;;) {
    signal.throwIfAborted();
    const changedFiles = Object.keys(builderChanges(original, files));
    const missing = targets.filter(([, namespaces, label]) => {
      if (!changedFiles.some((file) => namespaces.split('|').some((prefix) => file.startsWith(prefix)))) return true;
      if (label === 'PCB') return !checks.some(({ view, evidence }) => view === 'pcb' && evidence?.remaining === 0);
      return false;
    }).map(([, , label]) => label);
    const suggestedNext = nextDimmerCommand(files, checks, dimmer, original);
    if (dimmer && !checks.some(({ evidence }) => evidence?.dimmerMilliamps) && !missing.includes('Schematic')) missing.push('Dimming check');
    const messages = [
      { role: 'system', content: verified ? prompt + '\nThe project contains a tested reference design. Use finish to report the verified evidence, mention any requested checks that remain, and preserve the working draft.' : prompt },
      { role: 'user', content: JSON.stringify({ goal, priority: builderPriorities[priority],
        ...(await context()), recentCheckResults: checks.slice(-6).map(({ label }) => label),
        changedFiles, remainingDeliverables: missing, suggestedNext, previousResult: feedback, plannerAlreadyUpdated: plannerWritten,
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
      fingerprint = JSON.stringify([action, params]);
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
      if (action === 'planning' && plannerWritten && targets.length) {
        throw new Error('The Planner has been updated. Continue with the remaining project deliverables: ' + (missing.join(', ') || 'verify the draft') + '.');
      }
      if (!useRecovery && rejected.has(fingerprint)) throw new Error('The same input already failed. ' + rejected.get(fingerprint));
      const result = await execute(action, params);
      signal.throwIfAborted();
      if (action === 'planning') plannerWritten = true;
      feedback = JSON.stringify(result.evidence ?? { status: result.label }).slice(0, 6800);
      toolResults.delete(action);
      toolResults.set(action, { action, result: feedback.slice(0, ['guide', 'catalog'].includes(action) ? 2500 : 1350) });
      if (result.paths?.length && (action !== 'planning' || !targets.length)) { failures = 0; idle = 0; rejected.clear(); }
      if (result.label) update(result);
    } catch (error) {
      signal.throwIfAborted();
      if (verified) return verified.label;
      const diagnostic = String(error.message).slice(0, 1100);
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
