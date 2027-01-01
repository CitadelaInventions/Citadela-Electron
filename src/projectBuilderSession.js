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

export async function buildProjectDraft({ goal, priority, original, files, prompt, context, step, execute, update, signal, refine, checks, verified, referenceError }) {
  let feedback = verified ? JSON.stringify(verified.evidence)
    : referenceError ?? 'No commands run yet. Start by inspecting the applicable workspace or catalog.';
  const toolResults = new Map();
  const targets = needsWork(goal);
  let summary = '', failures = 0, idle = 0, plannerWritten = false, previousFinish = false;
  for (;;) {
    signal.throwIfAborted();
    const changedFiles = Object.keys(builderChanges(original, files));
    const missing = targets.filter(([, namespaces, label]) => {
      if (!changedFiles.some((file) => namespaces.split('|').some((prefix) => file.startsWith(prefix)))) return true;
      if (label === 'PCB') return !checks.some(({ view, evidence }) => view === 'pcb' && evidence?.remaining === 0);
      return false;
    }).map(([, , label]) => label);
    const messages = [
      { role: 'system', content: verified ? prompt + '\nThe project contains a tested reference design. Use finish to report the verified evidence, mention any requested checks that remain, and preserve the working draft.' : prompt },
      { role: 'user', content: JSON.stringify({ goal, priority: builderPriorities[priority],
        ...(await context()), recentCheckResults: checks.slice(-6).map(({ label }) => label),
        changedFiles, remainingDeliverables: missing, previousResult: feedback, plannerAlreadyUpdated: plannerWritten,
        recentToolResults: [...toolResults.values()].slice(-3) }) },
    ];
    let response;
    try { response = await step(messages); }
    catch (error) {
      signal.throwIfAborted();
      if (verified) return verified.label;
      throw error;
    }
    signal.throwIfAborted();
    idle++;
    try {
      const { action, ...params } = commandFrom(response);
      if (verified && action !== 'finish') return verified.label;
      if (action === 'finish') {
        if (!verified && missing.length) {
          throw new Error('The draft is still missing ' + missing.join(', ') + '. Continue in those workspaces or use a matching reference command.');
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
      const result = await execute(action, params);
      signal.throwIfAborted();
      if (action === 'planning') plannerWritten = true;
      feedback = JSON.stringify(result.evidence ?? { status: result.label }).slice(0, 6800);
      toolResults.delete(action);
      toolResults.set(action, { action, result: feedback.slice(0, 1350) });
      if (result.paths?.length && (action !== 'planning' || !targets.length)) { failures = 0; idle = 0; }
      if (result.label) update(result);
    } catch (error) {
      signal.throwIfAborted();
      if (verified) return verified.label;
      feedback = 'Command could not be completed: ' + String(error.message).slice(0, 1600);
      update({ label: feedback });
      failures++;
    }
    if (failures >= 5 || idle >= 14) return verified?.label ?? (missing.length
      ? 'Draft incomplete. Still missing ' + missing.join(', ') + '. Review the latest diagnostic before revising.'
      : 'The builder made no further progress. Review the draft and the latest diagnostic before revising.');
  }
}
