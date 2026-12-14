#!/usr/bin/env bash
# Two throwaway containers on dwt-net must not reach each other.
set -u
trap 'docker rm -f dwt-test-a dwt-test-b >/dev/null 2>&1' EXIT
for n in a b; do docker run -d --name dwt-test-$n --network dwt-net debian-11-terminal:latest >/dev/null || exit 1; done
sleep 3
A=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' dwt-test-a)
if docker exec dwt-test-b curl -s -m 3 -o /dev/null http://$A:7681/terminal/; then echo "FAIL b->a"; exit 1; fi
docker exec dwt-test-a curl -fsS -m 3 -o /dev/null http://127.0.0.1:7681/terminal/ || { echo INCONCLUSIVE; exit 1; }
IP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' dwt-test-b)
docker exec dwt-test-b curl -fsS -m 3 -o /dev/null http://127.0.0.1:7681/terminal/ || { echo "INCONCLUSIVE: ttyd down"; exit 1; }
if docker exec dwt-test-a curl -s -m 3 -o /dev/null http://$IP:7681/terminal/; then echo FAIL; exit 1; else echo PASS; fi
