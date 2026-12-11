import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL, fileURLToPath } from "node:url";

// functions/ נכתבו כ־ESM אך package.json הוא commonjs — אותו דפוס העתקה כמו data-sync.test.mjs
const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");
const dir = mkdtempSync(join(tmpdir(), "ev-tariffalert-"));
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
copyAs("functions/api/tariff-alert.js", "api/tariff-alert.mjs");
const ta = await import(pathToFileURL(join(dir, "api/tariff-alert.mjs")).href);
rmSync(dir, { recursive: true, force: true });

const VALID = {
  id: "wevo:0.81/0.81/1020-1380->0.86/0.81/1020-1380",
  oldPeak: 0.81, oldOff: 0.81, newPeak: 0.86, newOff: 0.81,
  oldPeakStartMin: 1020, oldPeakEndMin: 1380,
  newPeakStartMin: 1020, newPeakEndMin: 1380,
  peakChanged: true, offChanged: false, winChanged: false,
  detectedAt: 1796000000000
};

describe("validateTariffAlert — אימות צורת רשומה", () => {
  it("רשומה תקינה עוברת ומנורמלת לשדות המוכרים בלבד", () => {
    const a = ta.validateTariffAlert({ ...VALID, junk: "x", password: "no" });
    assert.equal(a.id, VALID.id);
    assert.equal(a.newPeak, 0.86);
    assert.equal(a.peakChanged, true);
    assert.equal(a.test, false);
    assert.equal("junk" in a, false);
    assert.equal("password" in a, false);
  });

  it("תעריפים פסולים נדחים (0, שלילי, ענק, לא־מספר)", () => {
    for (const bad of [0, -1, 999, "x", NaN, null]) {
      assert.equal(ta.validateTariffAlert({ ...VALID, newPeak: bad }), null, `newPeak=${bad}`);
    }
  });

  it("מזהה בלי קידומת wevo או ארוך מדי נדחה", () => {
    assert.equal(ta.validateTariffAlert({ ...VALID, id: "other:1" }), null);
    assert.equal(ta.validateTariffAlert({ ...VALID, id: "wevo:" + "a".repeat(300) }), null);
    assert.equal(ta.validateTariffAlert({ ...VALID, id: 42 }), null);
  });

  it("חלון: null חוקי, שדה חסר = אין חלון, 2880 חוקי, 2881 ושבר פסולים", () => {
    assert.notEqual(ta.validateTariffAlert({ ...VALID, newPeakStartMin: null }), null);
    const missing = { ...VALID };
    delete missing.newPeakEndMin;
    assert.equal(ta.validateTariffAlert(missing).newPeakEndMin, null);
    assert.notEqual(ta.validateTariffAlert({ ...VALID, newPeakEndMin: 2880 }), null);
    assert.equal(ta.validateTariffAlert({ ...VALID, newPeakEndMin: 2881 }), null);
    assert.equal(ta.validateTariffAlert({ ...VALID, newPeakEndMin: 12.5 }), null);
  });

  it("חלון הפוך או ריק (סיום ≤ התחלה) וחלון שמתחיל אחרי חצות — פסולים", () => {
    assert.equal(ta.validateTariffAlert({ ...VALID, newPeakStartMin: 1380, newPeakEndMin: 1020 }), null);
    assert.equal(ta.validateTariffAlert({ ...VALID, newPeakStartMin: 1020, newPeakEndMin: 1020 }), null);
    assert.equal(ta.validateTariffAlert({ ...VALID, newPeakStartMin: 1500, newPeakEndMin: 2880 }), null);
    // חלון חוצה חצות תקין עובר: 22:00 → 17:00 למחרת (2820)
    assert.notEqual(ta.validateTariffAlert({ ...VALID, newPeakStartMin: 1320, newPeakEndMin: 2820 }), null);
  });
});

