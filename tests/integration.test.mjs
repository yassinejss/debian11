import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import http from "node:http";
import { spawn } from "node:child_process";
import { createCore } from "../manager/core.mjs";
import { createAuthz } from "../manager/authz.mjs";
import { createTerminal } from "../manager/terminal.mjs";
const dir = fs.mkdtempSync("/tmp/dwt-");
// Real bash processes stand in for the container; "boot" simulates a container restart.
let boot = "1", starts = 0;
const exec = (_id, [cmd, ...args]) => new Promise((res) => { const c = spawn(cmd, args); let out = ""; c.stdout.on("data", (d) => (out += d)); c.on("exit", (code) => res({ code, out })); });
const make = () => createCore({ file: `${dir}/state.json`, exec, startedAt: async () => boot, ensure: async () => { starts++; } });
test("recovery survives manager and container restart; stop is respected", async () => {
  const o = { id: "p1", command: "sleep 60", cwd: dir, log: `${dir}/log`, policy: "always" };
  const first = await make().procStart("A", o);
  const core = make(); await core.reconcile(); // manager restarted
  assert.equal((await core.procStart("A", o)).pid, first.pid);
  process.kill(-first.pid); boot = "2"; await core.reconcile();
  const second = (await core.procStart("A", o)).pid;
  assert.notEqual(second, first.pid); assert.ok(starts >= 2);
  await core.procStop("A", o); await core.reconcile();
  assert.throws(() => process.kill(-second, 0));
  assert.deepEqual(JSON.parse(fs.readFileSync(`${dir}/state.json`)).A.procs, {});
});
test("gateway reaches only the ticket owner's terminal", async () => {
  const box = async (n) => { const s = http.createServer((q, r) => r.end(n)); await new Promise((r) => s.listen(0, "127.0.0.1", r)); s.unref(); return s.address().port; };
  const ports = { A: await box("A"), B: await box("B") };
  const authz = createAuthz(); authz.register("ta", { id: "A" }); authz.register("tb", { id: "B" });
  const term = createTerminal({ authz, portOf: async (id) => ports[id] });
  await new Promise((r) => term.server.listen(`${dir}/gw.sock`, r));
  const gw = spawn("node", ["gateway/server.mjs"], { env: { ...process.env, PORT: "3998", SOCKET: `${dir}/gw.sock`, APP_ORIGIN: "https://a.test", TERMINAL_ORIGIN: "https://t.test" }, stdio: "inherit" });
  await new Promise((r) => setTimeout(r, 700));
  const get = (path, headers = {}) => new Promise((res, rej) => http.get({ port: 3998, path, headers }, (r) => { let d = ""; r.on("data", (c) => (d += c)); r.on("end", () => res({ code: r.statusCode, h: r.headers, d })); }).on("error", rej));
  try {
    assert.throws(() => term.ticket("forged"));
    assert.equal((await get("/terminal/", { "x-terminal-session": "guess" })).code, 401);
    const t = term.ticket("ta"), r = await get(`/terminal/?ticket=${t}`);
    assert.equal((await get(`/terminal/?ticket=${t}`)).code, 401);
    const cookie = r.h["set-cookie"][0].split(";")[0];
    assert.equal((await get("/terminal/", { cookie })).d, "A");
    const ws = await get("/terminal/ws", { cookie, connection: "Upgrade", upgrade: "websocket", origin: "https://a.test" });
    assert.equal(ws.code, 401);
    authz.revoke("ta");
    assert.equal((await get("/terminal/", { cookie })).code, 401);
  } finally { gw.kill(); term.server.close(); term.server.closeAllConnections(); }
});
