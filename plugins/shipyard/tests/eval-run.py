#!/usr/bin/env python3
"""Shipyard eval runner — static analysis + assertion checking for all skills, agents, and rules.

Usage:
    python3 tests/eval-run.py              # Run all checks
    python3 tests/eval-run.py --skill X    # Run checks for one skill
    python3 tests/eval-run.py --verbose    # Show passing assertions too

Checks:
    1. YAML frontmatter validity (all skills, agents, rules)
    2. Required frontmatter fields present
    3. File references resolve (paths mentioned in skills exist)
    4. Banned patterns (git push, sprint/NNN, squash, etc.)
    5. Per-skill assertions from tests/assertions/*.json
    6. Cross-file consistency (skills reference agents that exist, etc.)
    7. Hook script syntax check
"""

import json
import os
import re
import sys
import subprocess
import tempfile
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
SKILLS_DIR = PROJECT_ROOT / "skills"
AGENTS_DIR = PROJECT_ROOT / "agents"
RULES_DIR = PROJECT_ROOT / "project-files" / "rules"
SCRIPTS_DIR = PROJECT_ROOT / "project-files" / "scripts"  # legacy, removed in H4
HOOKS_NODE_DIR = PROJECT_ROOT / "bin" / "hooks"
TEMPLATES_DIR = PROJECT_ROOT / "project-files" / "templates"
HOOKS_DIR = PROJECT_ROOT / "hooks"
ASSERTIONS_DIR = Path(__file__).resolve().parent / "assertions"
TESTS_DIR = Path(__file__).resolve().parent


class Result:
    def __init__(self):
        self.passed = []
        self.failed = []
        self.warnings = []

    def ok(self, check, detail=""):
        self.passed.append((check, detail))

    def fail(self, check, detail=""):
        self.failed.append((check, detail))

    def warn(self, check, detail=""):
        self.warnings.append((check, detail))

    @property
    def total(self):
        return len(self.passed) + len(self.failed)


def parse_frontmatter(filepath):
    """Extract YAML frontmatter from a markdown file."""
    try:
        text = filepath.read_text(encoding='utf-8')
    except Exception as e:
        return None, str(e)

    match = re.match(r'^---\s*\n(.*?)\n---', text, re.DOTALL)
    if not match:
        return None, "no frontmatter found"

    fm = {}
    for line in match.group(1).split('\n'):
        line = line.strip()
        if ':' in line and not line.startswith('#'):
            key, _, val = line.partition(':')
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            # Handle YAML lists on same line
            if val.startswith('[') and val.endswith(']'):
                val = [v.strip().strip('"').strip("'") for v in val[1:-1].split(',') if v.strip()]
            fm[key] = val
    return fm, None


def find_all_files(directory, pattern="*.md"):
    """Recursively find files matching pattern."""
    return sorted(directory.rglob(pattern))


def read_file(filepath):
    """Read file contents, return empty string on error."""
    try:
        return filepath.read_text(encoding='utf-8')
    except Exception:
        return ""


# ─── Skill directory hygiene ───

def check_skill_dir_hygiene(result, skills_dir=None):
    """Fail (naming the dir) on a top-level skill dir without SKILL.md, or any
    directory under skills/ that contains no files at all (recursively)."""
    skills_dir = Path(skills_dir) if skills_dir else SKILLS_DIR
    if not skills_dir.is_dir():
        return
    for top in sorted(p for p in skills_dir.iterdir() if p.is_dir()):
        if (top / "SKILL.md").is_file():
            result.ok(f"skill-dir:{top.name}:has_skill_md")
        else:
            result.fail(f"skill-dir:{top.name}:has_skill_md",
                        f"skills/{top.name}/ has no SKILL.md")
        for d in [top] + sorted(p for p in top.rglob("*") if p.is_dir()):
            if not any(f.is_file() for f in d.rglob("*")):
                rel = d.relative_to(skills_dir).as_posix()
                result.fail(f"skill-dir:{rel}:non_empty", f"skills/{rel}/ is empty")


# ─── Check 1: Frontmatter validity ───

def check_frontmatter(result):
    """Validate YAML frontmatter on all skills, agents, rules."""

    # Skills — both Layer-1 command skills (ship-*) and Layer-2 capability skills.
    # Capability skills additionally must declare `disable-model-invocation: true`
    # so they never appear in the slash-command picker (S-1 contract).
    for skill_dir in sorted(SKILLS_DIR.iterdir()):
        if not skill_dir.is_dir():
            continue
        skill_file = skill_dir / "SKILL.md"
        if not skill_file.exists():
            # Skip non-skill directories (e.g., docs/, plans/) silently
            continue

        is_command_skill = skill_dir.name.startswith("ship-")
        is_capability_skill = not is_command_skill

        fm, err = parse_frontmatter(skill_file)
        if err:
            result.fail(f"skill:{skill_dir.name}:frontmatter", err)
            continue

        # Required fields (both layers)
        for field in ["name", "description"]:
            if field in fm:
                result.ok(f"skill:{skill_dir.name}:has_{field}")
            else:
                result.fail(f"skill:{skill_dir.name}:has_{field}", f"missing '{field}' in frontmatter")

        # Name matches directory (both layers)
        if fm.get("name") == skill_dir.name:
            result.ok(f"skill:{skill_dir.name}:name_matches_dir")
        else:
            result.fail(f"skill:{skill_dir.name}:name_matches_dir",
                        f"frontmatter name '{fm.get('name')}' != dir '{skill_dir.name}'")

        # Capability skills MUST set disable-model-invocation: true (S-1 contract).
        # The naive YAML parser returns string values, so compare to "true".
        if is_capability_skill:
            dmi = fm.get("disable-model-invocation")
            if dmi == "true" or dmi is True:
                result.ok(f"skill:{skill_dir.name}:disable_model_invocation_true")
            else:
                result.fail(
                    f"skill:{skill_dir.name}:disable_model_invocation_true",
                    f"capability skills must set 'disable-model-invocation: true' "
                    f"(got: {dmi!r})",
                )

    # Agents
    for agent_file in sorted(AGENTS_DIR.glob("shipyard-*.md")):
        fm, err = parse_frontmatter(agent_file)
        if err:
            result.fail(f"agent:{agent_file.stem}:frontmatter", err)
            continue
        for field in ["name", "description"]:
            if field in fm:
                result.ok(f"agent:{agent_file.stem}:has_{field}")
            else:
                result.fail(f"agent:{agent_file.stem}:has_{field}", f"missing '{field}'")

    # Rules
    for rule_file in sorted(RULES_DIR.glob("shipyard-*.md")):
        fm, err = parse_frontmatter(rule_file)
        if err:
            result.fail(f"rule:{rule_file.stem}:frontmatter", err)
            continue
        if "paths" in fm:
            result.ok(f"rule:{rule_file.stem}:has_paths")
        elif "alwaysApply" in fm:
            result.ok(f"rule:{rule_file.stem}:alwaysApply")
        else:
            result.warn(f"rule:{rule_file.stem}:has_paths", "no paths field and no alwaysApply — rule may not load")


# ─── Check 2: Banned patterns ───

BANNED_PATTERNS = [
    (r'\bgit\s+push\b', "git push — Shipyard never pushes"),
    (r'\bsprint/NNN\b', "sprint/NNN — no sprint branches"),
    (r'\bgit\s+merge\s+--squash\b', "git merge --squash — user handles merge strategy"),
    (r'\bsquash-merge\b', "squash-merge — user handles merge strategy"),
    (r'\bgh\s+pr\s+create\b', "gh pr create — Shipyard doesn't create PRs"),
    (r'\bgit\.sprint_branch\b', "git.sprint_branch config — removed"),
    (r'\bgit\.merge_strategy\b', "git.merge_strategy config — removed"),
    (r'\bgit\.pr_on_sprint_complete\b', "git.pr_on_sprint_complete config — removed"),
    (r'\bgit\.integration_branch\b', "git.integration_branch config — removed"),
    (r'skill-writer', "skill-writer — silent SME-skill generation was removed; no unattended skill authoring"),
]

# Files exempt from banned pattern checks
EXEMPT_FILES = {
    "eval-run.py",  # this file
    "git-strategy.md",  # documents what we DON'T do — references banned terms in negation
    "deliver.md",  # 4.1: the one place that says how a story's branch is pushed and its pull request opened, after the owner's recorded go
}

# Patterns where the basename exemption does NOT apply except to eval-run.py
# (F006 AC-5: only the assertion file and eval-run.py may mention skill-writer).
STRICT_PATTERNS = {r'skill-writer': {"eval-run.py"}}


def is_exempt(filename, pattern):
    """Per-pattern exemption: strict patterns use their own tiny allowlist."""
    if pattern in STRICT_PATTERNS:
        return filename in STRICT_PATTERNS[pattern]
    return filename in EXEMPT_FILES


def check_banned_patterns(result):
    """Check for patterns that should no longer exist after git simplification."""

    all_files = []
    all_files.extend(find_all_files(SKILLS_DIR))
    all_files.extend(find_all_files(AGENTS_DIR))
    all_files.extend(find_all_files(RULES_DIR))
    all_files.extend(find_all_files(SCRIPTS_DIR, "*.py"))

    for filepath in sorted(all_files):
        content = read_file(filepath)
        rel = filepath.relative_to(PROJECT_ROOT)

        for pattern, description in BANNED_PATTERNS:
            if is_exempt(filepath.name, pattern):
                continue
            matches = list(re.finditer(pattern, content, re.IGNORECASE))
            if matches:
                lines = []
                content_lines = content.split('\n')
                for m in matches:
                    line_num = content[:m.start()].count('\n') + 1
                    line_text = content_lines[line_num - 1].strip()[:80]
                    lines.append(f"  L{line_num}: {line_text}")
                result.fail(
                    f"banned:{rel}:{description.split(' — ')[0]}",
                    f"{description}\n" + "\n".join(lines[:3])
                    + (f"\n  ... and {len(lines)-3} more" if len(lines) > 3 else "")
                )
            else:
                result.ok(f"banned:{rel}:no_{pattern.split(chr(92))[-1][:15]}")


def check_exemption_scoping_and_light_tier(result):
    """T095: git-strategy.md must not be exempt for skill-writer. T094: light tier listed."""
    gs = "git-strategy.md"
    if not is_exempt(gs, r'skill-writer') and is_exempt(gs, r'\bgit\s+push\b') \
            and not is_exempt("other.md", r'skill-writer') and is_exempt("eval-run.py", r'skill-writer'):
        result.ok("banned:exemption_scoped_per_pattern")
    else:
        result.fail("banned:exemption_scoped_per_pattern",
                    "skill-writer exemption must be only eval-run.py (git-strategy.md not exempt)")

    hook = read_file(PROJECT_ROOT / "bin" / "hooks" / "auto-approve-data.mjs")
    if "set-model <think|build|orchestrate|light>" in hook:
        result.ok("hint:auto_approve_lists_light_tier")
    else:
        result.fail("hint:auto_approve_lists_light_tier", "denied-write hint must list the light tier")
    helpmd = read_file(SKILLS_DIR / "ship-help" / "SKILL.md")
    if "config set-model <think|build|orchestrate|light>" in helpmd:
        result.ok("hint:ship_help_lists_light_tier")
    else:
        result.fail("hint:ship_help_lists_light_tier", "ship-help must list the light tier")


