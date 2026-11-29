#!/usr/bin/env bash
# Push main, publish web/ to gh-pages, and turn on GitHub Pages.
# Usage: tools/deploy.sh [owner/repo]   (default: jdnfree/dark-moody-camera)
set -euo pipefail

REPO="${1:-jdnfree/dark-moody-camera}"
OWNER="${REPO%%/*}"
NAME="${REPO##*/}"
cd "$(dirname "$0")/.."

if git remote get-url origin >/dev/null 2>&1; then
  git remote set-url origin "https://github.com/${REPO}.git"
else
  git remote add origin "https://github.com/${REPO}.git"
fi

echo "==> main"
git push -u origin main --force

echo "==> gh-pages from web/"
tmp_index="$(mktemp)"
GIT_INDEX_FILE="$tmp_index" git read-tree --empty
GIT_INDEX_FILE="$tmp_index" git --work-tree=web add -A .
tree="$(GIT_INDEX_FILE="$tmp_index" git write-tree)"
commit="$(git commit-tree "$tree" -m "Deploy web app to GitHub Pages")"
git push origin "$commit:refs/heads/gh-pages" --force
rm -f "$tmp_index"

echo "==> pages settings"
if ! gh api "repos/${REPO}/pages" >/dev/null 2>&1; then
  gh api -X POST "repos/${REPO}/pages" --input - <<'JSON' >/dev/null
{"source": {"branch": "gh-pages", "path": "/"}}
JSON
else
  gh api -X PUT "repos/${REPO}/pages" --input - <<'JSON' >/dev/null
{"source": {"branch": "gh-pages", "path": "/"}}
JSON
fi

echo "==> https://${OWNER}.github.io/${NAME}/"
gh api "repos/${REPO}/pages" --jq '.html_url + " (" + (.status // "building") + ")"' || true
