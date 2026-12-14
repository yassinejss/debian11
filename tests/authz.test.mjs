import test from "node:test";
import assert from "node:assert";
import { createAuthz } from "../manager/authz.mjs";
let t = 0; const a = createAuthz(() => t);
a.register("tokA", { id: "A" }); a.register("tokAdmin", { id: "R", isAdmin: true });
test("A cannot touch B", () => { for (const op of ["exec", "port", "ensure", "stop", "remove", "state"]) assert.throws(() => a.authorize(op, "tokA", "B"), /Forbidden/); });
test("unknown or forged token refused", () => { for (const tok of ["forged", undefined]) assert.throws(() => a.authorize("exec", tok, "B")); });
test("admin may stop but not exec", () => { assert.equal(a.authorize("stop", "tokAdmin", "B"), "B"); assert.throws(() => a.authorize("exec", "tokAdmin", "B")); });
test("expiry", () => { t = 25 * 3600_000; assert.throws(() => a.authorize("exec", "tokA")); });