# ─── Check 3: File references ───

def check_file_references(result):
    """Verify that file paths referenced in skills actually exist."""

    for skill_dir in sorted(SKILLS_DIR.iterdir()):
        if not skill_dir.is_dir() or not skill_dir.name.startswith("ship-"):
            continue

        skill_file = skill_dir / "SKILL.md"
        if not skill_file.exists():
            continue

        content = read_file(skill_file)

        # Find references to other files (common patterns)
        # Check references to ship-* skill files (both .claude/skills/ and skills/ paths)
        ref_pattern = r'`?\.?claude/skills/ship-[^`\s*]+`?'
        for match in re.finditer(ref_pattern, content):
            ref_path = match.group().strip('`').strip()
            # Try both plugin-root and .claude-prefixed paths
            if ref_path.startswith('.claude/'):
                plugin_path = ref_path.replace('.claude/', '', 1)
            else:
                plugin_path = ref_path
            full_path = PROJECT_ROOT / plugin_path
            if full_path.exists():
                result.ok(f"ref:{skill_dir.name}:{plugin_path}")
            else:
                result.fail(f"ref:{skill_dir.name}:{plugin_path}", f"referenced file not found: {plugin_path}")

        # Pattern: `.shipyard/` paths (these are runtime, just check they're plausible)
        # Skip — these exist at runtime in client projects, not in source

        # Check references/ subdirectory files are actually referenced
        refs_dir = skill_dir / "references"
        if refs_dir.is_dir():
            for ref_file in sorted(refs_dir.glob("*.md")):
                ref_relative = f"skills/{skill_dir.name}/references/{ref_file.name}"
                if ref_relative in content or ref_file.name in content:
                    result.ok(f"ref:{skill_dir.name}:references/{ref_file.name}:referenced")
                else:
                    result.warn(f"ref:{skill_dir.name}:references/{ref_file.name}:referenced",
                                "file exists in references/ but not referenced in SKILL.md")


# ─── Check 4: Agent references from skills ───

def check_agent_references(result):
    """Check that skills reference agents that actually exist."""

    existing_agents = {f.stem for f in AGENTS_DIR.glob("shipyard-*.md")}

    for skill_dir in sorted(SKILLS_DIR.iterdir()):
        if not skill_dir.is_dir():
            continue

        # Check all .md files in the skill
        for md_file in sorted(skill_dir.rglob("*.md")):
            content = read_file(md_file)
            rel = md_file.relative_to(PROJECT_ROOT)

            # Find agent references: subagent_type: shipyard:shipyard-* (plugin-namespaced)
            for match in re.finditer(r'subagent_type:\s*(?:shipyard:)?(shipyard-[\w-]+)', content):
                agent_name = match.group(1)
                if agent_name in existing_agents:
                    result.ok(f"agent_ref:{rel}:{agent_name}")
                else:
                    result.fail(f"agent_ref:{rel}:{agent_name}",
                                f"references agent '{agent_name}' but no {agent_name}.md in agents/")


# ─── Check 5: Hook scripts ───

def check_hook_scripts(result):
    """Syntax-check Node hook modules and verify hooks.json references them.

    Phase H4: this used to py_compile every Python script under
    project-files/scripts/. After porting, we node --check every .mjs
    under bin/hooks/.
    """

    for script in sorted(HOOKS_NODE_DIR.glob("*.mjs")):
        try:
            proc = subprocess.run(
                ["node", "--check", str(script)],
                capture_output=True, text=True, timeout=10,
            )
            if proc.returncode == 0:
                result.ok(f"hook:{script.name}:syntax")
            else:
                result.fail(f"hook:{script.name}:syntax", proc.stderr.strip())
        except Exception as e:
            result.fail(f"hook:{script.name}:syntax", str(e))

    # Check hooks.json: every dispatched hook name must have a matching
    # bin/hooks/<name>.mjs module. The dispatcher matches `hook-runner.mjs
    # <name>` in the command string.
    settings_file = HOOKS_DIR / "hooks.json"
    if settings_file.exists():
        settings = json.loads(settings_file.read_text(encoding='utf-8'))
        hooks = settings.get("hooks", {})
        for event_type, entries in hooks.items():
            if not isinstance(entries, list):
                continue
            for entry in entries:
                for hook in entry.get("hooks", []):
                    cmd = hook.get("command", "")
                    # Extract dispatched hook name from `hook-runner.mjs <name>`
                    match = re.search(r'hook-runner\.mjs"?\s+(\S+)', cmd)
                    if match:
                        hook_name = match.group(1)
                        module_path = HOOKS_NODE_DIR / f"{hook_name}.mjs"
                        if module_path.exists():
                            result.ok(f"hook:settings:{hook_name}:exists")
                        else:
                            result.fail(
                                f"hook:settings:{hook_name}:exists",
                                f"hooks.json references hook {hook_name} but bin/hooks/{hook_name}.mjs is missing",
                            )


# ─── Check 6: Template validity ───

def check_templates(result):
    """Validate template files have valid frontmatter."""

    for tmpl in sorted(TEMPLATES_DIR.glob("*.md")):
        fm, err = parse_frontmatter(tmpl)
        if err:
            result.warn(f"template:{tmpl.name}:frontmatter", err)
        else:
            result.ok(f"template:{tmpl.name}:frontmatter")


# ─── Check 7: Per-skill assertions ───

def check_skill_assertions(result, skill_filter=None):
    """Run per-skill assertions from tests/assertions/*.json."""

    if not ASSERTIONS_DIR.exists():
        return

    for assertion_file in sorted(ASSERTIONS_DIR.glob("*.json")):
        skill_name = assertion_file.stem
        if skill_filter and skill_name != skill_filter:
            continue

        try:
            cases = json.loads(assertion_file.read_text(encoding='utf-8'))
        except json.JSONDecodeError as e:
            result.fail(f"assertions:{skill_name}:parse", str(e))
            continue

        # Find the skill content
        skill_dir = SKILLS_DIR / skill_name
        if not skill_dir.exists():
            result.fail(f"assertions:{skill_name}:exists", f"skill directory not found")
            continue

        # Collect skill text — SKILL.md only by default, references on demand
        skill_main = read_file(skill_dir / "SKILL.md")
        all_text = skill_main + "\n"
        # Also collect reference files for 'contains' checks (features may be in refs)
        refs_text = ""
        # Sorted: the order files come back in differs between filesystems,
        # and a pattern that spans two files must not pass on one machine
        # and fail on another (it did, in CI).
        for md_file in sorted(skill_dir.rglob("*.md")):
            if md_file.name != "SKILL.md":
                refs_text += read_file(md_file) + "\n"

        for case in cases:
            name = case.get("name", "unnamed")
            check_type = case.get("type", "contains")
            target = case.get("target", "skill")  # skill | agent:name | rule:name

            # Resolve target text
            # For not_contains, only check SKILL.md (refs may document negations)
            # For contains, check SKILL.md + references (features may be in refs)
            if target == "skill":
                text = (skill_main if check_type == "not_contains" else skill_main + refs_text)
            elif target.startswith("agent:"):
                agent_name = target.split(":", 1)[1]
                agent_file = AGENTS_DIR / f"{agent_name}.md"
                text = read_file(agent_file) if agent_file.exists() else ""
            elif target.startswith("rule:"):
                rule_name = target.split(":", 1)[1]
                rule_file = RULES_DIR / f"{rule_name}.md"
                text = read_file(rule_file) if rule_file.exists() else ""
            elif target.startswith("script:"):
                # Phase H4: scripts ported from Python to Node. Legacy
                # `script:foo.py` targets are auto-redirected to
                # `bin/hooks/foo.mjs`. Plain Node names without an extension
                # also resolve to `bin/hooks/<name>.mjs`. Falls back to the
                # legacy SCRIPTS_DIR for any non-hook scripts that may live
                # there in the future.
                script_name = target.split(":", 1)[1]
                if script_name.endswith(".py"):
                    node_name = script_name[:-3] + ".mjs"
                elif script_name.endswith(".mjs"):
                    node_name = script_name
                else:
                    node_name = script_name + ".mjs"
                node_file = HOOKS_NODE_DIR / node_name
                if node_file.exists():
                    text = read_file(node_file)
                else:
                    legacy = SCRIPTS_DIR / script_name
                    text = read_file(legacy) if legacy.exists() else ""
            elif target.startswith("hooks:"):
                hooks_name = target.split(":", 1)[1]
                hooks_file = HOOKS_DIR / hooks_name
                text = read_file(hooks_file) if hooks_file.exists() else ""
            elif target.startswith("plugin:"):
                text = read_plugin_relpath(target.split(":", 1)[1])
            elif target.startswith("ref:"):
                ref_name = target.split(":", 1)[1]
                # Search for reference file in skill's references/ subdirectory
                ref_file = skill_dir / "references" / ref_name
                text = read_file(ref_file) if ref_file.exists() else ""
            else:
                text = all_text

            check_id = f"assert:{skill_name}:{name}"

            if check_type == "contains":
                pattern = case.get("pattern", "")
                flags = re.IGNORECASE | (re.DOTALL if case.get("dotall") else 0)
                if re.search(pattern, text, flags):
                    result.ok(check_id)
                else:
                    result.fail(check_id, f"pattern not found: {pattern}")

            elif check_type == "not_contains":
                pattern = case.get("pattern", "")
                flags = re.IGNORECASE | (re.DOTALL if case.get("dotall") else 0)
                match = re.search(pattern, text, flags)
                if match:
                    # Find line number
                    line_num = text[:match.start()].count('\n') + 1
                    result.fail(check_id, f"banned pattern found at ~L{line_num}: {pattern}")
                else:
                    result.ok(check_id)

            elif check_type == "frontmatter_field":
                fm, _ = parse_frontmatter(skill_dir / "SKILL.md")
                field = case.get("field", "")
                expected = case.get("value", None)
                if fm and field in fm:
                    if expected is None or fm[field] == expected:
                        result.ok(check_id)
                    else:
                        result.fail(check_id, f"field '{field}' = '{fm[field]}', expected '{expected}'")
                else:
                    result.fail(check_id, f"field '{field}' not in frontmatter")

            elif check_type == "file_exists":
                path = case.get("path", "")
                full = PROJECT_ROOT / path
                if full.exists():
                    result.ok(check_id)
                else:
                    result.fail(check_id, f"file not found: {path}")

            else:
                result.warn(check_id, f"unknown check type: {check_type}")


# ─── Check 7.5: Pre-exec bash permissions ───

# Pre-exec slash-command syntax: a line whose first non-space char is `!` followed by a
# backtick-delimited command. Claude Code runs these through the Bash tool at load time,
# so the skill's allowed-tools must permit the command — otherwise the user sees
# "Shell command permission check failed for pattern ...". Silent drift here broke
# /ship-discuss in the wild when shipyard-context was introduced without updating
# allowed-tools — see commit log for ship-discuss/ship-spec/ship-backlog/ship-bug/
# ship-sprint/ship-help. Enforce the invariant at eval time.

