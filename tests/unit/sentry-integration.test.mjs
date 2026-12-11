import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL, fileURLToPath } from "node:url";
import http from "node:http";
import { containsSensitive } from "../../lib/ev-scrub.mjs";

// אינטגרציה חיה־מקומית (גל 1): מריץ את קוד הייצור האמיתי של data-sync מול
// שרת ingest מקומי שמדמה את Sentry — ומוכיח ששגיאת 500 אמיתית מה־handler
// מגיעה כמעטפה מנוקה, ובלי DSN אין שום דיווח ושום שינוי התנהגות.

const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");
const dir = mkdtempSync(join(tmpdir(), "ev-sentry-int-"));
mkdirSync(join(dir, "_shared"), { recursive: true });
mkdirSync(join(dir, "api"), { recursive: true });
mkdirSync(join(dir, "lib"), { recursive: true });
const copyAs = (from, to) => {
  const src = readFileSync(join(root, from), "utf8")
    .replaceAll("../_shared/wevo.js", "../_shared/wevo.mjs")
    .replaceAll("../../lib/ev-sentry.mjs", "../lib/ev-sentry.mjs");
  writeFileSync(join(dir, to), src);
};
copyAs("functions/_shared/wevo.js", "_shared/wevo.mjs");
copyAs("lib/ev-sentry.mjs", "lib/ev-sentry.mjs");
copyAs("lib/ev-scrub.mjs", "lib/ev-scrub.mjs");
copyAs("functions/api/data-sync.js", "api/data-sync.mjs");
const ds = await import(pathToFileURL(join(dir, "api/data-sync.mjs")).href);
rmSync(dir, { recursive: true, force: true });

// KV שמתפוצץ בכתיבה עם הודעה נושאת קנריות — שגיאה בלי status (=500)
function explodingKv() {
  return {
    async get() { return null; },
    async put() { throw new Error("KV exploded for user@example.com password=hunter2"); },
    async delete() {},
    async list() { return { keys: [], list_complete: true }; },
  };
}

describe("אינטגרציית Sentry מול handler אמיתי (data-sync)", () => {
  let server;
  let hits;
  let dsn;

  beforeEach(async () => {
    hits = [];
    server = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        hits.push({ url: req.url, body: Buffer.concat(chunks).toString("utf8") });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end("{}");
      });
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    dsn = `http://0123456789abcdef0123456789abcdef@127.0.0.1:${server.address().port}/4567890`;
  });

  afterEach(async () => {
    await new Promise((r) => server.close(r));
  });

  function makeContext(env) {
    let pending = null;
    const request = new Request("http://local/api/data-sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "setup", pin: "123456" }),
    });
    return {
      ctx: { request, env, waitUntil(p) { pending = p; } },
      flushed: async () => { if (pending) await pending; },
    };
  }

  it("שגיאת 500 מה־handler מגיעה ל־ingest כמעטפה מנוקה", async () => {
    const { ctx, flushed } = makeContext({ SENTRY_DSN: dsn, EV_BACKUP: explodingKv() });
    const res = await ds.onRequestPost(ctx);
    assert.equal(res.status, 500);
    await flushed();
    assert.equal(hits.length, 1);
    assert.ok(hits[0].url.startsWith("/api/4567890/envelope/"));
    const payload = JSON.parse(hits[0].body.split("\n")[2]);
    assert.equal(payload.tags.api_route, "data-sync");
    assert.equal(containsSensitive(payload), false);
    assert.ok(!hits[0].body.includes("hunter2"));
    assert.ok(!hits[0].body.includes("user@example.com"));
  });

  it("בלי DSN: אותה תשובת 500 בדיוק, ואפס פניות ל־ingest", async () => {
    const { ctx, flushed } = makeContext({ EV_BACKUP: explodingKv() });
    const res = await ds.onRequestPost(ctx);
    assert.equal(res.status, 500);
    await flushed();
    assert.equal(hits.length, 0);
  });

  it("שגיאת 4xx מכוונת (PIN קצר) לא מדווחת גם עם DSN", async () => {
    let pending = null;
    const request = new Request("http://local/api/data-sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "setup", pin: "123" }),
    });
    const kv = {
      async get() { return null; },
      async put() {},
      async delete() {},
      async list() { return { keys: [], list_complete: true }; },
    };
    const res = await ds.onRequestPost({ request, env: { SENTRY_DSN: dsn, EV_BACKUP: kv }, waitUntil(p) { pending = p; } });
    assert.equal(res.status, 400);
    if (pending) await pending;
    assert.equal(hits.length, 0);
  });
});
