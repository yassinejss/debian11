// Root service with a fixed set of operations. Callers never pass Docker flags.
import http from "node:http";
import fs from "node:fs";
import { execFile } from "node:child_process";
import argon2 from "argon2";
import { createAuthz } from "./authz.mjs";
import { createCore } from "./core.mjs";
import { createTerminal } from "./terminal.mjs";
const authz = createAuthz(), fails = new Map();
const pins = () => JSON.parse(fs.readFileSync("/var/lib/dwt/pins.json", "utf8"));
const SOCK = "/run/dwt/manager.sock", DISKS = "/var/lib/dwt/disks", MNT = "/var/lib/dwt/mnt";
const run = (cmd, args, timeout = 120000) => new Promise((res) =>
  execFile(cmd, args, { timeout, maxBuffer: 16 << 20 }, (e, out, err) =>
    res({ code: e ? (typeof e.code === "number" ? e.code : 1) : 0, out: String(out), err: String(err) })));
const must = async (c, a) => { const r = await run(c, a); if (r.code) throw new Error(`${c} ${a[0]}: ${r.err.slice(0, 200)}`); return r.out.trim(); };
const state = async (n) => (await run("docker", ["inspect", "-f", "{{.State.Status}}", n])).out.trim();

const MAX_GB = Number(process.env.DWT_MAX_DISK_GB ?? 16), KEEP_FREE_GB = 10;
let chain = Promise.resolve(); // serialize, so two users cannot both pass the capacity check
const disk = (...a) => { const p = chain.then(() => makeDisk(...a)); chain = p.catch(() => {}); return p; };
function checkCapacity(size) {
  const used = fs.readdirSync(DISKS).reduce((n, f) => n + fs.statSync(`${DISKS}/${f}`).size, 0) / 2 ** 30;
  const s = fs.statfsSync(DISKS), free = (s.bavail * s.bsize) / 2 ** 30;
  if (used + parseInt(size) > MAX_GB || free - parseInt(size) < KEEP_FREE_GB) throw new Error("Server storage capacity reached");
}
async function makeDisk(name, kind, size) { // fixed-size ext4 image = hard quota
  const img = `${DISKS}/${name}-${kind}.img`, dir = `${MNT}/${name}-${kind}`;
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(img)) {
    checkCapacity(size);
    await must("truncate", ["-s", size, `${img}.new`]);
    await must("mkfs.ext4", ["-q", "-F", "-m", "0", `${img}.new`]);
    fs.renameSync(`${img}.new`, img);
  }
  if ((await run("mountpoint", ["-q", dir])).code) await must("mount", ["-o", "loop,nosuid,nodev", img, dir]);
  const base = Number(fs.readFileSync("/etc/subuid", "utf8").match(/^dockremap:(\d+)/m)[1]);
  fs.chownSync(dir, base, base);
  return dir;
}
const ops = {
  async ensure(name) {
    const root = await disk(name, "root", "3G"), ws = await disk(name, "workspace", "5G");
    const s = await state(name);
    const icc = await must("docker", ["network", "inspect", "-f", '{{index .Options "com.docker.network.bridge.enable_icc"}}', "dwt-net"]);
    if (icc !== "false") throw new Error("dwt-net allows inter-container traffic");
    if (s === "running") return { started: false };
    if (s) await must("docker", ["start", name]);
    else await must("docker", ["run", "-d", "--name", name, "--hostname", "debian", "--init",
      "--restart", "no", // the supervisor starts containers, after disks are mounted
      "--network", "dwt-net", "--storage-opt", "size=2G", "--memory", "2g", "--memory-swap", "2g", "--cpus", "1.5", "--pids-limit", "512",
      "--log-opt", "max-size=5m", "--log-opt", "max-file=2", "--tmpfs", "/tmp:size=256m,exec",
      "--cap-drop", "ALL", ...["CHOWN", "DAC_OVERRIDE", "FOWNER", "FSETID", "SETUID", "SETGID", "KILL", "NET_RAW"].flatMap((c) => ["--cap-add", c]),
      "--security-opt", "no-new-privileges", "-p", "127.0.0.1::7681",
      "-v", `${root}:/root`, "-v", `${ws}:/workspace`, "debian-11-terminal:latest"]);
    return { started: true };
  },
  state: async (name) => ({ state: await state(name) }),
  port: async (name) => ({ port: Number((await must("docker", ["port", name, "7681/tcp"])).split("\n")[0].split(":").pop()) }),
  async exec(name, b) {
    if (typeof b.cmd !== "string" || !Array.isArray(b.args)) throw new Error("bad exec");
    const env = Object.entries(b.env ?? {}).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
    return run("docker", ["exec", "-w", String(b.cwd ?? "/root"), ...env, name, b.cmd, ...b.args.map(String)], Math.min(b.timeoutMs ?? 120000, 300000));
  },
  async stop(name) { if (await state(name)) await must("docker", ["stop", name]); return {}; },
  async remove(name) { // disk images are kept
    if (await state(name)) await must("docker", ["rm", "-f", name]);
    for (const k of ["root", "workspace"]) await run("umount", [`${MNT}/${name}-${k}`]);
    return {};
  },
};
const queue = new Map(); // one operation at a time per user, except exec
fs.mkdirSync(MNT, { recursive: true, mode: 0o711 }); fs.mkdirSync(DISKS, { recursive: true, mode: 0o700 });
fs.rmSync(SOCK, { force: true });
http.createServer(async (req, res) => {
  try {
    let raw = ""; for await (const c of req) { raw += c; if (raw.length > 8e6) throw new Error("too large"); }
    const b = JSON.parse(raw), op = req.url.slice(1);
    if (!(Object.hasOwn(ops, op) || ["ticket", "procStart", "procStop"].includes(op)) || (b.userId !== undefined && !/^[A-Za-z0-9-]{1,64}$/.test(b.userId))) throw new Error("bad request");
    const userId = authz.authorize(op, b.session, b.userId);
    if (op === "remove" || (op === "stop" && userId !== authz.authorize(op, b.session))) authz.revokeUser(userId);
    const name = `dwt-${userId}`;
    let p;
    if (op === "ensure") await core.want(userId);
    if (op === "stop" || op === "remove") await core.forget(userId);
    if (op === "ticket") p = { ticket: term.ticket(b.session) };
    else if (op === "procStart" || op === "procStop") p = core[op](userId, b);
    else if (op === "exec") p = ops.exec(name, b);
    else { p = (queue.get(name) ?? Promise.resolve()).catch(() => {}).then(() => ops[op](name, b)); queue.set(name, p); }
    res.end(JSON.stringify(await p));
  } catch (e) { res.writeHead(400).end(JSON.stringify({ error: e.message })); }
}).listen(SOCK, () => fs.chmodSync(SOCK, 0o660));

