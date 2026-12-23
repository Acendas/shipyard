/**
 * Parity tests for bin/hooks/auto-approve-data.mjs.
 *
 * Mirrors tests/test_auto_approve_data.py case-for-case. Run via:
 *   node --test tests/test_auto_approve_data.mjs
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync, symlinkSync, existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { run as runHook } from "../bin/hooks/auto-approve-data.mjs";

async function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), "auto-approve-test-"));
  const real = realpathSync(dir);
  try {
    return await fn(real);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function runWithEnv(hookInput, env) {
  // Capture stdout from the hook by stubbing process.stdout.write.
  const originalWrite = process.stdout.write.bind(process.stdout);
  const captured = [];
  process.stdout.write = (chunk) => {
    captured.push(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
    return true;
  };
  // Set env vars for the duration of the call.
  const orig = {};
  for (const k of Object.keys(env || {})) {
    orig[k] = process.env[k];
    process.env[k] = env[k];
  }
  // Always clear SHIPYARD_DATA unless overridden, to match Python test setup.
  if (!("SHIPYARD_DATA" in (env || {}))) {
    orig.SHIPYARD_DATA = process.env.SHIPYARD_DATA;
    delete process.env.SHIPYARD_DATA;
  }
  let code;
  try {
    code = await runHook(hookInput, process.env);
  } finally {
    process.stdout.write = originalWrite;
    for (const k of Object.keys(orig)) {
      if (orig[k] === undefined) delete process.env[k];
      else process.env[k] = orig[k];
    }
  }
  return { stdout: captured.join(""), code };
}

test("auto-approve: approves Edit to file inside SHIPYARD_DATA", async () => {
  await withTempDir(async (sd) => {
    const { stdout, code } = await runWithEnv(
      { tool_name: "Edit", tool_input: { file_path: join(sd, "spec.md") } },
      { SHIPYARD_DATA: sd },
    );
    assert.equal(code, 0);
    const resp = JSON.parse(stdout);
    assert.equal(resp.hookSpecificOutput.permissionDecision, "allow");
  });
});

test("auto-approve: approves Write to nested subdir", async () => {
  await withTempDir(async (sd) => {
    const nested = join(sd, "sprints", "s1", "SPRINT.md");
    const { stdout, code } = await runWithEnv(
      { tool_name: "Write", tool_input: { file_path: nested } },
      { SHIPYARD_DATA: sd },
    );
    assert.equal(code, 0);
    const resp = JSON.parse(stdout);
    assert.equal(resp.hookSpecificOutput.permissionDecision, "allow");
  });
});

test("auto-approve: approves MultiEdit (not just Edit) to SHIPYARD_DATA", async () => {
  await withTempDir(async (sd) => {
    const { stdout, code } = await runWithEnv(
      { tool_name: "MultiEdit", tool_input: { file_path: join(sd, "spec.md") } },
      { SHIPYARD_DATA: sd },
    );
    assert.equal(code, 0);
    const resp = JSON.parse(stdout);
    assert.equal(resp.hookSpecificOutput.permissionDecision, "allow");
  });
});

test("auto-approve: rejects write outside SHIPYARD_DATA (no JSON output)", async () => {
  await withTempDir(async (sd) => {
    const { stdout, code } = await runWithEnv(
      {
        tool_name: "Edit",
        tool_input: { file_path: "/home/user/project/src/main.py" },
      },
      { SHIPYARD_DATA: sd },
    );
    assert.equal(code, 0);
    assert.equal(stdout, "");
  });
});

test("auto-approve: rejects path with .. traversal segment", async () => {
  await withTempDir(async (sd) => {
    const traversal = join(sd, "..", "etc", "passwd");
    const { stdout, code } = await runWithEnv(
      { tool_name: "Write", tool_input: { file_path: traversal } },
      { SHIPYARD_DATA: sd },
    );
    assert.equal(code, 0);
    assert.equal(stdout, "");
  });
});

test("auto-approve: rejects symlink escape (TOCTOU defense)", async () => {
  await withTempDir(async (sd) => {
    const outside = mkdtempSync(join(tmpdir(), "outside-"));
    try {
      const link = join(sd, "evil");
      symlinkSync(outside, link);
      const target = join(link, "pwned.txt");
      const { stdout, code } = await runWithEnv(
        { tool_name: "Write", tool_input: { file_path: target } },
        { SHIPYARD_DATA: sd },
      );
      assert.equal(code, 0);
      assert.equal(stdout, "", "symlink escape must NOT be approved");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

test("auto-approve: ignores non-file tools (Bash)", async () => {
  await withTempDir(async (sd) => {
    const { stdout, code } = await runWithEnv(
      { tool_name: "Bash", tool_input: { command: "rm -rf /" } },
      { SHIPYARD_DATA: sd },
    );
    assert.equal(code, 0);
    assert.equal(stdout, "");
  });
});

test("auto-approve: ignores missing file_path", async () => {
  await withTempDir(async (sd) => {
    const { stdout, code } = await runWithEnv(
      { tool_name: "Edit", tool_input: {} },
      { SHIPYARD_DATA: sd },
    );
    assert.equal(code, 0);
    assert.equal(stdout, "");
  });
});

test("auto-approve: Read tool no longer approved (scope reduction)", async () => {
  await withTempDir(async (sd) => {
    const { stdout, code } = await runWithEnv(
      {
        tool_name: "Read",
        tool_input: { file_path: join(sd, "backlog.md") },
      },
      { SHIPYARD_DATA: sd },
    );
    assert.equal(code, 0);
    assert.equal(stdout, "");
  });
});

test("auto-approve: prefix attack (sibling -evil dir) not approved", async () => {
  await withTempDir(async (sd) => {
    const sibling = sd + "-evil";
    mkdirSync(sibling, { recursive: true });
    try {
      const { stdout, code } = await runWithEnv(
        {
          tool_name: "Write",
          tool_input: { file_path: join(sibling, "hack.py") },
        },
        { SHIPYARD_DATA: sd },
      );
      assert.equal(code, 0);
      assert.equal(stdout, "");
    } finally {
      rmSync(sibling, { recursive: true, force: true });
    }
  });
});

test("auto-approve: dotdot segments rejected pre-resolution", async () => {
  await withTempDir(async (sd) => {
    const target = sd + "/subdir/../../../etc/passwd";
    const { stdout, code } = await runWithEnv(
      { tool_name: "Write", tool_input: { file_path: target } },
      { SHIPYARD_DATA: sd },
    );
    assert.equal(code, 0);
    assert.equal(stdout, "");
  });
});

test("auto-approve: breadcrumb log written on allow", async () => {
  await withTempDir(async (sd) => {
    await runWithEnv(
      {
        tool_name: "Edit",
        tool_input: { file_path: join(sd, "spec.md") },
      },
      { SHIPYARD_DATA: sd },
    );
    const log = join(sd, ".auto-approve.log");
    assert.ok(existsSync(log), "breadcrumb log should be created");
    const content = readFileSync(log, "utf8");
    assert.ok(content.includes("allow"));
    assert.ok(content.includes("Edit"));
  });
});

test("auto-approve: breadcrumb creates data dir if missing (R12)", async () => {
  await withTempDir(async (sd) => {
    const fresh = join(sd, "fresh-data-dir");
    assert.equal(existsSync(fresh), false);
    const target = join(fresh, "spec.md");
    await runWithEnv(
      { tool_name: "Edit", tool_input: { file_path: target } },
      { SHIPYARD_DATA: fresh },
    );
    const log = join(fresh, ".auto-approve.log");
    assert.ok(
      existsSync(log),
      "first-run breadcrumb should create the data dir and write the log",
    );
  });
});

test("auto-approve: breadcrumb log written on pass (file outside data dir)", async () => {
  await withTempDir(async (sd) => {
    const outside = mkdtempSync(join(tmpdir(), "outside-pass-"));
    try {
      await runWithEnv(
        {
          tool_name: "Edit",
          tool_input: { file_path: join(outside, "main.py") },
        },
        { SHIPYARD_DATA: sd },
      );
      const log = join(sd, ".auto-approve.log");
      assert.ok(existsSync(log));
      const content = readFileSync(log, "utf8");
      assert.ok(content.includes("pass"));
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

// --- CLI-owned state deny (v2.9.0) ------------------------------------
//
// Cursor files, PROGRESS.md and HANDOFF.md have a single deterministic
// writer: the shipyard-data CLI (which runs the terminal-evidence gate and
// stale-cycle guard in-process — see test_cursor_cli.mjs). The hook's job is
// now simply to DENY any model Write/Edit to these basenames inside the
// data dir, with a hint pointing at the CLI. These tests replace the
// v2.6.0 gate-wiring and v2.8.2 stale-cycle hook tests — that logic moved
// into `shipyard-data cursor advance`.

import { mkdirSync as mkdirSyncFs } from "node:fs";

const CLI_OWNED = ["EXECUTE-CURSOR.md", "REVIEW-CURSOR.md", "PROGRESS.md", "HANDOFF.md"];

for (const base of CLI_OWNED) {
  test(`cli-owned deny: Write to ${base} in the data dir is DENIED with a CLI hint`, async () => {
    await withTempDir(async (sd) => {
      mkdirSyncFs(join(sd, "sprints", "current"), { recursive: true });
      const { stdout, code } = await runWithEnv(
        {
          tool_name: "Write",
          tool_input: {
            file_path: join(sd, "sprints", "current", base),
            content: "anything",
          },
        },
        { SHIPYARD_DATA: sd },
      );
      assert.equal(code, 0);
      const resp = JSON.parse(stdout);
      assert.equal(resp.hookSpecificOutput.permissionDecision, "deny");
      assert.match(
        resp.hookSpecificOutput.permissionDecisionReason,
        /shipyard-data cursor/,
        "deny reason must point the model at the CLI",
      );
    });
  });
}

for (const base of ["metrics.json", "metrics.md"]) {
  test(`cli-owned deny: Write to ${base} is DENIED with a metrics CLI hint`, async () => {
    await withTempDir(async (sd) => {
      mkdirSyncFs(join(sd, "memory"), { recursive: true });
      const { stdout, code } = await runWithEnv(
        {
          tool_name: "Write",
          tool_input: {
            file_path: join(sd, "memory", base),
            content: "anything",
          },
        },
        { SHIPYARD_DATA: sd },
      );
      assert.equal(code, 0);
      const resp = JSON.parse(stdout);
      assert.equal(resp.hookSpecificOutput.permissionDecision, "deny");
      assert.match(
        resp.hookSpecificOutput.permissionDecisionReason,
        /shipyard-data metrics/,
        "deny reason must point the model at the metrics CLI",
      );
    });
  });
}

test("cli-owned deny: Edit to a cursor file is DENIED (not just Write)", async () => {
  await withTempDir(async (sd) => {
    mkdirSyncFs(join(sd, "sprints", "current"), { recursive: true });
    const { stdout } = await runWithEnv(
      {
        tool_name: "Edit",
        tool_input: {
          file_path: join(sd, "sprints", "current", "EXECUTE-CURSOR.md"),
          old_string: "terminal: false",
          new_string: "terminal: true",
        },
      },
      { SHIPYARD_DATA: sd },
    );
    const resp = JSON.parse(stdout);
    assert.equal(resp.hookSpecificOutput.permissionDecision, "deny");
  });
});

test("cli-owned deny: same basename OUTSIDE the data dir passes through (no deny)", async () => {
  // A user project can legitimately have its own PROGRESS.md — the deny is
  // scoped to the Shipyard data dir.
  await withTempDir(async (sd) => {
    const outside = mkdtempSync(join(tmpdir(), "outside-progress-"));
    try {
      const { stdout, code } = await runWithEnv(
        {
          tool_name: "Write",
          tool_input: { file_path: join(outside, "PROGRESS.md"), content: "x" },
        },
        { SHIPYARD_DATA: sd },
      );
      assert.equal(code, 0);
      assert.equal(stdout, "", "outside the data dir the hook stays silent (default permission flow)");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

test("cli-owned deny: other data-dir files (e.g. SPRINT.md body, spec files) still auto-approved", async () => {
  await withTempDir(async (sd) => {
    mkdirSyncFs(join(sd, "sprints", "current"), { recursive: true });
    const { stdout } = await runWithEnv(
      {
        tool_name: "Write",
        tool_input: {
          file_path: join(sd, "sprints", "current", "SPRINT.md"),
          content: "---\nid: sprint-001\n---\n\n### Wave 1\nTasks: [T001]\n",
        },
      },
      { SHIPYARD_DATA: sd },
    );
    const resp = JSON.parse(stdout);
    assert.equal(resp.hookSpecificOutput.permissionDecision, "allow");
  });
});

const LOCK_BASENAMES = [".active-session.json", ".active-execution.json"];

for (const base of LOCK_BASENAMES) {
  test(`cli-owned deny: Write to ${base} in the data dir is DENIED with a lock-CLI hint`, async () => {
    await withTempDir(async (sd) => {
      const { stdout, code } = await runWithEnv(
        {
          tool_name: "Write",
          tool_input: {
            file_path: join(sd, base),
            content: '{"skill":"ship-discuss"}',
          },
        },
        { SHIPYARD_DATA: sd },
      );
      assert.equal(code, 0);
      const resp = JSON.parse(stdout);
      assert.equal(resp.hookSpecificOutput.permissionDecision, "deny");
      assert.match(
        resp.hookSpecificOutput.permissionDecisionReason,
        /shipyard-data lock acquire\|release\|check/,
        "deny reason must point the model at the lock CLI",
      );
    });
  });
}

// after 4.0.7: onboarding.json (the tutorial offer and completion) has one writer, the CLI.
test("cli-owned deny: Write to onboarding.json in the data dir is DENIED with the CLI hint", async () => {
  await withTempDir(async (sd) => {
    const { stdout, code } = await runWithEnv(
      { tool_name: "Write", tool_input: { file_path: join(sd, "onboarding.json"), content: "{}" } },
      { SHIPYARD_DATA: sd },
    );
    assert.equal(code, 0);
    const resp = JSON.parse(stdout);
    assert.equal(resp.hookSpecificOutput.permissionDecision, "deny");
    assert.match(resp.hookSpecificOutput.permissionDecisionReason, /onboarding status[\s\S]*quick finish/);
  });
});

// --- CLI-owned frontmatter-key deny (gap-closer) -----------------------
//
// shipyard-data has typed atomic mutators for feature/task/idea/backlog/
// config frontmatter, but nothing enforced hand-editing those fields
// directly (0 denies observed in a live customer log). These tests exercise
// the narrow third deny class: Edit/MultiEdit only, scoped to the owned
// files, firing only when the edited text touches an owned key.

test("frontmatter-key deny: Edit touching `status:` in a feature file is DENIED, hint names story set-status", async () => {
  await withTempDir(async (sd) => {
    const featuresDir = join(sd, "spec", "features");
    mkdirSyncFs(featuresDir, { recursive: true });
    const target = join(featuresDir, "F001-widget.md");
    const { stdout } = await runWithEnv(
      {
        tool_name: "Edit",
        tool_input: {
          file_path: target,
          old_string: "status: proposed",
          new_string: "status: approved",
        },
      },
      { SHIPYARD_DATA: sd },
    );
    const resp = JSON.parse(stdout);
    assert.equal(resp.hookSpecificOutput.permissionDecision, "deny");
    assert.match(
      resp.hookSpecificOutput.permissionDecisionReason,
      /shipyard-data story set-status <id> <status>/,
      "hint must name the command that owns the field",
    );
  });
});

test("frontmatter-key deny: Edit touching `rice_effort:` in a feature file is DENIED, hint names story set", async () => {
  await withTempDir(async (sd) => {
    const featuresDir = join(sd, "spec", "features");
    mkdirSyncFs(featuresDir, { recursive: true });
    const target = join(featuresDir, "F001-widget.md");
    const { stdout } = await runWithEnv(
      {
        tool_name: "Edit",
        tool_input: {
          file_path: target,
          old_string: "rice_effort: 0",
          new_string: "rice_effort: 3",
        },
      },
      { SHIPYARD_DATA: sd },
    );
    const resp = JSON.parse(stdout);
    assert.equal(resp.hookSpecificOutput.permissionDecision, "deny");
    assert.match(
      resp.hookSpecificOutput.permissionDecisionReason,
      /shipyard-data story set <id> rice_effort=<n>/,
      "hint must name the command that owns the field",
    );
  });
});

test("frontmatter-key deny: MultiEdit is covered too, not just Edit", async () => {
  await withTempDir(async (sd) => {
    const tasksDir = join(sd, "spec", "tasks");
    mkdirSyncFs(tasksDir, { recursive: true });
    const target = join(tasksDir, "T001-do-thing.md");
    const { stdout } = await runWithEnv(
      {
        tool_name: "MultiEdit",
        tool_input: {
          file_path: target,
          edits: [
            { old_string: "effort: \"\"", new_string: "effort: \"M\"" },
            { old_string: "status: approved", new_string: "status: blocked" },
          ],
        },
      },
      { SHIPYARD_DATA: sd },
    );
    const resp = JSON.parse(stdout);
    assert.equal(resp.hookSpecificOutput.permissionDecision, "deny");
    assert.match(resp.hookSpecificOutput.permissionDecisionReason, /task set-status/);
  });
});

test("frontmatter-key deny: ALLOW an Edit to body prose in the same feature file", async () => {
  await withTempDir(async (sd) => {
    const featuresDir = join(sd, "spec", "features");
    mkdirSyncFs(featuresDir, { recursive: true });
    const target = join(featuresDir, "F001-widget.md");
    const { stdout } = await runWithEnv(
      {
        tool_name: "Edit",
        tool_input: {
          file_path: target,
          old_string: "## What\n\nOld description.",
          new_string: "## What\n\nUpdated description of the feature.",
        },
      },
      { SHIPYARD_DATA: sd },
    );
    const resp = JSON.parse(stdout);
    assert.equal(
      resp.hookSpecificOutput.permissionDecision,
      "allow",
      "body-prose edits with no owned key must stay auto-approved",
    );
  });
});

test("frontmatter-key deny: ALLOW a Write creating a brand-new task file", async () => {
  await withTempDir(async (sd) => {
    const tasksDir = join(sd, "spec", "tasks");
    mkdirSyncFs(tasksDir, { recursive: true });
    const target = join(tasksDir, "T002-new-thing.md");
    const { stdout } = await runWithEnv(
      {
        tool_name: "Write",
        tool_input: {
          file_path: target,
          content: "---\nid: T002\nstatus: approved\n---\n\n# New thing\n",
        },
      },
      { SHIPYARD_DATA: sd },
    );
    const resp = JSON.parse(stdout);
    assert.equal(
      resp.hookSpecificOutput.permissionDecision,
      "allow",
      "Write to a new task file must never be denied — required hand-authoring flow",
    );
  });
});

test("frontmatter-key deny: ALLOW a Write creating a brand-new IDEA file", async () => {
  await withTempDir(async (sd) => {
    const ideasDir = join(sd, "spec", "ideas");
    mkdirSyncFs(ideasDir, { recursive: true });
    const target = join(ideasDir, "IDEA-003-something.md");
    const { stdout } = await runWithEnv(
      {
        tool_name: "Write",
        tool_input: {
          file_path: target,
          content: "---\nid: IDEA-003\nstatus: proposed\n---\n\n# Something\n",
        },
      },
      { SHIPYARD_DATA: sd },
    );
    const resp = JSON.parse(stdout);
    assert.equal(
      resp.hookSpecificOutput.permissionDecision,
      "allow",
      "Write to a new IDEA file must never be denied — builders may hand-author up to 3",
    );
  });
});

test("frontmatter-key deny: scoped to the data dir — same-named feature file OUTSIDE it is untouched", async () => {
  await withTempDir(async (sd) => {
    const outside = mkdtempSync(join(tmpdir(), "outside-feature-"));
    try {
      const featuresDir = join(outside, "spec", "features");
      mkdirSyncFs(featuresDir, { recursive: true });
      const target = join(featuresDir, "F001-widget.md");
      const { stdout, code } = await runWithEnv(
        {
          tool_name: "Edit",
          tool_input: {
            file_path: target,
            old_string: "status: proposed",
            new_string: "status: approved",
          },
        },
        { SHIPYARD_DATA: sd },
      );
      assert.equal(code, 0);
      assert.equal(
        stdout,
        "",
        "a feature-shaped file outside the data dir must fall through to default permission flow",
      );
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

test("frontmatter-key deny: `models:` block edit in config.md is DENIED, hint names config set-model", async () => {
  await withTempDir(async (sd) => {
    const target = join(sd, "config.md");
    const { stdout } = await runWithEnv(
      {
        tool_name: "Edit",
        tool_input: {
          file_path: target,
          old_string: "models:\n  think: opus",
          new_string: "models:\n  think: fable",
        },
      },
      { SHIPYARD_DATA: sd },
    );
    const resp = JSON.parse(stdout);
    assert.equal(resp.hookSpecificOutput.permissionDecision, "deny");
    assert.match(resp.hookSpecificOutput.permissionDecisionReason, /config set-model/);
  });
});

test("frontmatter-key deny: nested `models:` tier edit in config.md is DENIED", async () => {
  await withTempDir(async (sd) => {
    const target = join(sd, "config.md");
    writeFileSync(target, "---\nmodels:\n  think: opus\n  build: sonnet\n---\n");
    const { stdout } = await runWithEnv(
      {
        tool_name: "Edit",
        tool_input: {
          file_path: target,
          old_string: "  think: opus",
          new_string: "  think: fable",
        },
      },
      { SHIPYARD_DATA: sd },
    );
    const resp = JSON.parse(stdout);
    assert.equal(resp.hookSpecificOutput.permissionDecision, "deny");
    assert.match(resp.hookSpecificOutput.permissionDecisionReason, /config set-model/);
  });
});

test("frontmatter-key deny: `agent_effort:` block edit in config.md is DENIED, hint names config set-effort", async () => {
  await withTempDir(async (sd) => {
    const target = join(sd, "config.md");
    const { stdout } = await runWithEnv(
      {
        tool_name: "Edit",
        tool_input: {
          file_path: target,
          old_string: "agent_effort:\n  build: medium",
          new_string: "agent_effort:\n  build: low",
        },
      },
      { SHIPYARD_DATA: sd },
    );
    const resp = JSON.parse(stdout);
    assert.equal(resp.hookSpecificOutput.permissionDecision, "deny");
    assert.match(resp.hookSpecificOutput.permissionDecisionReason, /config set-effort/);
  });
});

test("frontmatter-key deny: nested `agent_effort:` tier edit in config.md is DENIED", async () => {
  await withTempDir(async (sd) => {
    const target = join(sd, "config.md");
    writeFileSync(target, "---\nagent_effort:\n  build: medium\n  think: high\n---\n");
    const { stdout } = await runWithEnv(
      {
        tool_name: "Edit",
        tool_input: {
          file_path: target,
          old_string: "  build: medium",
          new_string: "  build: low",
        },
      },
      { SHIPYARD_DATA: sd },
    );
    const resp = JSON.parse(stdout);
    assert.equal(resp.hookSpecificOutput.permissionDecision, "deny");
    assert.match(resp.hookSpecificOutput.permissionDecisionReason, /config set-effort/);
  });
});

test("frontmatter-key deny: `last_groomed:` edit in BACKLOG.md is DENIED, hint names backlog set", async () => {
  await withTempDir(async (sd) => {
    mkdirSyncFs(join(sd, "backlog"), { recursive: true });
    const target = join(sd, "backlog", "BACKLOG.md");
    const { stdout } = await runWithEnv(
      {
        tool_name: "Edit",
        tool_input: {
          file_path: target,
          old_string: "last_groomed: null",
          new_string: "last_groomed: 2026-07-29",
        },
      },
      { SHIPYARD_DATA: sd },
    );
    const resp = JSON.parse(stdout);
    assert.equal(resp.hookSpecificOutput.permissionDecision, "deny");
    assert.match(resp.hookSpecificOutput.permissionDecisionReason, /backlog set last_groomed/);
  });
});

test("frontmatter-key deny: ALLOW an Edit to the BACKLOG.md Overrides body section", async () => {
  await withTempDir(async (sd) => {
    mkdirSyncFs(join(sd, "backlog"), { recursive: true });
    const target = join(sd, "backlog", "BACKLOG.md");
    const { stdout } = await runWithEnv(
      {
        tool_name: "Edit",
        tool_input: {
          file_path: target,
          old_string: "## Overrides",
          new_string: "## Overrides\n\n- F001 bumped above F002: strategic bet.",
        },
      },
      { SHIPYARD_DATA: sd },
    );
    const resp = JSON.parse(stdout);
    assert.equal(resp.hookSpecificOutput.permissionDecision, "allow");
  });
});

test("cli-owned deny: breadcrumb log records the deny", async () => {
  await withTempDir(async (sd) => {
    mkdirSyncFs(join(sd, "sprints", "current"), { recursive: true });
    await runWithEnv(
      {
        tool_name: "Write",
        tool_input: {
          file_path: join(sd, "sprints", "current", "REVIEW-CURSOR.md"),
          content: "x",
        },
      },
      { SHIPYARD_DATA: sd },
    );
    const log = readFileSync(join(sd, ".auto-approve.log"), "utf8");
    assert.ok(log.includes("cli_owned_state"));
  });
});

test("cli-owned deny (v4.2): Write to risk-profile.json at the data root is DENIED with a CLI hint", async () => {
  await withTempDir(async (sd) => {
    const { stdout, code } = await runWithEnv(
      { tool_name: "Write", tool_input: { file_path: join(sd, "risk-profile.json"), content: "{}" } },
      { SHIPYARD_DATA: sd },
    );
    assert.equal(code, 0);
    const resp = JSON.parse(stdout);
    assert.equal(resp.hookSpecificOutput.permissionDecision, "deny");
    assert.match(resp.hookSpecificOutput.permissionDecisionReason, /shipyard-data/);
  });
});

// 4.1: a sprint's delivery record is named after the sprint, so it is guarded by its folder.
// A hand-written record (every unit "merged", or no units) would pass the archive gate.
test("cli-owned deny: any file under <data>/deliver/ is DENIED, before and after the folder exists", async () => {
  await withTempDir(async (sd) => {
    const deny = async (tool, file) => {
      const input = tool === "Write" ? { file_path: file, content: "{}" } : { file_path: file, old_string: "a", new_string: "b" };
      const { stdout, code } = await runWithEnv({ tool_name: tool, tool_input: input }, { SHIPYARD_DATA: sd });
      assert.equal(code, 0);
      return stdout ? JSON.parse(stdout).hookSpecificOutput : null;
    };
    let out = await deny("Write", join(sd, "deliver", "sprint-001.json"));
    assert.equal(out?.permissionDecision, "deny", "the folder does not exist yet");
    assert.match(out.permissionDecisionReason, /deliver park <unit\|all>/);
    mkdirSync(join(sd, "deliver"), { recursive: true });
    writeFileSync(join(sd, "deliver", "sprint-001.json"), "{}");
    out = await deny("Edit", join(sd, "deliver", "sprint-001.json"));
    assert.equal(out?.permissionDecision, "deny");
    out = await deny("Write", join(sd, "delivered-notes.md"));
    assert.equal(out?.permissionDecision, "allow", "a name that only starts with deliver is not the folder");
  });
});

// Review 413 #9: the ports record moved to the plugin data root, beside projects/; it stays CLI-owned there.
test("cli-owned deny: the shared .ports.json beside projects/ is DENIED", async () => {
  await withTempDir(async (root) => {
    const sd = join(root, "projects", "abc123abc123");
    mkdirSync(sd, { recursive: true });
    const { stdout } = await runWithEnv({ tool_name: "Write", tool_input: { file_path: join(root, ".ports.json"), content: "{}" } }, { SHIPYARD_DATA: sd });
    assert.equal(JSON.parse(stdout).hookSpecificOutput.permissionDecision, "deny");
  });
});

test("a Shipyard helper's write into the plugin's own folder is DENIED; the session's own and another agent's are left alone", async () => {
  const root = mkdtempSync(join(tmpdir(), "sy-own-"));
  try {
    const sd = join(root, "projects", "abc123"); mkdirSync(sd, { recursive: true });
    const own = join(dirname(dirname(fileURLToPath(import.meta.url))), "skills", "tdd-cycle", "references", "test-economy.md");
    const call = (extra) => runWithEnv({ tool_name: "Write", tool_input: { file_path: own, content: "placeholder\n" }, ...extra }, { SHIPYARD_DATA: sd });
    const helper = await call({ agent_id: "a1", agent_type: "shipyard:shipyard-unit-writer" });
    const out = JSON.parse(helper.stdout).hookSpecificOutput;
    assert.equal(out.permissionDecision, "deny");
    assert.doesNotMatch(out.permissionDecisionReason, /shipyard-data|`|--/, "the line the person sees holds no steps");
    assert.match(out.additionalContext, /inside the project folder/);
    const dotted = await runWithEnv({ tool_name: "Write", tool_input: { file_path: join(dirname(own), "..", "references", "test-economy.md"), content: "x" }, agent_id: "a1", agent_type: "shipyard:shipyard-unit-writer" }, { SHIPYARD_DATA: sd });
    assert.equal(JSON.parse(dotted.stdout).hookSpecificOutput.permissionDecision, "deny", "however the path is spelled");
    const fresh = await runWithEnv({ tool_name: "Write", tool_input: { file_path: join(dirname(own), "new-file.test.js"), content: "x" }, agent_id: "a1", agent_type: "shipyard-disciplined-builder" }, { SHIPYARD_DATA: sd });
    assert.equal(JSON.parse(fresh.stdout).hookSpecificOutput.permissionDecision, "deny", "a new file in the plugin's folder too");
    assert.equal((await call({})).stdout.trim(), "", "the session itself: not this rule's business");
    assert.equal((await call({ agent_id: "a2", agent_type: "general-purpose" })).stdout.trim(), "", "another agent: left to the platform");
  } finally { rmSync(root, { recursive: true, force: true }); }
});
