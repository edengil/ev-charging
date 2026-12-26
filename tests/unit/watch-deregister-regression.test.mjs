import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL, fileURLToPath } from "node:url";

// ═══════════════════════════════════════════════════════════════════════════
// רגרסיית גל 1 (תוכנית סגירת ביקורת 20.12.2026): באג ה־deregister של השומר.
//
// שחזור הבאג: עדן חימש שומר קבוע (persistent, מצב מלא) ב־15.12 11:00.
// חימוש כוונת־אישור בלי premiumContinue (בחירת לקוח בחיבור רכב / "אישור
// מראש" בלי צ'קבוקס "המשך בפרימיום") שלח מהגשר deregister מלא — והשרת מחק
// את כל watch:cfg, כולל הרישום הקבוע. שני אירועים אמיתיים נרשמו ב־watch:log:
// 15.12 21:59 ו־17.12 14:12. השומר היה כבוי מאז 17.12 14:12 בלי שאיש ידע.
//
// חוזה התיקון כפי שיושם (20.12, אומת מול הדיף בעץ):
//  • צד שרת (handleDeregister): שדה scope בבקשה. scope:"intent" (וגם בקשה
//    בלי scope בכלל — ברירת מחדל בטוחה מול באנדלים ישנים) מעל רשומה
//    persistent מנקה רק את שדות הפרימיום (premiumContinue/premiumArmedAt/
//    actedKey), מחזיר armed:true ורושם לוג deregister-intent; מעל רשומה
//    לא־persistent — מחיקה מלאה כמו פעם. scope:"all" — מחיקה מלאה תמיד.
//  • צד לקוח: syncServerWatch שולח תמיד scope:"intent"; הפונקציה החדשה
//    turnOffServerWatch היא היחידה ששולחת scope:"all" ומחווטת רק לכפתור
//    «כבה שומר» הייעודי (onWatchOff). ביטול ידני של כוונה (clearAuthIntent)
//    עובר ב־syncServerWatch(null) — היקף־כוונה בלבד, לא כיבוי מלא.
//  • שדות המעקב (fullNotifiedKey, wasConnected, lastPollAt...) ומפתח
//    watch:events נשמרים בניקוי־כוונה — אחרת חוזרות התראות כפולות
//    וחותמות הולכות לאיבוד (משפחת H6). clientId אינו מנוקה בניקוי־כוונה
//    (החלטת היישום: מנוקים רק שדות הפרימיום).
// ═══════════════════════════════════════════════════════════════════════════

// ── סימוני ההיקף של deregister ──
const INTENT_MARKER = { scope: "intent" };
const FULL_MARKER = { scope: "all" };

// functions/ נכתבו כ־ESM אך package.json הוא commonjs — מעתיקים לעץ זמני עם
// סיומת mjs (אותו דפוס כמו wevo-watch.test.mjs), עם שכתוב מפרטי הייבוא.
const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");
const dir = mkdtempSync(join(tmpdir(), "ev-watch-dereg-"));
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

function makeKv(shared) {
  const m = shared || new Map();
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

// שלב 4: מתאם השומר קורא רק D1. ה־fake D1 יושב על אותה Map של ה־KV
// המדומה (השורות הן מחרוזות ה־JSON עצמן), כך שטענות הטסטים הוותיקות
// על env.EV_BACKUP._map רואות כעת את תוכן ה־D1 — המאגר הסמכותי.
// שים לב: אחרי deregister מלא נשארת במפה שורת טומבסטון ל־watch:cfg —
// טענות "נמחק לגמרי" בודקות כעת את הטומבסטון עצמו, לא היעדר מפתח.
function makeFakeD1(shared) {
  const rows = shared || new Map();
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
            rows.set(bindings[0], String(bindings[1]));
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
            return rows.has(bindings[0]) ? { value: rows.get(bindings[0]) } : null;
          }
          throw new Error(`SQL לא נתמך ב־fake D1: ${q.slice(0, 48)}`);
        }
      };
      return stmt;
    }
  };
}

function makeEnv() {
  const backing = new Map();
  return {
    EV_BACKUP: makeKv(backing),
    EV_WATCH_DB: makeFakeD1(backing),
    EV_WATCH_KEY: Buffer.alloc(32, 9).toString("base64"),
    EV_WATCH_TICK_SECRET: "tick-secret-1"
  };
}