PREEXEC_RE = re.compile(r'^\s*!`([^`]+)`', re.MULTILINE)


def _allowed_bash_scopes(fm):
    """Return (has_unscoped_bash, set_of_scoped_commands) from an allowed-tools list."""
    tools = fm.get("allowed-tools") or []
    if isinstance(tools, str):
        tools = [tools]
    has_plain = False
    scopes = set()
    for t in tools:
        t = t.strip()
        if t == "Bash":
            has_plain = True
        elif t.startswith("Bash(") and t.endswith(")"):
            inner = t[5:-1]
            # "cmd:*" or "cmd arg..." — take the first whitespace/colon-delimited token
            cmd = re.split(r'[\s:]', inner, maxsplit=1)[0]
            if cmd:
                scopes.add(cmd)
    return has_plain, scopes


def check_bash_preexec_portability(result):
    """Flag pre-exec lines that will break on Windows.

    Two failure classes:

    1. Quoted argument containing a space: passing `"No codebase context"` as
       argv crosses the `.cmd` wrapper on Windows and cmd.exe's `%*` mangles
       the quoting. CLAUDE.md has an explicit rule against this. Route the
       default through the CLI (`shipyard-context view <name>`) instead.

    2. Non-shipyard, non-`echo` root command: `head`, `cat`, `tail`, `sed`,
       `awk`, `grep`, `python3`, `[`, test — these either don't exist on
       cmd.exe / PowerShell or have different semantics. Pre-exec must
       route through the Node CLIs (`shipyard-context`, `shipyard-data`)
       which are cross-platform.

    Allowed root commands: shipyard-context, shipyard-data, shipyard-logcap.
    """

    ALLOWED_ROOTS = {"shipyard-context", "shipyard-data", "shipyard-logcap"}

    for skill_dir in sorted(SKILLS_DIR.iterdir()):
        if not skill_dir.is_dir() or not skill_dir.name.startswith("ship-"):
            continue
        skill_file = skill_dir / "SKILL.md"
        if not skill_file.exists():
            continue
        content = read_file(skill_file)
        body = re.sub(r'^---\s*\n.*?\n---\s*\n', '', content, count=1, flags=re.DOTALL)

        for m in PREEXEC_RE.finditer(body):
            cmd_line = m.group(1).strip()
            line_num = body[:m.start()].count('\n') + 1 + (content[:m.start()].count('\n') - body[:m.start()].count('\n'))
            check_id = f"bash_preexec_portability:{skill_dir.name}:L{line_num}"

            # (1) Quoted-arg-with-space check. Match "..." or '...' containing a space.
            if re.search(r'"[^"]*\s[^"]*"', cmd_line) or re.search(r"'[^']*\s[^']*'", cmd_line):
                result.fail(
                    check_id + ":quoted_space_arg",
                    f"pre-exec has a quoted argument containing a space — breaks on Windows\n"
                    f"  line: {cmd_line}\n"
                    f"  fix: bake the default into a shipyard-context named subcommand "
                    f"(view/list/count-of) — see VIEW_REGISTRY in bin/shipyard-context.mjs"
                )
                continue

            # (2) Allowed root command check
            root = cmd_line.split(None, 1)[0] if cmd_line else ""
            # Strip leading env assignments (shouldn't appear but defensive)
            if "=" in root and not root.startswith("$"):
                for tok in cmd_line.split():
                    if "=" not in tok:
                        root = tok
                        break
            if root not in ALLOWED_ROOTS:
                result.fail(
                    check_id + ":non_portable_root",
                    f"pre-exec uses non-portable root command `{root}` — may not exist on Windows\n"
                    f"  line: {cmd_line}\n"
                    f"  fix: add a subcommand to shipyard-context that does this work in Node, "
                    f"then call `shipyard-context <subcommand>` from the skill"
                )
                continue

            # (3) Shell operators (pipes, redirects, &&, ||, ;) — these require
            # a real shell, which on Windows means either Git Bash (not always
            # present) or cmd.exe (different syntax). Reject.
            if re.search(r'[|<>;]|&&|\|\|', cmd_line):
                result.fail(
                    check_id + ":shell_operators",
                    f"pre-exec contains shell operators (|, >, <, ;, &&, ||) — not portable\n"
                    f"  line: {cmd_line}\n"
                    f"  fix: move the logic into shipyard-context as a named subcommand"
                )
                continue

            result.ok(check_id)


def check_bash_fenced_portability(result):
    """Flag POSIX-only shell builtins inside ``` bash ``` code fences.

    Scope: every .md file under skills/ (including references/), plus every
    agent body under agents/. The `check_bash_preexec_portability` sibling
    only scans pre-exec `!`cmd`` lines; this check covers the fenced
    examples that skills and agent bodies show Claude as "run this".

    Banned tokens — each has a cross-platform replacement:

    - ``mktemp``              → ``shipyard-logcap run <name> -- <cmd>``
                                (captures to $TMPDIR cross-platform, `.cmd` shim on Windows)
    - ``readlink -f``         → Node inline or realpath via Node script
    - ``realpath`` (GNU)      → Node's `path.resolve` / `fs.realpathSync`
    - ``sed -i ''``           → Edit tool, or a Node `shipyard-*` subcommand
    - ``stat -c``             → Node `fs.statSync`
    - ``/dev/stdin``          → piped input via a `shipyard-*` CLI

    Why each one breaks: `mktemp`, `readlink -f`, GNU `realpath`, `stat -c`,
    and `/dev/stdin` don't exist on plain Windows cmd.exe / PowerShell — they
    only work inside Git Bash, which is NOT a guaranteed environment.
    `sed -i ''` with an empty backup extension is the BSD variant; GNU sed
    on Linux needs `sed -i` without the empty arg, so even on POSIX the
    two diverge silently. All of these are in CLAUDE.md's "Don't use
    POSIX-only shell builtins" rule under Cross-Platform.

    Excluded from scanning: the portability reference docs themselves
    (which must name the banned tokens to explain why they're banned).
    """

    # Each entry: (token-regex, fix-hint)
    BANNED = [
        (r'\bmktemp\b', 'use `shipyard-logcap run <name> -- <cmd>` (cross-platform capture with .cmd shim)'),
        (r'\breadlink\s+-f\b', 'use a shipyard-* Node subcommand or `node -e "console.log(require(\'fs\').realpathSync(...))"`'),
        # Match bare `realpath` (the GNU binary) but not compound tokens
        # like `shipyard-realpath` or `fs.realpathSync`. The negative
        # lookbehind rejects any hyphen or dot immediately before — those
        # indicate an identifier inside a larger name, not a shell call.
        (r'(?<![-.])\brealpath\b', 'GNU realpath is not on macOS/Windows by default — use Node `fs.realpathSync` or a shipyard-* subcommand'),
        (r"\bsed\s+-i\s+''", 'BSD sed-in-place differs from GNU — use the Edit tool or a shipyard-* subcommand'),
        (r'\bstat\s+-c\b', 'GNU-only flag — use Node `fs.statSync` or a shipyard-* subcommand'),
        (r'/dev/stdin\b', 'not available on Windows — pipe through a shipyard-* CLI instead'),
    ]

    # Match ``` bash ... ``` fences. The test-delegation.md prompt template
    # also has nested fences inside a prompt string; we flatten by scanning
    # every bash fence independently.
    BASH_FENCE = re.compile(r'```(?:bash|sh|shell)\s*\n(.*?)\n```', re.DOTALL)

    # Files whose sole purpose is to document the banned tokens — they must
    # be allowed to name them. Keep this list minimal and specific.
    EXCLUDED = {
        # (none yet — add here if a reference doc needs to explain a token)
    }

    targets = []
    for skill_dir in sorted(SKILLS_DIR.iterdir()):
        if not skill_dir.is_dir() or not skill_dir.name.startswith("ship-"):
            continue
        for md_file in skill_dir.rglob("*.md"):
            if md_file.name in EXCLUDED:
                continue
            targets.append(("skill", md_file))
    for agent_file in sorted(AGENTS_DIR.glob("shipyard-*.md")):
        targets.append(("agent", agent_file))

    for kind, md_file in targets:
        content = read_file(md_file)
        # Strip YAML frontmatter so tokens mentioned in descriptions don't
        # match. Frontmatter never contains bash fences anyway.
        body = re.sub(r'^---\s*\n.*?\n---\s*\n', '', content, count=1, flags=re.DOTALL)

        rel = md_file.relative_to(PROJECT_ROOT) if md_file.is_relative_to(PROJECT_ROOT) else md_file
        fenced_hits = 0
        fenced_fail = False

        for fence_match in BASH_FENCE.finditer(body):
            fence_content = fence_match.group(1)
            fence_start_line = body[:fence_match.start()].count('\n') + 1

            for pattern, hint in BANNED:
                for tok_match in re.finditer(pattern, fence_content):
                    fenced_hits += 1
                    fenced_fail = True
                    # Line number of the match *within the fence*, added to
                    # the fence's starting line for a file-level pointer.
                    tok_line_in_fence = fence_content[:tok_match.start()].count('\n')
                    file_line = fence_start_line + 1 + tok_line_in_fence
                    check_id = f"bash_fenced_portability:{rel}:L{file_line}:{tok_match.group(0)!r}"
                    result.fail(
                        check_id,
                        f"POSIX-only token in {kind} bash fence: {tok_match.group(0)!r}\n"
                        f"  file: {rel}:L{file_line}\n"
                        f"  fix: {hint}",
                    )

        if not fenced_fail:
            result.ok(f"bash_fenced_portability:{rel}")


def check_session_mutex_pattern(result):
    """Structural guard: every skill that writes `.active-session.json` with
    a non-null skill field MUST also read it first to do a mutex check.

    This catches the "someone added a new planning skill and forgot the
    entry check" failure mode. The per-skill assertions in
    tests/assertions/ship-{sprint,discuss}.json catch regressions in
    existing skills; this check catches new-skill omissions.

    Algorithm: scan every SKILL.md body for the substring
    `"skill": "ship-` inside a JSON-shaped block (the marker write). If
    found AND it's NOT the soft-delete sentinel `"skill": null`, the body
    must also contain a Read instruction targeting `.active-session.json`
    BEFORE that write.

    Skills that only check (ship-execute, ship-quick, ship-debug) and
    skills that don't touch the marker at all are unaffected.
    """
    import re

    SKILL_WRITE_RE = re.compile(r'"skill":\s*"ship-[a-z-]+"')
    SESSION_READ_RE = re.compile(
        r'Read\b[^\n]*<SHIPYARD_DATA>/\.active-session\.json',
        re.IGNORECASE,
    )

    for skill_dir in sorted(SKILLS_DIR.iterdir()):
        if not skill_dir.is_dir() or not skill_dir.name.startswith("ship-"):
            continue
        skill_md = skill_dir / "SKILL.md"
        if not skill_md.exists():
            continue
        body = read_file(skill_md)
        rel = skill_md.relative_to(PROJECT_ROOT) if skill_md.is_relative_to(PROJECT_ROOT) else skill_md

        write_match = SKILL_WRITE_RE.search(body)
        if not write_match:
            # Skill never claims a planning session marker — nothing to check.
            result.ok(f"session_mutex:{skill_dir.name}:not-applicable")
            continue

        # Find the FIRST Read of .active-session.json. The mutex check
        # must come before the write — same skill body, earlier line.
        read_match = SESSION_READ_RE.search(body)
        if not read_match:
            result.fail(
                f"session_mutex:{skill_dir.name}:missing_read",
                f"{rel} writes a session marker (`{write_match.group(0)}`) "
                f"but never reads `.active-session.json` to check whether "
                f"another planning session is already active. Add a "
                f"Session Mutex Check section near the top of the skill body.",
            )
            continue

        if read_match.start() >= write_match.start():
            result.fail(
                f"session_mutex:{skill_dir.name}:read_after_write",
                f"{rel} reads `.active-session.json` (L{body[:read_match.start()].count(chr(10)) + 1}) "
                f"AFTER it writes the marker (L{body[:write_match.start()].count(chr(10)) + 1}). "
                f"The mutex check must come BEFORE the write — otherwise two "
                f"simultaneous invocations both write before either reads.",
            )
            continue

        result.ok(f"session_mutex:{skill_dir.name}:read_before_write")


