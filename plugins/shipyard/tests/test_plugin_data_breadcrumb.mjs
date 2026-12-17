/**
 * Tests for bin/hooks/plugin-data-breadcrumb.mjs — the SessionStart hook.
 *
 * Two responsibilities:
 *   1. Write the CLAUDE_PLUGIN_DATA breadcrumb to every breadcrumbCandidates()
 *      path (TMPDIR-split defense — the hook and skill subprocess can resolve
 *      os.tmpdir() differently).
 *   2. Ensure `<projectRoot>/.shipyard` exists for an initialized project, so a
 *      later session can resolve the data dir even if the breadcrumb is
 *      stranded by a TMPDIR split. The symlink is env/TMPDIR-independent.
 *
 * Run via:  node --test tests/test_plugin_data_breadcrumb.mjs
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  existsSync,
  lstatSync,
  realpathSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

import { run } from "../bin/hooks/plugin-data-breadcrumb.mjs";
import {
  getDataDir,
  getProjectRoot,
  getProjectHash,
  breadcrumbCandidates,
  breadcrumbTagFor,
  configTagForPluginsDir,
  configPluginsDirFromConfigDir,
  configPluginsDirFromPluginData,
} from "../bin/shipyard-resolver.mjs";

function setup() {
  const root = mkdtempSync(join(tmpdir(), "sy-bc-hook-"));
  const projectDir = join(root, "project");
  mkdirSync(projectDir);
  execFileSync("git", ["init", "-q", projectDir]);
  const pluginData = join(root, "plugin-data");
  mkdirSync(pluginData);

  // Run the hook as production does: CLAUDE_PROJECT_DIR points at the session
  // cwd, which getProjectRoot() uses as the git starting dir.
  const prevProjectDir = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = projectDir;

  const projectRoot = getProjectRoot();
  const hash = getProjectHash(projectRoot);
  const dataDir = join(pluginData, "projects", hash);
  const linkPath = join(projectRoot, ".shipyard");

  const cleanup = () => {
    for (const p of breadcrumbCandidates(hash)) {
      try { rmSync(p); } catch { /* ignore */ }
    }
    if (prevProjectDir === undefined) delete process.env.CLAUDE_PROJECT_DIR;
    else process.env.CLAUDE_PROJECT_DIR = prevProjectDir;
    rmSync(root, { recursive: true, force: true });
  };

  return { root, projectDir, pluginData, projectRoot, hash, dataDir, linkPath, cleanup };
}

/**
 * Make a data dir look genuinely `shipyard-data init`-ed.
 *
 * Bare existence is NOT enough and must not be: the diagnostic-log writers in
 * _hook_lib mkdir the data dir recursively, so one appears merely from editing
 * a file in any git repo with Shipyard installed. Gating the symlink on
 * existence planted a stray `.shipyard` in never-initialized projects
 * (observed 2026-07-28). `ensureDataDirLink` now requires an init marker.
 */
function markInitialized(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, ".project-root"), "/some/project\n");
}

test("creates .shipyard symlink for an initialized data dir", () => {
  const t = setup();
  try {
    markInitialized(t.dataDir);

    const rc = run({}, { CLAUDE_PLUGIN_DATA: t.pluginData });
    assert.equal(rc, 0);

    assert.ok(existsSync(t.linkPath), ".shipyard should exist");
    assert.ok(lstatSync(t.linkPath).isSymbolicLink(), ".shipyard should be a symlink");
    assert.equal(realpathSync(t.linkPath), realpathSync(t.dataDir));

    // Breadcrumb also written to every candidate.
    for (const p of breadcrumbCandidates(t.hash)) {
      assert.equal(readFileSync(p, "utf8").trim(), t.pluginData,
        `breadcrumb at ${p} should hold the plugin-data path`);
    }
  } finally {
    t.cleanup();
  }
});

