import { generateLocalScheme, generateSchemeByKind,
  UnsupportedPromptError } from './localCircuitPlanner.js';
import { generateFallbackCircuit } from './aiFallbackBuilder.js';
import { missingRequestedComponents,
  unmodeledRequestReason } from './aiPromptCoverage.js';
import { missingRequestedBehavior } from './aiBehaviorValidator.js';
import { missingRequestedValues } from './aiValueCoverage.js';
import { validateGeneratedCircuit } from './generatedCircuitValidator.js';
import { generateValidatedDraft } from './aiRepairLoop.js';
import { polishGeneratedSchemeLayout } from './aiSchemeLayout.js';
import { compileGroupPlan } from './aiGroupCompiler.js';

const CHECKED_KINDS = {
  'audio-amplifier': 'audio amplifier',
  'led-dimmer': 'LED dimmer',
  'motor-driver': 'DC motor driver',
  'rc-filter': 'RC low-pass filter',
  led: 'LED circuit',
  electromagnet: 'electromagnet',
  'transistor-inverter': 'transistor inverter',
  'transistor-nand': 'transistor NAND gate',
  'heater-switch': 'switched heater',
  'keyboard-matrix': 'keyboard matrix',
  'transistor-counter': 'transistor counter',
};

export const missingSchemeRequirements = (prompt, document, { firmwareChecked = false } = {}) => [...new Set([
  ...missingRequestedComponents(prompt, document),
  ...(firmwareChecked ? [] : missingRequestedBehavior(prompt, document)),
  ...missingRequestedValues(prompt, document),
])];

/** Let the local model design new circuits; retain checked builders for offline callers. */
export async function buildPromptScheme(prompt, {
  generate = null, catalog = null, planCompact = null, planGroups = null,
  isCurrent = () => true, onProgress = () => {}, verifyDraft = async (draft) => draft,
} = {}) {
  const unavailable = unmodeledRequestReason(prompt);
  if (unavailable) throw new Error(unavailable);
  let lastIssues = [];
  let terminalError = null;
  let compactError = null;
  const accept = (draft, source) => {
    if (!draft?.document) return null;
    const document = polishGeneratedSchemeLayout(draft.document);
    const issues = missingSchemeRequirements(prompt, document, draft);
    if (issues.length) {
      lastIssues = issues;
      return null;
    }
    return { ...draft, document, source };
  };

  // The model can describe repeated, independently controlled branches in a
  // compact plan. The generic compiler wires that plan and the simulator
  // verifies it. More complex requests proceed to the full netlist author.
  // Neither route selects a stored circuit.
  if (typeof generate === 'function' && Array.isArray(catalog) &&
      catalog.length && isCurrent()) {
    let groupError = null;
    if (typeof planGroups === 'function' && isCurrent()) {
      let feedback = '';
      for (let attempt = 1; attempt <= 3 && isCurrent(); attempt += 1) {
        onProgress(attempt === 1 ? 'Designing component groups locally…'
          : `Repairing the component plan (${attempt}/3)…`);
        let response;
        try {
          response = await planGroups(prompt, feedback);
        } catch (error) {
          response = { available: false, reason: error?.message || 'The component plan did not finish.' };
        }
        if (!isCurrent()) return null;
        if (response?.available && response.plan?.supported === false) {
          groupError = response.plan.reason || 'The grouped design cannot represent this request.';
          break;
        }
        if (!response?.available || !response.plan) {
          feedback = String(response?.reason || response?.plan?.reason ||
            'The component plan could not represent this request.').slice(0, 420);
          continue;
        }
        try {
          const synthesized = compileGroupPlan(response.plan, prompt);
          const draft = await verifyDraft({ ...synthesized, model: response.model, attempts: attempt }, response);
          if (!isCurrent()) return null;
          const checked = accept(draft, 'model-synthesized');
          if (checked) return checked;
          feedback = `The simulated circuit missed: ${lastIssues.join(', ')}.`.slice(0, 420);
        } catch (error) {
          feedback = String(error?.message || 'The component plan could not be wired.').slice(0, 420);
        }
      }
      groupError ||= feedback || 'The component plan could not be verified.';
    }
    let fullError;
    try {
      const authored = await generateValidatedDraft({
        prompt, catalog, generate,
        validate: validateGeneratedCircuit,
        verifyDraft,
        missingRequested: missingSchemeRequirements,
        maxAttempts: 4,
        isCurrent,
        onProgress: (attempt, limit) => onProgress(
          attempt === 1 ? 'Designing a circuit with the local AI…'
            : `Checking and repairing the circuit (${attempt}/${limit})…`),
      });
      if (!isCurrent()) return null;
      const checked = accept(authored, 'model-generated');
      if (checked) return checked;
      fullError = new Error(`The local draft did not meet the request: ${lastIssues.join(', ') || 'incomplete circuit'}.`);
    } catch (error) {
      fullError = error;
    }
    if (groupError && !/cannot represent|unsupported|beyond these/i.test(groupError)) {
      throw new Error(`${fullError.message} The grouped design also failed: ${groupError}`);
    }
    throw fullError;
  }

  try {
    const direct = accept(generateLocalScheme(prompt), 'checked');
    if (direct) return direct;
  } catch (error) {
    if (!(error instanceof UnsupportedPromptError)) throw error;
    if (error.terminal) terminalError = error;
  }

  const immediate = accept(generateFallbackCircuit(prompt), 'compiled');
  if (immediate) return immediate;

  if (typeof planCompact === 'function' && isCurrent()) {
    onProgress('Interpreting your circuit locally…');
    const response = await planCompact(prompt).catch((error) => ({
      available: false, reason: error?.message || 'The semantic planner could not finish.',
    }));
    if (!isCurrent()) return null;
    if (!response?.available && response?.reason) {
      onProgress(String(response.reason).slice(0, 180));
    }
    const plan = response?.available ? response.plan : null;
    if (plan && plan.kind !== 'unsupported') {
      if (Object.hasOwn(CHECKED_KINDS, plan.kind)) {
        try {
          const augmentedPrompt = `${CHECKED_KINDS[plan.kind]}. ${prompt}`;
          const checked = accept(generateSchemeByKind(plan.kind, augmentedPrompt),
            'model-compiled');
          if (checked) return checked;
        } catch (error) {
          if (!(error instanceof UnsupportedPromptError)) throw error;
          if (error.terminal) compactError = error;
        }
      }
      const compiled = accept(generateFallbackCircuit(prompt, plan), 'model-compiled');
      if (compiled) return compiled;
    }
  }

  if (!isCurrent()) return null;

  if (compactError) throw compactError;
  if (terminalError) throw terminalError;
  if (lastIssues.length) {
    throw new Error(`I could not verify these requested details: ${lastIssues.join(', ')}.`);
  }
  throw new Error('I could not build a verified schematic for this request yet. Describe one power source, the load, and how it should be controlled.');
}
