#!/usr/bin/env node
/**
 * Report additive-list drift between this machine's live Claude settings and
 * the shared baseline in this repo.
 *
 * WHY THIS EXISTS
 * ~/.claude/settings.json is seeded from settings.base.json exactly once, by
 * install.sh, and is machine-owned from then on. Nothing ever reads the base
 * again. So an entry added to the base after a machine was set up never
 * reaches that machine, and nothing says so. That silence cost a real debug
 * session: "git *" sat in the base for weeks while one machine kept failing
 * to push, because the sandbox had no exclusion for it.
 *
 * WHY ONLY ADDITIVE ENTRIES
 * Values differ between machines on purpose (model, output style, a plugin
 * toggled off). Comparing whole files is all noise. What is compared is
 * ADDITIVE: an allow-list entry, a plugin key, a hook command, a marketplace's
 * autoUpdate where the machine sets none. A base entry
 * there is a decision that should hold everywhere; a machine-only extra is
 * never reported.
 *
 * This never edits anything unless you pass --apply. Machine-owned means
 * machine-owned.
 *
 * WHY KEYS TOO, NOT JUST LISTS
 * The seed above happens only when settings.json does not exist. Claude Code
 * writes that file itself on first launch, so on any machine where it ran
 * before install.sh -- which is every machine set up while using Claude Code --
 * the seed is skipped entirely and install.sh reports "machine-owned, left
 * untouched". The base never lands at all. That is how a machine ends up with
 * no hooks, no statusline and no editorMode while the installer says it is
 * done. --seed backfills top-level keys the machine is MISSING. It never
 * changes a key that is already there, so a different value stays a machine
 * decision.
 *
 * WHY A ROLE OVERLAY
 * Work-only plugins and marketplaces live in settings.work.json, which applies
 * only on a machine carrying the dotfiles/.work-machine marker. Personal-only
 * ones live in settings.personal.json, which applies only without it. Without
 * reading them here, a role's plugins would look like drift on its own machine
 * and wanted on the other one. "The baseline" below therefore means base, plus
 * the overlay for this machine's role.
 *
 * WHY SKILL LINKS
 * Claude Code does not read ~/.agents/skills, so each skill there needs a link
 * in ~/.claude/skills. A skill pulled from the other machine has no link until
 * install.sh --links runs, and nothing says so. The check lives here because
 * this hook already runs on every machine.
 *
 * WHY HOOKS BY COMMAND
 * A hook added to the base never reached a set-up machine. A hook is identified by its command string, so editing a
 * base hook's command reads as a new hook, and the old one lingers until
 * removed by hand.
 *
 * Usage:
 *   settings-drift.js --hook     JSON for a SessionStart hook; silent if clean
 *   settings-drift.js --check    Human-readable; exit 1 if drift found
 *   settings-drift.js --apply    Append the missing base entries to live; drop RETIRED_KEYS
 *   settings-drift.js --seed     Add base top-level keys absent from live
 *
 * --hook and --check also report skill-link problems (see WHY SKILL LINKS)
 * and live hooks whose script was deleted from the repo -- the base dropping a
 * hook never removes it from a machine that already has it. --hook adds the
 * slow checks in lib/drift-background.js: t-configs commits not yet pushed or
 * pulled, and the warnings from a background `install.sh --check`.
 */

const fs = require("fs");
const path = require("path");
const os = require("os");
const { repoSyncSections, installCheckSections } = require("./lib/drift-background");

// Dotted paths whose arrays are additive: an entry in the base is a decision
// that should apply on every machine. Anything not listed here is treated as
// legitimately machine-specific and is never compared.
const ADDITIVE_LISTS = [
  "permissions.allow",
  "permissions.ask",
  "permissions.deny",
];

// The map equivalent of ADDITIVE_LISTS: paths where a base KEY should exist
// everywhere, but its VALUE is a machine decision. enabledPlugins is the case
// that forces the distinction — the base deliberately carries `false` entries
// ("tried it, don't want it"), and a plugin switched off on one machine on
// purpose must not be switched back on by a sync. So keys are compared and
// values never are.
const ADDITIVE_KEYS = ["enabledPlugins", "extraKnownMarketplaces", "modelSettings"];

// Overridable so --apply can be exercised against a scratch copy. Nothing in
// normal use sets this; it exists so the write path is testable without
// pointing a test at the real settings file.
const LIVE_PATH =
  process.env.CLAUDE_SETTINGS_DRIFT_TARGET || path.join(os.homedir(), ".claude", "settings.json");

