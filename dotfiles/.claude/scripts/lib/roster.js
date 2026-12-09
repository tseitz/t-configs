const fs = require('fs');
const os = require('os');
const path = require('path');
const { run } = require('./herdr');

const HOME = os.homedir();
const PRESENTATION = path.join(HOME, 'Code', 'presentation');
const REPOS_JSON = path.join(PRESENTATION, 'repos.json');
const OTHER_CLONES = { 'alight-analytics/gaia': path.join(HOME, 'Code', 'gaia') };
const CLAUDE_CONFIG = [/(^|\/)\.claude(\/|$)/i, /(^|\/)\.mcp\.json$/i, /(^|\/)CLAUDE(\.local)?\.md$/i];

function loadRoster() {
  return JSON.parse(fs.readFileSync(REPOS_JSON, 'utf8')).repos;
}

function resolveClone(pr, roster) {
  const other = OTHER_CLONES[`${pr.owner}/${pr.repo}`];
  if (other) return { clone: other, work: false };
  const entry = roster.find(r => r.name === pr.repo && r.org === pr.owner);
  return entry ? { clone: path.join(PRESENTATION, entry.name), work: true } : null;
}

function trunkOf(pr, roster) {
  const entry = roster.find(r => r.name === pr.repo && r.org === pr.owner);
  if (entry && entry.baseBranch) return entry.baseBranch;
  return run('gh', ['repo', 'view', `${pr.owner}/${pr.repo}`, '--json', 'defaultBranchRef', '--jq', '.defaultBranchRef.name']);
}

// Title scope first ("feat(MF-6830): …"). Branch fallback wants 2+ digits so "utf-8" isn't a ticket.
function jiraKey(title, branch) {
  const inTitle = title.match(/^\w+\(([A-Z][A-Z0-9]+-\d+)\)/) || title.match(/^\[?([A-Z][A-Z0-9]+-\d+)\b/);
  if (inTitle) return inTitle[1];
  const inBranch = branch.match(/(?:^|[/_-])([a-z][a-z0-9]+-\d{2,})(?=$|[/_-])/i);
  return inBranch ? inBranch[1].toUpperCase() : null;
}

// -z: without it git quotes non-ASCII paths (".claude/\303\251.json"), which slips past ^ in the gates.
// Symlinks are returned too: one can point a harmless-looking path (.claude, mise.toml) at a
// file the name gates never see.
function changedFiles(wt, gateBase) {
  const fields = run('git', ['-C', wt, 'diff', '--raw', '-z', '--no-renames', gateBase, 'HEAD']).split('\0');
  const files = [];
  const symlinks = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [, newMode] = fields[i].split(' ');
    files.push(fields[i + 1]);
    if (newMode === '120000') symlinks.push(fields[i + 1]);
  }
  return { files, symlinks };
}

module.exports = {
  loadRoster, resolveClone, trunkOf, jiraKey, changedFiles, CLAUDE_CONFIG, PRESENTATION, REPOS_JSON, OTHER_CLONES,
};
