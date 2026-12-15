/** Decide whether Ask AI should change the open circuit or create a new one. */
export function isEditRequest(prompt, document) {
  if (!Array.isArray(document?.components) || !document.components.length) return false;
  const text = String(prompt ?? '').trim();
  if (!text) return false;
  if (/\b(?:new circuit|new board|start over|from scratch|replace (?:the |this |current )?(?:circuit|board|schematic))\b/i.test(text)) {
    return false;
  }
  if (/\b(?:this|current|existing|selected|already|same|precompiled)\s+(?:circuit|board|schematic|diagram|component|part|led|motor|resistor|switch|lamp|output)\b|\bon (?:this|the current) (?:board|circuit)\b/i.test(text)) {
    return true;
  }
  if (/\b(?:make|change|modify|adjust|extend|turn)\s+(?:it|them|these)\b/i.test(text)) {
    return true;
  }
  if (/^(?:(?:please|can you|could you|i want to|i need to|i would like to)\s+)*(?:add|insert|extend|append|modify|change|set|adjust|remove|delete|move|connect|wire|attach|replace\s+(?!the\s+(?:circuit|board|schematic)))\b/i.test(text)) {
    return true;
  }
  if (/^(?:(?:please|can you|could you|i want to|i need to)\s+)*(?:new|build|make|create|design|draw)\b/i.test(text)) {
    return false;
  }
  return false;
}