test("writes install-tagged breadcrumbs and removes the legacy breadcrumb", () => {
  const t = setup();
  let taggedCandidates = [];
  try {
    const configPluginsDir = join(t.root, ".claude-work", "plugins");
    const pluginData = join(configPluginsDir, "data", "shipyard-acendas");
    const dataDir = join(pluginData, "projects", t.hash);
    markInitialized(dataDir);
    for (const p of breadcrumbCandidates(t.hash, { legacy: true })) {
      writeFileSync(p, "stale-personal-install", { encoding: "utf8", mode: 0o600 });
    }

    const rc = run({}, { CLAUDE_PLUGIN_DATA: pluginData });
    assert.equal(rc, 0);

    const tag = breadcrumbTagFor(configPluginsDir);
    taggedCandidates = breadcrumbCandidates(t.hash, { configTag: tag });
    for (const p of taggedCandidates) {
      assert.equal(readFileSync(p, "utf8").trim(), pluginData);
    }
    for (const p of breadcrumbCandidates(t.hash, { legacy: true })) {
      assert.equal(existsSync(p), false, `legacy breadcrumb should be removed: ${p}`);
    }
  } finally {
    for (const p of taggedCandidates) {
      try { rmSync(p); } catch { /* ignore */ }
    }
    t.cleanup();
  }
});

test("does NOT create a dangling .shipyard when the data dir is absent", () => {
  const t = setup();
  try {
    // dataDir intentionally not created (project never completed onboarding).
    const rc = run({}, { CLAUDE_PLUGIN_DATA: t.pluginData });
    assert.equal(rc, 0);
    assert.equal(existsSync(t.linkPath), false,
      "no .shipyard should be dropped into a non-Shipyard project");
  } finally {
    t.cleanup();
  }
});

test("leaves a real .shipyard directory untouched (blocked)", () => {
  const t = setup();
  try {
    mkdirSync(t.dataDir, { recursive: true });
    // A user has a real .shipyard/ dir with content — must not be clobbered.
    mkdirSync(t.linkPath);
    const sentinel = join(t.linkPath, "user-content.md");
    writeFileSync(sentinel, "do not delete\n");

    const rc = run({}, { CLAUDE_PLUGIN_DATA: t.pluginData });
    assert.equal(rc, 0);

    assert.equal(lstatSync(t.linkPath).isSymbolicLink(), false,
      "real .shipyard dir must stay a dir, not become a symlink");
    assert.equal(readFileSync(sentinel, "utf8"), "do not delete\n",
      "user content must survive");
  } finally {
    t.cleanup();
  }
});

test("does NOT create .shipyard for a data dir that was never initialized", () => {
  const t = setup();
  try {
    // Bare dir with only a diagnostic log — exactly what the auto-approve hook
    // leaves behind in a repo that never completed onboarding.
    mkdirSync(t.dataDir, { recursive: true });
    writeFileSync(join(t.dataDir, ".auto-approve.log"), "some diagnostics\n");

    const rc = run({}, { CLAUDE_PLUGIN_DATA: t.pluginData });
    assert.equal(rc, 0, "hook must still succeed — the link is best-effort");

    assert.ok(
      !existsSync(t.linkPath),
      ".shipyard must NOT be planted in a project that was never initialized",
    );

    // The breadcrumb half is unconditional and must still have happened.
    for (const p of breadcrumbCandidates(t.hash)) {
      assert.equal(readFileSync(p, "utf8").trim(), t.pluginData);
    }
  } finally {
    t.cleanup();
  }
});

test("idempotent: a correct existing link is not recreated", () => {
  const t = setup();
  try {
    markInitialized(t.dataDir);

    run({}, { CLAUDE_PLUGIN_DATA: t.pluginData });
    const inoBefore = lstatSync(t.linkPath).ino;

    run({}, { CLAUDE_PLUGIN_DATA: t.pluginData });
    const inoAfter = lstatSync(t.linkPath).ino;

    assert.equal(inoBefore, inoAfter, "correct link should not be recreated");
  } finally {
    t.cleanup();
  }
});

