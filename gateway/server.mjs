import http from "node:http";
const { TERMINAL_ORIGIN, APP_ORIGIN, SOCKET = "/run/dwt-gw/gw.sock", PORT = "3001" } = process.env;
if (!TERMINAL_ORIGIN || !APP_ORIGIN || TERMINAL_ORIGIN === APP_ORIGIN) throw new Error("Set distinct TERMINAL_ORIGIN and APP_ORIGIN");
const COOKIE = "__Host-dwt_term";
const sidOf = (req) => (req.headers.cookie ?? "").match(new RegExp(`(?:^|; )${COOKIE}=([\\w-]+)`))?.[1] ?? "";
function opts(req, path = req.url) {
  const headers = { ...req.headers, "x-terminal-session": sidOf(req) };
  delete headers.cookie; delete headers.authorization; delete headers["x-terminal-ticket"];
  return { socketPath: SOCKET, path, method: req.method, headers };
}
const exchange = (ticket) => new Promise((resolve) => {
  http.get({ socketPath: SOCKET, path: "/exchange", headers: { "x-terminal-ticket": ticket } }, (r) => {
    let d = ""; r.on("data", (c) => (d += c)); r.on("end", () => resolve(r.statusCode === 200 ? JSON.parse(d).sid : null));
  }).on("error", () => resolve(null));
});
const server = http.createServer(async (req, res) => {
  if (!["GET", "HEAD"].includes(req.method) && req.headers.origin !== TERMINAL_ORIGIN) return res.writeHead(403).end();
  if (req.url === "/exchange") return res.writeHead(404).end();
  const ticket = new URL(req.url, "http://x").searchParams.get("ticket");
  if (ticket && /^[\w-]+$/.test(ticket)) {
    const sid = await exchange(ticket);
    if (!sid && !sidOf(req)) return res.writeHead(401).end("Unauthorized");
    const set = sid ? { "set-cookie": `${COOKIE}=${sid}; Path=/; HttpOnly; Secure; SameSite=Strict` } : {};
    return res.writeHead(303, { ...set, location: "/terminal/", "referrer-policy": "no-referrer" }).end();
  }
  const up = http.request(opts(req), (r) => {
    delete r.headers["set-cookie"];
    res.writeHead(r.statusCode, { ...r.headers, "content-security-policy": `frame-ancestors ${APP_ORIGIN}`, "x-content-type-options": "nosniff" }); r.pipe(res);
  });
  up.on("error", () => res.writeHead(502).end()); req.pipe(up);
});
server.on("upgrade", (req, sock, head) => {
  sock.on("error", () => {});
  if (req.headers.origin !== TERMINAL_ORIGIN || !sidOf(req)) return sock.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
  const up = http.request(opts(req));
  up.on("response", () => sock.end("HTTP/1.1 401 Unauthorized\r\n\r\n"));
  up.on("upgrade", (r, upstream, uhead) => {
    let h = "HTTP/1.1 101 Switching Protocols\r\n";
    for (let i = 0; i < r.rawHeaders.length; i += 2) h += `${r.rawHeaders[i]}: ${r.rawHeaders[i + 1]}\r\n`;
    sock.write(h + "\r\n"); sock.write(uhead); upstream.write(head); upstream.pipe(sock).pipe(upstream);
    sock.on("close", () => upstream.destroy()); upstream.on("close", () => sock.destroy());
  });
  up.on("error", () => sock.destroy()); up.end();
});
server.listen(Number(PORT), "127.0.0.1");
