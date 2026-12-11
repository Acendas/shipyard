/**
 * The one reader of a story's `## Paths` section (the path map: every way
 * the trigger can end). A leaf with no imports, so the plan checks
 * (coverage.mjs) and the scenario checks (spec-state-cli.mjs) share it
 * without an import cycle.
 */

/** The section from its heading to the next `## ` heading: { text, lines } or null. */
export function pathsSection(text) {
  const lines = String(text ?? "").split(/\r?\n/);
  const at = lines.findIndex((l) => /^##\s+Paths\s*$/i.test(l));
  if (at === -1) return null;
  let end = lines.findIndex((l, i) => i > at && /^##\s+/.test(l));
  if (end === -1) end = lines.length;
  const own = lines.slice(at, end);
  return { text: own.join("\n"), lines: own };
}