// Login front: nginx sends /api/auth/login and logout here. Only a correct password registers a session.
http.createServer(async (req, res) => {
  try {
    let body = ""; for await (const c of req) { body += c; if (body.length > 4096) throw new Error("too large"); }
    const login = req.url === "/api/auth/login";
    let user;
    if (login) {
      const { username, password } = JSON.parse(body), key = String(username).trim().toLowerCase();
      const f = fails.get(key);
      if (f && f.n >= 5 && Date.now() - f.at < 900_000) return res.writeHead(429).end();
      const all = pins();
      user = Object.hasOwn(all, key) ? all[key] : null;
      if (!user || !(await argon2.verify(user.hash, String(password)))) {
        fails.set(key, { n: (f?.n ?? 0) + 1, at: Date.now() });
        return res.writeHead(401, { "content-type": "application/json" }).end('{"error":"Invalid credentials"}');
      }
      fails.delete(key);
    } else if (req.url !== "/api/auth/logout") return res.writeHead(404).end();
    const up = http.request({ host: "127.0.0.1", port: 3000, path: req.url, method: req.method, headers: req.headers }, (r) => {
      const token = (login ? String(r.headers["set-cookie"]) : String(req.headers.cookie)).match(/dwt_session=([^;,]+)/)?.[1];
      if (token) login ? authz.register(decodeURIComponent(token), user) : authz.revoke(decodeURIComponent(token));
      res.writeHead(r.statusCode, r.headers); r.pipe(res);
    });
    up.on("error", () => res.writeHead(502).end()); up.end(body);
  } catch { res.writeHead(400).end(); }
}).listen(3002, "127.0.0.1");

const core = createCore({
  file: "/var/lib/dwt/state.json",
  ensure: (id) => ops.ensure(`dwt-${id}`),
  exec: (id, cmd) => run("docker", ["exec", `dwt-${id}`, ...cmd]),
  startedAt: async (id) => (await run("docker", ["inspect", "-f", "{{.State.StartedAt}}", `dwt-${id}`])).out.trim(),
});
const term = createTerminal({ authz, portOf: async (id) => (await ops.port(`dwt-${id}`)).port });
const gid = Number((await must("id", ["-g", "dwtgw"])));
fs.mkdirSync("/run/dwt-gw", { recursive: true }); fs.chownSync("/run/dwt-gw", 0, gid); fs.chmodSync("/run/dwt-gw", 0o750);
fs.rmSync("/run/dwt-gw/gw.sock", { force: true });
term.server.listen("/run/dwt-gw/gw.sock", () => { fs.chownSync("/run/dwt-gw/gw.sock", 0, gid); fs.chmodSync("/run/dwt-gw/gw.sock", 0o660); });
const loop = () => core.reconcile().finally(() => setTimeout(loop, 30000));
loop();