def read_plugin_relpath(relpath):
    """Resolve a `plugin:<relpath>` assertion target against the plugin root.

    Returns the file text, or "" when the file is missing or the path escapes
    the plugin root (absolute paths and `..` traversal are rejected, so an
    assertion can never read outside the plugin).
    """
    root = PROJECT_ROOT.resolve()
    try:
        candidate = (root / relpath).resolve()
    except (OSError, ValueError):
        return ""
    if Path(relpath).is_absolute() or not candidate.is_relative_to(root):
        return ""
    return read_file(candidate) if candidate.is_file() else ""


# Single-home strictness for render-before-ask (F016 AC-5). While False the
# check tolerates the long per-skill copies that T061-T064 are deleting.
# T064 (the last deletion task) flips this to True: change this one constant.
ENFORCE_SINGLE_HOME = True

CONTEXT_CLI_RELPATH = "bin/shipyard-context.mjs"
MIN_DISTINCTIVE_LEN = 60
# Markers every canonical rule set must carry (render rule, provenance negation,
# compact-card packing clause, recovery, paths). Full clause text is derived
# from the CLI source, not copied here; the CLI's own tests pin exact clauses.
CANONICAL_KEY_PHRASES = (
    "Render before asking", "does not count as rendered", "compact card",
    "Recovery:", "Paths:",
)


_JS_SIMPLE_ESC = {"n": "\n", "t": "\t", "r": "\r", "b": "\b", "f": "\f", "v": "\v", "0": "\0"}


def _js_string_at(text, i):
    """Parse one JS string literal (single/double quoted, or a template literal
    without interpolation) starting at text[i]. Returns (value, next_index)."""
    q = text[i]
    i += 1
    out = []
    while i < len(text):
        c = text[i]
        if c == q:
            return "".join(out), i + 1
        if c == "\\":
            i += 1
            if i >= len(text):
                break
            e = text[i]
            if e in _JS_SIMPLE_ESC:
                out.append(_JS_SIMPLE_ESC[e])
            elif e == "x":
                out.append(chr(int(text[i + 1:i + 3], 16)))
                i += 2
            elif e == "u":
                if text[i + 1:i + 2] == "{":
                    end = text.index("}", i)
                    out.append(chr(int(text[i + 2:end], 16)))
                    i = end
                else:
                    out.append(chr(int(text[i + 1:i + 5], 16)))
                    i += 4
            elif e == "\n":
                pass  # line continuation
            else:
                out.append(e)
            i += 1
            continue
        if q == "`" and c == "$" and text[i + 1:i + 2] == "{":
            raise ValueError("template literal interpolation is not supported")
        if q != "`" and c == "\n":
            raise ValueError("unterminated string literal")
        out.append(c)
        i += 1
    raise ValueError("unterminated string literal")


def canonical_startup_parse(cli_text):
    """Parse CANONICAL_STARTUP_RULES from the CLI source. Returns (clauses, errors).

    Every array entry is parsed as a JS string expression (single/double quotes,
    template literals without interpolation, `+` concatenation, // comments), so
    each entry is accounted for. An entry that cannot be parsed is reported in
    `errors` as (index, snippet) -- never silently dropped.
    """
    m = re.search(r"const CANONICAL_STARTUP_RULES = \[(.*?)\n\];", cli_text, re.DOTALL)
    if not m:
        return [], []
    body = m.group(1)
    clauses, errors = [], []
    i, n = 0, len(body)

    def skip_ws(i):
        while i < n:
            if body[i].isspace():
                i += 1
            elif body.startswith("//", i):
                while i < n and body[i] != "\n":
                    i += 1
            else:
                break
        return i

    while True:
        i = skip_ws(i)
        if i >= n:
            break
        start, idx = i, len(clauses) + len(errors)
        try:
            parts = []
            while True:
                if i >= n or body[i] not in "\"'`":
                    raise ValueError("entry is not a string literal")
                val, i = _js_string_at(body, i)
                parts.append(val)
                i = skip_ws(i)
                if i < n and body[i] == "+":
                    i = skip_ws(i + 1)
                    continue
                break
            if i < n and body[i] != ",":
                raise ValueError("unexpected token after string expression")
            clauses.append("".join(parts))
            i += 1  # past the comma (or end)
        except (ValueError, IndexError) as exc:
            errors.append((idx, f"{exc}: {body[start:start + 70]!r}"))
            break  # cannot resynchronise reliably after a bad entry
    return clauses, errors


def canonical_startup_clauses(cli_text):
    """Clause list derived from CANONICAL_STARTUP_RULES (see canonical_startup_parse)."""
    return canonical_startup_parse(cli_text)[0]


# The onboarding gate's single home is SHIPYARD_ONBOARDING_INSTRUCTION, printed
# by renderOnboardingLines in bin/init-data.mjs when onboarding is required.
ONBOARDING_CLI_RELPATH = "bin/init-data.mjs"
ONBOARDING_REQUIRED_LITERAL = "SHIPYARD_ONBOARDING_REQUIRED"
ONBOARDING_INSTRUCTION_RE = re.compile(r"""[`"']SHIPYARD_ONBOARDING_INSTRUCTION:""")


def onboarding_instruction_parse(cli_text):
    """Return the SHIPYARD_ONBOARDING_INSTRUCTION string (a JS string expression,
    `+` concatenation allowed) from init-data.mjs, or None when absent/unparseable."""
    m = ONBOARDING_INSTRUCTION_RE.search(cli_text)
    if not m:
        return None
    i, parts = m.start(), []
    try:
        while True:
            val, i = _js_string_at(cli_text, i)
            parts.append(val)
            while i < len(cli_text) and cli_text[i].isspace():
                i += 1
            if cli_text[i:i + 1] != "+":
                break
            i += 1
            while i < len(cli_text) and cli_text[i].isspace():
                i += 1
    except (ValueError, IndexError):
        return None
    return "".join(parts)


def find_onboarding_gate_copies(text):
    """Return (line_no, reason) for paragraphs restating the onboarding gate.

    Rule: a paragraph (normalized markdown) that names the gate condition --
    the literal SHIPYARD_ONBOARDING_REQUIRED or the words "onboarding is
    required" -- AND carries gate instruction text -- "run the exact" or the
    word "stop" (any case) -- is a copy of the gate whose single home is
    SHIPYARD_ONBOARDING_INSTRUCTION. A short pointer that only names
    SHIPYARD_ONBOARDING_INSTRUCTION is not flagged.
    """
    hits, para, start = [], [], 1
    for k, line in enumerate(normalize_markdown(text).splitlines() + [""], 1):
        if line.strip():
            if not para:
                start = k
            para.append(line)
            continue
        if para:
            ptxt = " ".join(" ".join(para).split())
            low = ptxt.lower()
            if (ONBOARDING_REQUIRED_LITERAL in ptxt or "onboarding is required" in low) and (
                    "run the exact" in low or re.search(r"\bstop\b", low)):
                hits.append((start, "paragraph restates the onboarding gate "
                                    "(gate condition + run/stop instruction)"))
            para = []
    return hits


# Phrase-level signatures of the long per-skill copies (provenance, compact-card
# and Paths blocks). Each MUST occur in the CLI text (pinned by
# tests/test_eval_render_before_ask.py, so a CLI rewording fails loudly instead
# of silently disarming the gate). Matching is
# case-insensitive on normalized text. Rule: in a paragraph, the short reminder
# ("Render before asking ...") may carry at most ONE signature phrase; a
# paragraph carrying >= SIGNATURE_MIN of them is a copy of the long enumerations.
SIGNATURE_PHRASES = (
    "does not count as rendered", "compact card",
    "absolute SHIPYARD_DATA prefix", "shell variables", "shell redirects",
    "never hardcode paths", "never cd into the data directory",
)
SIGNATURE_MIN = 2


def normalize_markdown(text):
    """Flatten markdown so wraps/emphasis/backticks/list markers/curly quotes/
    dashes cannot hide a copy. Keeps paragraph structure (blank lines)."""
    text = (text.replace("\u2018", "'").replace("\u2019", "'")
                .replace("\u201c", '"').replace("\u201d", '"')
                .replace("\u2013", "-").replace("\u2014", "-"))
    lines = []
    for line in text.splitlines():
        line = re.sub(r"^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+", "", line)
        line = re.sub(r"[*`]|~~", "", line)
        lines.append(line)
    return "\n".join(lines)


def _flat(text):
    return " ".join(normalize_markdown(text).split())


def find_single_home_copies(text, distinctive, signatures):
    """Return a list of (line_no, reason) where `text` carries canonical copy."""
    norm = normalize_markdown(text)
    hits = []
    flat = " ".join(norm.split())
    for d in distinctive:
        if d in flat:
            # locate a line for the report: first line sharing the sentence's opening words
            head = " ".join(d.split()[:4])
            ln = next((k + 1 for k, l in enumerate(norm.splitlines()) if head in " ".join(l.split())), 1)
            hits.append((ln, f"verbatim canonical sentence: {d[:60]}..."))
    # paragraph-level signature scan (line numbers refer to the original file)
    para, start = [], 1
    lines = norm.splitlines() + [""]
    for k, line in enumerate(lines, 1):
        if line.strip():
            if not para:
                start = k
            para.append(line)
            continue
        if para:
            ptxt = " ".join(" ".join(para).split()).lower()
            found = [s for s in signatures if s.lower() in ptxt]
            if len(found) >= SIGNATURE_MIN:
                hits.append((start, f"paragraph carries {len(found)} canonical signature phrases: {', '.join(found)}"))
            para = []
    return hits


