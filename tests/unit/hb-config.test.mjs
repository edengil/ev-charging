import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL, fileURLToPath } from "node:url";

// functions/ נכתבו כ־ESM אך package.json הוא commonjs — אותו דפוס העתקה כמו tariff-alert.test.mjs
const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");
const dir = mkdtempSync(join(tmpdir(), "ev-hbconfig-"));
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
copyAs("functions/api/hb-config.js", "api/hb-config.mjs");
const hb = await import(pathToFileURL(join(dir, "api/hb-config.mjs")).href);
rmSync(dir, { recursive: true, force: true });

function ctx(env, method = "GET") {
  return { env, request: new Request("https://eden-ev-charge.pages.dev/api/hb-config", { method }) };
}

describe("hb-config — hbConfigBody", () => {
  it("מפתח מוגדר: מוחזר מנורמל (trim)", () => {
    assert.deepEqual(hb.hbConfigBody({ HONEYBADGER_API_KEY: "  hb-key-1  " }), { ok: true, hbKey: "hb-key-1" });
  });

  it("בלי סוד / ערך לא־מחרוזתי / env חסר: hbKey null", () => {
    assert.deepEqual(hb.hbConfigBody({}), { ok: true, hbKey: null });
    assert.deepEqual(hb.hbConfigBody({ HONEYBADGER_API_KEY: 42 }), { ok: true, hbKey: null });
    assert.deepEqual(hb.hbConfigBody({ HONEYBADGER_API_KEY: "   " }), { ok: true, hbKey: null });
    assert.deepEqual(hb.hbConfigBody(undefined), { ok: true, hbKey: null });
    assert.deepEqual(hb.hbConfigBody(null), { ok: true, hbKey: null });
  });

  it("אין דליפת env: סודות אחרים בסביבה לא מופיעים בגוף", () => {
    const body = hb.hbConfigBody({
      HONEYBADGER_API_KEY: "hb-key-1",
      SENTRY_DSN: "https://sekrit@sentry.example/1",
      EV_WATCH_KEY: "watch-key-secret",
      VAPID_PRIVATE_JWK: "jwk-secret",
    });
    assert.deepEqual(Object.keys(body).sort(), ["hbKey", "ok"]);
    const s = JSON.stringify(body);
    for (const canary of ["sekrit", "watch-key-secret", "jwk-secret"]) {
      assert.ok(!s.includes(canary), "דלף: " + canary);
    }
  });
});

describe("hb-config — onRequest", () => {
  it("GET: ‏200, גוף תקין, כותרת מטמון של שעה", async () => {
    const res = await hb.onRequest(ctx({ HONEYBADGER_API_KEY: "hb-key-1" }));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, hbKey: "hb-key-1" });
    assert.equal(res.headers.get("Cache-Control"), "public, max-age=3600");
  });

  it("GET בלי סוד: ‏200 עם hbKey null (הלקוח נשאר no-op)", async () => {
    const res = await hb.onRequest(ctx({}));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, hbKey: null });
  });

  it("POST: ‏405", async () => {
    const res = await hb.onRequest(ctx({ HONEYBADGER_API_KEY: "hb-key-1" }, "POST"));
    assert.equal(res.status, 405);
  });

  it("OPTIONS: ‏204", async () => {
    const res = await hb.onRequest(ctx({}, "OPTIONS"));
    assert.equal(res.status, 204);
  });
});
