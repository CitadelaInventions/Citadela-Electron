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

function commandFrom(text) {
  const command = JSON.parse(text);
  if (!command || Array.isArray(command) || typeof command.action !== 'string') {
    throw new Error('Return one JSON object with an action field.');
  }
  return command;
}

export async function buildProjectDraft({ goal, priority, original, files, prompt, context, step, execute, update, signal, refine, checks, verified, referenceError }) {
  let feedback = verified ? JSON.stringify(verified.evidence)
    : referenceError ?? 'No commands run yet. Start by inspecting the applicable workspace or catalog.';
  const toolResults = new Map();
  let summary = '', consecutive = 0, lastAction, previousFinish;
  for (;;) {
    signal.throwIfAborted();
    const text = await step([
      { role: 'system', content: verified ? prompt + '\nThe project contains a tested reference design. Use finish to report the verified evidence, mention any requested checks that remain, and preserve the working draft.' : prompt },
      { role: 'user', content: JSON.stringify({ goal, priority: builderPriorities[priority],
        ...(await context()), recentCheckResults: checks.slice(-6).map(({ label }) => label),
        changedFiles: Object.keys(builderChanges(original, files)), previousResult: feedback,
        recentToolResults: [...toolResults.values()].slice(-3) }) },
    ]);
    signal.throwIfAborted();
    if (text === lastAction) consecutive++;
    else lastAction = text;
    try {
      const { action, ...params } = commandFrom(text);
      if (action === 'finish') {
        summary = typeof params.summary === 'string' ? params.summary.slice(0, 1000) : 'Review the draft and check results.';
        if (verified || !refine || previousFinish || !Object.keys(builderChanges(original, files)).length) return summary;
        previousFinish = true;
        feedback = 'Review the goal against your current files and the actual check results. Make another improvement if helpful, then finish with the limitations.';
        update({ label: 'Reviewing the draft against the project goal.' });
        continue;
      }
      if (verified) return verified.label;
      const result = await execute(action, params);
      signal.throwIfAborted();
      feedback = JSON.stringify(result.evidence ?? { status: result.label }).slice(0, 6800);
      toolResults.delete(action);
      toolResults.set(action, { action, result: feedback.slice(0, 1350) });
      if (result.paths?.length) consecutive = 0;
      if (result.label) update(result);
    } catch (error) {
      signal.throwIfAborted();
      feedback = 'Command could not be completed: ' + String(error.message).slice(0, 1600);
      update({ label: feedback });
      consecutive++;
    }
    if (consecutive >= 5) return verified?.label ?? 'The builder needs more direction. Review the saved draft and the failed or repeated commands before revising.';
  }
}
