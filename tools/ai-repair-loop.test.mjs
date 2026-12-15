import assert from 'node:assert/strict';
import { generateValidatedDraft } from '../src/aiRepairLoop.js';

const prompt = 'Build a switched buzzer';
const catalog = [{ type: 'buzzer' }];
const valid = { document: { components: [{ type: 'buzzer' }] }, summary: 'A buzzer loop' };

const calls = [];
const progress = [];
const repaired = await generateValidatedDraft({
  prompt, catalog,
  generate: async (request, parts, repair) => {
    calls.push({ request, parts, repair });
    return calls.length === 1
      ? { available: true, supported: true, repairId: 'draft-1', proposal: {} }
      : { available: true, supported: true, repairId: 'draft-2', proposal: {} };
  },
  validate: (_answer, request) => {
    assert.equal(request, prompt);
    if (calls.length === 1) throw new Error('Required pins are unconnected: BUZ.b.');
    return valid;
  },
  missingRequested: () => [],
  onProgress: (attempt, limit) => progress.push([attempt, limit]),
});
assert.deepEqual(repaired, { ...valid, model: undefined, attempts: 2 });
assert.deepEqual(calls.map((entry) => entry.repair), [undefined, {
  repairId: 'draft-1', error: 'Required pins are unconnected: BUZ.b.',
}]);
assert.deepEqual(progress, [[1, 4], [2, 4]]);

let coverageCalls = 0;
const covered = await generateValidatedDraft({
  prompt, catalog,
  generate: async (_request, _parts, repair) => {
    if (coverageCalls > 0) {
      assert.deepEqual(repair, {
        repairId: 'first', error: 'The draft is missing switch.',
      });
    }
    coverageCalls += 1;
    return { available: true, supported: true, repairId: coverageCalls === 1 ? 'first' : 'second' };
  },
  validate: () => valid,
  missingRequested: () => coverageCalls === 1 ? ['switch'] : [],
});
assert.equal(covered.attempts, 2);

let failedCalls = 0;
await assert.rejects(() => generateValidatedDraft({
  prompt, catalog,
  generate: async () => ({ available: true, supported: true, repairId: `r${++failedCalls}` }),
  validate: () => { throw new Error('Ground is not connected.'); },
  missingRequested: () => [],
}), /after 4 attempts: Ground is not connected/);
assert.equal(failedCalls, 4);

const cancelled = await generateValidatedDraft({
  prompt, catalog,
  generate: async () => ({ available: true, supported: true, repairId: 'cancelled' }),
  validate: () => { throw new Error('Should not validate a cancelled request'); },
  missingRequested: () => [],
  isCurrent: () => false,
});
assert.equal(cancelled, null);

console.log('Local AI repair loop passed: validator and coverage feedback, bounded retries, detailed failure, cancellation.');