/** The repo's .claude directory, found by following the ~/.claude symlink back
 *  into the repo, so a clone anywhere still works. */
function repoClaudeDir() {
  return path.dirname(path.dirname(fs.realpathSync(__filename)));
}

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function mergeDeep(base, overlay) {
  const out = { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    const isPlainObject = (v) => v && typeof v === "object" && !Array.isArray(v);
    out[key] = isPlainObject(value) && isPlainObject(out[key]) ? mergeDeep(out[key], value) : value;
  }
  return out;
}

/** Same test as is_work_machine in install.sh. */
function isWorkMachine() {
  const marker = path.join(path.dirname(repoClaudeDir()), ".work-machine");
  return fs.existsSync(marker) || fs.existsSync(path.join(os.homedir(), "Code", "presentation"));
}

/** The baseline this machine should match: settings.base.json, plus
 *  settings.work.json with the work marker, else settings.personal.json. */
function readBaseline() {
  const claudeDir = repoClaudeDir();
  const base = readJson(path.join(claudeDir, "settings.base.json"));
  const overlay = isWorkMachine() ? "settings.work.json" : "settings.personal.json";
  try {
    return mergeDeep(base, readJson(path.join(claudeDir, overlay)));
  } catch {
    // A missing overlay is a half-finished setup, not a reason to report every
    // base entry as drift. Fall back to the base alone.
    return base;
  }
}

function getPath(obj, dotted) {
  return dotted.split(".").reduce((acc, k) => (acc == null ? acc : acc[k]), obj);
}

function setPath(obj, dotted, value) {
  const keys = dotted.split(".");
  const last = keys.pop();
  let cur = obj;
  for (const k of keys) {
    if (cur[k] == null || typeof cur[k] !== "object") cur[k] = {};
    cur = cur[k];
  }
  cur[last] = value;
}

/** For each additive path, the base entries this machine does not have. */
function findDrift(live, base) {
  const drift = [];
  for (const dotted of ADDITIVE_LISTS) {
    const baseList = getPath(base, dotted);
    if (!Array.isArray(baseList)) continue;
    const liveList = getPath(live, dotted);
    const have = new Set(Array.isArray(liveList) ? liveList : []);
    const missing = baseList.filter((entry) => !have.has(entry));
    if (missing.length) drift.push({ path: dotted, missing });
  }
  return drift;
}

/** Base top-level keys this machine has no entry for at all. A key that exists
 *  with a different value is a machine decision and is never reported. */
function findMissingKeys(live, base) {
  return Object.keys(base).filter((k) => !(k in live));
}

/** For each additive-key path, the base keys absent from this machine's map. */
function findKeyDrift(live, base) {
  const drift = [];
  for (const dotted of ADDITIVE_KEYS) {
    const baseMap = getPath(base, dotted);
    if (!baseMap || typeof baseMap !== "object") continue;
    const liveMap = getPath(live, dotted);
    // No map at all is a whole absent top-level key, which --seed already
    // reports. Flagging it here too would print the same fix twice.
    if (!liveMap || typeof liveMap !== "object") continue;
    const missing = Object.keys(baseMap).filter((k) => !(k in liveMap));
    if (missing.length) drift.push({ path: dotted, missing });
  }
  return drift;
}

// The only values inside extraKnownMarketplaces that sync. Fills an absent
// flag only; a machine's explicit value stays its decision.
const SYNCED_MARKETPLACE_FLAGS = ["autoUpdate"];

function findMarketplaceFlagDrift(live, base) {
  const baseMap = base.extraKnownMarketplaces || {};
  const liveMap = live.extraKnownMarketplaces || {};
  const drift = [];
  for (const flag of SYNCED_MARKETPLACE_FLAGS) {
    const missing = Object.keys(baseMap).filter(
      (name) =>
        baseMap[name]?.[flag] !== undefined && typeof liveMap[name] === "object" && liveMap[name] && !(flag in liveMap[name])
    );
    if (missing.length) drift.push({ path: `extraKnownMarketplaces.*.${flag}`, flag, missing });
  }
  return drift;
}

function applyMarketplaceFlagDrift(live, base, flagDrift) {
  for (const { flag, missing } of flagDrift) {
    for (const name of missing) live.extraKnownMarketplaces[name][flag] = base.extraKnownMarketplaces[name][flag];
  }
  return live;
}

