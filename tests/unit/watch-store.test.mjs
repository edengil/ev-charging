import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL, fileURLToPath } from "node:url";

// כמו בשאר בדיקות ה־functions: מעתיקים לעץ זמני עם סיומת mjs (המתאם בלי ייבואים יחסיים)
const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");
const dir = mkdtempSync(join(tmpdir(), "ev-watch-store-"));
mkdirSync(join(dir, "_shared"), { recursive: true });
writeFileSync(
  join(dir, "_shared/watch-store.mjs"),
  readFileSync(join(root, "functions/_shared/watch-store.js"), "utf8")
);
const store = await import(pathToFileURL(join(dir, "_shared/watch-store.mjs")).href);
rmSync(dir, { recursive: true, force: true });

// סטאב KV עם מוני קריאות — בשלב 4 המתאם לא אמור לגעת בו בכלל.
// הערכים ששותלים בו הם "עותקים קפואים" היסטוריים: אסור שהם ייקראו.
function makeKv() {
  const m = new Map();
  const counts = { get: 0, put: 0, delete: 0 };
  return {
    _map: m,
    _counts: counts,
    async get(k, opts) {
      counts.get++;
      const v = m.get(k);
      if (v == null) return null;
      return opts && opts.type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) { counts.put++; m.set(k, String(v)); },
    async delete(k) { counts.delete++; m.delete(k); }
  };
}

// fake D1 מינימלי מעל Map — תומך רק במשפטי ה־SQL של המתאם
// (CREATE TABLE / SELECT value / INSERT ... ON CONFLICT / DELETE).
function makeFakeD1() {
  const rows = new Map();
  return {
    _rows: rows,
    prepare(sql) {
      const q = String(sql).trim();
      let bindings = [];
      const stmt = {
        bind(...args) { bindings = args; return stmt; },
        async run() {
          if (q.startsWith("CREATE TABLE")) return { success: true };
          if (q.startsWith("INSERT INTO watch_state")) {
            rows.set(bindings[0], { value: bindings[1], updated_at: bindings[2] });
            return { success: true };
          }
          if (q.startsWith("DELETE FROM watch_state")) {
            rows.delete(bindings[0]);
            return { success: true };
          }
          throw new Error(`SQL לא נתמך ב־fake D1: ${q.slice(0, 48)}`);
        },
        async first() {
          if (q.startsWith("SELECT value FROM watch_state")) {
            const r = rows.get(bindings[0]);
            return r ? { value: r.value } : null;
          }
          throw new Error(`SQL לא נתמך ב־fake D1: ${q.slice(0, 48)}`);
        }
      };
      return stmt;
    }
  };
}

function makeThrowingD1() {
  return {
    prepare() { throw new Error("D1 לא זמין (fake)"); }
  };
}

