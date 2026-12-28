import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { contentPolicy } from "../server/static.ts";

test("only the start-up script of the page may run inline", () => {
  const code = "start()", hash = crypto.createHash("sha256").update(code).digest("base64");
  const policy = contentPolicy(`<script type="module" src="/a.js"></script><script>${code}</script>`);
  assert.match(policy, new RegExp(`script-src 'self' 'sha256-${hash.replace(/[+/]/g, "\\$&")}'(;|$)`));
  assert.ok(!/script-src[^;]*unsafe/.test(policy));
  assert.match(policy, /object-src 'none'.*frame-ancestors 'none'/);
});
