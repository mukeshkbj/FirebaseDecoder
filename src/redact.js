// Deterministic first pass, runs before any model. Catches structured identifiers reliably.
const RULES = [
  ["[EMAIL]", /[\w.+-]+@[\w-]+\.[\w.-]+/g],
  ["[CARD]", /\b(?:\d[ -]?){13,19}\b/g],
  ["[IBAN]", /\b[A-Z]{2}\d{2}[A-Z0-9 ]{11,30}\b/g],
  ["[NI NUMBER]", /\b[A-CEGHJ-PR-TW-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b/gi],
  ["[SORT CODE]", /\b\d{2}-\d{2}-\d{2}\b/g],
  ["[PHONE]", /(?:\+44\s?|\b0)\d(?:[\s-]?\d){8,9}\b/g],
  ["[POSTCODE]", /\b[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}\b/gi],
  ["[REF]", /\b(?=[A-Z0-9/-]*\d)(?=[A-Z0-9/-]*[A-Z])[A-Z0-9][A-Z0-9/-]{5,}\b/g],
  ["[ACCOUNT]", /\b\d{8,12}\b/g],
];

export function patternRedact(text) {
  let out = text;
  const counts = {};
  for (const [label, re] of RULES) {
    out = out.replace(re, () => {
      counts[label] = (counts[label] || 0) + 1;
      return label;
    });
  }
  return { text: out, counts };
}

// Names/addresses placeholders the model adds; counted for the privacy panel.
export function countPlaceholders(text) {
  const counts = {};
  for (const m of text.matchAll(/\[(NAME|ADDRESS|ID)\]/g)) counts[m[0]] = (counts[m[0]] || 0) + 1;
  return counts;
}
