#!/usr/bin/env bash
# Usage (root, fresh Ubuntu 24.04): bootstrap-vps.sh <domain>
set -euo pipefail
DOMAIN=${1:?app domain}
TERM_DOMAIN=${2:?terminal domain}
[ "$DOMAIN" != "$TERM_DOMAIN" ]
[ "$(uname -m)" = x86_64 ] || { echo "x86_64 required"; exit 1; }
apt-get update && apt-get install -y docker.io nginx certbot python3-certbot-nginx curl ca-certificates gnupg rsync e2fsprogs
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/nodesource.gpg
echo "deb [signed-by=/usr/share/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
apt-get update && apt-get install -y nodejs
apt-get install -y xfsprogs
# fixed-size XFS for Docker: caps all images and writable layers, and enables per-container quotas
if ! mountpoint -q /var/lib/dwt-docker; then
  [ -f /var/lib/dwt-docker.img ] || { fallocate -l 15G /var/lib/dwt-docker.img && mkfs.xfs -q /var/lib/dwt-docker.img; }
  mkdir -p /var/lib/dwt-docker
  grep -q dwt-docker.img /etc/fstab || echo "/var/lib/dwt-docker.img /var/lib/dwt-docker xfs loop,pquota 0 0" >> /etc/fstab
  mount /var/lib/dwt-docker
fi
install -d -m 711 /var/lib/dwt
python3 "$(dirname "$0")/setup-userns.py"
id dwt >/dev/null 2>&1 || useradd --system --user-group --home /opt/dwt --shell /usr/sbin/nologin dwt
id dwtgw >/dev/null 2>&1 || useradd --system --user-group --no-create-home --shell /usr/sbin/nologin dwtgw
docker network inspect dwt-net >/dev/null 2>&1 || docker network create -o com.docker.network.bridge.enable_icc=false dwt-net
net=$(docker network inspect -f '{{.Driver}} {{index .Options "com.docker.network.bridge.enable_icc"}}' dwt-net)
[ "$net" = "bridge false" ] || { echo "Unsafe existing dwt-net ($net). Remove it yourself, then rerun." >&2; exit 1; }
install -d -m 700 /etc/dwt
sed "s/__DOMAIN__/$DOMAIN/g;s/__TERM__/$TERM_DOMAIN/g" "$(dirname "$0")/../deploy/nginx.conf" > /etc/nginx/sites-available/dwt
ln -sf /etc/nginx/sites-available/dwt /etc/nginx/sites-enabled/dwt
nginx -t && systemctl reload nginx
echo "Next: fill /etc/dwt/env, run deploy-vps.sh, then certbot --nginx -d $DOMAIN -d $TERM_DOMAIN"
