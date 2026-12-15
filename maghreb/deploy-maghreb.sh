#!/usr/bin/env bash
# Usage: ./deploy-maghreb.sh <new maghreb dir> [--apply-migrations]
# Updates ONLY /opt/dwt/maghreb. Never touches Terminal code, env files or nginx. Run as root: ./deploy-maghreb.sh /path/to/new/maghreb
set -euo pipefail
SRC=${1:?path to the new maghreb/ folder}; DST=/opt/dwt/maghreb; ENVF=${MH_ENV:-/etc/dwt/maghreb.env}; B=/root/backup-$(date +%F-%H%M)
mkdir -p "$B"; tar czf "$B/maghreb.tgz" "$DST" 2>/dev/null || true; tar czf "$B/nginx.tgz" /etc/nginx
echo "Backup in $B (also export the Turso database before first migration)"
rsync -a --exclude node_modules --exclude 'env.example' "$SRC"/ "$DST"/
cd "$DST"; npm install --omit=dev
node --env-file="$ENVF" migrate.mjs --dry-run; node --env-file="$ENVF" preview-005.mjs
if [ "${2:-}" = "--apply-migrations" ]; then node --env-file="$ENVF" migrate.mjs; else echo "Migrations NOT applied. Review the lines above, then rerun with --apply-migrations."; fi
systemctl restart maghreb; sleep 2; systemctl is-active maghreb dwt-app dwt-manager dwt-gateway
nginx -t && echo "nginx config valid; reload manually when ready: systemctl reload nginx"
