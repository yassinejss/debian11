#!/usr/bin/env bash
# Read-only. Prints no secrets. Shows why Terminal may return Unauthorized.
echo "== services"; systemctl is-active dwt-app dwt-manager dwt-gateway maghreb 2>&1
echo "== recent auth-related errors"; for s in dwt-app dwt-manager dwt-gateway; do echo "-- $s"; journalctl -u $s -n 40 --no-pager 2>/dev/null | grep -iE 'unauthor|no such table|mh_|sqlite|auth' | cut -c1-180 | tail -5; done
echo "== does deployed Terminal auth code still reference Maghreb tables? (should print nothing)"; grep -n "mh_" /opt/dwt/src/lib/auth.ts 2>/dev/null
echo "== nginx: which file defines which server_name (look for duplicates)"; nginx -T 2>/dev/null | awk '/^# configuration file/{f=$4} /^\s*server_name/{print f": "$0}'
echo "== enabled site files"; ls -l /etc/nginx/sites-enabled /etc/nginx/conf.d 2>/dev/null
echo "== gateway socket used for ticket exchange"; ls -l /run/dwt-gw/ 2>&1 | head -3
echo "== exchange reachable? (any HTTP code such as 401/404 is fine; 000 means the manager socket is down)"; curl -s -o /dev/null -w '%{http_code}\n' --unix-socket /run/dwt-gw/gw.sock http://x/exchange -H 'x-terminal-ticket: invalid'
echo "== public endpoints (no cookies sent; 'Unauthorized' on /terminal/ is EXPECTED when opened directly, without the ticket from the main site)"
curl -s -o /dev/null -w 'main site: %{http_code}\n' https://ysnix4.dpdns.org/; curl -s -o /dev/null -w 'terminal host: %{http_code}\n' https://terminal.ysnix4.dpdns.org/terminal/
