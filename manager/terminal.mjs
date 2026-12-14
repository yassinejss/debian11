// The only path from the gateway to a terminal: the manager issues tickets and picks the port.
import http from "node:http";
import { randomBytes } from "node:crypto";
export function createTerminal({ authz, portOf, now = Date.now }) {
  const tickets = new Map(), sids = new Map();
  const rand = () => randomBytes(32).toString("base64url");
  function userOf(sid) {
    const token = sids.get(sid);
    try { return authz.authorize("port", token); } catch { sids.delete(sid); return null; }
  }
  const target = async (req) => {
    const id = userOf(req.headers["x-terminal-session"]);
    if (!id) return null;
    const headers = { ...req.headers }; delete headers["x-terminal-session"];
    return { id, opts: { host: "127.0.0.1", port: await portOf(id), path: req.url, method: req.method, headers } };
  };
  const server = http.createServer(async (req, res) => {
    if (req.url === "/exchange") {
      const t = tickets.get(req.headers["x-terminal-ticket"]); tickets.delete(req.headers["x-terminal-ticket"]);
      if (!t || t.expires < now()) return res.writeHead(401).end();
      const sid = rand(); sids.set(sid, t.token); return res.end(JSON.stringify({ sid }));
    }
    const t = await target(req).catch(() => null);
    if (!t) return res.writeHead(401).end("Unauthorized");
    const up = http.request(t.opts, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on("error", () => res.writeHead(502).end()); req.pipe(up);
  });
  server.on("upgrade", async (req, sock, head) => {
    sock.on("error", () => {});
    const t = await target(req).catch(() => null);
    if (!t) return sock.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
    const up = http.request(t.opts);
    up.on("upgrade", (r, upstream, uhead) => {
      let h = "HTTP/1.1 101 Switching Protocols\r\n";
      for (let i = 0; i < r.rawHeaders.length; i += 2) h += `${r.rawHeaders[i]}: ${r.rawHeaders[i + 1]}\r\n`;
      sock.write(h + "\r\n"); sock.write(uhead); upstream.write(head); upstream.pipe(sock).pipe(upstream);
      const timer = setInterval(() => { if (!userOf(req.headers["x-terminal-session"])) sock.destroy(); }, 5000);
      sock.on("close", () => { clearInterval(timer); upstream.destroy(); }); upstream.on("error", () => sock.destroy());
    });
    up.on("error", () => sock.destroy()); up.end();
  });
  return { server, ticket(token) { authz.authorize("port", token); const id = rand(); tickets.set(id, { token, expires: now() + 30_000 }); return id; } };
}
