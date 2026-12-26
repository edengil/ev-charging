import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL, fileURLToPath } from "node:url";

// טסטי אפיון לשלב 4 (ג'וניור, 26.12.2026): נועלים את ההתנהגות הנוכחית של שלב 3
// בנקודות הקצה של wevo-watch כשהמאגר הסמכותי הוא D1 (env.EV_WATCH_DB כרוך) —
// חימוש, טיק, deregister (מחיקה ← קריאה null), חימוש־מחדש אחרי deregister,
// וקריאת סטטוס. אלה רשת הביטחון של רפקטור הסרת ה־KV מהמתאם: כל טסט כאן חייב
// להמשיך לעבור גם אחרי שהמתאם מפסיק ליפול ל־KV. הטסט האחרון נכתב במקור על
// התנהגות שלב 3 (נפילת־קריאה ל־KV + כתיבה־דרך) והסניור הפך אותו בשלב 4
// לטסט "אין נפילה ל־KV" — שאר החמישה לא שונו.
//
// ההרנס זהה לדפוס של wevo-watch.test.mjs (העתקה לעץ זמני + שכתוב ייבואים),
// וה־fake D1 זהה לדפוס של watch-store.test.mjs.
const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");
const dir = mkdtempSync(join(tmpdir(), "ev-watch-step4-"));
mkdirSync(join(dir, "_shared"), { recursive: true });
mkdirSync(join(dir, "api"), { recursive: true });
mkdirSync(join(dir, "lib"), { recursive: true });
const copyAs = (from, to) => {
  const src = readFileSync(join(root, from), "utf8")
    .replaceAll("../_shared/wevo.js", "../_shared/wevo.mjs")
    .replaceAll("../_shared/push.js", "../_shared/push.mjs")
    .replaceAll("../_shared/watch-store.js", "../_shared/watch-store.mjs")
    .replaceAll("./wevo.js", "./wevo.mjs")
    .replaceAll("./push.js", "./push.mjs")
    .replaceAll("../../lib/ev-sentry.mjs", "../lib/ev-sentry.mjs");
  writeFileSync(join(dir, to), src);
};
copyAs("functions/_shared/wevo.js", "_shared/wevo.mjs");
copyAs("functions/_shared/push.js", "_shared/push.mjs");
copyAs("functions/_shared/watch-store.js", "_shared/watch-store.mjs");
copyAs("lib/ev-sentry.mjs", "lib/ev-sentry.mjs");
copyAs("lib/ev-scrub.mjs", "lib/ev-scrub.mjs");
copyAs("functions/api/wevo-watch.js", "api/wevo-watch.mjs");
const watch = await import(pathToFileURL(join(dir, "api/wevo-watch.mjs")).href);
rmSync(dir, { recursive: true, force: true });

function makeKv() {
  const m = new Map();
  return {
    _map: m,
    async get(k, opts) {
      const v = m.get(k);
      if (v == null) return null;
      return opts && opts.type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) { m.set(k, String(v)); },
    async delete(k) { m.delete(k); }
  };
}

// fake D1 מינימלי מעל Map — אותו דפוס כמו watch-store.test.mjs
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

function makeEnv() {
  return {
    EV_BACKUP: makeKv(),
    EV_WATCH_DB: makeFakeD1(),
    EV_WATCH_KEY: Buffer.alloc(32, 9).toString("base64"),
    EV_WATCH_TICK_SECRET: "tick-secret-1"
  };
}

function d1Json(env, key) {
  const row = env.EV_WATCH_DB._rows.get(key);
  return row ? JSON.parse(row.value) : null;
}