def check_render_before_ask(result, skills_dir=None, plugin_root=None, enforce_single_home=None):
    """Structural guard (F016): the render-before-ask doctrine has ONE home --
    CANONICAL_STARTUP_RULES in bin/shipyard-context.mjs, printed at startup --
    and every skill (command or capability) that uses AskUserQuestion keeps only
    the short reminder containing "Render before asking".

    Checks:
      1. canonical: every clause of CANONICAL_STARTUP_RULES (derived from the CLI
         source) is present in the CLI file, and the list is non-empty.
      2. reminder: each skill with AskUserQuestion contains "Render before asking".
      3. single home (only when enforce_single_home / ENFORCE_SINGLE_HOME is on):
         no distinctive canonical sentence appears in any skill body. The
         onboarding gate (SHIPYARD_ONBOARDING_INSTRUCTION in bin/init-data.mjs)
         is a second single-home source: its distinctive sentences are scanned
         too, and find_onboarding_gate_copies flags restated gate paragraphs.
    """
    skills_dir = Path(skills_dir) if skills_dir else SKILLS_DIR
    root = Path(plugin_root) if plugin_root else PROJECT_ROOT
    if enforce_single_home is None:
        enforce_single_home = ENFORCE_SINGLE_HOME

    cli_file = root / CONTEXT_CLI_RELPATH
    cli_text = read_file(cli_file)
    clauses, parse_errors = canonical_startup_parse(cli_text)
    for idx, snippet in parse_errors:
        result.fail(f"render_before_ask:canonical:entry_{idx}_unparsed",
                    f"CANONICAL_STARTUP_RULES entry #{idx} in {CONTEXT_CLI_RELPATH} could not be "
                    f"parsed ({snippet}); every entry must be accounted for")
    if not clauses:
        result.fail("render_before_ask:canonical:parse",
                    f"could not derive CANONICAL_STARTUP_RULES from {CONTEXT_CLI_RELPATH}")
    elif not parse_errors:
        joined = " ".join(clauses)
        missing = [k for k in CANONICAL_KEY_PHRASES if k not in joined]
        if missing:
            result.fail("render_before_ask:canonical:clauses",
                        f"CANONICAL_STARTUP_RULES in {CONTEXT_CLI_RELPATH} lacks required "
                        f"clause marker(s): {', '.join(missing)}")
        else:
            result.ok(f"render_before_ask:canonical:{len(clauses)}_clauses_present")

    flat_clauses = _flat(" ".join(clauses))
    distinctive_sources = list(clauses)

    # Onboarding gate: SHIPYARD_ONBOARDING_INSTRUCTION in init-data.mjs is a
    # second single-home source (its distinctive sentences join the scan, and
    # find_onboarding_gate_copies flags paragraph-level restatements).
    onboarding_file = root / ONBOARDING_CLI_RELPATH
    if onboarding_file.is_file():
        instruction = onboarding_instruction_parse(read_file(onboarding_file))
        if instruction is None:
            result.fail("render_before_ask:onboarding:parse",
                        f"could not derive SHIPYARD_ONBOARDING_INSTRUCTION from {ONBOARDING_CLI_RELPATH}")
        else:
            result.ok("render_before_ask:onboarding:instruction_parsed")
            distinctive_sources.append(instruction)

    distinctive = []
    for clause in distinctive_sources:
        for sent in re.split(r"(?<=[.;:!?])\s+", _flat(clause)):
            if len(sent) >= MIN_DISTINCTIVE_LEN:
                distinctive.append(sent)
    signatures = [s for s in SIGNATURE_PHRASES if s.lower() in flat_clauses.lower()]
    for skill_dir in sorted(skills_dir.iterdir()):
        if not skill_dir.is_dir():
            continue
        skill_md = skill_dir / "SKILL.md"
        if not skill_md.exists():
            continue
        name = skill_dir.name
        raw = read_file(skill_md)
        rel = skill_md.relative_to(PROJECT_ROOT) if skill_md.is_relative_to(PROJECT_ROOT) else skill_md

        # Strip frontmatter so the reminder can't be satisfied by a frontmatter field.
        body = re.sub(r"^---\s*\n.*?\n---\s*\n", "", raw, count=1, flags=re.DOTALL)

        if "AskUserQuestion" not in body:
            result.ok(f"render_before_ask:{name}:not-applicable")
            continue

        if not re.search(r"Render before asking", body, re.IGNORECASE):
            result.fail(
                f"render_before_ask:{name}:missing_reminder",
                f"{rel} uses AskUserQuestion but lacks the short reminder "
                f"(\"Render before asking\"); the full rule is printed by "
                f"{CONTEXT_CLI_RELPATH} at startup.",
            )
            continue

        result.ok(f"render_before_ask:{name}:has_reminder")

    if enforce_single_home:
        # Single home: scan EVERY markdown file under skills/ (SKILL.md and
        # references/**) and agents/, whether or not the skill uses AskUserQuestion.
        agents_dir = root / "agents"
        files = sorted(skills_dir.rglob("*.md"))
        if agents_dir.is_dir():
            files += sorted(agents_dir.rglob("*.md"))
        for f in files:
            try:
                rel = f.relative_to(root)
            except ValueError:
                rel = f
            text = read_file(f)
            hits = find_single_home_copies(text, distinctive, signatures) + find_onboarding_gate_copies(text)
            if hits:
                ln, why = hits[0]
                result.fail(
                    f"render_before_ask:{rel.as_posix()}:duplicated_canonical",
                    f"{rel}:{ln} repeats canonical text (single-home rule; "
                    f"{len(hits)} hit(s)): {why}",
                )
            else:
                result.ok(f"render_before_ask:{rel.as_posix()}:single_home")


def check_quiet_by_default(result):
    """Structural guard: the six long-running command skills must state the
    quiet-by-default interim-communication doctrine — (A) the rule phrase
    "Quiet by default" and (B) the negation "no running commentary". The full
    doctrine lives in ship-discuss/references/communication-design.md
    § "Interim Communication: Quiet by Default"; each long-running shell inlines
    a one-line pointer so the rule is top-of-mind alongside render-before-ask.

    Motivated by a user report that the long-running skills narrated their
    thought process ("commentary") between gates. The fix pairs with
    render-before-ask: quiet in the corridors, full render at the gates — a
    one-line transition marker / progress bar / dispatch banner is the only
    thing that reaches the chat between user-input gates.

    Scope: the long-running / interactive shells only (discuss, sprint, execute,
    review, debug, backlog) — matching the user's stated scope choice. Read-only
    lookups (ship-status, ship-help) and single-shot skills don't run long
    enough to accumulate commentary, and capability skills run in subagents
    whose output doesn't stream to the user the same way — both out of scope.
    """
    import re

    QUIET_SKILLS = [
        "ship-discuss",
        "ship-sprint",
        "ship-execute",
        "ship-review",
        "ship-debug",
        "ship-backlog",
    ]
    RULE_RE = re.compile(r"Quiet by default", re.IGNORECASE)
    NO_COMMENTARY_RE = re.compile(r"no running commentary", re.IGNORECASE)

    for name in QUIET_SKILLS:
        skill_md = SKILLS_DIR / name / "SKILL.md"
        if not skill_md.exists():
            result.fail(
                f"quiet_by_default:{name}:missing_skill",
                f"expected long-running skill {name}/SKILL.md not found",
            )
            continue
        raw = read_file(skill_md)
        rel = skill_md.relative_to(PROJECT_ROOT) if skill_md.is_relative_to(PROJECT_ROOT) else skill_md
        body = re.sub(r"^---\s*\n.*?\n---\s*\n", "", raw, count=1, flags=re.DOTALL)

        if not RULE_RE.search(body):
            result.fail(
                f"quiet_by_default:{name}:missing_rule",
                f"{rel} is a long-running skill but never states the quiet-by-default rule "
                f"(\"Quiet by default\"). See ship-discuss/references/communication-design.md "
                f"§ 'Interim Communication: Quiet by Default' for the canonical doctrine.",
            )
            continue

        if not NO_COMMENTARY_RE.search(body):
            result.fail(
                f"quiet_by_default:{name}:missing_no_commentary_clause",
                f"{rel} states the quiet-by-default rule but lacks the negation — must "
                f"state 'no running commentary' (no 'Now I'll…' / 'Let me…' narration of "
                f"no-input steps between gates).",
            )
            continue

        result.ok(f"quiet_by_default:{name}:has_rule_and_negation")


def check_capability_invocation(result):
    """Structural guard (2026-07-24 incident): a command-skill body must NOT
    instruct the model to invoke a capability skill via the Skill tool.

    The incident: ship-execute/SKILL.md said "invoke `shipyard:dispatching-task-loop`".
    The Sonnet zero-thinking shell took it literally and called
    Skill(shipyard:dispatching-task-loop). Every capability skill is
    `disable-model-invocation: true`, so the platform refused it
    ("... cannot be used with Skill tool due to disable-model-invocation") and
    the tick was wasted on an improvised recovery. Capability skills are
    playbooks the orchestrator READS and executes inline, never Skill-invoked.

    Two prose hazards produce the literal call:
      (1) the colon token `shipyard:<cap>` — reads as a Skill/tool identifier;
      (2) an "invoke [the] [**]`<cap>`" verb on a capability-skill name.
    The convention is "follow the `<cap>` playbook" plus the one-time
    top-of-skill definition of what "follow a playbook" means (Read its
    SKILL.md + execute inline). See ship-execute/SKILL.md's
    "Capability-skill playbooks" note for the canonical phrasing.

    Scope: every SKILL.md (command AND capability skills) plus every
    references/*.md under skills/ — the shell and subagents both read these, and
    the reference files were the largest untouched surface in the 2026-07-24
    sweep. Naturally excluded: `shipyard:shipyard-<agent>`
    registered-agent dispatch and `/shipyard:ship-*` slash paths — neither matches a
    capability-skill name. Descriptive passive prose ("X is invoked by …") is
    intentionally NOT flagged: the verb must be imperative and immediately govern
    the capability-skill name (verb [the|this|a fresh]? [**]`<cap>`).
    """
    import re

    caps = sorted(
        d.name
        for d in SKILLS_DIR.iterdir()
        if d.is_dir() and not d.name.startswith("ship-") and (d / "SKILL.md").exists()
    )
    if not caps:
        result.warn(
            "capability_invocation:no_capability_skills",
            "no capability skills found under SKILLS_DIR — check cannot run",
        )
        return

    cap_alt = "|".join(re.escape(c) for c in caps)
    COLON_RE = re.compile(r"`shipyard:(" + cap_alt + r")`")
    INVOKE_RE = re.compile(
        r"\b(?:invoke|invokes|call|calls|run|runs|use|uses)"
        r"(?:\s+(?:the|this|a\s+fresh))?\s+(?:\*\*)?`(?:shipyard:)?(" + cap_alt + r")`",
        re.IGNORECASE,
    )

    scan_files = sorted(
        set(SKILLS_DIR.rglob("SKILL.md")) | set(SKILLS_DIR.rglob("references/*.md"))
    )
    for md in scan_files:
        name = str(md.relative_to(SKILLS_DIR))
        raw = read_file(md)
        rel = md.relative_to(PROJECT_ROOT) if md.is_relative_to(PROJECT_ROOT) else md
        body = re.sub(r"^---\s*\n.*?\n---\s*\n", "", raw, count=1, flags=re.DOTALL)

        hits = []
        seen = set()
        for rx, why in (
            (COLON_RE, "`shipyard:<cap>` colon token reads as a Skill/tool identifier"),
            (INVOKE_RE, "'invoke' verb on a capability skill reads as a Skill-tool call"),
        ):
            for m in rx.finditer(body):
                line = body[: m.start()].count("\n") + 1
                key = (line, m.group(0))
                if key in seen:
                    continue
                seen.add(key)
                hits.append((line, m.group(0), why))

        if hits:
            hits.sort()
            detail = "; ".join(f'L{ln}: "{txt}" — {why}' for ln, txt, why in hits[:8])
            result.fail(
                f"capability_invocation:{name}:skill_tool_hazard",
                f"{rel} references a capability skill in a Skill-tool-invocable form. "
                f"Capability skills are `disable-model-invocation: true`; the Skill tool "
                f'refuses them. Use "follow the `<cap>` playbook" (Read its SKILL.md + '
                f"execute inline) — never a `shipyard:<cap>` colon token or an \"invoke "
                f'`<cap>`" verb. Hits: {detail}',
            )
            continue

        result.ok(f"capability_invocation:{name}:clean")


