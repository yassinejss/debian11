// Desired state lives in a root-only file, so the web app and database cannot inject recovery commands.
import fs from "node:fs";
export function createCore({ file, ensure, exec, startedAt }) {
  const st = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  const save = () => { fs.writeFileSync(file + ".new", JSON.stringify(st), { mode: 0o600 }); fs.renameSync(file + ".new", file); };
  const user = (id) => (st[id] ??= { procs: {} });
  let chain = Promise.resolve(); // one state change at a time
  const locked = (fn) => (...a) => { const p = chain.then(() => fn(...a)); chain = p.catch(() => {}); return p; };
  const alive = async (id, p) => p.boot === (await startedAt(id)) &&
    (await exec(id, ["bash", "-c", '[ "$(cut -d" " -f22 /proc/$1/stat)" = "$2" ] && ! grep -q "^State:.Z" /proc/$1/status', "_", String(p.pid), p.ticks])).code === 0;
  async function spawn(id, p) {
    const r = await exec(id, ["bash", "-c", 'cd "$3" || exit 1; setsid nohup bash -c "$1" >>"$2" 2>&1 </dev/null & echo "$! $(cut -d" " -f22 /proc/$!/stat)"', "_", p.command, p.log, p.cwd]);
    const [pid, ticks] = r.out.trim().split(" ");
    if (r.code || !/^\d+$/.test(pid) || !ticks) throw new Error("Process failed to start");
    Object.assign(p, { pid: Number(pid), ticks, boot: await startedAt(id), at: Date.now() });
  }
  const kill = async (id, p) => { if (await alive(id, p)) await exec(id, ["bash", "-c", 'kill -TERM -- -$1; sleep 2; kill -KILL -- -$1 2>/dev/null; true', "_", String(p.pid)]); };
  return {
    want: locked(async (id) => { user(id); save(); }),
    forget: locked(async (id) => { delete st[id]; save(); }),
    procStart: locked(async (id, o) => {
      if (!/^[A-Za-z0-9-]{1,64}$/.test(o.id) || typeof o.command !== "string") throw new Error("bad process");
      let p = Object.hasOwn(user(id).procs, o.id) ? user(id).procs[o.id] : null;
      if (p && (await alive(id, p))) return { pid: p.pid };
      p = { command: o.command, cwd: String(o.cwd ?? "/root"), log: String(o.log ?? "/tmp/proc.log"), policy: o.policy, max: Number(o.max) || 5, fails: 0 };
      await spawn(id, p); user(id).procs[o.id] = p; save(); return { pid: p.pid };
    }),
    procStop: locked(async (id, o) => {
      const p = Object.hasOwn(user(id).procs, o.id) ? user(id).procs[o.id] : null;
      if (p) { await kill(id, p); delete user(id).procs[o.id]; save(); }
      return {};
    }),
    reconcile: locked(async () => {
      for (const [id, u] of Object.entries(st)) {
        try {
          await ensure(id);
          for (const p of Object.values(u.procs)) {
            if (p.policy === "never" || (await alive(id, p))) continue;
            if (Date.now() - p.at > 600_000) p.fails = 0;
            if (p.fails >= p.max) continue;
            p.fails++;
            await spawn(id, p).catch((e) => console.error(id, e.message));
          }
        } catch (e) { console.error(id, e.message); }
      }
      save();
    }),
  };
}