let cognitoOk = true;
const realFetch = globalThis.fetch;
beforeEach(() => {
  cognitoOk = true;
  globalThis.fetch = async (url) => {
    if (String(url).includes("cognito-idp")) {
      if (cognitoOk) {
        return new Response(JSON.stringify({ AuthenticationResult: { AccessToken: "tok-1" } }), {
          status: 200, headers: { "Content-Type": "application/json" }
        });
      }
      return new Response(JSON.stringify({ message: "Incorrect username or password.", __type: "NotAuthorizedException" }), {
        status: 400, headers: { "Content-Type": "application/json" }
      });
    }
    throw new Error("fetch לא צפוי בטסטי אפיון שלב 4: " + url);
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

async function call(env, body) {
  const req = { method: "POST", json: async () => body };
  const res = await watch.onRequestPost({ request: req, env });
  return { status: res.status, body: await res.json() };
}

const CREDS = { email: "eden@example.com", password: "pw-secret-123" };
const REGISTER = { action: "register", ...CREDS, clientId: "c1", clientName: "שכן בדיקה", peakStartMin: 1020, peakEndMin: 1380 };
const TICK = { action: "tick", secret: "tick-secret-1" };

describe("אפיון שלב 3 מול D1 — נקודות הקצה של wevo-watch (רשת ביטחון לשלב 4)", () => {
  it("חימוש: register כותב את ה־cfg ל־D1 בלבד — ה־KV לא נכתב כלל, והסיסמה לא בטקסט גלוי", async () => {
    const env = makeEnv();
    const r = await call(env, REGISTER);
    assert.equal(r.status, 200);
    assert.equal(r.body.armed, true);
    // ה־cfg חי ב־D1, מוצפן
    const row = env.EV_WATCH_DB._rows.get("watch:cfg");
    assert.ok(row, "שורת watch:cfg קיימת ב־D1");
    assert.ok(!row.value.includes("pw-secret-123"), "הסיסמה לא נשמרת כטקסט גלוי ב־D1");
    const cfg = JSON.parse(row.value);
    assert.equal(cfg.armed, true);
    assert.equal(cfg.clientName, "שכן בדיקה");
    assert.ok(cfg.credsBlob, "יש credsBlob מוצפן");
    // שלב 3: שום מפתח watch:* לא נכתב ל־KV (קפוא ל־rollback)
    assert.equal(env.EV_BACKUP._map.has("watch:cfg"), false, "register לא כתב cfg ל־KV");
    assert.equal(env.EV_BACKUP._map.has("watch:log"), false, "register לא כתב log ל־KV");
    // גם יומן הרישום חי ב־D1
    const log = d1Json(env, "watch:log");
    assert.ok(Array.isArray(log) && log.some((e) => e.kind === "register"), "רשומת register ביומן שב־D1");
  });

  it("טיק: בלי רישום — armed:false; על שומר קבוע במנוחה (cfg מ־D1) — throttled בלי קריאת Wevo", async () => {
    const empty = makeEnv();
    const r0 = await call(empty, TICK);
    assert.equal(r0.status, 200);
    assert.equal(r0.body.armed, false);

    const env = makeEnv();
    await call(env, { ...REGISTER, persistent: true, autoApprove: true, clientId: null, clientName: "שומר קבוע" });
    // מנוחה: לא מחובר + סריקה אחרונה טרייה — נכתב ישירות לשורת ה־D1
    const row = env.EV_WATCH_DB._rows.get("watch:cfg");
    const cfg = JSON.parse(row.value);
    cfg.wasConnected = false;
    cfg.lastPollAt = Date.now();
    env.EV_WATCH_DB._rows.set("watch:cfg", { value: JSON.stringify(cfg), updated_at: Date.now() });
    const r = await call(env, TICK);
    assert.equal(r.status, 200);
    assert.equal(r.body.armed, true);
    assert.equal(r.body.throttled, true, "הטיק זיהה את השומר הקבוע מ־D1 ודילג על סריקת Wevo");
  });

  it("deregister (scope=all): מחיקה ← קריאה null — עותק קפוא ב־KV לא מחייה את הרישום", async () => {
    const env = makeEnv();
    // עותק קפוא מלפני שלב 3 יושב ב־KV (כך נראה ה־rollback בפועל)
    await env.EV_BACKUP.put("watch:cfg", JSON.stringify({ armed: true, clientName: "עותק קפוא", armedAt: Date.now() }));
    await call(env, REGISTER);
    // לפני המחיקה: ה־D1 גובר על העותק הקפוא
    const st1 = await call(env, { action: "status", ...CREDS });
    assert.equal(st1.body.armed, true);
    assert.equal(st1.body.clientName, "שכן בדיקה");
    // מחיקה מלאה
    const del = await call(env, { action: "deregister", scope: "all", ...CREDS });
    assert.equal(del.status, 200);
    assert.equal(del.body.armed, false);
    // ב־D1 נשאר טומבסטון (לא מחיקה פיזית), וה־KV הפיזי לא נגעו בו
    assert.equal(d1Json(env, "watch:cfg").__watchTombstone, true, "ב־D1 נכתב טומבסטון");
    assert.equal(JSON.parse(env.EV_BACKUP._map.get("watch:cfg")).clientName, "עותק קפוא", "העותק הקפוא ב־KV נשאר פיזית (rollback)");
    // הקריאה דרך נקודת הקצה: null — אין תחייה מהעותק הקפוא
    const st2 = await call(env, { action: "status", ...CREDS });
    assert.equal(st2.body.armed, false, "status אחרי deregister: לא חמוש, למרות העותק הקפוא ב־KV");
    const tick = await call(env, TICK);
    assert.equal(tick.body.armed, false, "גם הטיק לא מחייה את הרישום");
  });

  it("חימוש־מחדש אחרי deregister: register חדש דורס את הטומבסטון והסטטוס משקף את הרישום החדש", async () => {
    const env = makeEnv();
    await call(env, REGISTER);
    await call(env, { action: "deregister", scope: "all", ...CREDS });
    assert.equal(d1Json(env, "watch:cfg").__watchTombstone, true);
    const r = await call(env, { ...REGISTER, clientId: "c2", clientName: "שכן חדש" });
    assert.equal(r.status, 200);
    assert.equal(r.body.armed, true);
    const cfg = d1Json(env, "watch:cfg");
    assert.equal(cfg.__watchTombstone, undefined, "הטומבסטון נדרס ברישום אמיתי");
    assert.equal(cfg.clientName, "שכן חדש");
    const st = await call(env, { action: "status", ...CREDS });
    assert.equal(st.body.armed, true);
    assert.equal(st.body.clientName, "שכן חדש");
  });

  it("קריאת סטטוס: ריק — armed:false; אחרי חימוש — משקף את ה־cfg שב־D1 כולל דגלים ויומן", async () => {
    const env = makeEnv();
    const st0 = await call(env, { action: "status", ...CREDS });
    assert.equal(st0.status, 200);
    assert.equal(st0.body.armed, false);
    await call(env, { ...REGISTER, notifyOnly: true });
    const st = await call(env, { action: "status", ...CREDS });
    assert.equal(st.body.armed, true);
    assert.equal(st.body.clientName, "שכן בדיקה");
    assert.equal(st.body.notifyOnly, true);
    assert.equal(st.body.persistent, false);
    assert.deepEqual(st.body.events, {});
    assert.ok(Array.isArray(st.body.log) && st.body.log.some((e) => e.kind === "register"), "היומן בתשובת הסטטוס מגיע מ־D1");
  });

  // היפוך שלב 4 (סניור): הטסט המקורי של הג'וניור נעל את מורשת שלב 3 —
  // cfg שקיים רק ב־KV נקרא בנפילת־קריאה ונכתב־דרך ל־D1. שלב 4 ביטל את
  // הנתיב הזה במפורש, ולכן הטסט הופהך: אותו זריעה בדיוק חייבת כעת
  // להיות בלתי נראית לנקודות הקצה, בלי שום כתיבה־דרך.
  it("שלב 4: cfg שקיים רק ב־KV לא נקרא כלל — אין נפילת־קריאה ואין כתיבה־דרך", async () => {
    const env = makeEnv();
    await env.EV_BACKUP.put("watch:cfg", JSON.stringify({
      armed: true, clientName: "רישום קפוא", armedAt: Date.now(),
      notifyOnly: false, persistent: false, autoApprove: false, credsBlob: null
    }));
    const st = await call(env, { action: "status", ...CREDS });
    assert.equal(st.body.armed, false, "הרישום הקפוא ב־KV לא נקרא — המתאם D1 בלבד");
    assert.equal(env.EV_WATCH_DB._rows.has("watch:cfg"), false, "לא בוצעה כתיבה־דרך ל־D1");
    const tick = await call(env, TICK);
    assert.equal(tick.body.armed, false, "גם הטיק לא רואה את העותק הקפוא");
  });
});
