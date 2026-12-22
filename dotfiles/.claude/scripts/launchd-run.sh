#!/usr/bin/env bash
# launchd-run.sh <job> <script> [args...] — run a node script from a LaunchAgent.
set -uo pipefail

job="$1"; script="$2"; shift 2
here="$(cd "$(dirname "$0")" && pwd)"
[[ "$script" == /* ]] || script="$here/$script"

node_root="$HOME/.local/share/mise/installs/node"
if [ -d "$node_root/latest/bin" ]; then
  node_bin="$node_root/latest/bin"
else
  node_bin="$(find "$node_root" -mindepth 1 -maxdepth 1 2>/dev/null | sort -V | tail -1)/bin"
fi
export PATH="/opt/homebrew/bin:$HOME/.local/bin:$node_bin:/usr/bin:/bin:/usr/sbin:/sbin"
export HERDR_SOCKET_PATH="$HOME/.config/herdr/herdr.sock"
export LAUNCHD_JOB="$job"

log_dir="$HOME/Library/Logs"
log="$log_dir/$job.log"
mkdir -p "$log_dir"
if [ -f "$log" ] && (( $(stat -f %z "$log") > 1048576 )); then
  mv -f "$log" "$log.1"
fi
exec >>"$log" 2>&1

echo "== $(date -u +%Y-%m-%dT%H:%M:%SZ) $job =="

case "$job" in
  review-sla|worktree-prune) ;;
  *)
    if [ ! -S "$HERDR_SOCKET_PATH" ] || ! herdr workspace list >/dev/null 2>&1; then
      echo "herdr not running — skipped"
      exit 0
    fi
    ;;
esac

state="$HOME/.local/state"
mkdir -p "$state"
start=$(stat -f %z "$log")
node "$script" "$@"
code=$?
if (( code == 75 )); then
  echo "skipped: another run holds the lock"
  exit 0
fi
if (( code == 0 )); then
  touch "$state/$job.ok"
  rm -f "$state/$job.failed"
elif [ ! -e "$state/$job.failed" ]; then
  why="$(tail -c +$((start + 1)) "$log" | grep -iE 'fail|error|unreadable' | tail -1 | cut -c1-200)"
  [ -n "$why" ] || why="exit $code"
  osascript -e 'on run argv' -e 'display notification (item 2 of argv) with title (item 1 of argv)' -e 'end run' \
    "$job failed" "$why — see ~/Library/Logs/$job.log" || echo "failure notification failed"
  touch "$state/$job.failed"
fi
echo "exit $code"
exit "$code"
