#!/usr/bin/env node
/**
 * Merge our Grok settings into ~/.grok/config.toml. Not a symlink: Grok rewrites the
 * file, and `grok mcp add` stores header values in it verbatim. This repo is public.
 *
 * Usage: grok-config.js --check | --apply
 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

const WANTED = {
  disabled_mcp_servers: ["alpaca", "monarch"],
  // Grok does not scan subfolders of ~/.claude/rules.
  "paths.extra_rule_dirs": ["~/.claude/rules/common"],
  // Both hand work to Grok, so inside Grok they would call themselves.
  "plugins.disabled": ["grok-build"],
  "skills.disabled": ["ask-grok"],
};

const STRING = /"((?:[^"\\]|\\.)*)"|'([^']*)'/g;

/** A key or table in a form the patterns below miss would be written a second time, which is
 *  invalid TOML, and then nothing is blocked. Stop instead. */
function refuseUnread(text, name) {
  if (new RegExp(`^[ \\t]*\\[*[ \\t]*["']?${name}["']?[ \\t]*[=.\\]]`, "m").test(text)) {
    throw new Error(`${name} is written in a form this script cannot read; edit it by hand`);
  }
}

/** Where `table` (null for the top level) starts and ends in `text`, or null. */
function tableRange(text, table) {
  let start = 0;
  if (table) {
    const header = new RegExp(`^\\[${table}\\][ \\t]*(?:#.*)?$`, "m").exec(text);
    if (!header) return null;
    start = Math.min(header.index + header[0].length + 1, text.length);
  }
  const next = /^\[/m.exec(text.slice(start));
  return { start, end: next ? start + next.index : text.length };
}

function locate(text, dotted) {
  const dot = dotted.lastIndexOf(".");
  const table = dot === -1 ? null : dotted.slice(0, dot);
  const key = dotted.slice(dot + 1);
  if (/"""|'''|\r/.test(text)) {
    throw new Error("multi-line strings or CRLF line endings; edit it by hand");
  }
  const range = tableRange(text, table);
  if (!range) {
    refuseUnread(text, table);
    return { table, key, range, array: null, values: [] };
  }

  const body = text.slice(range.start, range.end);
  const assigned = new RegExp(`^${key}[ \\t]*=[ \\t]*`, "m").exec(body);
  if (!assigned) {
    refuseUnread(body, key);
    return { table, key, range, array: null, values: [] };
  }

  const from = assigned.index + assigned[0].length;
  const literal = /^\[(?:\s|,|"(?:[^"\\]|\\.)*"|'[^']*')*\]/.exec(body.slice(from));
  if (!literal) throw new Error(`${dotted} is not a plain list of strings; edit it by hand`);
  const values = [...literal[0].matchAll(STRING)].map((m) => (m[1] === undefined ? m[2] : JSON.parse(m[0])));
  const start = range.start + from;
  return { table, key, range, array: { start, end: start + literal[0].length }, values };
}

/** Entries of `wanted` that the config lacks, as [dotted key, missing values]. */
function findMissing(text, wanted = WANTED) {
  return Object.entries(wanted)
    .map(([dotted, values]) => {
      const have = new Set(locate(text, dotted).values);
      return [dotted, values.filter((v) => !have.has(v))];
    })
    .filter(([, missing]) => missing.length);
}

function merge(text, wanted = WANTED) {
  return findMissing(text, wanted).reduce((out, [dotted, missing]) => {
    const { table, key, range, array, values } = locate(out, dotted);
    const literal = JSON.stringify([...values, ...missing]);
    if (array) return out.slice(0, array.start) + literal + out.slice(array.end);
    const line = `${key} = ${literal}\n`;
    if (range) {
      const gap = range.start > 0 && out[range.start - 1] !== "\n" ? "\n" : "";
      return out.slice(0, range.start) + gap + line + out.slice(range.start);
    }
    return `${out.trimEnd()}\n\n[${table}]\n${line}`;
  }, text);
}

function main() {
  const file = path.join(process.env.GROK_HOME || path.join(os.homedir(), ".grok"), "config.toml");
  const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const missing = findMissing(text);
  if (!missing.length) {
    console.log("[ok]   Grok config has every t-configs entry");
    return;
  }
  if (process.argv[2] !== "--apply") {
    for (const [key, values] of missing) console.log(`[warn] Grok config ${key} missing: ${values.join(", ")}`);
    console.log("[warn]   fix: node ~/.claude/scripts/grok-config.js --apply");
    process.exitCode = 1;
    return;
  }
  const tmp = `${file}.${process.pid}.tmp`;
  const mode = fs.existsSync(file) ? fs.statSync(file).mode : 0o600;
  fs.writeFileSync(tmp, merge(text), { mode });
  fs.renameSync(tmp, file);
  for (const [key, values] of missing) console.log(`[ok]   Grok config ${key} += ${values.join(", ")}`);
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.log(`[warn] Grok config: ${err.message}`);
    process.exitCode = 1;
  }
}

module.exports = { findMissing, merge };