describe("watch-store — מתאם אחסון השומר (שלב 4: D1 בלבד)", () => {
  it("roundtrip על D1: put/get/delete, ומחיקה היא טומבסטון עם חוזה החזרה", async () => {
    const d1 = makeFakeD1();
    const env = { EV_WATCH_DB: d1, EV_BACKUP: makeKv() };
    assert.equal(await store.storePutJson(env, "watch:cfg", { armed: true, n: 1 }), true);
    assert.deepEqual(await store.storeGetJson(env, "watch:cfg"), { armed: true, n: 1 });
    const row = d1._rows.get("watch:cfg");
    assert.ok(row, "השורה קיימת ב־D1");
    assert.equal(JSON.parse(row.value).armed, true);
    assert.equal(typeof row.updated_at, "number");
    // חוזה שלב 4: delete מחזיר true, והמחיקה היא טומבסטון (לא DELETE פיזי)
    assert.equal(await store.storeDelete(env, "watch:cfg"), true);
    assert.equal(await store.storeGetJson(env, "watch:cfg"), null);
    const tomb = d1._rows.get("watch:cfg");
    assert.ok(tomb, "אחרי מחיקה נשארת שורת טומבסטון ב־D1");
    assert.equal(JSON.parse(tomb.value).__watchTombstone, true);
  });

  it("רגרסיית שלב 4: אין נתיב תחייה — ערך מיושן בסטאב KV לא נקרא לעולם, ו־put אחרי מחיקה עובד", async () => {
    const d1 = makeFakeD1();
    const kv = makeKv();
    // עותק קפוא היסטורי ב־KV + ערך חי ב־D1
    await kv.put("watch:cfg", JSON.stringify({ armed: true, stale: true }));
    const env = { EV_WATCH_DB: d1, EV_BACKUP: kv };
    await store.storePutJson(env, "watch:cfg", { armed: true, fresh: false });
    // מחיקה (כמו deregister) ואז קריאה: null — העותק המיושן לא קם לתחייה
    assert.equal(await store.storeDelete(env, "watch:cfg"), true);
    assert.equal(await store.storeGetJson(env, "watch:cfg"), null);
    assert.equal(await store.storeGetJson(env, "watch:cfg"), null, "גם קריאה שנייה לא מחייתה");
    // חימוש־מחדש אחרי deregister: put דורס את הטומבסטון
    assert.equal(await store.storePutJson(env, "watch:cfg", { armed: true, fresh: true }), true);
    assert.deepEqual(await store.storeGetJson(env, "watch:cfg"), { armed: true, fresh: true });
    // ומפתח שקיים רק ב־KV (מעולם לא ב־D1) — בלתי נראה למתאם
    await kv.put("watch:status", JSON.stringify({ lastTickAt: 123 }));
    assert.equal(await store.storeGetJson(env, "watch:status"), null, "אין קריאת fallback ל־KV");
  });

  it("שלב 4: אפס נגיעות KV בכל פעולות המתאם (get/put/delete)", async () => {
    const d1 = makeFakeD1();
    const kv = makeKv();
    await kv.put("watch:cfg", JSON.stringify({ armed: true, stale: true }));
    kv._counts.get = 0; kv._counts.put = 0; kv._counts.delete = 0;
    const env = { EV_WATCH_DB: d1, EV_BACKUP: kv };
    await store.storePutJson(env, "watch:cfg", { armed: true });
    await store.storeGetJson(env, "watch:cfg");
    await store.storeDelete(env, "watch:cfg");
    await store.storeGetJson(env, "watch:cfg");
    assert.deepEqual(kv._counts, { get: 0, put: 0, delete: 0 }, "המתאם לא נגע ב־KV כלל");
    assert.equal(JSON.parse(kv._map.get("watch:cfg")).stale, true, "העותק הקפוא נשאר במקומו (rollback חיצוני למתאם)");
  });

  it("שורת טומבסטון מורשת משלב 3: get מחזיר null, put דורס, delete מחזיר true", async () => {
    const d1 = makeFakeD1();
    d1._rows.set("watch:cfg", { value: JSON.stringify({ __watchTombstone: true }), updated_at: 1 });
    const env = { EV_WATCH_DB: d1 };
    assert.equal(await store.storeGetJson(env, "watch:cfg"), null);
    assert.equal(await store.storeDelete(env, "watch:cfg"), true);
    assert.equal(await store.storeGetJson(env, "watch:cfg"), null);
    assert.equal(await store.storePutJson(env, "watch:cfg", { armed: true }), true);
    assert.deepEqual(await store.storeGetJson(env, "watch:cfg"), { armed: true });
  });

  it("D1 שזורק — המתאם לא זורק; get→null, put→false, delete→false", async () => {
    const kv = makeKv();
    const env = { EV_WATCH_DB: makeThrowingD1(), EV_BACKUP: kv };
    assert.equal(await store.storeGetJson(env, "watch:cfg"), null);
    assert.equal(await store.storePutJson(env, "watch:cfg", { ok: 1 }), false);
    assert.equal(await store.storeDelete(env, "watch:cfg"), false, "כשל מחיקה מדווח בחוזה, לא נבלע");
    assert.deepEqual(kv._counts, { get: 0, put: 0, delete: 0 }, "גם בכשל D1 אין נפילה ל־KV");
  });

  it("בלי כריכת D1 — מאגר ריק מוגדר: get→null, put→false, delete→false (גם אם KV קיים ומלא)", async () => {
    const kv = makeKv();
    await kv.put("watch:cfg", JSON.stringify({ a: [1, 2] }));
    const env = { EV_BACKUP: kv };
    assert.equal(await store.storeGetJson(env, "watch:cfg"), null);
    assert.equal(await store.storePutJson(env, "watch:cfg", { a: 1 }), false);
    assert.equal(await store.storeDelete(env, "watch:cfg"), false);
    const empty = {};
    assert.equal(await store.storeGetJson(empty, "watch:cfg"), null);
    assert.equal(await store.storePutJson(empty, "watch:cfg", {}), false);
    assert.equal(await store.storeDelete(empty, "watch:cfg"), false);
  });

  it("רק D1 בלי KV — עובד מהמסד בלבד", async () => {
    const env = { EV_WATCH_DB: makeFakeD1() };
    assert.equal(await store.storePutJson(env, "watch:events", { t1: {} }), true);
    assert.deepEqual(await store.storeGetJson(env, "watch:events"), { t1: {} });
    assert.equal(await store.storeDelete(env, "watch:events"), true);
    assert.equal(await store.storeGetJson(env, "watch:events"), null);
  });
});
