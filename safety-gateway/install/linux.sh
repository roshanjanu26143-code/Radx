#!/usr/bin/env bash
# Installs the RADX safety gateway on 64-bit Ubuntu or Debian as a service that starts with the computer.
#   curl -fsSL https://raw.githubusercontent.com/roshanjanu26143-code/Radx/main/safety-gateway/install/linux.sh | sudo bash
# RADX_CODE=...  pairing code, otherwise it asks    RADX_SOURCE=folder  use this copy instead of downloading    RADX_REMOVE=1  uninstall
set -euo pipefail
app=/opt/radx-safety state=/var/lib/radx-safety unit=/etc/systemd/system/radx-safety.service
say() { printf '\n%s\n' "$*"; }
[ "$(id -u)" = 0 ] || { echo "Run this with sudo."; exit 1; }
if [ -n "${RADX_REMOVE:-}" ]; then
  systemctl disable --now radx-safety 2>/dev/null || true
  rm -rf "$app" "$unit"; systemctl daemon-reload
  say "The program is removed. Its key and sign-in are still in $state. Also remove the gateway in Acadamix."; exit 0
fi
command -v apt-get >/dev/null || { echo "This installer is for Ubuntu and Debian. See the README for Docker."; exit 1; }
say "1 of 4  Installing what the program needs"
apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -yq --no-install-recommends ffmpeg python3-venv curl ca-certificates
source="${RADX_SOURCE:-}"
if [ -z "$source" ]; then
  tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
  curl -fsSL https://codeload.github.com/roshanjanu26143-code/Radx/tar.gz/refs/heads/main | tar -xz -C "$tmp" --strip-components=1 --wildcards '*/safety-gateway'
  source="$tmp/safety-gateway"
fi
say "2 of 4  Installing the program"
systemctl stop radx-safety 2>/dev/null || true
python3 -m venv --clear "$app"
"$app/bin/pip" install -q --disable-pip-version-check "$source"
id radx-safety >/dev/null 2>&1 || useradd --system --home-dir "$state" --shell /usr/sbin/nologin radx-safety
install -d -m 700 -o radx-safety -g radx-safety "$state"
me() { runuser -u radx-safety -- env RADX_STATE="$state" "$app/bin/radx-safety" "$@"; }
say "3 of 4  Preparing the AI (downloads about 600 MB once) and testing this computer"
me check
if ! [ -f "$state/account.json" ]; then
  code="${RADX_CODE:-}"
  if [ -z "$code" ]; then
    say "In Acadamix open Campus Safety > Camera Management > Add gateway and create a pairing code."
    read -r -p "Pairing code: " code < /dev/tty
  fi
  me pair "$code"
fi
say "4 of 4  Starting"
cat > "$unit" <<U
[Unit]
Description=RADX safety gateway
After=network-online.target
Wants=network-online.target

[Service]
User=radx-safety
Environment=RADX_STATE=$state
ExecStart=$app/bin/radx-safety run
Restart=always
RestartSec=10
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectControlGroups=yes
ReadWritePaths=$state
CapabilityBoundingSet=

[Install]
WantedBy=multi-user.target
U
systemctl daemon-reload; systemctl enable --now radx-safety
sleep 5; systemctl is-active --quiet radx-safety || { journalctl -u radx-safety -n 20 --no-pager; exit 1; }
say "Done. The gateway shows as online in Acadamix within a minute. Add the cameras there."
