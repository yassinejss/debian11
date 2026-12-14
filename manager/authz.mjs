import { createHash } from "node:crypto";
const sha = (t) => createHash("sha256").update(t).digest("hex");
const ADMIN_OPS = new Set(["stop", "remove"]);
// Identity comes only from a token registered after the manager checked the password itself.
export function createAuthz(now = Date.now) {
  const sessions = new Map();
  return {
    register(token, user) { sessions.set(sha(token), { ...user, expires: now() + 24 * 3600_000 }); },
    revoke(token) { sessions.delete(sha(token)); },
    revokeUser(id) { for (const [k, v] of sessions) if (v.id === id) sessions.delete(k); },
    authorize(op, token, target) {
      const s = typeof token === "string" ? sessions.get(sha(token)) : null;
      if (!s || s.expires < now()) throw new Error("Sign in again");
      if (target === undefined || target === s.id) return s.id;
      if (s.isAdmin && ADMIN_OPS.has(op)) return target;
      throw new Error("Forbidden");
    },
  };
}