const realFetch = globalThis.fetch;
beforeEach(() => {
  globalThis.fetch = async (url) => {
    if (String(url).includes("cognito-idp")) {
      return new Response(JSON.stringify({ AuthenticationResult: { AccessToken: "tok-1" } }), {
        status: 200, headers: { "Content-Type": "application/json" }
      });
    }
    throw new Error("fetch לא צפוי בבדיקות רגרסיית ה־deregister: " + url);
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

async function call(env, body) {
  const req = { method: "POST", json: async () => body };
  const res = await watch.onRequestPost({ request: req, env });
  return { status: res.status, body: await res.json() };
}

const CREDS = { email: "eden@example.com", password: "pw-secret-123" };
const PEAK = { peakStartMin: 1020, peakEndMin: 1380 };
// חימוש השומר הקבוע במצב מלא — בדיוק כפי שעדן חימש ב־15.12 11:00 (מטען armGuard בגשר)
const GUARD_REGISTER = {
  action: "register", ...CREDS, clientId: null, clientName: "שומר קבוע",
  ...PEAK, persistent: true, autoApprove: true, premiumContinue: false
};
// חימוש כוונת פרימיום מעל השומר (מטען syncServerWatch עם premiumContinue)
const PREMIUM_REGISTER = {
  action: "register", ...CREDS, clientId: "c9", clientName: "שכן טעינה",
  ...PEAK, premiumContinue: true
};

// deregister מנתיב הכוונה (scope:"intent")
async function intentDeregister(env) {
  return call(env, { action: "deregister", ...CREDS, ...INTENT_MARKER });
}
// deregister מהכפתור הייעודי (scope:"all") — מחיקה מלאה
async function fullDeregister(env) {
  return call(env, { action: "deregister", ...CREDS, ...FULL_MARKER });
}
// deregister בלי שדה scope בכלל — באנדל ישן; חייב ליפול לברירת המחדל הבטוחה
async function bareDeregister(env) {
  return call(env, { action: "deregister", ...CREDS });
}

function rawCfg(env) {
  const raw = env.EV_BACKUP._map.get("watch:cfg");
  return raw ? JSON.parse(raw) : null;
}

// שותל מצב מעקב/דה־דופ על הרשומה — כמו שהטיק משאיר אחרי טעינות אמיתיות
function seedTrackingState(env) {
  const cfg = rawCfg(env);
  cfg.fullNotifiedKey = "777";
  cfg.lastFullSeenMs = 123456;
  cfg.wasConnected = true;
  cfg.plugActedKey = "plug:777:1000";
  env.EV_BACKUP._map.set("watch:cfg", JSON.stringify(cfg));
  env.EV_BACKUP._map.set("watch:events", JSON.stringify({ "777": { plugInAt: 1000 } }));
}

describe("רגרסיית deregister — שומר קבוע שורד סנכרון כוונה (אירועי 15.12/17.12)", () => {
  it("א. שומר קבוע + deregister מנתיב כוונה בלי premiumContinue → הרישום הקבוע שורד, רק הכוונה מתנקה", async () => {
    const env = makeEnv();
    // שחזור האירוע האמיתי: חימוש מלא של עדן, ואז סנכרון כוונה שקט מהפאנל
    assert.equal((await call(env, GUARD_REGISTER)).status, 200);
    seedTrackingState(env);
    const r = await intentDeregister(env);
    assert.equal(r.status, 200);
    assert.equal(r.body.armed, true, "התשובה מדווחת שהשומר עדיין חמוש");
    assert.equal(r.body.persistent, true);
    assert.equal(r.body.scope, "intent");
    const cfg = rawCfg(env);
    assert.ok(cfg, "watch:cfg לא נמחק — השומר הקבוע שרד (זה הבאג: ב־15.12 וב־17.12 הרשומה נמחקה כולה)");
    assert.equal(cfg.persistent, true, "הדגל הקבוע שרד");
    assert.equal(cfg.armed, true);
    assert.equal(cfg.autoApprove, true, "אישור ראשון אוטומטי של השומר הקבוע שרד");
    assert.ok(cfg.credsBlob, "הפרטים המוצפנים שרדו — השומר עדיין יכול לעבוד");
    assert.equal(cfg.premiumContinue, false, "חלק הכוונה (המשך־פרימיום) נוקה");
    assert.ok(!cfg.premiumArmedAt, "חותמת חימוש הפרימיום נוקתה");
    const st = await call(env, { action: "status", ...CREDS });
    assert.equal(st.body.armed, true, "הסטטוס מדווח שומר חמוש");
    assert.equal(st.body.persistent, true);
    assert.equal(st.body.premiumContinue, false);
  });

  it("א2. ניקוי־כוונה שומר את מצב המעקב/דה־דופ ואת אירועי השומר (אחרת — התראות כפולות)", async () => {
    const env = makeEnv();
    await call(env, GUARD_REGISTER);
    seedTrackingState(env);
    await intentDeregister(env);
    const cfg = rawCfg(env);
    assert.ok(cfg, "הרשומה שורדת");
    assert.equal(cfg.fullNotifiedKey, "777", "שער כבר־הותרע־על־סיום לא אופס");
    assert.equal(cfg.lastFullSeenMs, 123456);
    assert.equal(cfg.wasConnected, true);
    assert.equal(cfg.plugActedKey, "plug:777:1000", "שער אישור־כבר־בוצע לא אופס");
    const events = JSON.parse(env.EV_BACKUP._map.get("watch:events") || "null");
    assert.deepEqual(events, { "777": { plugInAt: 1000 } }, "חותמות האירועים לא נמחקו בניקוי־כוונה");
  });

  it("א3. ניקוי־כוונה מנקה בדיוק את שדות הפרימיום (premiumContinue/premiumArmedAt/actedKey) ורושם deregister-intent", async () => {
    const env = makeEnv();
    await call(env, GUARD_REGISTER);
    // חימוש פרימיום ללקוח ספציפי מעל השומר, עם actedKey שכבר נטבע בטיק
    await call(env, PREMIUM_REGISTER);
    const armed = rawCfg(env);
    assert.equal(armed.premiumContinue, true);
    armed.actedKey = "pk1";
    armed.plugActedKey = "plug:777:1000";
    env.EV_BACKUP._map.set("watch:cfg", JSON.stringify(armed));
    await intentDeregister(env);
    const cfg = rawCfg(env);
    assert.ok(cfg && cfg.persistent, "השומר הקבוע שרד");
    assert.equal(cfg.premiumContinue, false, "המשך־הפרימיום בוטל");
    assert.equal(cfg.premiumArmedAt, null, "חותמת חימוש הפרימיום נוקתה");
    assert.equal(cfg.actedKey, null, "שער אישור־הפרימיום־כבר־בוצע נוקה עם החימוש");
    assert.equal(cfg.plugActedKey, "plug:777:1000", "שער אישור־החיבור של השומר הקבוע אינו חלק מהניקוי — נשמר");
    const log = JSON.parse(env.EV_BACKUP._map.get("watch:log") || "[]");
    assert.ok(log.some(e => e.kind === "deregister-intent"), "נרשם לוג deregister-intent");
    assert.ok(!log.some(e => e.kind === "deregister"), "לא נרשם לוג כיבוי מלא");
  });

  it("א5. deregister בלי שדה scope בכלל (באנדל ישן) מעל שומר קבוע → ברירת המחדל הבטוחה: הרשומה שורדת", async () => {
    const env = makeEnv();
    await call(env, GUARD_REGISTER);
    await call(env, PREMIUM_REGISTER);
    seedTrackingState(env);
    // בקשה בדיוק כפי שבאנדל ישן שולח: action + פרטים, בלי scope
    const r = await bareDeregister(env);
    assert.equal(r.status, 200);
    assert.equal(r.body.armed, true, "בלי scope — השרת נופל להיקף־כוונה, לא למחיקה");
    const cfg = rawCfg(env);
    assert.ok(cfg, "watch:cfg שרד קריאת deregister בלי scope (זה היה נתיב שני האירועים האמיתיים)");
    assert.equal(cfg.persistent, true);
    assert.equal(cfg.premiumContinue, false, "רק חימוש הפרימיום נוקה");
    assert.equal(cfg.fullNotifiedKey, "777", "מצב הדה־דופ שרד");
    const st = await call(env, { action: "status", ...CREDS });
    assert.equal(st.body.armed, true);
    assert.equal(st.body.persistent, true);
  });

  it("א4. אחרי ניקוי־כוונה השומר הקבוע עדיין חי בטיק (מנוחה → throttled, לא 'לא חמוש')", async () => {
    const env = makeEnv();
    await call(env, GUARD_REGISTER);
    const cfg = rawCfg(env);
    cfg.wasConnected = false;
    cfg.lastPollAt = Date.now();
    env.EV_BACKUP._map.set("watch:cfg", JSON.stringify(cfg));
    await intentDeregister(env);
    const r = await call(env, { action: "tick", secret: "tick-secret-1" });
    assert.equal(r.status, 200);
    assert.equal(r.body.throttled, true, "הטיק מזהה שומר קבוע חי במנוחה — לא רישום מחוק");
  });

  it("ב. שומר קבוע + deregister בהיקף מלא מהכפתור הייעודי (scope:\"all\") → מחיקה מלאה", async () => {
    const env = makeEnv();
    await call(env, GUARD_REGISTER);
    seedTrackingState(env);
    const r = await fullDeregister(env);
    assert.equal(r.status, 200);
    assert.equal(r.body.armed, false);
    assert.equal(r.body.scope, "all");
    // שלב 4: המחיקה היא טומבסטון ב־D1 (המפה המשותפת) — הרישום מת מבחינת כל קריאה
    assert.equal(JSON.parse(env.EV_BACKUP._map.get("watch:cfg")).__watchTombstone, true, "הרישום נמחק (טומבסטון)");
    assert.equal(JSON.parse(env.EV_BACKUP._map.get("watch:events")).__watchTombstone, true, "גם האירועים נמחקים בכיבוי ייעודי");
    const st = await call(env, { action: "status", ...CREDS });
    assert.equal(st.body.armed, false);
  });

  it("ג. בלי רישום קבוע: deregister מנתיב כוונה על רשומת כוונה רגילה → לא נשארת רשומה תלויה", async () => {
    const env = makeEnv();
    await call(env, PREMIUM_REGISTER);
    assert.ok(rawCfg(env), "רשומת הכוונה נוצרה");
    assert.equal(rawCfg(env).persistent, false);
    const r = await intentDeregister(env);
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(env.EV_BACKUP._map.get("watch:cfg")).__watchTombstone, true, "בלי persistent — ההתנהגות הקודמת נשמרת: מחיקה מלאה (טומבסטון)");
    const st = await call(env, { action: "status", ...CREDS });
    assert.equal(st.body.armed, false);
  });

  it("ג2. deregister מנתיב כוונה כשאין שום רישום → 200 מסודר, לא נוצרת רשומה", async () => {
    const env = makeEnv();
    const r = await intentDeregister(env);
    assert.equal(r.status, 200);
    assert.equal(env.EV_BACKUP._map.has("watch:cfg"), false);
  });

  it("ד. register מחדש אחרי ניקוי־כוונה משחזר רשומה מלאה מעל השומר הקבוע", async () => {
    const env = makeEnv();
    await call(env, GUARD_REGISTER);
    await intentDeregister(env);
    const r = await call(env, PREMIUM_REGISTER);
    assert.equal(r.status, 200);
    const cfg = rawCfg(env);
    assert.equal(cfg.persistent, true, "השומר הקבוע עדיין שם מתחת לחימוש החדש");
    assert.equal(cfg.premiumContinue, true, "חימוש הפרימיום חודש");
    assert.ok(cfg.premiumArmedAt > 0, "חותמת חימוש חדשה נטבעה");
    // ממצא #11 (20.12): ייחוס הלקוח נשאר של השומר הקבוע — בעבר הטסט ציפה ל־c9 של הגוף
    assert.equal(cfg.clientId, null);
    const st = await call(env, { action: "status", ...CREDS });
    assert.equal(st.body.armed, true);
    assert.equal(st.body.persistent, true);
    assert.equal(st.body.premiumContinue, true);
  });

  it("ד2. גם חימוש notifyOnly אחרי ניקוי־כוונה עובד מעל השומר ששרד", async () => {
    const env = makeEnv();
    await call(env, GUARD_REGISTER);
    await intentDeregister(env);
    const r = await call(env, { ...PREMIUM_REGISTER, premiumContinue: false, notifyOnly: true, clientId: "self-1", clientName: "עדן (עצמי)" });
    assert.equal(r.status, 200);
    const cfg = rawCfg(env);
    assert.equal(cfg.persistent, true);
    // ממצא #11 (20.12): בעבר הטסט קיבע notifyOnly === true — חימוש ההתראות כיבה
    // בשקט את פעולות השומר ששרד. כעת notifyOnly של הרשומה הקיימת גובר.
    assert.equal(cfg.notifyOnly, false);
  });
});

// ── שלב 4, אינווריאנט 6 ברמת נקודת הקצה: כשל מחיקת D1 לא נבלע ──
// fake D1 שקריאותיו עובדות אך כתיבותיו (INSERT — כולל טומבסטון המחיקה)
// נכשלות; ה־DDL עובר. מחליפים את הכריכה אחרי שהרישום נוצר ב־D1 תקין.
// (נוסף בסגירת הגל כהמלצת ה־QA העצמאי — נעילת ההתנהגות שאומתה בפרוב חד־פעמי.)
function makeWriteFailingD1(shared) {
  const rows = shared || new Map();
  return {
    _rows: rows,
    prepare(sql) {
      const q = String(sql).trim();
      let bindings = [];
      const stmt = {
        bind(...args) { bindings = args; return stmt; },
        async run() {
          if (q.startsWith("CREATE TABLE")) return { success: true };
          throw new Error("D1 מדומה: כתיבה נכשלה");
        },
        async first() {
          if (q.startsWith("SELECT value FROM watch_state")) {
            return rows.has(bindings[0]) ? { value: rows.get(bindings[0]) } : null;
          }
          throw new Error(`SQL לא נתמך ב־fake D1: ${q.slice(0, 48)}`);
        }
      };
      return stmt;
    }
  };
}

describe("שלב 4 — כשל מחיקה ברמת נקודת הקצה (אינווריאנט 6)", () => {
  it("deregister מלא עם D1 שנכשל בכתיבה → 503 גלוי והרישום נשאר חי", async () => {
    const env = makeEnv();
    assert.equal((await call(env, GUARD_REGISTER)).status, 200);
    env.EV_WATCH_DB = makeWriteFailingD1(env.EV_BACKUP._map);
    const r = await fullDeregister(env);
    assert.equal(r.status, 503, "כשל מחיקה ב־deregister מפורש הוא שגיאה גלויה, לא הצלחה שקרית");
    assert.match(JSON.stringify(r.body), /מחיקת פרטי השומר נכשלה/);
    const cfg = rawCfg(env);
    assert.ok(cfg && !cfg.__watchTombstone, "הרישום לא נמחק — נשאר חי אחרי הכשל");
    const st = await call(env, { action: "status", ...CREDS });
    assert.equal(st.body.armed, true, "הסטטוס עדיין מדווח שומר חמוש");
  });

  it("פקיעת טיק עם D1 שנכשל בכתיבה → deleteFailed:true, בלי כיבוי שגוי, הרישום שורד", async () => {
    const env = makeEnv();
    assert.equal((await call(env, PREMIUM_REGISTER)).status, 200);
    const cfg = rawCfg(env);
    cfg.armedAt = Date.now() - 25 * 3600 * 1000;
    env.EV_BACKUP._map.set("watch:cfg", JSON.stringify(cfg));
    env.EV_WATCH_DB = makeWriteFailingD1(env.EV_BACKUP._map);
    const r = await call(env, { action: "tick", secret: "tick-secret-1" });
    assert.equal(r.status, 200);
    assert.equal(r.body.deleteFailed, true, "הכשל מדווח בתשובת הטיק");
    assert.equal(r.body.armed, true, "התשובה לא טוענת שהשומר כובה");
    const after = rawCfg(env);
    assert.ok(after && !after.__watchTombstone, "הרישום הפג נשאר — הפקיעה תנוסה שוב בטיק הבא");
  });
});

describe("רגרסיית deregister — גשר הפאנל (נתיב הכוונה לא שולח מחיקה מלאה)", () => {
  // בונה את הגשר באותו דפוס כמו בדיקות הגשר ב־wevo-watch.test.mjs:
  // פונקציית המפעל עם תלויות מוזרקות ו־fetch לוכד.
  async function makeBridge(fetchImpl) {
    const src = readFileSync(join(root, "src/views/wevo-watch-bridge.js"), "utf8");
    const { mergeWatchEvents } = await import(pathToFileURL(join(root, "lib/ev-money.mjs")).href);
    const factory = new Function(
      "getWevoCreds", "ownerPeakWindow", "pushWevoLog", "mergeWatchEvents", "fetch",
      src + "\nreturn createWatchBridge;"
    );
    return factory(
      () => ({ email: CREDS.email, password: CREDS.password }),
      () => ({ startMin: PEAK.peakStartMin, endMin: PEAK.peakEndMin }),
      () => {},
      mergeWatchEvents,
      fetchImpl
    )({
      clientsRef: { current: [{ id: "c1", name: "שכן בדיקה" }] },
      openRef: { current: [] },
      getCid: () => "c1",
      setWatchInfo: () => {},
      onUpsertOpen: () => {}
    });
  }
  const okFetch = (sent) => async (url, opts) => {
    sent.push(JSON.parse(opts.body));
    return { ok: true, json: async () => ({ ok: true, armed: true }) };
  };

  it("כוונה בלי premiumContinue → ה־deregister נושא את סימון הכוונה (לא מחיקה מלאה עיוורת)", async () => {
    const sent = [];
    const bridge = await makeBridge(okFetch(sent));
    // זהו בדיוק הטריגר של שני האירועים האמיתיים: armAuthIntent בלי פרימיום
    bridge.syncServerWatch({ clientId: "c1", premiumContinue: false });
    await new Promise(r => setTimeout(r, 30));
    const dereg = sent.find(b => b.action === "deregister");
    assert.ok(dereg, "נשלח deregister לכוונה בלי פרימיום");
    for (const [k, v] of Object.entries(INTENT_MARKER)) {
      assert.equal(dereg[k], v, `ה־deregister מנתיב הכוונה נושא את הסימון ${k}=${v} — בלעדיו השרת מוחק גם שומר קבוע`);
    }
  });

  it("syncServerWatch עם null (ביטול ידני של כוונה מהפאנל) → גם הוא בהיקף־כוונה בלבד, לא כיבוי מלא", async () => {
    const sent = [];
    const bridge = await makeBridge(okFetch(sent));
    bridge.syncServerWatch(null);
    await new Promise(r => setTimeout(r, 30));
    const dereg = sent.find(b => b.action === "deregister");
    assert.ok(dereg, "נשלח deregister");
    assert.equal(dereg.scope, "intent", "ביטול כוונה ידני לא מכבה שומר קבוע — רק כפתור הכיבוי הייעודי");
  });

  it("turnOffServerWatch → הנתיב היחיד ששולח scope:\"all\" (מחיקה מלאה)", async () => {
    const sent = [];
    const bridge = await makeBridge(okFetch(sent));
    assert.equal(typeof bridge.turnOffServerWatch, "function", "הגשר חושף פונקציית כיבוי מלא ייעודית");
    bridge.turnOffServerWatch();
    await new Promise(r => setTimeout(r, 30));
    const dereg = sent.find(b => b.action === "deregister");
    assert.ok(dereg, "נשלח deregister מכיבוי מלא");
    assert.equal(dereg.scope, "all");
  });

  it("חיווט מקור: כפתור «כבה שומר» מחובר ל־turnOffServerWatch בלבד, ו־scope:\"all\" מופיע בגשר פעם אחת", () => {
    const panel = readFileSync(join(root, "src/views/wevo-live-panel.js"), "utf8");
    assert.match(panel, /onWatchOff: \(\) => turnOffServerWatch\(\)/, "הכפתור הייעודי מחווט לכיבוי המלא");
    const bridgeSrc = readFileSync(join(root, "src/views/wevo-watch-bridge.js"), "utf8");
    const allSends = bridgeSrc.match(/watchApi\("deregister", \{ scope: "all" \}\)/g) || [];
    assert.equal(allSends.length, 1, "בדיוק שליחת scope:\"all\" אחת בגשר — מתוך turnOffServerWatch");
    const intentSends = bridgeSrc.match(/watchApi\("deregister", \{ scope: "intent" \}\)/g) || [];
    assert.equal(intentSends.length, 1, "בדיוק שליחת scope:\"intent\" אחת בגשר — מתוך syncServerWatch");
  });

  it("כוונה עם premiumContinue → register עם premiumContinue:true (ללא שינוי)", async () => {
    const sent = [];
    const bridge = await makeBridge(okFetch(sent));
    bridge.syncServerWatch({ clientId: "c1", premiumContinue: true });
    await new Promise(r => setTimeout(r, 30));
    const reg = sent.find(b => b.action === "register");
    assert.ok(reg, "נשלח register");
    assert.equal(reg.premiumContinue, true);
    assert.equal(sent.some(b => b.action === "deregister"), false);
  });
});
