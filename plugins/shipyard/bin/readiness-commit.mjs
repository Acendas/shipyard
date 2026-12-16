/**
 * The readiness residue commit, recorded for the orchestrator-hands-off hook.
 *
 * `shipyard-data readiness-check` prints the `commit_dirty` action with the
 * command that commits Shipyard-written residue, and the orchestrator applies
 * it without asking (ship-execute references/pipeline-readiness.md). While
 * /ship-execute runs, orchestrator-hands-off refuses the session's own
 * `git commit`, except this printed command when it was recorded since the
 * execution lock was taken. The check writes the record each time it prints
 * the action; a model Write or Edit of the file is refused (auto-approve-data).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWrite } from "./_hook_lib.mjs";

export const READINESS_COMMIT_BASENAME = ".readiness-commit.json";

/** Record the `commit_dirty` action readiness-check printed: { at, command, paths }. */
export function writeReadinessCommit(dataDir, action) {
  const paths = Array.isArray(action?.paths) ? action.paths.filter((p) => typeof p === "string") : [];
  atomicWrite(join(dataDir, READINESS_COMMIT_BASENAME),
    JSON.stringify({ at: new Date().toISOString(), command: String(action.command), paths }) + "\n");
}

/** The recorded action, or null when the file is missing, unreadable or malformed. */
export function readReadinessCommit(dataDir) {
  try {
    const o = JSON.parse(readFileSync(join(dataDir, READINESS_COMMIT_BASENAME), "utf8"));
    if (!o || typeof o.command !== "string" || !o.command.trim()) return null;
    return Number.isFinite(Date.parse(String(o.at ?? ""))) ? o : null;
  } catch { return null; }
}
