#!/usr/bin/env bash
set -euo pipefail

# Installs the impnlee Relay Deck systemd service and the narrow sudo rules
# that the dashboard and the CLI use for autostart and reboot.
# Usage: sudo bash scripts/install-autostart.sh [install-directory] [user]

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="$(cd "${1:-$ROOT}" && pwd)"
USER_NAME="${2:-${SUDO_USER:-$(id -un)}}"
NODE_BIN="$(command -v node)"
SYSTEMCTL="/usr/bin/systemctl"

say() { printf '==> %s\n' "$*"; }
fail() { printf 'Autostart setup failed: %s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = "Linux" ] || fail "this setup supports Linux only"
[ "$(id -u)" -eq 0 ] || fail "run this script as root: sudo bash scripts/install-autostart.sh"
[ -d /run/systemd/system ] || fail "systemd is not active on this machine"
[ -x "$SYSTEMCTL" ] || fail "systemctl was not found at $SYSTEMCTL"
[ -n "$NODE_BIN" ] || fail "node was not found in PATH"
id "$USER_NAME" >/dev/null 2>&1 || fail "user $USER_NAME does not exist"

say "Writing /etc/systemd/system/relay-deck.service (user $USER_NAME, dir $TARGET)"
cat > /etc/systemd/system/relay-deck.service <<EOF
[Unit]
Description=impnlee Relay Deck
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$USER_NAME
WorkingDirectory=$TARGET
ExecStart=$NODE_BIN $TARGET/server/index.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

say "Writing sudo rules to /etc/sudoers.d/relay-deck"
cat > /etc/sudoers.d/relay-deck <<EOF
# impnlee Relay Deck: autostart and reboot from the dashboard and CLI.
$USER_NAME ALL=(root) NOPASSWD: $SYSTEMCTL enable relay-deck.service, $SYSTEMCTL disable relay-deck.service, $SYSTEMCTL reboot
EOF
chmod 0440 /etc/sudoers.d/relay-deck
visudo -cf /etc/sudoers.d/relay-deck >/dev/null

"$SYSTEMCTL" daemon-reload
say "Autostart setup complete."
printf 'Turn on autostart in the dashboard, or run: node cli.js autostart on\n'
printf 'If impnlee Relay Deck is not started by systemd yet, start the service once:\n  sudo systemctl start relay-deck.service\n'
