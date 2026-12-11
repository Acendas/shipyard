/**
 * How a configured command's text becomes the argv that runs (review 412 #1).
 *
 * A leaf module: `milestone run` builds the argv here and `shipyard-logcap
 * run --as <text>` checks here that the text names exactly the argv that
 * runs. Without that check `--as` was free text: a green `true` could be
 * recorded as the proof of any test tier.
 */

/** Text a shell reads and an argv split would break: chains, pipes, redirects, quotes, variables, globs. */
export const SHELL_SYNTAX = /[&|;<>()$`"'*?~]/; // never a backslash: it is a Windows path separator

/**
 * The argv that runs a command's text. With shell syntax it runs through the
 * platform shell; anything else is the text split on spaces, so
 * `argv.join(" ")` gives the text back.
 */
export function argvOf(command, platform = process.platform) {
  const text = String(command ?? "");
  if (!SHELL_SYNTAX.test(text)) return text.split(/\s+/).filter(Boolean);
  return platform === "win32" ? ["cmd.exe", "/d", "/s", "/c", text] : ["sh", "-c", text];
}

export const sameArgv = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * The script of a real POSIX shell form, `[sh|bash|zsh, "-c", <script>]`
 * (a path to the shell counts too), or null. Only such a script may be split
 * into `&&` parts: a plain argv that merely contains the word `&&` ran one
 * program with `&&` as an argument (review 412 #1).
 */
export function shellScriptOf(argv) {
  if (!Array.isArray(argv) || argv.length !== 3 || argv[1] !== "-c") return null;
  const shell = String(argv[0]).split(/[\\/]/).pop();
  return /^(?:ba|z)?sh$/.test(shell) ? String(argv[2]) : null;
}

/** One argument as POSIX `sh` reads it back: bare when it is plain, else single-quoted. */
const quoteArg = (a) => (/^[A-Za-z0-9_\/.,:=+@%^-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);

/**
 * The text a run is known by when no `--as` names it: its proof key and its
 * `command_run`. The joined argv when that text gives the same argv back (a
 * plain command) or the argv is a real shell form (`sh -c <script>`);
 * otherwise each argument quoted the way `sh` reads it. Why: the argv
 * `make "&&" make test` joined to `make && make test`, the text of a real
 * chain, so a run of `make` with two odd arguments was recorded as the proof
 * of that chain (review 412 #1). The quoted text names exactly what ran.
 */
export function nameOfArgv(argv, platform = process.platform) {
  const joined = argv.join(" ");
  if (sameArgv(argvOf(joined, platform), argv) || shellScriptOf(argv) !== null) return joined;
  return argv.map(quoteArg).join(" ");
}
