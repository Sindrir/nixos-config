#!/usr/bin/env bash
# Rebuilds mods/sheet-side-jira: Herdr's shipped sheet-side + sheet-side.patch + chip.js/lib.js.
# Herdr rewrites shipped mods on every start, so we patch a generated copy instead.
# On any failure the previous copy is left untouched.
set -euo pipefail
app="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
here="$(dirname "$(readlink -f "$0")")"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
out="$tmp/sheet-side-jira"
cp -r "$app/mods/sheet-side" "$out"
patch -d "$out" -p1 --forward --no-backup-if-mismatch < "$here/sheet-side.patch"
# Overlays the copy opens on itself must open the copy.
sed -i 's/mod: "sheet-side"/mod: "sheet-side-jira"/g' "$out"/*.js
cp "$here/chip.js" "$here/lib.js" "$out/"
jq -c '.["sheet-side"]' "$app/installed.json" > "$out/.base"
rm -rf "$app/mods/sheet-side-jira"
mv "$out" "$app/mods/sheet-side-jira"
echo "sheet-side-jira rebuilt"