def check_no_python_in_plugin(result):
    """Phase H5 guard rail: fail if any .py file appears under bin/ or
    project-files/scripts/.

    The hook port (Phase H1-H4) eliminated Python from the plugin runtime
    entirely. The eval runner itself (eval-run.py) is the only Python that
    remains, and it lives in tests/, not in any user-facing plugin path.
    This check prevents a future contributor from re-introducing a Python
    hook script (and thereby re-introducing the hidden Python dependency
    on Windows).

    Excluded: tests/eval-run.py (this file), test_*.py files in tests/
    that exercise non-hook CLIs (those are dev-time scripts and Python is
    fine for CI).
    """
    bad_dirs = [
        PROJECT_ROOT / "bin",
        PROJECT_ROOT / "project-files" / "scripts",
    ]
    found = []
    for d in bad_dirs:
        if not d.exists():
            continue
        for py in d.rglob("*.py"):
            found.append(py.relative_to(PROJECT_ROOT))
    if found:
        for f in found:
            result.fail(
                f"no_python_in_plugin:{f}",
                f"Python file under plugin runtime path: {f}\n"
                f"  Phase H4 deleted all Python hooks. Re-introducing one "
                f"resurrects the hidden Python dependency on Windows.\n"
                f"  Port the script to bin/hooks/<name>.mjs instead.",
            )
    else:
        result.ok("no_python_in_plugin")


def check_no_shell_substitution_in_body(result):
    """Fail if any SKILL.md or reference body contains a `$(shipyard-...)` form.

    Started from a customer bug: ship-discuss told Claude to use compound bash
    `SD=$(shipyard-data) && cat $SD/...`. Claude Code's bash-AST matcher choked
    on the compound form ("Unhandled node type: string") and the user was
    prompted on every step. The structural fix is: skill bodies must never
    instruct Claude to invoke a Shipyard binary via shell command substitution
    — they should use Read/Grep/Glob with the literal SHIPYARD_DATA prefix
    surfaced by the `!`shipyard-context path`` pre-exec line.

    Banned forms (matched as plain substrings, not regex):
    - `$(shipyard-data` — command substitution invoking the data resolver
    - `$(shipyard-context` — command substitution invoking the context CLI
    - `SD=$(shipyard-data` — the documented "data path" anti-pattern that
      every restricted skill used to ship at the top of its body

    Allowed: bare invocations like `shipyard-data archive-sprint sprint-001`
    inside a bash fence (those don't use `$()`), and the literal placeholder
    `<SHIPYARD_DATA>` (used as documentation that Claude should substitute
    the actual path from the pre-exec context block).

    Scope: every .md file under skills/ (SKILL.md + references/). Excluded:
    none — the canonical placeholder is `<SHIPYARD_DATA>`, and any SKILL.md
    that needs to mention the banned form for documentation should use plain
    English ("shell command substitution") instead of the literal token.
    """

    BANNED_SUBSTRINGS = [
        ('$(shipyard-data', 'use Read/Grep/Glob with the literal <SHIPYARD_DATA> prefix from the !`shipyard-context path` pre-exec line'),
        ('$(shipyard-context', 'use the !`shipyard-context ...` pre-exec line in the context block instead'),
        ('SD=$(shipyard-data', 'replaced by the canonical "Data path" paragraph — use the literal <SHIPYARD_DATA> placeholder'),
    ]

    for skill_dir in sorted(SKILLS_DIR.iterdir()):
        if not skill_dir.is_dir() or not skill_dir.name.startswith("ship-"):
            continue
        for md_file in skill_dir.rglob("*.md"):
            content = read_file(md_file)
            rel = md_file.relative_to(PROJECT_ROOT) if md_file.is_relative_to(PROJECT_ROOT) else md_file
            any_hit = False
            for needle, hint in BANNED_SUBSTRINGS:
                idx = content.find(needle)
                if idx >= 0:
                    line_num = content[:idx].count('\n') + 1
                    any_hit = True
                    result.fail(
                        f"no_shell_substitution:{rel}:L{line_num}",
                        f"banned shell-substitution form {needle!r} in skill body\n"
                        f"  file: {rel}:L{line_num}\n"
                        f"  fix: {hint}",
                    )
            if not any_hit:
                result.ok(f"no_shell_substitution:{rel}")


def check_skill_bash_allowlist_consistency(result):
    """Cross-validate skill bodies against their own `allowed-tools` Bash entries.

    Three layered checks:

    1. Pre-exec `!`<bin> ...`` invocations must be covered by an `allowed-tools`
       entry of one of the supported shapes: bare `Bash`, `Bash(<bin>)`, or
       `Bash(<bin>:*)`. Per-subcommand literal forms `Bash(<bin>:<subcmd>)`
       are NOT a supported matcher form in this plugin (every existing entry
       across all skills is plain `Bash`, `Bash(<bin>)`, or `Bash(<bin>:*)`).
       Adding one would silently never match — re-opening the customer-bug
       failure mode. The check warns if it sees that shape.

    2. Bash code fences in the body must not invoke any binary the skill
       hasn't allowlisted (when the skill is restricted — has any `Bash(...)`
       entry that isn't bare `Bash`).

    3. The check duplicates `check_bash_preexec_permissions` intentionally for
       layered defense: pre-exec drift is high-impact and easy to miss.
    """

    BIN_FROM_PREEXEC = re.compile(r'!`([\w-][\w./-]*)\s')
    BIN_FROM_FENCE = re.compile(r'(?:^|\s)([\w-][\w./-]*)\s', re.MULTILINE)
    ALLOWED_TOOL_BASH = re.compile(r'"?Bash(?:\(([^)]*)\))?"?')
    BASH_FENCE = re.compile(r'```(?:bash|sh|shell)\s*\n(.*?)\n```', re.DOTALL)

    for skill_dir in sorted(SKILLS_DIR.iterdir()):
        if not skill_dir.is_dir() or not skill_dir.name.startswith("ship-"):
            continue
        skill_md = skill_dir / "SKILL.md"
        if not skill_md.exists():
            continue
        content = read_file(skill_md)
        rel = skill_md.relative_to(PROJECT_ROOT) if skill_md.is_relative_to(PROJECT_ROOT) else skill_md
        fm, _ = parse_frontmatter(skill_md)
        if not fm:
            continue
        allowed_tools = fm.get("allowed-tools") or []
        if isinstance(allowed_tools, str):
            allowed_tools = [allowed_tools]

        has_plain_bash = False
        scopes = set()  # set of allowlisted binary names (or "*" for full)
        per_subcmd_warnings = []
        for entry in allowed_tools:
            entry_str = str(entry).strip()
            if entry_str == "Bash":
                has_plain_bash = True
                scopes.add("*")
                continue
            m = ALLOWED_TOOL_BASH.fullmatch(entry_str)
            if not m:
                continue
            arg = m.group(1) or ""
            if not arg:
                has_plain_bash = True
                scopes.add("*")
            elif ":" in arg:
                bin_name, suffix = arg.split(":", 1)
                if suffix != "*":
                    per_subcmd_warnings.append((bin_name, suffix))
                scopes.add(bin_name)
            else:
                scopes.add(arg)

        # Per-subcommand literal warning (Correction B)
        for bin_name, suffix in per_subcmd_warnings:
            result.fail(
                f"bash_allowlist_consistency:{rel}:per_subcmd",
                f"per-subcommand Bash matcher form `Bash({bin_name}:{suffix})` is not supported "
                f"in this plugin — every existing entry uses plain `Bash`, `Bash(<bin>)`, or "
                f"`Bash(<bin>:*)`. The literal form would silently never match. Use "
                f"`Bash({bin_name}:*)` and let this eval check enforce subcommand intent.",
            )

        body = re.sub(r'^---\s*\n.*?\n---\s*\n', '', content, count=1, flags=re.DOTALL)

        # Pre-exec invocations
        preexec_failures = []
        for m in BIN_FROM_PREEXEC.finditer(body):
            bin_name = m.group(1)
            if has_plain_bash or bin_name in scopes:
                continue
            preexec_failures.append(bin_name)
        if preexec_failures:
            result.fail(
                f"bash_allowlist_consistency:{rel}:preexec",
                f"pre-exec line invokes binary not in allowed-tools: {sorted(set(preexec_failures))}\n"
                f"  file: {rel}\n"
                f"  fix: add `Bash({preexec_failures[0]}:*)` to allowed-tools",
            )

        # Bash fences mentioning shipyard binaries when restricted
        if not has_plain_bash:
            for fence_match in BASH_FENCE.finditer(body):
                fence = fence_match.group(1)
                fence_start_line = body[:fence_match.start()].count('\n') + 1
                for bad_bin in ("shipyard-data", "shipyard-context", "shipyard-logcap"):
                    if re.search(rf'\b{re.escape(bad_bin)}\b', fence) and bad_bin not in scopes:
                        result.fail(
                            f"bash_allowlist_consistency:{rel}:L{fence_start_line}:{bad_bin}",
                            f"bash fence invokes `{bad_bin}` but it is not in allowed-tools\n"
                            f"  file: {rel}:L{fence_start_line}\n"
                            f"  fix: add `Bash({bad_bin}:*)` to allowed-tools, or rewrite the fence to use Read/Grep/Glob",
                        )
                        break

        result.ok(f"bash_allowlist_consistency:{rel}")


