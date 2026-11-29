#!/usr/bin/env bash
# Bump the asset version, commit, and push main + gh-pages.
set -euo pipefail
cd "$(dirname "$0")/.."
V=$(grep -o "studio.css?v=[0-9]*" web/index.html | head -1 | cut -d= -f2)
N=$((V+1))
sed -i "s/?v=${V}/?v=${N}/g" web/index.html
sed -i "s/var VERSION = '${V}'/var VERSION = '${N}'/" web/js/app.js
git add -A web tools
git commit -q -m "Bump assets to v${N}" || true
git push -q origin main
tmp_index="$(mktemp)"
GIT_INDEX_FILE="$tmp_index" git read-tree --empty
GIT_INDEX_FILE="$tmp_index" git --work-tree=web add -A .
tree="$(GIT_INDEX_FILE="$tmp_index" git write-tree)"
commit="$(git commit-tree "$tree" -m "Deploy v${N}")"
git push -q origin "$commit:refs/heads/gh-pages" --force
rm -f "$tmp_index"
echo "deployed v${N}"
for i in $(seq 1 30); do
  if curl -s "https://jdnfree.github.io/soy-card/index.html" | grep -q "?v=${N}"; then echo "live v${N}"; break; fi
  sleep 4
done
