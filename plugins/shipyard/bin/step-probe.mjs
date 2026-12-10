/**
 * The one reader of a step's `acceptance_probe` (4.1).
 *
 * Three places ask "does this step prove itself?": the probe check at planning,
 * the plan score, and the milestone rule that lets a step return with no proof.
 * Two hand-written readers disagreed on `acceptance_probe: none` (one saw a
 * probe, the other saw none), which left a step proven by nothing. A leaf, so
 * all three can import it without a cycle.
 */

/** A step's `acceptance_probe` from its frontmatter: a block scalar (`|`), or one quoted or bare line. One linear pass. */
export function readStepProbe(text) {
  const m = String(text ?? "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const lines = m[1].split(/\r?\n/);
  const at = lines.findIndex((l) => /^acceptance_probe:/.test(l));
  if (at === -1) return null;
  const rest = lines[at].slice("acceptance_probe:".length).trim();
  if (/^[|>][+-]?$/.test(rest)) {
    const body = [];
    for (let i = at + 1; i < lines.length; i++) {
      if (lines[i].trim() === "") { body.push(""); continue; }
      if (!/^\s/.test(lines[i])) break;
      body.push(lines[i]);
    }
    const indent = Math.min(...body.filter((l) => l.trim()).map((l) => l.match(/^\s*/)[0].length));
    const cmd = body.map((l) => l.slice(Number.isFinite(indent) ? indent : 0)).join("\n").trim();
    return cmd || null;
  }
  const q = rest[0];
  if ((q === "'" || q === '"') && rest.endsWith(q) && rest.length >= 2) return (q === "'" ? rest.slice(1, -1).replace(/''/g, "'") : rest.slice(1, -1).replace(/\\"/g, '"')).trim() || null;
  return rest.replace(/\s+#.*$/, "").trim() || null;
}

/** Does the step file carry a real probe? `none`, `null`, `~` and an empty value are no probe. Takes the whole file text. */
export function stepHasProbe(text) {
  const cmd = readStepProbe(text);
  return cmd !== null && !/^(none|null|~)$/i.test(cmd.trim());
}
