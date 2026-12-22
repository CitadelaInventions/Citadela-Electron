/** Validate a model draft and return exact failures for bounded local repair. */
export async function generateValidatedDraft({
  prompt, catalog, generate, validate, missingRequested,
  onProgress = () => {}, verifyDraft = async (result) => result, isCurrent = () => true, maxAttempts = 4,
}) {
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 4) {
    throw new Error('Invalid local repair limit.');
  }
  let repair;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    onProgress(attempt, maxAttempts);
    const answer = await generate(prompt, catalog, repair);
    if (!isCurrent()) return null;
    if (!answer?.available) {
      throw new Error(answer?.reason || 'The local circuit model is unavailable.');
    }
    if (!answer.supported) {
      throw new Error(answer.reason || 'The requested circuit cannot be represented here.');
    }
    try {
      const result = await verifyDraft(validate(answer, prompt), answer);
      if (!isCurrent() || !result) return null;
      const missing = missingRequested(prompt, result.document, result);
      if (missing.length) {
        throw new Error(`The draft is missing ${missing.join(', ')}.`);
      }
      return { ...result, model: answer.model, attempts: attempt };
    } catch (error) {
      const detail = error?.message || 'The circuit failed validation.';
      if (!answer.repairId || attempt === maxAttempts) {
        throw new Error(`Could not validate a circuit after ${attempt} attempt${attempt === 1 ? '' : 's'}: ${detail}`);
      }
      repair = { repairId: answer.repairId, error: detail.slice(0, 600) };
    }
  }
  throw new Error('The local circuit model could not finish this request.');
}