def check_bash_preexec_permissions(result):
    """Every !`cmd ...` pre-exec in a SKILL.md body must be covered by allowed-tools."""

    for skill_dir in sorted(SKILLS_DIR.iterdir()):
        if not skill_dir.is_dir() or not skill_dir.name.startswith("ship-"):
            continue
        skill_file = skill_dir / "SKILL.md"
        if not skill_file.exists():
            continue

        content = read_file(skill_file)
        fm, err = parse_frontmatter(skill_file)
        if err or fm is None:
            continue

        # Strip frontmatter so we only scan the body
        body = re.sub(r'^---\s*\n.*?\n---\s*\n', '', content, count=1, flags=re.DOTALL)

        preexecs = PREEXEC_RE.findall(body)
        if not preexecs:
            result.ok(f"bash_preexec:{skill_dir.name}:none")
            continue

        has_plain, scopes = _allowed_bash_scopes(fm)

        # Collect the root command of every pre-exec
        needed = set()
        for cmd_line in preexecs:
            first = cmd_line.strip().split(None, 1)[0] if cmd_line.strip() else ""
            # Strip any leading env assignments like FOO=bar cmd
            if "=" in first and not first.startswith("$"):
                parts = cmd_line.strip().split()
                for p in parts:
                    if "=" not in p:
                        first = p
                        break
            if first:
                needed.add(first)

        missing = sorted(c for c in needed if not has_plain and c not in scopes)
        if missing:
            result.fail(
                f"bash_preexec:{skill_dir.name}:allowed_tools_coverage",
                "SKILL.md contains !`cmd` pre-exec blocks but allowed-tools does not "
                "permit them — user will hit 'Shell command permission check failed'.\n"
                f"  missing Bash scopes: {', '.join(missing)}\n"
                f"  fix: add \"Bash({missing[0]}:*)\" (and similar) to allowed-tools"
            )
        else:
            result.ok(f"bash_preexec:{skill_dir.name}:allowed_tools_coverage",
                      f"covers: {', '.join(sorted(needed))}")


# ─── Check 8: Cross-skill consistency ───

def check_no_hardcoded_dispatch_model(result):
    """No Agent dispatch site may hardcode a model literal (v2.10.0).

    Model tiers are project config (`config.md` `models:` block, v4):
    skills read `models.think` / `models.build` and pass `model: <value>`
    only when non-empty, omitting the field otherwise so the subagent
    inherits the session model. A literal like `model: sonnet` (or
    `model: "opus"`) in a skill body bypasses the config and silently
    pins a tier the user didn't choose — exactly the drift this check
    exists to catch.

    Scope: every .md under skills/. Allowed forms near Agent dispatches:
    `model: <models.build value>` style placeholders, `models.think` /
    `models.build` config references. Banned: a bare model name literal
    or versioned `claude-*` model ID as the model value (still banned).

    Also scans AGENTS_DIR (registered agent files). Unlike skills — whose
    frontmatter `model:` is the shell's own legit static tier — a registered
    agent has NO legitimate static tier at all (per the agent-extraction
    plan §1: config-tiering only works if the caller passes `model:` per
    dispatch; a static literal in agent frontmatter permanently pins a tier
    no config change can move). So agent frontmatter is NOT stripped before
    scanning here, unlike the skill-body scan above.
    """
    LITERAL = re.compile(
        r'model:\s*["\']?((?:fable|opus|sonnet|haiku)\b|claude-[a-z0-9]+(?:-[a-z0-9]+)*)',
        re.IGNORECASE,
    )
    for skill_dir in sorted(SKILLS_DIR.iterdir()):
        if not skill_dir.is_dir():
            continue
        for md_file in skill_dir.rglob("*.md"):
            content = read_file(md_file)
            rel = md_file.relative_to(PROJECT_ROOT)
            # Skill frontmatter `model:` (the shell's own tier) is legitimate
            # config, not a dispatch-site literal — scan the body only.
            fm = re.match(r'^---\r?\n[\s\S]*?\r?\n---', content)
            if fm:
                content = content[fm.end():]
            hits = []
            for m in LITERAL.finditer(content):
                # Ignore mentions inside the config-docs context, e.g.
                # "recommended: sonnet", "claude-* examples", or
                # "fable|opus|sonnet|haiku" lists —
                # only flag when it reads as an actual Agent model argument.
                line_start = content.rfind("\n", 0, m.start()) + 1
                line = content[line_start:content.find("\n", m.start())]
                post_model = line.split("model:")[-1][:80]
                if (
                    "recommended" in line.lower()
                    or "|" in post_model
                    or "for example" in line.lower()
                ):
                    continue
                hits.append(line.strip()[:80])
            if hits:
                result.fail(
                    f"dispatch-model:{rel}",
                    "hardcoded model literal at a dispatch site "
                    f"({'; '.join(hits[:3])}) — read models.think/models.build "
                    "from config.md and omit model: when the value is empty",
                )
            else:
                result.ok(f"dispatch-model:{rel}")

    for agent_file in sorted(AGENTS_DIR.glob("shipyard-*.md")):
        content = read_file(agent_file)
        rel = agent_file.relative_to(PROJECT_ROOT)
        # No exemption for frontmatter here — an agent has no legit static
        # tier, so a `model:` literal anywhere (including frontmatter) fails.
        hits = []
        for m in LITERAL.finditer(content):
            line_start = content.rfind("\n", 0, m.start()) + 1
            line = content[line_start:content.find("\n", m.start())]
            post_model = line.split("model:")[-1][:80]
            if (
                "recommended" in line.lower()
                or "|" in post_model
                or "for example" in line.lower()
            ):
                continue
            hits.append(line.strip()[:80])
        if hits:
            result.fail(
                f"dispatch-model:{rel}",
                "hardcoded model literal in a registered agent "
                f"({'; '.join(hits[:3])}) — agents have no legit static tier; "
                "omit model: entirely and let the dispatching skill pass it per-call",
            )
        else:
            result.ok(f"dispatch-model:{rel}")

    # Grep-discovered union (T021 / F003 AC-8): every skills/** and agents/**
    # file that carries a `model: <placeholder>` dispatch line must route
    # through `resolve-model`. Discovered, not a fixed list, so a newly added
    # dispatch site cannot silently skip the resolver.
    PLACEHOLDER = re.compile(r'model:\s*<')
    discovered = sorted(
        f for root in (SKILLS_DIR, AGENTS_DIR)
        for f in root.rglob("*.md")
        if PLACEHOLDER.search(read_file(f))
    )
    if not discovered:
        result.fail("dispatch-model:resolve-model:discovery",
                    "grep found no files matching a model placeholder line - discovery is broken")
    for f in discovered:
        rel = f.relative_to(PROJECT_ROOT)
        if "resolve-model" in read_file(f):
            result.ok(f"dispatch-model:resolve-model:{rel}")
        else:
            result.fail(
                f"dispatch-model:resolve-model:{rel}",
                "contains a `model: <...>` dispatch line but never mentions "
                "`resolve-model` - resolve the tier via `shipyard-data resolve-model`",
            )


def check_no_hardcoded_dispatch_effort(result):
    """No Agent dispatch site may hardcode an effort literal.

    Spawned-agent effort is project config (`config.md` `agent_effort:` block):
    skills read the relevant `agent_effort.<tier>` value and pass
    `effort: <value>` only when non-empty, omitting the field otherwise so the
    subagent inherits the runtime default. A literal like `effort: low` inside a
    dispatch body bypasses that config and makes high-volume work impossible to
    tune without editing skill prose.

    Scope mirrors `check_no_hardcoded_dispatch_model`: skill frontmatter is
    stripped before scanning because command skills legitimately set their own
    orchestration `effort: low`; registered agents have no legitimate static
    effort literal.
    """
    LITERAL = re.compile(r'effort:\s*["\']?(low|medium|high)\b', re.IGNORECASE)

    for skill_dir in sorted(SKILLS_DIR.iterdir()):
        if not skill_dir.is_dir():
            continue
        for md_file in skill_dir.rglob("*.md"):
            content = read_file(md_file)
            rel = md_file.relative_to(PROJECT_ROOT)
            fm = re.match(r'^---\r?\n[\s\S]*?\r?\n---', content)
            if fm:
                content = content[fm.end():]
            hits = []
            for m in LITERAL.finditer(content):
                line_start = content.rfind("\n", 0, m.start()) + 1
                line = content[line_start:content.find("\n", m.start())]
                post_effort = line.split("effort:")[-1][:80]
                if (
                    "default" in line.lower()
                    or "|" in post_effort
                    or "values are" in line.lower()
                    or "for example" in line.lower()
                ):
                    continue
                hits.append(line.strip()[:80])
            if hits:
                result.fail(
                    f"dispatch-effort:{rel}",
                    "hardcoded effort literal at a dispatch site "
                    f"({'; '.join(hits[:3])}) — read agent_effort.<tier> "
                    "from config.md and omit effort: when the value is empty",
                )
            else:
                result.ok(f"dispatch-effort:{rel}")

    for agent_file in sorted(AGENTS_DIR.glob("shipyard-*.md")):
        content = read_file(agent_file)
        rel = agent_file.relative_to(PROJECT_ROOT)
        hits = []
        for m in LITERAL.finditer(content):
            line_start = content.rfind("\n", 0, m.start()) + 1
            line = content[line_start:content.find("\n", m.start())]
            post_effort = line.split("effort:")[-1][:80]
            if (
                "default" in line.lower()
                or "|" in post_effort
                or "values are" in line.lower()
                or "for example" in line.lower()
            ):
                continue
            hits.append(line.strip()[:80])
        if hits:
            result.fail(
                f"dispatch-effort:{rel}",
                "hardcoded effort literal in a registered agent "
                f"({'; '.join(hits[:3])}) — agents have no legit static effort; "
                "omit effort: entirely and let the dispatching skill pass it per-call",
            )
        else:
            result.ok(f"dispatch-effort:{rel}")


# ─── Check 9: dispatch contract pairs (agent ⟷ wrapper skill) ───

# Single-source map of agent → the capability skill that dispatches it.
# Extend this map as more capability skills move their prompt body into a
# registered agent (see the agent-extraction plan, §6).
DISPATCH_PAIRS = {
    "shipyard-spec-reviewer": "dispatching-spec-review",
    "shipyard-code-reviewer": "dispatching-code-review",
    "shipyard-disciplined-builder": "dispatching-task-loop",
    # 4.1: the slim agent for a code-only step shares the builder's wrapper, so
    # its return tokens and "Required Return Shape is last" are checked the same way.
    "shipyard-unit-writer": "dispatching-task-loop",
    "shipyard-researcher": "dispatching-research-task",
    "shipyard-operational-task": "dispatching-operational-task",
    "shipyard-track-coordinator": "dispatching-track-coordinator",
    "shipyard-gap-analyst": "dispatching-gap-analysis",
}


