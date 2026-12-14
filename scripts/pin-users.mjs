// Run as root. Copies password hashes to a file the web app cannot write. Review the list before trusting it.
import fs from "node:fs";
import { createClient } from "@libsql/client";
const db = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });
const { rows } = await db.execute("SELECT id, username, password_hash, is_admin FROM users WHERE is_active=1");
const pins = Object.fromEntries(rows.map((r) => [String(r.username).toLowerCase(), { id: String(r.id), hash: String(r.password_hash), isAdmin: !!Number(r.is_admin) }]));
fs.writeFileSync("/var/lib/dwt/pins.json", JSON.stringify(pins), { mode: 0o600 });
console.log(Object.entries(pins).map(([n, p]) => `${n}${p.isAdmin ? " (ADMIN)" : ""}`).join("\n"));
