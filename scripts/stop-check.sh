#!/bin/sh
# Stop hook: when files changed and the check fails, send Claude back to fix it. Blocks once, then lets go.
cd "$(dirname "$0")/.." || exit 0
case "$(cat 2>/dev/null)" in *'"stop_hook_active":true'*|*'"stop_hook_active": true'*) exit 0 ;; esac
[ -n "$(git status --porcelain 2>/dev/null)" ] || exit 0
out=$(sh scripts/check.sh 2>&1) && exit 0
{ echo "scripts/check.sh failed. Fix the cause before you finish:"; printf '%s\n' "$out" | tail -30; } >&2
exit 2
