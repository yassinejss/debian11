import json, pathlib, subprocess, sys
def die(m): sys.exit("userns: " + m)
def docker(*a): return subprocess.check_output(["docker", *a], text=True).strip()
p = pathlib.Path("/etc/docker/daemon.json")
try: cfg = json.loads(p.read_text()) if p.exists() else {}
except ValueError: die("daemon.json is not valid JSON")
if cfg.get("userns-remap") not in (None, "default"): die("a different userns-remap is configured")
want = {"userns-remap": "default", "data-root": "/var/lib/dwt-docker", "storage-driver": "overlay2", "features": {"containerd-snapshotter": False}}
if any(cfg.get(k) != v for k, v in want.items()):
    if docker("ps", "-aq") or docker("images", "-q") or docker("volume", "ls", "-q"):
        die("Docker already holds data that remapping would hide; use a fresh host")
    if p.exists(): pathlib.Path(str(p) + ".bak").write_text(p.read_text())
    p.parent.mkdir(exist_ok=True)
    p.write_text(json.dumps({**cfg, **want}, indent=2))
    subprocess.check_call(["systemctl", "restart", "docker"])
for f in ("/etc/subuid", "/etc/subgid"):
    rows = [(n, int(s), int(c)) for n, s, c in (l.split(":") for l in pathlib.Path(f).read_text().split())]
    mine = [r for r in rows if r[0] == "dockremap"]
    if len(mine) != 1: die(f + ": need exactly one dockremap range")
    _, start, count = mine[0]
    if start < 65536 or count < 65536: die(f + ": dockremap range too small or too low")
    if any(n != "dockremap" and s < start + count and start < s + c for n, s, c in rows): die(f + ": overlapping range")
if "name=userns" not in docker("info", "-f", "{{.SecurityOptions}}"): die("remapping is not active")
