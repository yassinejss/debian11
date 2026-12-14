#!/usr/bin/env bash
# Root, on a disposable deployed VPS. Reboot recovery is manual: start a process in the UI, reboot, check it.
fail=0; t() { if eval "$2" >/dev/null 2>&1; then echo "PASS $1"; else echo "FAIL $1"; fail=1; fi; }
trap 'docker rm -f dwt-q >/dev/null 2>&1' EXIT
docker run -d --name dwt-q --network dwt-net --storage-opt size=2G -p 127.0.0.1::7681 debian-11-terminal:latest >/dev/null || exit 1
sleep 3; PORT=$(docker port dwt-q 7681/tcp | cut -d: -f2)
t "root reaches ttyd" "curl -fs -m 3 http://127.0.0.1:$PORT/terminal/"
for u in dwt dwtgw; do t "firewall blocks $u" "! runuser -u $u -- curl -s -m 3 http://127.0.0.1:$PORT/terminal/"; done
t "gateway cannot open manager socket" "! runuser -u dwtgw -- test -w /run/dwt/manager.sock"
t "writable layer quota" "! docker exec dwt-q dd if=/dev/zero of=/var/big bs=1M count=3000"
exit $fail