describe("appendTariffAlert — תור ודה־דופ", () => {
  it("מוסיף רשומה ממתינה עם חותמת קבלה", () => {
    const { list, added } = ta.appendTariffAlert([], VALID, 123);
    assert.equal(added, true);
    assert.equal(list.length, 1);
    assert.equal(list[0].status, "pending");
    assert.equal(list[0].receivedAt, 123);
  });

  it("אותו מזהה שוב — ממתינה חוסמת תמיד; נשלחת חוסמת רק בתוך חלון 24 שעות", () => {
    const first = ta.appendTariffAlert([], VALID, 1);
    const dup = ta.appendTariffAlert(first.list, VALID, 2);
    assert.equal(dup.added, false);
    assert.equal(dup.list.length, 1);
    // נשלחת לפני שעה — עדיין בתוך החלון (שידור חוזר של אותו שינוי)
    const sentRecent = [{ ...VALID, status: "sent", receivedAt: 1000 }];
    assert.equal(ta.appendTariffAlert(sentRecent, VALID, 1000 + 3600 * 1000).added, false);
    // ממתינה מלפני חודש — עדיין חוסמת (היא תישלח כשהקרון יחזור)
    const pendingOld = [{ ...VALID, status: "pending", receivedAt: 0 }];
    assert.equal(ta.appendTariffAlert(pendingOld, VALID, 30 * 24 * 3600 * 1000).added, false);
  });

  it("אותו מעבר שוב אחרי חלון הדה־דופ (התעריף חזר והשתנה שוב) — נקלט כחדש", () => {
    const sentOld = [{ ...VALID, status: "sent", receivedAt: 0, sentAt: 1000 }];
    const again = ta.appendTariffAlert(sentOld, VALID, 25 * 3600 * 1000);
    assert.equal(again.added, true);
    assert.equal(again.list.length, 2);
    assert.equal(again.list[1].status, "pending");
  });

  it("תור מלא — נשלחות ישנות נושרות לפני ממתינות", () => {
    const full = Array.from({ length: 50 }, (_, i) => ({
      ...VALID, id: `wevo:old-${i}`, status: i < 25 ? "sent" : "pending", receivedAt: i
    }));
    const { list, added } = ta.appendTariffAlert(full, { ...VALID, id: "wevo:new" }, 99);
    assert.equal(added, true);
    assert.equal(list.length, 50);
    assert.equal(list.some(r => r.id === "wevo:old-0"), false); // הנשלחת הישנה ביותר נפלה
    assert.equal(list.some(r => r.id === "wevo:old-25"), true); // ממתינה ישנה נשארה
    assert.equal(list.some(r => r.id === "wevo:new"), true);
  });

  it("רשימה פגומה (לא מערך) מתחילה מאפס", () => {
    const { list, added } = ta.appendTariffAlert("garbage", VALID, 1);
    assert.equal(added, true);
    assert.equal(list.length, 1);
  });
});

describe("נקודת הקצה tariff-alert — שער פרטים ותור", () => {
  const realFetch = globalThis.fetch;
  let kv;
  const makeKv = () => {
    const m = new Map();
    return {
      _map: m,
      async get(k, opts) {
        const v = m.get(k);
        if (v == null) return null;
        return opts && opts.type === "json" ? JSON.parse(v) : v;
      },
      async put(k, v) { m.set(k, String(v)); }
    };
  };
  const stubCreds = ok => {
    globalThis.fetch = async () => ({
      ok,
      json: async () => ok
        ? { AuthenticationResult: { AccessToken: "tok" } }
        : { message: "Incorrect username or password." }
    });
  };
  async function call(env, body) {
    const req = { method: "POST", json: async () => body };
    const res = await ta.onRequestPost({ request: req, env });
    return { status: res.status, body: await res.json() };
  }
  const creds = { email: "edengil94@gmail.com", password: "pw" };

  beforeEach(() => { kv = makeKv(); });
  afterEach(() => { globalThis.fetch = realFetch; });

  it("פרטים תקינים + רשומה תקינה — נכנסת לתור כממתינה", async () => {
    stubCreds(true);
    const r = await call({ EV_BACKUP: kv }, { ...creds, alert: VALID });
    assert.equal(r.status, 200);
    assert.equal(r.body.queued, true);
    const stored = JSON.parse(kv._map.get(ta.TARIFF_ALERTS_KEY));
    assert.equal(stored.length, 1);
    assert.equal(stored[0].status, "pending");
    assert.equal(stored[0].newPeak, 0.86);
  });

  it("אותו שינוי מדווח שוב — deduped, עדיין רשומה אחת", async () => {
    stubCreds(true);
    await call({ EV_BACKUP: kv }, { ...creds, alert: VALID });
    const r2 = await call({ EV_BACKUP: kv }, { ...creds, alert: VALID });
    assert.equal(r2.status, 200);
    assert.equal(r2.body.queued, false);
    assert.equal(r2.body.deduped, true);
    assert.equal(JSON.parse(kv._map.get(ta.TARIFF_ALERTS_KEY)).length, 1);
  });

  it("פרטים שגויים — 401, שום דבר לא נכנס לתור", async () => {
    stubCreds(false);
    const r = await call({ EV_BACKUP: kv }, { ...creds, password: "wrong", alert: VALID });
    assert.equal(r.status, 401);
    assert.equal(kv._map.has(ta.TARIFF_ALERTS_KEY), false);
  });

  it("רשומה פסולה — 400", async () => {
    stubCreds(true);
    const r = await call({ EV_BACKUP: kv }, { ...creds, alert: { ...VALID, newPeak: 999 } });
    assert.equal(r.status, 400);
    assert.equal(kv._map.has(ta.TARIFF_ALERTS_KEY), false);
  });

  it("בלי KV — 503", async () => {
    stubCreds(true);
    const r = await call({}, { ...creds, alert: VALID });
    assert.equal(r.status, 503);
  });
});