test("--plugin-dir session: the reader derives the install tag from CLAUDE_CONFIG_DIR, so it finds the breadcrumb the hook tagged from CLAUDE_PLUGIN_DATA", () => {
  const t = setup();
  let taggedCandidates = [];
  const saved = { data: process.env.CLAUDE_PLUGIN_DATA, cfg: process.env.CLAUDE_CONFIG_DIR };
  try {
    const configDir = join(t.root, ".claude-work");
    const configPluginsDir = join(configDir, "plugins");
    const pluginData = join(configPluginsDir, "data", "shipyard-inline");
    markInitialized(join(pluginData, "projects", t.hash));
    // writer: the SessionStart hook has CLAUDE_PLUGIN_DATA
    assert.equal(run({}, { CLAUDE_PLUGIN_DATA: pluginData }), 0);
    taggedCandidates = breadcrumbCandidates(t.hash, { configTag: breadcrumbTagFor(configPluginsDir) });
    // reader: a skill `!` subprocess has no CLAUDE_PLUGIN_DATA, only CLAUDE_CONFIG_DIR
    delete process.env.CLAUDE_PLUGIN_DATA;
    process.env.CLAUDE_CONFIG_DIR = configDir;
    assert.deepEqual(breadcrumbCandidates(t.hash), taggedCandidates, "reader and writer agree on the tagged name");
    assert.equal(configPluginsDirFromConfigDir(configDir), configPluginsDirFromPluginData(pluginData));
    // no CLAUDE_CONFIG_DIR → the default install's plugins dir, never the untagged legacy name
    delete process.env.CLAUDE_CONFIG_DIR;
    assert.equal(configPluginsDirFromConfigDir(undefined), configPluginsDirFromPluginData(join(homedir(), ".claude", "plugins", "data", "x")));
    assert.notEqual(breadcrumbCandidates(t.hash)[0], breadcrumbCandidates(t.hash, { legacy: true })[0]);
  } finally {
    if (saved.data !== undefined) process.env.CLAUDE_PLUGIN_DATA = saved.data; else delete process.env.CLAUDE_PLUGIN_DATA;
    if (saved.cfg !== undefined) process.env.CLAUDE_CONFIG_DIR = saved.cfg; else delete process.env.CLAUDE_CONFIG_DIR;
    for (const p of taggedCandidates) { try { rmSync(p); } catch { /* ignore */ } }
    t.cleanup();
  }
});

test("issue 24: a --plugin-dir checkout and a marketplace install of one config write different breadcrumbs, and the checkout's CLI reaches its own data folder", async () => {
  const t = setup();
  const written = [];
  const saved = { data: process.env.CLAUDE_PLUGIN_DATA, cfg: process.env.CLAUDE_CONFIG_DIR };
  try {
    const configDir = join(t.root, ".claude");
    const configPluginsDir = join(configDir, "plugins");
    const inline = join(configPluginsDir, "data", "shipyard-inline");
    const acendas = join(configPluginsDir, "data", "shipyard-acendas");
    markInitialized(join(inline, "projects", t.hash));
    markInitialized(join(acendas, "projects", t.hash));

    // A marketplace install of the same config: its own copy of the resolver and the hook under plugins/cache.
    const mktBin = join(configPluginsDir, "cache", "acendas", "shipyard", "4.0.8", "bin");
    mkdirSync(join(mktBin, "hooks"), { recursive: true });
    const here = dirname(fileURLToPath(import.meta.url));
    copyFileSync(join(here, "..", "bin", "shipyard-resolver.mjs"), join(mktBin, "shipyard-resolver.mjs"));
    copyFileSync(join(here, "..", "bin", "hooks", "plugin-data-breadcrumb.mjs"), join(mktBin, "hooks", "plugin-data-breadcrumb.mjs"));
    const mkt = await import(pathToFileURL(join(mktBin, "hooks", "plugin-data-breadcrumb.mjs")).href);
    const mktResolver = await import(pathToFileURL(join(mktBin, "shipyard-resolver.mjs")).href);

    const devNames = breadcrumbCandidates(t.hash, { configPluginsDir });
    const mktNames = mktResolver.breadcrumbCandidates(t.hash, { configPluginsDir });
    written.push(...devNames, ...mktNames);
    assert.notDeepEqual(devNames, mktNames, "the two installs must not share a breadcrumb name");

    // Both SessionStart hooks run; the marketplace one writes last.
    assert.equal(run({}, { CLAUDE_PLUGIN_DATA: inline }), 0);
    assert.equal(mkt.run({}, { CLAUDE_PLUGIN_DATA: acendas }), 0);

    // The checkout's CLI in a skill `!` subprocess: no CLAUDE_PLUGIN_DATA, only CLAUDE_CONFIG_DIR.
    delete process.env.CLAUDE_PLUGIN_DATA;
    process.env.CLAUDE_CONFIG_DIR = configDir;
    assert.equal(getDataDir({ silent: true }), join(inline, "projects", t.hash));
  } finally {
    if (saved.data !== undefined) process.env.CLAUDE_PLUGIN_DATA = saved.data; else delete process.env.CLAUDE_PLUGIN_DATA;
    if (saved.cfg !== undefined) process.env.CLAUDE_CONFIG_DIR = saved.cfg; else delete process.env.CLAUDE_CONFIG_DIR;
    for (const p of written) { try { rmSync(p); } catch { /* ignore */ } }
    t.cleanup();
  }
});
