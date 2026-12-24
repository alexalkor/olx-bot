#!/bin/sh
# The one check for this repo. Run it before every push; CI runs the same file.
set -e
cd "$(dirname "$0")/.."

echo "check: no keys or tokens in the files"
if git grep --untracked -nIE '(ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-ant-[A-Za-z0-9_-]{20,}|[0-9]{8,10}:AA[A-Za-z0-9_-]{33}|-----BEGIN [A-Z ]*PRIVATE KEY-----)' -- . ':(exclude)scripts/check.sh'; then
  echo "check: FAILED, a key or token is in a file"; exit 1
fi

echo "check: JavaScript and JSON parse"
git ls-files --cached --others --exclude-standard '*.js' '*.mjs' | grep -vE '(^|/)(vendor|node_modules)/' | while IFS= read -r f; do
  [ ! -f "$f" ] || node --check "$f" || exit 1
done
git ls-files --cached --others --exclude-standard '*.json' | grep -vE '(^|/)(vendor|node_modules)/|tsconfig' | while IFS= read -r f; do
  [ ! -f "$f" ] || node -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8").replace(/^\uFEFF/,""))' "$f" || { echo "bad JSON: $f"; exit 1; }
done

node --test tests/*.test.mjs

echo "check: OK"