describe("חיווט במקור — refreshOwnerCostsFromWevo", () => {
  const src = readFileSync(join(root, "src/40-wevo-sync.js"), "utf8");

  it("הזיהוי רץ מול התצורה השמורה דרך resolveTariffAlert (כולל ממתינה)", () => {
    assert.match(src, /resolveTariffAlert\(cfg, norm\)/);
    assert.match(src, /patch\.ownerTariffAlertPending = tariffAlert/);
  });

  it("דגל קו־הבסיס נשמר עם טלאי התעריף ובסנכרון שקט", () => {
    assert.match(src, /ownerTariffSeen: true/);
    assert.match(src, /persistConfig\(\{ ownerTariffSeen: true \}\)/);
  });

  it("השליחה לתור היא void — לא מעכבת את הסנכרון", () => {
    assert.match(src, /void queueTariffChangeAlert\(tariffAlert\)/);
  });
});

describe("queueTariffChangeAlert בצד הלקוח — כשל בנתיב ההתראה לא שובר סנכרון", () => {
  // מחלצים את גוף הפונקציה מהמקור ומריצים אותה עם תלויות מדומות — אותו
  // דפוס כמו בדיקות הגשר ב־wevo-watch.test.mjs
  const src = readFileSync(join(root, "src/40-wevo-sync.js"), "utf8");
  const start = src.indexOf("async function queueTariffChangeAlert");
  const end = src.indexOf("\n}\n", start);
  assert.ok(start >= 0 && end > start, "הפונקציה נמצאה במקור");
  const fnText = src.slice(start, end + 3);
  const makeFn = (getWevoCreds, fetchImpl, getConfig, persistConfig) =>
    new Function("getWevoCreds", "fetch", "getConfig", "persistConfig",
      fnText + "\nreturn queueTariffChangeAlert;")(
      getWevoCreds, fetchImpl, getConfig || (() => ({})), persistConfig || (() => {}));
  const goodCreds = () => ({ email: "edengil94@gmail.com", password: "pw" });

  it("fetch נדחה (רשת למטה) — הפונקציה מסתיימת בלי לזרוק", async () => {
    const fn = makeFn(goodCreds, async () => { throw new Error("network down"); });
    await fn(VALID); // אם תזרוק — הבדיקה נכשלת
  });

  it("fetch זורק סינכרונית — עדיין לא זורק החוצה", async () => {
    const fn = makeFn(goodCreds, () => { throw new Error("sync boom"); });
    await fn(VALID);
  });

  it("תשובת שרת 500 — מסתיים בשקט (fire-and-forget לא בודק סטטוס)", async () => {
    const fn = makeFn(goodCreds, async () => ({ ok: false, status: 500 }));
    await fn(VALID);
  });

  it("בלי פרטי Wevo — לא נשלחת שום בקשה", async () => {
    let calls = 0;
    const fn = makeFn(() => ({}), async () => { calls++; return { ok: true }; });
    await fn(VALID);
    assert.equal(calls, 0);
  });

  it("עם פרטים — בקשה אחת ל־/api/tariff-alert עם הרשומה וחותמת זיהוי", async () => {
    const seen = [];
    const fn = makeFn(goodCreds, async (url, opts) => { seen.push({ url, opts }); return { ok: true }; });
    await fn(VALID);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, "/api/tariff-alert");
    const body = JSON.parse(seen[0].opts.body);
    assert.equal(body.email, "edengil94@gmail.com");
    assert.equal(body.alert.id, VALID.id);
    assert.equal(typeof body.alert.detectedAt, "number");
  });

  it("קבלה בשרת (200) מנקה את דגל הממתינה של אותה רשומה בלבד", async () => {
    const patches = [];
    const cfg = { ownerTariffAlertPending: { ...VALID } };
    const fn = makeFn(goodCreds, async () => ({ ok: true, status: 200 }),
      () => cfg, p => patches.push(p));
    await fn(VALID);
    assert.deepEqual(patches, [{ ownerTariffAlertPending: null }]);
    // ממתינה אחרת (חדשה יותר) לא מתנקה על ידי אישור של הישנה
    const patches2 = [];
    const cfg2 = { ownerTariffAlertPending: { ...VALID, id: "wevo:other" } };
    const fn2 = makeFn(goodCreds, async () => ({ ok: true, status: 200 }),
      () => cfg2, p => patches2.push(p));
    await fn2(VALID);
    assert.deepEqual(patches2, []);
  });

  it("כשל מסירה (500/רשת) משאיר את הדגל — יישלח שוב בסנכרון הבא", async () => {
    const patches = [];
    const cfg = { ownerTariffAlertPending: { ...VALID } };
    const fn500 = makeFn(goodCreds, async () => ({ ok: false, status: 500 }),
      () => cfg, p => patches.push(p));
    await fn500(VALID);
    const fnNet = makeFn(goodCreds, async () => { throw new Error("down"); },
      () => cfg, p => patches.push(p));
    await fnNet(VALID);
    assert.deepEqual(patches, []);
  });

  it("רשומה פסולה לצמיתות (400) מנקה את הדגל — אין לולאת ניסיונות", async () => {
    const patches = [];
    const cfg = { ownerTariffAlertPending: { ...VALID } };
    const fn = makeFn(goodCreds, async () => ({ ok: false, status: 400 }),
      () => cfg, p => patches.push(p));
    await fn(VALID);
    assert.deepEqual(patches, [{ ownerTariffAlertPending: null }]);
  });
});
