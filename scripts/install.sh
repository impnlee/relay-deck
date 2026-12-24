#!/usr/bin/env bash
set -euo pipefail

# impnlee Relay Deck installer for Linux x86_64.
# Usage: bash scripts/install.sh [install-directory]

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="${1:-$ROOT}"

say() { printf '==> %s\n' "$*"; }
fail() { printf 'Install failed: %s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = "Linux" ] || fail "this installer supports Linux only"
[ "$(uname -m)" = "x86_64" ] || fail "this installer supports x86_64 only"

for tool in node npm curl tar xz; do
  command -v "$tool" >/dev/null 2>&1 || fail "missing required tool: $tool"
done

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || fail "Node.js 20 or newer is required (found $(node -v))"

mkdir -p "$TARGET"
if [ "$ROOT" != "$TARGET" ]; then
  say "Copying impnlee Relay Deck to $TARGET"
  for item in package.json README.md THIRD_PARTY_NOTICES.md server public scripts; do
    cp -R "$ROOT/$item" "$TARGET/"
  done
fi

cd "$TARGET"
say "Downloading and checking binaries (about 170 MB)"
node scripts/setup.js

say "Install complete in $TARGET"
printf '\nStart impnlee Relay Deck:\n  cd %s\n  npm start\n\nThen open http://localhost:5555\n' "$TARGET"
