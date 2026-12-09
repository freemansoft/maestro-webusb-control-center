#!/usr/bin/env bash
# Copy the web app into the GitHub Pages site repository, ready to commit and push there.
#
#   tools/publish-pages.sh [pages-repo] [folder]
#
# Defaults: ../freemansoft.github.io and maestro-control-center, so the app is served at
# https://freemansoft.com/maestro-control-center/ (freemansoft.github.io redirects there).
# WebUSB needs https, which GitHub Pages provides.
#
# The app has no build step: web/ is the site. The folder in the Pages repo is replaced
# with web/ (so deleted files don't linger), plus samples/ so the sample scripts can be
# downloaded, and version.txt naming the commit it came from. Nothing is committed or
# pushed: review the change in the Pages repo, then commit and push there.
set -euo pipefail

here="$(cd "$(dirname "$0")/.." && pwd)"
pages="${1:-$here/../freemansoft.github.io}"
folder="${2:-maestro-control-center}"

[ -d "$pages/.git" ] || { echo "Not a git repository: $pages" >&2; exit 1; }
case "$folder" in ""|.|..|/*|*/*) echo "Folder must be a plain name, not '$folder'" >&2; exit 1;; esac

cd "$here"
branch="$(git rev-parse --abbrev-ref HEAD)"
commit="$(git rev-parse --short HEAD)"
if [ "$branch" != "main" ]; then
  echo "Warning: publishing from branch '$branch', not main." >&2
fi
if [ -n "$(git status --porcelain -- web samples)" ]; then
  echo "Warning: web/ or samples/ has uncommitted changes; they will be published too." >&2
  commit="$commit+uncommitted"
fi

target="$pages/$folder"
rm -rf "$target"
mkdir -p "$target"
cp -R web/. "$target/"
mkdir -p "$target/samples/mini"
cp samples/*.txt samples/README.md "$target/samples/"
cp samples/mini/*.txt samples/mini/README.md "$target/samples/mini/"
printf 'maestro-webusb-control-center %s (%s), published %s\n' \
  "$commit" "$branch" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$target/version.txt"

echo "Copied web/ and samples/ to $target (commit $commit)."
echo "Next, in $pages:"
echo "  git add $folder && git commit -m \"maestro-control-center $commit\" && git push"