// Keys a machine's settings.json must not carry. Dropping a key from the base
// never removes it from a set-up machine, and these env keys are set per repo by
// .zshrc, which settings env would override.
const RETIRED_KEYS = [
  "env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
  "env.FORCE_AUTOUPDATE_PLUGINS",
  "env.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE",
  "env.DISABLE_ERROR_REPORTING",
  "env.CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY",
];

function findRetiredKeys(live) {
  return RETIRED_KEYS.filter((dotted) => {
    const keys = dotted.split(".");
    const last = keys.pop();
    const parent = getPath(live, keys.join("."));
    return parent != null && typeof parent === "object" && last in parent;
  });
}

function removeRetiredKeys(live, retired) {
  for (const dotted of retired) {
    const keys = dotted.split(".");
    const last = keys.pop();
    delete getPath(live, keys.join("."))[last];
  }
  return live;
}

const hookKey = (hook) => hook.command ?? JSON.stringify(hook);

/** Base hooks whose command no live hook of the same event runs. */
function findHookDrift(live, base) {
  const drift = [];
  for (const [event, groups] of Object.entries(base.hooks || {})) {
    const have = new Set(
      (live.hooks?.[event] || []).flatMap((g) => (g.hooks || []).map(hookKey))
    );
    const entries = groups.flatMap((g) =>
      (g.hooks || []).filter((h) => !have.has(hookKey(h))).map((hook) => ({ matcher: g.matcher, hook }))
    );
    if (entries.length) drift.push({ path: `hooks.${event}`, missing: entries.map((e) => hookKey(e.hook)), entries });
  }
  return drift;
}

/** Add each missing hook to the live group with the same matcher, or a new group. */
function applyHookDrift(live, hookDrift) {
  for (const { path: dotted, entries } of hookDrift) {
    const event = dotted.slice("hooks.".length);
    live.hooks = live.hooks || {};
    const groups = (live.hooks[event] = live.hooks[event] || []);
    for (const { matcher, hook } of entries) {
      let group = groups.find((g) => g.matcher === matcher);
      if (!group) {
        group = matcher === undefined ? { hooks: [] } : { matcher, hooks: [] };
        groups.push(group);
      }
      group.hooks = [...(group.hooks || []), hook];
    }
  }
  return live;
}

/** Write via a temp file and rename so a crash cannot leave a partial
 *  settings.json behind -- Claude Code reads this file constantly. */
function writeLive(live) {
  const tmp = `${LIVE_PATH}.drift-tmp`;
  const mode = fs.statSync(LIVE_PATH).mode & 0o777;
  fs.rmSync(tmp, { force: true });
  fs.writeFileSync(tmp, `${JSON.stringify(live, null, 2)}\n`, { mode });
  fs.renameSync(tmp, LIVE_PATH);
}

/** Skill-link problems, as printable sections. Never throws: a broken
 *  filesystem must not block a session. Reports nothing until the repo's
 *  .agents/skills directory exists. */
function skillLinkProblems() {
  const out = [];
  try {
    const repoAgents = path.join(path.dirname(repoClaudeDir()), ".agents");
    const repoSkills = path.join(repoAgents, "skills");
    if (!fs.statSync(repoSkills, { throwIfNoEntry: false })?.isDirectory()) return out;

    const home = os.homedir();
    const resolves = (p) => {
      try {
        fs.realpathSync(p);
        return true;
      } catch {
        return false;
      }
    };

    let agentsOk = false;
    try {
      agentsOk = fs.realpathSync(path.join(home, ".agents")) === fs.realpathSync(repoAgents);
    } catch {}
    if (!agentsOk) {
      out.push({
        title: "~/.agents does not point at the repo's dotfiles/.agents",
        items: [],
        fix: fs.existsSync(path.join(home, ".agents"))
          ? "mv ~/.agents ~/.agents.bak && ./install.sh --links"
          : "./install.sh --links",
      });
    }

    const liveSkills = path.join(home, ".claude", "skills");
    const personalSkills = path.join(repoAgents, "skills-personal");
    const sources = [repoSkills, ...(!isWorkMachine() && fs.existsSync(personalSkills) ? [personalSkills] : [])];
    const missing = sources
      .flatMap((dir) =>
        fs
          .readdirSync(dir)
          .filter((name) => !name.startsWith("."))
          .filter((name) => fs.statSync(path.join(dir, name), { throwIfNoEntry: false })?.isDirectory())
      )
      .filter((name) => !resolves(path.join(liveSkills, name)));
    if (missing.length) {
      out.push({ title: "skills with no link in ~/.claude/skills", items: missing, fix: "./install.sh --links" });
    }

    let entries = [];
    try {
      entries = fs.readdirSync(liveSkills);
    } catch {}
    const dangling = entries.filter((name) => {
      const p = path.join(liveSkills, name);
      return fs.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink() && !resolves(p);
    });
    if (dangling.length) {
      out.push({ title: "dangling links in ~/.claude/skills", items: dangling, fix: "./install.sh --links" });
    }
  } catch (err) {
    out.push({ title: `skill link check failed: ${err.message}`, items: [], fix: null });
  }
  return out;
}

