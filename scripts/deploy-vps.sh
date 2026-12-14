#!/usr/bin/env bash
# Run as root from a checkout. Keeps the previous release in /opt/dwt.prev.
set -euo pipefail
cd "$(dirname "$0")/.."
test -s /etc/dwt/env
rm -rf /opt/dwt.new && rsync -a --exclude node_modules --exclude .next --exclude .git ./ /opt/dwt.new/
cd /opt/dwt.new
npm ci && npm run typecheck && npm test && (set -a; . /etc/dwt/env; set +a; npm run build)
docker build -t debian-11-terminal:latest .
chown -R root:dwt /opt/dwt.new && chmod -R g+rX /opt/dwt.new && chown -R dwt:dwt .next
rm -rf /opt/dwt.prev; [ ! -d /opt/dwt ] || mv /opt/dwt /opt/dwt.prev
mv /opt/dwt.new /opt/dwt
cp /opt/dwt/deploy/*.service /opt/dwt/deploy/*.timer /etc/systemd/system/
systemctl daemon-reload
(set -a; . /etc/dwt/env; set +a; node scripts/pin-users.mjs)
systemctl disable --now dwt-supervisor.timer 2>/dev/null || true
systemctl enable dwt-manager dwt-app dwt-gateway
systemctl restart dwt-manager dwt-app dwt-gateway