def check_dispatch_contract_pairs(result):
    """Pin the two-file split between a registered agent and its wrapper skill.

    For each (agent, wrapper) pair in DISPATCH_PAIRS:
      (a) the agent file has a "Required Return Shape" section, and it is
          the LAST section in the file (anti-silence: the model's final
          instruction is always the return contract, never buried mid-body).
      (b) every ALLCAPS `TOKEN:` return-field named in that section also
          appears somewhere in the wrapper skill (the wrapper must be able
          to parse every field the agent might return).
      (c) the wrapper dispatches `subagent_type: shipyard:<agent>` and no
          longer contains `general-purpose` anywhere (the whole point of
          the split is that this role no longer hand-rolls a generic
          subagent).

    Fails loud, naming the missing token or the failing side, so a future
    edit that silently reverts the split (e.g. re-inlining the prompt into
    the wrapper, or appending a section after Required Return Shape) is
    caught immediately.
    """
    HEADING_RE = re.compile(r'^#{1,6}\s+(.+)$', re.MULTILINE)
    TOKEN_RE = re.compile(r'\b([A-Z][A-Z0-9_]{2,}):')

    for agent_name, wrapper_name in DISPATCH_PAIRS.items():
        agent_file = AGENTS_DIR / f"{agent_name}.md"
        wrapper_dir = SKILLS_DIR / wrapper_name
        wrapper_file = wrapper_dir / "SKILL.md"

        if not agent_file.exists():
            result.fail(f"dispatch_pair:{agent_name}:agent_exists",
                        f"DISPATCH_PAIRS names {agent_name} but agents/{agent_name}.md is missing")
            continue
        if not wrapper_file.exists():
            result.fail(f"dispatch_pair:{agent_name}:wrapper_exists",
                        f"DISPATCH_PAIRS names {wrapper_name} but skills/{wrapper_name}/SKILL.md is missing")
            continue

        agent_content = read_file(agent_file)
        wrapper_content = read_file(wrapper_file)

        # (a) Required Return Shape present and last.
        headings = list(HEADING_RE.finditer(agent_content))
        rrs_idx = None
        for i, h in enumerate(headings):
            if "required return shape" in h.group(1).strip().lower():
                rrs_idx = i
                break
        if rrs_idx is None:
            result.fail(f"dispatch_pair:{agent_name}:has_required_return_shape",
                        f"{agent_name}.md has no 'Required Return Shape' section")
            continue
        result.ok(f"dispatch_pair:{agent_name}:has_required_return_shape")

        if rrs_idx != len(headings) - 1:
            trailing = headings[rrs_idx + 1].group(1).strip()
            result.fail(f"dispatch_pair:{agent_name}:return_shape_is_last",
                        f"{agent_name}.md has a section ('{trailing}') after Required Return Shape — "
                        "it must be the final section (anti-silence rule)")
        else:
            result.ok(f"dispatch_pair:{agent_name}:return_shape_is_last")

        # (b) every ALLCAPS return token in the Required Return Shape section
        # also appears in the wrapper.
        rrs_start = headings[rrs_idx].end()
        rrs_end = headings[rrs_idx + 1].start() if rrs_idx + 1 < len(headings) else len(agent_content)
        rrs_text = agent_content[rrs_start:rrs_end]
        tokens = sorted(set(TOKEN_RE.findall(rrs_text)))
        missing = [t for t in tokens if f"{t}:" not in wrapper_content]
        if missing:
            result.fail(f"dispatch_pair:{agent_name}:tokens_in_wrapper",
                        f"return token(s) {missing} not referenced anywhere in {wrapper_name}/SKILL.md — "
                        "the wrapper can't parse a field it never names")
        else:
            result.ok(f"dispatch_pair:{agent_name}:tokens_in_wrapper", f"{len(tokens)} tokens covered")

        # (c) wrapper dispatches the registered agent, not general-purpose.
        if re.search(rf'subagent_type:\s*["\']?shipyard:{re.escape(agent_name)}\b', wrapper_content):
            result.ok(f"dispatch_pair:{agent_name}:wrapper_dispatches_agent")
        else:
            result.fail(f"dispatch_pair:{agent_name}:wrapper_dispatches_agent",
                        f"{wrapper_name}/SKILL.md does not dispatch subagent_type: shipyard:{agent_name}")

        if "general-purpose" in wrapper_content:
            result.fail(f"dispatch_pair:{agent_name}:no_general_purpose_in_wrapper",
                        f"{wrapper_name}/SKILL.md still mentions general-purpose — "
                        "the split should have removed this role's hand-rolled dispatch")
        else:
            result.ok(f"dispatch_pair:{agent_name}:no_general_purpose_in_wrapper")


def check_readme_registered_agents(result):
    """README registered-agent list matches the actual agents directory."""
    readme = read_file(PROJECT_ROOT.parent.parent / "README.md")
    agent_names = sorted(p.stem for p in AGENTS_DIR.glob("shipyard-*.md"))
    count = len(agent_names)

    if re.search(rf"Shipyard ships {count} registered agents\b", readme):
        result.ok("readme:registered_agent_count")
    else:
        result.fail(
            "readme:registered_agent_count",
            f"README must state the current registered-agent count ({count})",
        )

    missing = [name for name in agent_names if name not in readme]
    if missing:
        result.fail(
            "readme:registered_agent_names",
            f"README omits registered agent(s): {', '.join(missing)}",
        )
    else:
        result.ok("readme:registered_agent_names", f"{count} agents documented")


def check_cross_skill_consistency(result):
    """Check skills reference each other consistently."""

    # Collect all skill names
    skill_names = set()
    for skill_dir in SKILLS_DIR.iterdir():
        if skill_dir.is_dir() and skill_dir.name.startswith("ship-"):
            skill_names.add(skill_dir.name)

    # Check that /ship-* references in SKILL.md files point to real skills
    for skill_dir in sorted(SKILLS_DIR.iterdir()):
        if not skill_dir.is_dir():
            continue
        for md_file in skill_dir.rglob("*.md"):
            content = read_file(md_file)
            rel = md_file.relative_to(PROJECT_ROOT)

            for match in re.finditer(r'/ship-(\w[\w-]*)', content):
                ref_skill = f"ship-{match.group(1)}"
                if ref_skill in skill_names:
                    result.ok(f"xref:{rel}:{ref_skill}")
                else:
                    # Could be a user-facing mention of a command, not a file ref
                    result.warn(f"xref:{rel}:{ref_skill}",
                                f"references /ship-{match.group(1)} but no skill directory found")


# ─── Report ───

def print_report(result, verbose=False):
    """Print the final eval report."""

    print()
    print("=" * 60)
    print("  SHIPYARD EVAL REPORT")
    print("=" * 60)
    print()

    if result.failed:
        print(f"  FAILED: {len(result.failed)}")
        print(f"  PASSED: {len(result.passed)}")
        if result.warnings:
            print(f"  WARNINGS: {len(result.warnings)}")
        print(f"  TOTAL:  {result.total}")
        print()
        print("-" * 60)
        print("  FAILURES")
        print("-" * 60)
        for check, detail in result.failed:
            print(f"\n  FAIL  {check}")
            if detail:
                for line in detail.split('\n'):
                    print(f"        {line}")
    else:
        print(f"  ALL PASSED: {len(result.passed)} checks")
        if result.warnings:
            print(f"  WARNINGS: {len(result.warnings)}")

    if result.warnings:
        print()
        print("-" * 60)
        print("  WARNINGS")
        print("-" * 60)
        for check, detail in result.warnings:
            print(f"\n  WARN  {check}")
            if detail:
                for line in detail.split('\n'):
                    print(f"        {line}")

    if verbose and result.passed:
        print()
        print("-" * 60)
        print("  PASSED")
        print("-" * 60)
        for check, detail in result.passed:
            print(f"  OK    {check}")

    print()
    print("=" * 60)
    status = "FAIL" if result.failed else "PASS"
    print(f"  {status} — {len(result.passed)} passed, {len(result.failed)} failed, {len(result.warnings)} warnings")
    print("=" * 60)
    print()

    return 0 if not result.failed else 1


# ─── Check: node --test suite (contract-pair .mjs tests) ───

def check_node_tests(result):
    """Run `node --test tests/*.mjs`.

    Several bin/*.mjs modules (cursor-cli, scan-stubs, skill-lock, ...) have
    matching test_*.mjs files that pytest and this runner never execute —
    without this check they can rot silently while eval/pytest stay green.
    Node itself may be unavailable in some environments; missing Node is a
    WARN (don't hard-crash the whole eval run over an environment gap), but
    a Node test FAILURE is a hard FAIL — the whole point of wiring this in.
    """

    node_test_files = sorted(TESTS_DIR.glob("test_*.mjs"))
    if not node_test_files:
        result.warn("node_tests:none_found", "no test_*.mjs files under tests/ — nothing to run")
        return

    try:
        node_version = subprocess.run(
            ["node", "--version"], capture_output=True, text=True, timeout=10,
        )
        if node_version.returncode != 0:
            result.warn("node_tests:node_unavailable", "`node --version` failed; skipping node --test run")
            return
    except Exception as e:
        result.warn("node_tests:node_unavailable", f"node not found on PATH ({e}); skipping node --test run")
        return

    # The Node tests run with a Claude Code config folder whose settings.json names no advisorModel, a setting
    # `shipyard-data doctor` reads (advisorHint in bin/doctor-config.mjs). A test that lets the user's own
    # settings reach a doctor run fails here, on every machine and in CI, instead of only on machines whose
    # settings happen to differ. Tests isolate themselves with tests/lib/no-user-settings.mjs.
    try:
        with tempfile.TemporaryDirectory(prefix="shipyard-claude-config-") as claude_config:
            Path(claude_config, "settings.json").write_text("{}\n")
            proc = subprocess.run(
                ["node", "--test", *[str(f) for f in node_test_files]],
                cwd=str(PROJECT_ROOT),
                env={**os.environ, "CLAUDE_CONFIG_DIR": claude_config},
                capture_output=True, text=True, timeout=900,
            )
    except subprocess.TimeoutExpired:
        result.fail("node_tests:run", "node --test timed out after 900s")
        return
    except Exception as e:
        result.fail("node_tests:run", f"failed to invoke node --test: {e}")
        return

    output = (proc.stdout or "") + (proc.stderr or "")
    if proc.returncode == 0:
        result.ok("node_tests:run", f"{len(node_test_files)} file(s) — all node:test cases passed")
    else:
        # Keep the tail — node --test TAP output can be long; the failing
        # assertions are usually near the end (the final summary block).
        lines = output.strip().split("\n")
        tail = "\n".join(lines[-12:])
        # Name every failed case with the lines under it: the summary alone does not say which one failed.
        failed = []
        for i, line in enumerate(lines):
            if line.lstrip().startswith("not ok "):
                failed.append("\n".join(lines[i:i + 30]))
        detail = "\n".join(failed[:5]) if failed else "(no 'not ok' line found in the output)"
        result.fail("node_tests:run", f"node --test exited {proc.returncode}\n{detail}\n{tail}")


def main():
    args = sys.argv[1:]
    verbose = "--verbose" in args or "-v" in args
    skill_filter = None
    if "--skill" in args:
        idx = args.index("--skill")
        if idx + 1 < len(args):
            skill_filter = args[idx + 1]

    result = Result()

    check_skill_dir_hygiene(result)
    check_frontmatter(result)
    check_banned_patterns(result)
    check_exemption_scoping_and_light_tier(result)
    check_file_references(result)
    check_agent_references(result)
    check_hook_scripts(result)
    check_templates(result)
    check_skill_assertions(result, skill_filter)
    check_bash_preexec_permissions(result)
    check_bash_preexec_portability(result)
    check_bash_fenced_portability(result)
    check_no_shell_substitution_in_body(result)
    check_skill_bash_allowlist_consistency(result)
    check_no_python_in_plugin(result)
    check_session_mutex_pattern(result)
    check_render_before_ask(result)
    check_quiet_by_default(result)
    check_capability_invocation(result)
    check_no_hardcoded_dispatch_model(result)
    check_no_hardcoded_dispatch_effort(result)
    check_dispatch_contract_pairs(result)
    check_readme_registered_agents(result)
    check_cross_skill_consistency(result)
    check_node_tests(result)

    exit_code = print_report(result, verbose)
    sys.exit(exit_code)


if __name__ == "__main__":
    main()