const INTERPRETERS = new Set(["node", "bash", "sh", "zsh", "python3", "python"]);

/** Script paths that live hooks run but that no longer exist. Only a command
 *  that is a script path, or an interpreter plus one, is checked; inline shell
 *  is skipped because its first word is not a file. */
function deadHookScripts(live) {
  const commands = [];
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      if (typeof v.command === "string") commands.push(v.command);
      Object.values(v).forEach(walk);
    }
  };
  walk(live.hooks);

  const home = os.homedir();
  const dead = new Set();
  for (const command of commands) {
    const words = command.trim().split(/\s+/).map((w) => w.replace(/^["']|["']$/g, ""));
    const script = INTERPRETERS.has(words[0]) ? words[1] : words[0];
    if (!script || !/^(~|\$HOME|\$\{HOME\})?\//.test(script)) continue;
    const resolved = script.replace(/^(~|\$HOME|\$\{HOME\})/, home);
    if (!fs.existsSync(resolved)) dead.add(script);
  }
  return [...dead];
}

function hookSections(live) {
  const dead = deadHookScripts(live);
  return dead.length
    ? [{ title: `hooks in ${LIVE_PATH} run scripts that do not exist; remove them`, items: dead, fix: null }]
    : [];
}

function formatSkillSections(sections, indent) {
  const lines = [];
  for (const s of sections) {
    lines.push(`${indent}${s.title}${s.items.length ? `: ${s.items.join(", ")}` : ""}`);
    if (s.fix) lines.push(`${indent}  Run ${s.fix}`);
  }
  return lines;
}

function describe(value) {
  if (Array.isArray(value)) return `${value.length} items`;
  if (value && typeof value === "object") return `${Object.keys(value).length} entries`;
  return JSON.stringify(value);
}

function main() {
  const mode = process.argv[2] || "--check";
  const skillSections = mode === "--hook" || mode === "--check" ? skillLinkProblems() : [];
  let live, base;
  try {
    live = readJson(LIVE_PATH);
    base = readBaseline();
  } catch (err) {
    // A missing or half-written settings file must never block a session, but
    // it must not hide broken skill links either.
    if (mode === "--check") console.error(`settings-drift: ${err.message}`);
    if (skillSections.length) {
      if (mode === "--hook") {
        process.stdout.write(
          JSON.stringify({
            systemMessage: ["skill links:", ...formatSkillSections(skillSections, "  ")].join("\n"),
          })
        );
      } else {
        console.log("skill links:");
        for (const l of formatSkillSections(skillSections, "  ")) console.log(l);
        process.exit(1);
      }
    }
    process.exit(0);
  }

  const drift = findDrift(live, base);
  const keyDrift = [...findKeyDrift(live, base), ...findMarketplaceFlagDrift(live, base)];
  // A whole absent `hooks` key is --seed's to report, like findKeyDrift's maps.
  const hookDrift = "hooks" in live ? findHookDrift(live, base) : [];
  const missingKeys = findMissingKeys(live, base);
  const deadHooks = hookSections(live);
  const retired = findRetiredKeys(live);
  const retiredLines = (indent) => [
    `${indent}settings keys this machine should not have: ${retired.join(", ")}`,
    `${indent}  Run ./install.sh --sync-lists to remove them.`,
  ];

  if (mode === "--seed") {
    if (!missingKeys.length) {
      console.log("settings: every base key is present.");
      process.exit(0);
    }
    for (const k of missingKeys) {
      live[k] = base[k];
      console.log(`  + ${k} (${describe(base[k])})`);
    }
    writeLive(live);
    console.log(`Seeded ${missingKeys.length} missing key(s) into ${LIVE_PATH}`);
    process.exit(0);
  }

  if (mode === "--hook") {
    const parts = [];
    if (drift.length || keyDrift.length || hookDrift.length) {
      parts.push(
        "settings drift vs t-configs base:",
        ...[...drift, ...keyDrift, ...hookDrift].map((d) => `    ${d.path} missing: ${d.missing.join(", ")}`),
        "  Run ./install.sh --sync-lists to add them."
      );
    }
    if (missingKeys.length) {
      parts.push(
        "settings keys absent on this machine:",
        `    ${missingKeys.join(", ")}`,
        "  Run ./install.sh --sync-settings to add them."
      );
    }
    if (skillSections.length) {
      parts.push("skill links:", ...formatSkillSections(skillSections, "    "));
    }
    if (deadHooks.length) parts.push(...formatSkillSections(deadHooks, "  "));
    if (retired.length) parts.push(...retiredLines("  "));
    const repoDir = path.dirname(path.dirname(repoClaudeDir()));
    const slow = [...repoSyncSections(repoDir), ...installCheckSections(repoDir)];
    if (slow.length) parts.push("machine sync:", ...formatSkillSections(slow, "    "));
    if (parts.length) process.stdout.write(JSON.stringify({ systemMessage: parts.join("\n") }));
    process.exit(0);
  }

  if (mode === "--apply") {
    if (!drift.length && !keyDrift.length && !hookDrift.length && !retired.length) {
      console.log("settings already in sync with the baseline additive entries.");
      process.exit(0);
    }
    removeRetiredKeys(live, retired);
    for (const k of retired) console.log(`  - ${k}`);
    for (const d of drift) {
      const current = getPath(live, d.path);
      setPath(live, d.path, [...(Array.isArray(current) ? current : []), ...d.missing]);
      console.log(`  ${d.path} += ${d.missing.join(", ")}`);
    }
    for (const d of keyDrift) {
      if (d.flag) {
        applyMarketplaceFlagDrift(live, base, [d]);
        console.log(`  ${d.path} += ${d.missing.join(", ")}`);
        continue;
      }
      const current = getPath(live, d.path) || {};
      // Copy the baseline's value for a key this machine lacks entirely. Keys it
      // already has are left alone, so a local toggle survives the sync.
      for (const k of d.missing) current[k] = getPath(base, d.path)[k];
      setPath(live, d.path, current);
      console.log(`  ${d.path} += ${d.missing.join(", ")}`);
    }
    applyHookDrift(live, hookDrift);
    for (const d of hookDrift) console.log(`  ${d.path} += ${d.missing.join(", ")}`);
    writeLive(live);
    console.log(`Updated ${LIVE_PATH}`);
    process.exit(0);
  }

  // --check
  if (
    !drift.length &&
    !keyDrift.length &&
    !hookDrift.length &&
    !missingKeys.length &&
    !skillSections.length &&
    !deadHooks.length &&
    !retired.length
  ) {
    console.log("settings: additive lists, plugin keys, hooks, base keys and hook scripts all match.");
    process.exit(0);
  }
  if (drift.length || keyDrift.length || hookDrift.length) {
    console.log("settings drift vs t-configs baseline:");
    for (const d of [...drift, ...keyDrift, ...hookDrift]) {
      console.log(`  ${d.path} missing: ${d.missing.join(", ")}`);
    }
    console.log("Run ./install.sh --sync-lists to add them.");
  }
  if (missingKeys.length) {
    console.log("settings keys absent on this machine (base never seeded here):");
    for (const k of missingKeys) console.log(`  ${k} (${describe(base[k])})`);
    console.log("Run ./install.sh --sync-settings to add them.");
  }
  if (skillSections.length) {
    console.log("skill links:");
    for (const l of formatSkillSections(skillSections, "  ")) console.log(l);
  }
  for (const l of formatSkillSections(deadHooks, "")) console.log(l);
  if (retired.length) for (const l of retiredLines("")) console.log(l);
  process.exit(1);
}

if (require.main === module) main();

module.exports = {
  findHookDrift,
  applyHookDrift,
  findMarketplaceFlagDrift,
  applyMarketplaceFlagDrift,
  RETIRED_KEYS,
  findRetiredKeys,
  removeRetiredKeys,
  readBaseline,
};
