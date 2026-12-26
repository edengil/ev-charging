import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL, fileURLToPath } from "node:url";

// functions/ נכתבו כ־ESM אך package.json הוא commonjs — מעתיקים לעץ זמני עם סיומת mjs
// (אותו דפוס כמו push.test.mjs), עם שכתוב מפרטי הייבוא היחסיים.
const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");
const dir = mkdtempSync(join(tmpdir(), "ev-watch-"));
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
copyAs("watcher/worker.js", "worker.mjs");
const watch = await import(pathToFileURL(join(dir, "api/wevo-watch.mjs")).href);
const workerMod = await import(pathToFileURL(join(dir, "worker.mjs")).href);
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
    throw new Error("fetch לא צפוי בבדיקות השומר: " + url);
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

describe("wevo-watch — שומר צד־שרת", () => {
  it("פעולה לא מוכרת נדחית ב־400", async () => {
    const r = await call(makeEnv(), { action: "bogus" });
    assert.equal(r.status, 400);
    assert.equal(r.body.ok, false);
  });

  it("tick עם סוד שגוי או חסר נדחה ב־403", async () => {
    const env = makeEnv();
    assert.equal((await call(env, { action: "tick", secret: "wrong" })).status, 403);
    assert.equal((await call(env, { action: "tick" })).status, 403);
  });

  it("tick תקין בלי רישום — לא חמוש", async () => {
    const r = await call(makeEnv(), { action: "tick", secret: "tick-secret-1" });
    assert.equal(r.status, 200);
    assert.equal(r.body.armed, false);
  });

  it("register בלי חלון פרימיום נדחה ב־400", async () => {
    const r = await call(makeEnv(), { action: "register", ...CREDS, clientId: "c1" });
    assert.equal(r.status, 400);
  });

  it("register עם פרטי Wevo שגויים נדחה ב־401", async () => {
    cognitoOk = false;
    const r = await call(makeEnv(), REGISTER);
    assert.equal(r.status, 401);
  });

  it("register תקין: נשמר מוצפן (בלי סיסמה בטקסט), status משקף חמוש", async () => {
    const env = makeEnv();
    const r = await call(env, REGISTER);
    assert.equal(r.status, 200);
    assert.equal(r.body.armed, true);
    const raw = env.EV_BACKUP._map.get("watch:cfg");
    assert.ok(raw && !raw.includes("pw-secret-123"), "הסיסמה לא נשמרת כטקסט גלוי ב־KV");
    const st = await call(env, { action: "status", ...CREDS });
    assert.equal(st.body.armed, true);
    assert.equal(st.body.clientName, "שכן בדיקה");
  });

  it("deregister עם אימייל לא תואם נדחה ב־403; תואם מוחק את הרישום", async () => {
    const env = makeEnv();
    await call(env, REGISTER);
    const bad = await call(env, { action: "deregister", email: "other@example.com", password: CREDS.password });
    assert.equal(bad.status, 403);
    const ok = await call(env, { action: "deregister", ...CREDS });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.armed, false);
    const st = await call(env, { action: "status", ...CREDS });
    assert.equal(st.body.armed, false);
  });

  it("tick אחרי 24 שעות פוקע: מוחק רישום ומסמן expired", async () => {
    const env = makeEnv();
    await call(env, REGISTER);
    const cfg = JSON.parse(env.EV_BACKUP._map.get("watch:cfg"));
    cfg.armedAt = Date.now() - 25 * 3600 * 1000;
    env.EV_BACKUP._map.set("watch:cfg", JSON.stringify(cfg));
    const r = await call(env, { action: "tick", secret: "tick-secret-1" });
    assert.equal(r.status, 200);
    assert.equal(r.body.expired, true);
    assert.equal(r.body.armed, false);
    // שלב 4: פקיעה מוחקת בטומבסטון ב־D1 (המפה המשותפת) — לא נשאר רישום חי
    assert.equal(JSON.parse(env.EV_BACKUP._map.get("watch:cfg")).__watchTombstone, true);
  });
});

describe("watcher worker — טריגר הטיק", () => {
  it("scheduled שולח tick עם הסוד לנקודת הקצה של האפליקציה", async () => {
    const calls = [];
    globalThis.fetch = async (url, opts) => {
      calls.push({ url: String(url), opts });
      return new Response("{}", { status: 200 });
    };
    let pending = null;
    const ctx = { waitUntil(p) { pending = p; } };
    await workerMod.default.scheduled({}, { TICK_SECRET: "abc-123" }, ctx);
    await pending;
    // מאז שלב 5 יוצאת גם פעימת־לב Honeybadger אחרי ה־tick — סופרים כאן
    // את קריאות ה־tick בלבד; הפעימה עצמה נבדקת בבלוק ה־check-in למטה.
    const tickCalls = calls.filter(c => c.url.includes("eden-ev-charge.pages.dev"));
    assert.equal(tickCalls.length, 1);
    assert.equal(calls[0].url, "https://eden-ev-charge.pages.dev/api/wevo-watch");
    const body = JSON.parse(calls[0].opts.body);
    assert.equal(body.action, "tick");
    assert.equal(body.secret, "abc-123");
  });

  it("fetch מריץ tick ומחזיר שורת סטטוס", async () => {
    globalThis.fetch = async () => new Response("{\"ok\":true}", { status: 200 });
    const res = await workerMod.default.fetch(new Request("https://worker.example/"), { TICK_SECRET: "abc-123" });
    const txt = await res.text();
    assert.ok(txt.startsWith("tick status 200"));
  });
});

describe("ב3 — eventsFromStateDiff (לכידת אירועי טעינה)", () => {
  const diff = watch.eventsFromStateDiff;
  const T0 = 1768479240000; // plugInTime
  const FULL = 1768501200000;

  it("חיבור חדש מייצר אירוע plugIn עם plugInTime של Wevo", () => {
    const d = diff({ connected: false, charging: false, lastTxnId: null, lastFullMs: null },
      { connected: true, charging: false, transactionId: 777, plugInTime: T0 }, T0 + 60000);
    assert.equal(d.plugIn.txnId, "777");
    assert.equal(d.plugIn.atMs, T0);
    assert.equal(d.chargeStart, undefined);
    assert.equal(d.plugOut, undefined);
  });

  it("מעבר לטעינה מייצר chargeStart בזמן התצפית; בלי שינוי — אין אירועים", () => {
    const prev = { connected: true, charging: false, state: "Preparing", lastTxnId: "777", lastFullMs: null };
    const d = diff(prev, { connected: true, charging: true, state: "Charging", transactionId: 777, plugInTime: T0 }, T0 + 120000);
    assert.equal(d.chargeStart.atMs, T0 + 120000);
    const none = diff({ connected: true, charging: true, state: "Charging", lastTxnId: "777", lastFullMs: null },
      { connected: true, charging: true, state: "Charging", transactionId: 777, plugInTime: T0 }, T0 + 180000);
    assert.deepEqual(none, {});
  });

  it("חותמת full יציבה מייצרת אירוע full; אותה חותמת שוב — לא", () => {
    // חותמת שנראתה גם בדגימה הקודמת (lastFullSeenMs) = יציבה → יורה מיד
    const prev = { connected: true, charging: true, lastTxnId: "777", lastFullMs: null, lastFullSeenMs: FULL, fullNotifiedKey: null };
    const st = { connected: true, charging: false, transactionId: 777, chargingFullTime: FULL };
    const d = diff(prev, st, FULL + 60000);
    assert.equal(d.full.atMs, FULL);
    const again = diff({ ...prev, lastFullMs: FULL, fullNotifiedKey: "777" }, st, FULL + 120000);
    assert.equal(again.full, undefined);
  });

  it("ניתוק מייחס plugOut לעסקה הקודמת גם כשהמצב החדש בלי עסקה", () => {
    const d = diff({ connected: true, charging: false, lastTxnId: "777", lastFullMs: FULL },
      { connected: false, charging: false, transactionId: null }, FULL + 3600000);
    assert.equal(d.plugOut.txnId, "777");
  });

  it("שילוב חיווט בשומר: status מחזיר events, ו־deregister מוחק את מפתח האירועים", () => {
    const src = readFileSync(join(root, "functions/api/wevo-watch.js"), "utf8");
    assert.match(src, /EVENTS_KEY = "watch:events"/);
    assert.match(src, /events,/);
    assert.match(src, /storeDelete\(env, EVENTS_KEY\)/);
    assert.match(src, /recordWatchEvents\(env, cfg, diff/);
  });

  it("עצירת זרם כשהכבל מחובר: chargeStop; SuspendedEVSE מסומן evsePaused", () => {
    const prev = { connected: true, charging: true, lastTxnId: "777", lastFullMs: null };
    const d = diff(prev, { connected: true, charging: false, transactionId: 777, state: "SuspendedEVSE" }, T0 + 3600000);
    assert.ok(d.chargeStop, "chargeStop קיים");
    assert.equal(d.chargeStop.evsePaused, true);
    assert.equal(d.full, undefined);
    const d2 = diff(prev, { connected: true, charging: false, transactionId: 777, state: "Finishing" }, T0 + 3600000);
    assert.ok(d2.full && d2.full.approx, "Finishing אחרי זרם = סיום מקורב, לא עצירת שיא");
    assert.equal(d2.chargeStop, undefined);
  });

  it("full באותה דגימה מדכא chargeStop; בלי טעינה קודמת אין chargeStop", () => {
    const prev = { connected: true, charging: true, lastTxnId: "777", lastFullMs: null };
    const d = diff(prev, { connected: true, charging: false, transactionId: 777, chargingFullTime: FULL, state: "SuspendedEV" }, FULL + 60000);
    assert.ok(d.full);
    assert.equal(d.chargeStop, undefined);
    const idle = diff({ connected: true, charging: false, lastTxnId: "777", lastFullMs: null },
      { connected: true, charging: false, transactionId: 777, state: "SuspendedEVSE" }, T0 + 3600000);
    assert.equal(idle.chargeStop, undefined);
  });

  it("chargeStoppedAt מחווט ברישום האירועים (ראשון בלבד)", () => {
    const src = readFileSync(join(root, "functions/api/wevo-watch.js"), "utf8");
    assert.match(src, /chargeStoppedAt == null/);
    assert.match(src, /e\.chargeStoppedAt = diff\.chargeStop\.atMs/);
  });
});

describe("ב3 v2 — זיהוי מבוסס מצב (רגרסיית 19.10: charging לא נופל ב־SuspendedEV)", () => {
  const diff = watch.eventsFromStateDiff;
  const T0 = 1768479240000;

  it("סיום מזוהה ממעבר Charging→SuspendedEV גם בלי מזהה עסקה ובלי חותמת (זהות לפי שעת חיבור)", () => {
    const prev = { connected: true, charging: true, state: "Charging", lastEventKey: `plug-${T0}`, lastFullMs: null, didCompleteFull: false };
    const st = { connected: true, charging: true, state: "SuspendedEV", transactionId: 0, plugInTime: T0, rateKw: 0 };
    const d = diff(prev, st, T0 + 7200000);
    assert.ok(d.full, "אירוע סיום נוצר");
    assert.equal(d.full.approx, true);
    assert.equal(d.full.txnId, `plug-${T0}`);
    assert.equal(d.chargeStop, undefined);
  });

  it("didCompleteFull שהתהפך מייצר סיום גם אם המצב עוד לא השתנה", () => {
    const prev = { connected: true, charging: true, state: "Charging", lastEventKey: "55", lastFullMs: null, didCompleteFull: false };
    const st = { connected: true, charging: true, state: "Charging", transactionId: 55, plugInTime: T0, didCompleteFull: true };
    const d = diff(prev, st, T0 + 7200000);
    assert.ok(d.full && d.full.approx);
    // הטיק מסמן fullNotifiedKey אחרי כל אירוע full — כך נראה ה־prev האמיתי בסיבוב הבא
    const again = diff({ ...prev, didCompleteFull: true, fullNotifiedKey: "55" }, st, T0 + 7260000);
    assert.equal(again.full, undefined, "לא יורה פעמיים");
  });

  it("SuspendedEV בלי זרם קודם (הושהה מההתחלה) — אין סיום כוזב", () => {
    const prev = { connected: true, charging: true, state: "SuspendedEV", lastEventKey: `plug-${T0}`, lastFullMs: null, didCompleteFull: false };
    const st = { connected: true, charging: true, state: "SuspendedEV", transactionId: null, plugInTime: T0, rateKw: 0 };
    const d = diff(prev, st, T0 + 7200000);
    assert.equal(d.full, undefined);
  });

  it("חיבור בלי מזהה עסקה — plugIn עם זהות שעת־חיבור; ניתוק מיוחס לאותה זהות", () => {
    const d = diff({ connected: false, charging: false, state: null, lastEventKey: null },
      { connected: true, charging: false, state: "Preparing", transactionId: 0, plugInTime: T0 }, T0 + 60000);
    assert.equal(d.plugIn.txnId, `plug-${T0}`);
    const out = diff({ connected: true, charging: true, state: "SuspendedEV", lastEventKey: `plug-${T0}` },
      { connected: false, charging: false, state: "Available", transactionId: null }, T0 + 7300000);
    assert.equal(out.plugOut.txnId, `plug-${T0}`);
  });

  it("שומר מקור: סיום מקורב לא כותב chargingFullTime ברישום האירועים", () => {
    const src = readFileSync(join(root, "functions/api/wevo-watch.js"), "utf8");
    assert.match(src, /diff\.full\.approx/);
    assert.match(src, /e\.endApprox = true/);
  });

  it("סיום שכבר קרה (didCompleteFull דלוק, מעברים נצרכו) מדווח פעם אחת לפי fullNotifiedKey", () => {
    const prev = { connected: true, charging: true, state: "SuspendedEV", lastEventKey: "plug-5", lastFullMs: null, didCompleteFull: true, fullNotifiedKey: null };
    const st = { connected: true, charging: true, state: "SuspendedEV", transactionId: null, plugInTime: 5, didCompleteFull: true };
    const d = diff(prev, st, T0 + 8000000);
    assert.ok(d.full && d.full.approx, "דווח סיום מאוחר");
    const again = diff({ ...prev, fullNotifiedKey: "plug-5" }, st, T0 + 8060000);
    assert.equal(again.full, undefined, "לא מדווח שוב באותו חיבור");
  });

  it("זהות מושב מקומית (watch-*) מה־cfg משמשת כשאין שום זהות מהפיד", () => {
    const prev = { connected: true, charging: true, state: "Charging", lastEventKey: "watch-123", lastFullMs: null, didCompleteFull: false, fullNotifiedKey: null };
    const st = { connected: true, charging: true, state: "SuspendedEV", transactionId: 0, plugInTime: 0, didCompleteFull: true };
    const d = diff(prev, st, T0 + 8000000);
    assert.ok(d.full);
    assert.equal(d.full.txnId, "watch-123");
  });

  it("היפוכי מצב Charging↔SuspendedEV: סיום מקורב אחד בלבד לחיבור (רגרסיית הצפת 19.10)", () => {
    // מדמה את שרשור ה־prev שהטיק שומר: אחרי ירייה ראשונה fullNotifiedKey נטבע
    let prev = { connected: true, charging: true, state: "Charging", lastEventKey: "6301736", lastFullMs: null, didCompleteFull: false, fullNotifiedKey: null };
    let fulls = 0;
    const seq = ["SuspendedEV", "Charging", "SuspendedEV", "Charging", "SuspendedEV", "Charging"];
    seq.forEach((state, i) => {
      const st = { connected: true, charging: true, state, transactionId: 6301736, plugInTime: T0, didCompleteFull: false };
      const d = diff(prev, st, T0 + (i + 1) * 60000);
      if (d.full) {
        fulls++;
        prev = { ...prev, fullNotifiedKey: d.full.txnId };
      }
      prev = { ...prev, state, charging: true };
    });
    assert.equal(fulls, 1, "בדיוק התראת סיום אחת למרות ההיפוכים");
  });

  it("שומר מקור: שער הסיום וחימוש־המחדש מחווטים בטיק", () => {
    const src = readFileSync(join(root, "functions/api/wevo-watch.js"), "utf8");
    assert.match(src, /cfg\.flowSinceMs/);
    assert.match(src, /cfg\.lastFullAtMs = Date\.now\(\)/);
    assert.match(src, /lastStopPushAtMs/);
  });

  it("שומר מקור: הגנות טריות על התראות חיבור/ניתוק (שידור חוזר ממצב קפוא)", () => {
    const src = readFileSync(join(root, "functions/api/wevo-watch.js"), "utf8");
    assert.match(src, /staleReplay/);
    assert.match(src, /plugFresh/);
  });

  it("חותמת full מתקדמת כל דקה אינה יורה; חותמת יציבה או עם didCompleteFull כן (רגרסיית הצפה 19.10)", () => {
    const base = { connected: true, charging: true, state: "SuspendedEV", lastEventKey: "55", lastFullMs: null, lastFullSeenMs: null, didCompleteFull: false, fullNotifiedKey: null };
    const stAt = (full) => ({ connected: true, charging: true, state: "SuspendedEV", transactionId: 55, plugInTime: T0, chargingFullTime: full, didCompleteFull: false });
    // חותמת חדשה בכל דגימה — לעולם לא יציבה, לעולם לא יורה
    let d = diff(base, stAt(T0 + 3600000), T0 + 3600000);
    assert.equal(d.full, undefined);
    d = diff({ ...base, lastFullSeenMs: T0 + 3600000 }, stAt(T0 + 3660000), T0 + 3660000);
    assert.equal(d.full, undefined, "חותמת שזזה שוב — לא יורה");
    // אותה חותמת שתי דגימות רצופות — יורה
    d = diff({ ...base, lastFullSeenMs: T0 + 3600000 }, stAt(T0 + 3600000), T0 + 3720000);
    assert.ok(d.full && !d.full.approx, "חותמת יציבה יורה כסיום מדויק");
    assert.equal(d.full.atMs, T0 + 3600000);
    // חותמת + didCompleteFull — יורה מיד, גם בלי יציבות
    const stFull = { ...stAt(T0 + 3600000), didCompleteFull: true };
    d = diff(base, stFull, T0 + 3600000);
    assert.ok(d.full && !d.full.approx);
    // שער החיבור סגור (כבר דווח סיום) — חותמת חדשה לא יורה שוב
    d = diff({ ...base, fullNotifiedKey: "55" }, stFull, T0 + 3800000);
    assert.equal(d.full, undefined);
  });
});

describe("שומר התראות — notifyOnly (גם ללקוח עצמי)", () => {
  it("register עם notifyOnly נשמר ב־cfg ומוחזר ב־status; בלי הדגל — false", async () => {
    const env = makeEnv();
    const r = await call(env, { ...REGISTER, clientId: "self-1", clientName: "עדן (עצמי)", notifyOnly: true });
    assert.equal(r.status, 200);
    const cfg = JSON.parse(env.EV_BACKUP._map.get("watch:cfg"));
    assert.equal(cfg.notifyOnly, true);
    const st = await call(env, { action: "status", ...CREDS });
    assert.equal(st.body.notifyOnly, true);
    const env2 = makeEnv();
    await call(env2, REGISTER);
    assert.equal(JSON.parse(env2.EV_BACKUP._map.get("watch:cfg")).notifyOnly, false);
    const st2 = await call(env2, { action: "status", ...CREDS });
    assert.equal(st2.body.notifyOnly, false);
  });

  it("H6/M6: חימוש notifyOnly מעל שומר קבוע — persistent ומצב הדה־דופ נשמרים", async () => {
    const env = makeEnv();
    await call(env, { ...REGISTER, persistent: true, autoApprove: true, clientId: null, clientName: "שומר קבוע" });
    const key = "watch:cfg";
    const cfg1 = JSON.parse(env.EV_BACKUP._map.get(key));
    cfg1.fullNotifiedKey = "777";
    cfg1.lastFullSeenMs = 123456;
    cfg1.wasConnected = true;
    env.EV_BACKUP._map.set(key, JSON.stringify(cfg1));
    const r = await call(env, { ...REGISTER, notifyOnly: true });
    assert.equal(r.status, 200);
    const cfg2 = JSON.parse(env.EV_BACKUP._map.get(key));
    assert.equal(cfg2.persistent, true, "שומר קבוע לא נדרס לחולף");
    // ממצא #11 (20.12): בעבר הטסט קיבע notifyOnly === true — הבאג עצמו: חימוש
    // ההתראות כיבה בשקט את פעולות השומר הקבוע. כעת הרשומה הקיימת גוברת.
    assert.equal(cfg2.notifyOnly, false, "notifyOnly של השומר הקבוע גובר על הגוף (ממצא #11)");
    assert.equal(cfg2.clientId, null, "ייחוס הלקוח נשאר של השומר (ממצא #11)");
    assert.equal(cfg2.clientName, "שומר קבוע", "ייחוס הלקוח נשאר של השומר (ממצא #11)");
    assert.equal(cfg2.fullNotifiedKey, "777", "שער כבר־הותרע לא אופס");
    assert.equal(cfg2.lastFullSeenMs, 123456);
    assert.equal(cfg2.wasConnected, true);
  });

  // ── ממצא #11 (20.12): רישום notifyOnly מעל שומר קבוע חמוש נבלע במיזוג ──
  // החוזה: notifyOnly וייחוס הלקוח של הרשומה הקיימת גוברים על הגוף; הבליעה
  // מתועדת בלוג (register-notify-merged) ומסומנת בתשובה (mergedIntoGuard).
  // חריג יחיד: body.persistent===true (חימוש־מחדש של השומר עצמו, armGuard).

  async function decryptCreds(env, blob) {
    const dec = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey("raw", dec(env.EV_WATCH_KEY), { name: "AES-GCM" }, false, ["decrypt"]);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: dec(blob.iv) }, key, dec(blob.ct));
    return JSON.parse(new TextDecoder().decode(pt));
  }

  const GUARD_ARM = { ...REGISTER, persistent: true, autoApprove: true, clientId: null, clientName: "שומר קבוע" };
  const NOTIFY_ARM = { ...REGISTER, clientId: "self-1", clientName: "עדן (עצמי)", notifyOnly: true };

  it("#11-א: notifyOnly מעל שומר קבוע — המצב והייחוס של השומר נשמרים, לוג ותשובה מסמנים מיזוג", async () => {
    const env = makeEnv();
    await call(env, GUARD_ARM);
    const r = await call(env, NOTIFY_ARM);
    assert.equal(r.status, 200);
    assert.equal(r.body.mergedIntoGuard, true, "התשובה מסמנת שהבקשה מוזגה לשומר הקבוע");
    const cfg = JSON.parse(env.EV_BACKUP._map.get("watch:cfg"));
    assert.equal(cfg.notifyOnly, false);
    assert.equal(cfg.persistent, true);
    assert.equal(cfg.autoApprove, true);
    assert.equal(cfg.clientId, null);
    assert.equal(cfg.clientName, "שומר קבוע");
    const log = JSON.parse(env.EV_BACKUP._map.get("watch:log"));
    assert.ok(log.some((e) => e.kind === "register-notify-merged"), "נרשמה רשומת register-notify-merged בלוג");
  });

  it("#11-ב: אחרי מיזוג notifyOnly פעולות השומר חיות — אישור ראשון בחיבור לא־בפרימיום", async () => {
    const env = makeEnv();
    await call(env, GUARD_ARM);
    await call(env, NOTIFY_ARM);
    const cfg = JSON.parse(env.EV_BACKUP._map.get("watch:cfg"));
    const d = watch.decideGuardActions(
      cfg,
      { charging: false },
      { connected: true, charging: false },
      { plugIn: { txnId: "9", atMs: 1000 } },
      { peak: false, flip: false, peakKey: "pk0" }
    );
    assert.equal(d.authorizeFirst, true, "השומר עדיין מאשר — לא רק הדגל שרד, גם הפעולה");
  });

  it("#11-ג: notifyOnly מעל שומר קבוע עם פרטי Wevo חדשים — ה־creds מתעדכנים והמצב נשמר", async () => {
    const env = makeEnv();
    await call(env, GUARD_ARM);
    const NEW_CREDS = { email: "new@example.com", password: "pw-new-456" };
    const r = await call(env, { action: "register", ...NEW_CREDS, clientId: "self-1", clientName: "עדן (עצמי)", notifyOnly: true, peakStartMin: 1020, peakEndMin: 1380 });
    assert.equal(r.status, 200);
    const cfg = JSON.parse(env.EV_BACKUP._map.get("watch:cfg"));
    assert.deepEqual(await decryptCreds(env, cfg.credsBlob), NEW_CREDS, "credsBlob נושא את הפרטים החדשים");
    assert.equal(cfg.notifyOnly, false);
    assert.equal(cfg.persistent, true);
    assert.equal(cfg.clientName, "שומר קבוע");
  });

  it("#11-ד: notifyOnly מעל חימוש פרימיום חולף (לא קבוע) — חל כהיום", async () => {
    const env = makeEnv();
    await call(env, { ...REGISTER, premiumContinue: true });
    const r = await call(env, NOTIFY_ARM);
    assert.equal(r.status, 200);
    assert.equal(r.body.mergedIntoGuard, undefined, "בלי שומר קבוע אין מיזוג");
    const cfg = JSON.parse(env.EV_BACKUP._map.get("watch:cfg"));
    assert.equal(cfg.notifyOnly, true);
    assert.equal(cfg.persistent, false);
    assert.equal(cfg.clientId, "self-1");
  });

  it("#11-ה: חימוש־מחדש של השומר (persistent מהגוף) מעל שומר קיים — ערכי הגוף חלים", async () => {
    const env = makeEnv();
    await call(env, GUARD_ARM);
    const r = await call(env, { ...REGISTER, persistent: true, autoApprove: true, clientId: "c7", clientName: "שומר מחודש" });
    assert.equal(r.status, 200);
    const cfg = JSON.parse(env.EV_BACKUP._map.get("watch:cfg"));
    assert.equal(cfg.clientId, "c7");
    assert.equal(cfg.clientName, "שומר מחודש");
    assert.equal(cfg.persistent, true);
    assert.equal(cfg.notifyOnly, false);
  });

  it("#11-ו: כוונת־פרימיום מעל שומר קבוע — הייחוס נשמר והפרימיום נחמש כהיום", async () => {
    const env = makeEnv();
    await call(env, GUARD_ARM);
    const r = await call(env, { ...REGISTER, clientId: "c9", clientName: "שכן טעינה", premiumContinue: true });
    assert.equal(r.status, 200);
    assert.equal(r.body.mergedIntoGuard, undefined, "mergedIntoGuard שמור לבליעת notifyOnly בלבד");
    const cfg = JSON.parse(env.EV_BACKUP._map.get("watch:cfg"));
    assert.equal(cfg.clientId, null, "ייחוס הלקוח נשאר של השומר (ממצא #11)");
    assert.equal(cfg.clientName, "שומר קבוע");
    assert.equal(cfg.premiumContinue, true, "חימוש הפרימיום חל כהיום");
    assert.ok(cfg.premiumArmedAt > 0);
    assert.equal(cfg.persistent, true);
  });

  it("שומרים: שערי האישור בטיק וההתראות מחווטים", () => {
    const src = readFileSync(join(root, "functions/api/wevo-watch.js"), "utf8");
    assert.match(src, /decideGuardActions\(cfg/, "הטיק עובד דרך פונקציית ההחלטה");
    assert.match(src, /if \(!cfg \|\| cfg\.notifyOnly\) return out/, "notifyOnly מכבה את כל האישורים בהחלטה");
    assert.match(src, /premiumArmActive/, "שער חימוש הפרימיום מחווט");
    assert.match(src, /הטעינה הסתיימה ב־/);
    assert.match(src, /הטעינה הופסקה/);
    assert.match(src, /הכבל נותק/);
  });

  it("שומרי פאנל: חימוש שומר התראות וכפתור ההפעלה", () => {
    const panel = readFileSync(join(root, "src/views/wevo-live-panel.js"), "utf8");
    assert.match(panel, /armNotifyWatch/);
    // שלב 3ב בפיצול הפאנל: באנר השומר עבר ל־WatchBanner בקטעי התצוגה
    const sections = readFileSync(join(root, "src/views/wevo-panel-sections.js"), "utf8");
    assert.match(sections, /wevo-watch-notify-arm/);
    assert.match(sections, /watchInfo\.notifyOnly/);
    // שלב 2 בפיצול הפאנל: מטען הרישום של armNotifyWatch עבר לגשר השומר
    const bridge = readFileSync(join(root, "src/views/wevo-watch-bridge.js"), "utf8");
    assert.match(bridge, /notifyOnly: true/);
  });
});

describe("שומר קבוע — decideGuardActions", () => {
  const decide = watch.decideGuardActions;
  const GUARD = { persistent: true, autoApprove: true, premiumContinue: false, notifyOnly: false, plugActedKey: null, actedKey: null };
  const plugDiff = { plugIn: { txnId: "9", atMs: 1000 } };
  const idleSt = { connected: true, charging: false };
  const flipCtx = { peak: true, flip: true, peakKey: "pk1" };

  it("חיבור לא בשיא — אישור ראשון אוטומטי; אותו חיבור שוב — לא", () => {
    const d = decide(GUARD, { charging: false }, idleSt, plugDiff, { peak: false, flip: false, peakKey: "pk0" });
    assert.equal(d.authorizeFirst, true);
    assert.equal(d.plugKey, "plug:9:1000");
    const again = decide({ ...GUARD, plugActedKey: "plug:9:1000" }, { charging: false }, idleSt, plugDiff, { peak: false, flip: false, peakKey: "pk0" });
    assert.equal(again.authorizeFirst, false);
  });

  it("חיבור בשעות שיא — אין אישור, רק התראה להחלטת עדן", () => {
    const d = decide(GUARD, { charging: false }, idleSt, plugDiff, { peak: true, flip: false, peakKey: "pk1" });
    assert.equal(d.authorizeFirst, false);
    assert.equal(d.notifyPeakPlug, true);
  });

  it("מעבר לשיא באמצע טעינה: עם חימוש פרימיום — אישור המשך; בלעדיו (שומר קבוע) — התראת עצירה בלבד", () => {
    const stopped = { connected: true, charging: false };
    const withPrem = decide({ ...GUARD, premiumContinue: true }, { charging: true }, stopped, {}, flipCtx);
    assert.equal(withPrem.authorizePremium, true);
    const again = decide({ ...GUARD, premiumContinue: true, actedKey: "pk1" }, { charging: true }, stopped, {}, flipCtx);
    assert.equal(again.authorizePremium, false, "actedKey מונע אישור כפול באותו חלון");
    const guardOnly = decide(GUARD, { charging: true }, stopped, {}, flipCtx);
    assert.equal(guardOnly.authorizePremium, false);
    assert.equal(guardOnly.notifyPeakStop, true);
  });

  it("רישום מורשת (בלי שדות חדשים) נחשב חימוש פרימיום; notifyOnly מכבה הכול", () => {
    const stopped = { connected: true, charging: false };
    const legacy = decide({ notifyOnly: false }, { charging: true }, stopped, {}, flipCtx);
    assert.equal(legacy.authorizePremium, true);
    const notify = decide({ notifyOnly: true, autoApprove: true, persistent: true }, { charging: false }, idleSt, plugDiff, { peak: false, flip: false, peakKey: "x" });
    assert.deepEqual(notify, { authorizeFirst: false, plugKey: null, authorizePremium: false, notifyPeakPlug: false, notifyPeakStop: false });
  });

  it("רישום שומר קבוע נשמר; חימוש פרימיום מתמזג לתוכו ולא דורס אותו; הסטטוס חושף את הדגלים", async () => {
    const env = makeEnv();
    const g = await call(env, { ...REGISTER, clientId: null, clientName: "שומר קבוע", persistent: true, autoApprove: true, premiumContinue: false });
    assert.equal(g.status, 200);
    let cfg = JSON.parse(env.EV_BACKUP._map.get("watch:cfg"));
    assert.equal(cfg.persistent, true);
    assert.equal(cfg.autoApprove, true);
    assert.equal(cfg.premiumContinue, false);
    const p = await call(env, { ...REGISTER, clientId: "c9", clientName: "שכן טעינה", premiumContinue: true });
    assert.equal(p.status, 200);
    cfg = JSON.parse(env.EV_BACKUP._map.get("watch:cfg"));
    assert.equal(cfg.persistent, true, "השומר הקבוע שרד את חימוש הפרימיום");
    assert.equal(cfg.premiumContinue, true);
    assert.ok(cfg.premiumArmedAt > 0);
    // ממצא #11 (20.12): גם ייחוס הלקוח נשמר במיזוג — בעבר הטסט ציפה לשם הגוף
    assert.equal(cfg.clientName, "שומר קבוע");
    const st = await call(env, { action: "status", ...CREDS });
    assert.equal(st.body.persistent, true);
    assert.equal(st.body.premiumContinue, true);
    assert.equal(st.body.autoApprove, true);
  });

  it("שומר קבוע במנוחה: טיק מדולג (throttled) בלי קריאת Wevo", async () => {
    const env = makeEnv();
    await call(env, { ...REGISTER, clientId: null, clientName: "שומר קבוע", persistent: true, autoApprove: true, premiumContinue: false });
    const cfg = JSON.parse(env.EV_BACKUP._map.get("watch:cfg"));
    cfg.wasConnected = false;
    cfg.lastPollAt = Date.now();
    env.EV_BACKUP._map.set("watch:cfg", JSON.stringify(cfg));
    const r = await call(env, { action: "tick", secret: "tick-secret-1" });
    assert.equal(r.status, 200);
    assert.equal(r.body.throttled, true);
  });

  it("פקיעת חימוש פרימיום בתוך שומר קבוע: החימוש מתבטל, השומר לא נמחק", async () => {
    const env = makeEnv();
    await call(env, { ...REGISTER, clientId: null, clientName: "שומר קבוע", persistent: true, autoApprove: true, premiumContinue: false });
    await call(env, { ...REGISTER, clientId: "c9", clientName: "שכן", premiumContinue: true });
    const cfg = JSON.parse(env.EV_BACKUP._map.get("watch:cfg"));
    cfg.premiumArmedAt = Date.now() - 25 * 3600 * 1000;
    cfg.lastPollAt = Date.now() - 10 * 60 * 1000;
    env.EV_BACKUP._map.set("watch:cfg", JSON.stringify(cfg));
    await call(env, { action: "tick", secret: "tick-secret-1" }); // ייכשל בשליפת מצב (fetch מדומה) — ההורדה קורית לפניה
    const after = JSON.parse(env.EV_BACKUP._map.get("watch:cfg"));
    assert.ok(after, "השומר הקבוע לא נמחק");
    assert.equal(after.premiumContinue, false, "חימוש הפרימיום בוטל");
    assert.equal(after.persistent, true);
  });

  it("שומרי פאנל: שומר קבוע + חימוש פרימיום מפורש ברישום", () => {
    const panel = readFileSync(join(root, "src/views/wevo-live-panel.js"), "utf8");
    assert.match(panel, /armGuard/);
    // שלב 3ב בפיצול הפאנל: באנר השומר עבר ל־WatchBanner בקטעי התצוגה
    const sections = readFileSync(join(root, "src/views/wevo-panel-sections.js"), "utf8");
    assert.match(sections, /wevo-watch-guard-arm/);
    // שלב 2 בפיצול הפאנל: מטעני הרישום של armGuard/syncServerWatch עברו לגשר השומר
    const bridge = readFileSync(join(root, "src/views/wevo-watch-bridge.js"), "utf8");
    assert.match(bridge, /persistent: true/);
    assert.match(bridge, /premiumContinue: true/);
  });
});

describe("fullPushAllowed — שער סיום במצב קפוא", () => {
  const allowed = watch.fullPushAllowed;
  const NOW = 1792400000000;
  it("שמירה בריאה — תמיד דוחף", () => {
    assert.equal(allowed({ txnId: "1", atMs: NOW - 3600000, approx: true }, { state: "SuspendedEV" }, NOW, true), true);
    assert.equal(allowed({ txnId: "1", atMs: NOW - 3600000 }, { state: "SuspendedEV" }, NOW, true), true);
  });
  it("קפוא + חותמת טריה — דוחף; חותמת ישנה — לא", () => {
    assert.equal(allowed({ txnId: "1", atMs: NOW - 120000 }, { state: "SuspendedEV", chargingFullTime: NOW - 120000 }, NOW, false), true);
    assert.equal(allowed({ txnId: "1", atMs: NOW - 3600000 }, { state: "SuspendedEV", chargingFullTime: NOW - 3600000 }, NOW, false), false);
  });
  it("קפוא + מקורב במצב Finishing — דוחף; ב־SuspendedEV בלי חותמת — לא", () => {
    assert.equal(allowed({ txnId: "1", atMs: NOW, approx: true }, { state: "Finishing" }, NOW, false), true);
    assert.equal(allowed({ txnId: "1", atMs: NOW, approx: true }, { state: "SuspendedEV" }, NOW, false), false);
  });
  it("אין אירוע — לא דוחף", () => {
    assert.equal(allowed(null, { state: "Charging" }, NOW, true), false);
  });
  it("שומר מקור: שערי שמירה־קפואה מחווטים לכל דחיפות האירועים", () => {
    const src = readFileSync(join(root, "functions/api/wevo-watch.js"), "utf8");
    assert.match(src, /persistenceHealthy/);
    assert.match(src, /fullPushAllowed\(diff\.full/);
    assert.match(src, /notifyPeakStop && persistenceHealthy/);
    assert.match(src, /!decide\.notifyPeakStop && persistenceHealthy/);
  });
});

describe("גשר שומר הפאנל — תיקון ב3: מיזוג חותמות דרך onUpsertOpen", () => {
  it("refreshWatchInfo מחיל טלאי חותמות על רשומה פתוחה ולא מאפס את watchInfo", async () => {
    const src = readFileSync(join(root, "src/views/wevo-watch-bridge.js"), "utf8");
    assert.ok(!src.includes("dataStore.upsertOpenSessions"), "אין עוד קריאה ל־dataStore שלא קיים במערכת");
    const { mergeWatchEvents } = await import(pathToFileURL(join(root, "lib/ev-money.mjs")).href);
    const factory = new Function(
      "getWevoCreds", "ownerPeakWindow", "pushWevoLog", "mergeWatchEvents", "fetch",
      src + "\nreturn createWatchBridge;"
    );
    const upserts = [];
    const watchInfos = [];
    const t0 = 1760000000000;
    const openRec = {
      id: "o1", wevoTxnId: "123", clientId: "c1",
      plugInAt: new Date(t0).toISOString(), chargeStartedAt: null, chargeEndedAt: null
    };
    const statusData = {
      ok: true, armed: true,
      events: { "123": { plugInAt: t0, chargeStartedAt: t0 + 60000, chargingFullTime: t0 + 3600000 } }
    };
    const bridge = factory(
      () => ({ email: "a@b.c", password: "x" }),
      () => ({ startMin: 0, endMin: 0 }),
      () => {},
      mergeWatchEvents,
      async () => ({ ok: true, json: async () => statusData })
    )({
      clientsRef: { current: [] },
      openRef: { current: [openRec] },
      getCid: () => "",
      setWatchInfo: (v) => watchInfos.push(v),
      onUpsertOpen: (p) => upserts.push(p)
    });
    bridge.refreshWatchInfo();
    await new Promise(r => setTimeout(r, 30));
    assert.equal(upserts.length, 1, "הטלאי הוחל פעם אחת דרך onUpsertOpen");
    assert.equal(upserts[0].id, "o1");
    assert.ok(upserts[0].chargeStartedAt, "חותמת תחילת הטעינה מולאה מאירוע השומר");
    assert.ok(upserts[0].chargeEndedAt, "חותמת סיום הטעינה מולאה מאירוע השומר");
    assert.ok(upserts[0].verifiedEndAt, "חותמת הסיום המאומתת מולאה");
    assert.ok(watchInfos.length >= 1 && watchInfos[0] && watchInfos[0].armed, "watchInfo קיבל את נתוני הסטטוס");
    assert.ok(!watchInfos.includes(null), "watchInfo לא אופס בגלל שגיאת מיזוג");
  });

  it("בלי אירועי שומר תואמים — אין upsert ו־watchInfo מוגדר כרגיל", async () => {
    const src = readFileSync(join(root, "src/views/wevo-watch-bridge.js"), "utf8");
    const { mergeWatchEvents } = await import(pathToFileURL(join(root, "lib/ev-money.mjs")).href);
    const factory = new Function(
      "getWevoCreds", "ownerPeakWindow", "pushWevoLog", "mergeWatchEvents", "fetch",
      src + "\nreturn createWatchBridge;"
    );
    const upserts = [];
    const watchInfos = [];
    const statusData = { ok: true, armed: true, events: {} };
    const bridge = factory(
      () => ({ email: "a@b.c", password: "x" }),
      () => ({ startMin: 0, endMin: 0 }),
      () => {},
      mergeWatchEvents,
      async () => ({ ok: true, json: async () => statusData })
    )({
      clientsRef: { current: [] },
      openRef: { current: [{ id: "o9", wevoTxnId: "999" }] },
      getCid: () => "",
      setWatchInfo: (v) => watchInfos.push(v),
      onUpsertOpen: (p) => upserts.push(p)
    });
    bridge.refreshWatchInfo();
    await new Promise(r => setTimeout(r, 30));
    assert.equal(upserts.length, 0);
    assert.ok(watchInfos[0] && watchInfos[0].armed);
  });
});

describe("M36: טיק עם ביצוע authorize חיובי מקצה לקצה", () => {
  // M36 (ביקורת 30.10): עד היום שני ה־harness־ים דימו fetch שזורק על כל URL
  // שאינו Cognito — טיק שהיה אמור לאשר מעולם לא הגיע לפקודת Wevo. כאן
  // fetch מתוסרט מלא (Cognito + REST + WebSocket מדומה) וטיק שלם מבצע
  // אישור ראשון אמיתי, עם אסרטים על ה־payload, ה־actedKey, היומן והאירועים.
  class FakeWS {
    static instances = [];
    constructor(script) {
      this.sent = [];
      this.listeners = {};
      this.script = script;
      this.closed = false;
      FakeWS.instances.push(this);
    }
    accept() {}
    addEventListener(type, fn) {
      (this.listeners[type] ||= []).push(fn);
    }
    send(data) {
      if (this.closed) return;
      const payload = JSON.parse(data);
      this.sent.push(payload);
      const reply = this.script ? this.script(payload) : null;
      if (reply) {
        queueMicrotask(() => {
          if (!this.closed) (this.listeners.message || []).forEach(fn => fn({ data: JSON.stringify(reply) }));
        });
      }
    }
    close() {
      this.closed = true;
    }
  }

  it("חיבור רכב מחוץ לפרימיום → השומר שולח authorize נקי ורושם actedKey + יומן + אירוע", async () => {
    const CHARGER = "TACW2242722G1263";
    const nowSec = Math.floor(Date.now() / 1000);
    const stateMsg = state => ({
      chargerIdentifier: CHARGER,
      state,
      transactionData: { transactionId: 777, plugInTime: nowSec - 120, totalEnergyKwh: 3 }
    });
    let authorized = false;
    FakeWS.instances = [];
    globalThis.fetch = async url => {
      const u = String(url);
      if (u.includes("cognito-idp")) {
        return new Response(JSON.stringify({ AuthenticationResult: { AccessToken: "tok-1" } }), {
          status: 200, headers: { "Content-Type": "application/json" }
        });
      }
      if (u.includes("/rest/user/details")) {
        return new Response(JSON.stringify({ email: CREDS.email, chargerIdentifier: CHARGER, connector: 1 }), {
          status: 200, headers: { "Content-Type": "application/json" }
        });
      }
      if (u.includes("/rest/transactions")) {
        return new Response(JSON.stringify([
          { transactionId: 777, isOngoing: true, plugInTime: nowSec - 120, totalEnergyKwh: 3 }
        ]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.endsWith("/ws")) {
        return {
          status: 101,
          webSocket: new FakeWS(payload => {
            if (payload.command === "authorize") {
              authorized = true;
              return stateMsg("Charging");
            }
            if (payload.command === "getState") return stateMsg(authorized ? "Charging" : "Preparing");
            return null;
          })
        };
      }
      throw new Error("fetch לא צפוי בבדיקת M36: " + u);
    };

    // חלון פיק שלא מכיל את השעה הנוכחית בירושלים — כדי שהטיק יהיה מחוץ לפרימיום
    // בכל שעה ויום שבהם הבדיקה רצה (בסופ״ש אין פיק ממילא).
    const p = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    }).formatToParts(new Date());
    const nowMin = (Number(p.find(x => x.type === "hour").value) % 24) * 60 + Number(p.find(x => x.type === "minute").value);
    const [ps, pe] = [[0, 60], [300, 360], [720, 780], [1200, 1260]].find(([s, e]) => nowMin < s || nowMin >= e);

    const env = makeEnv();
    const reg = await call(env, {
      action: "register", ...CREDS, clientId: "c1", clientName: "שכן בדיקה",
      peakStartMin: ps, peakEndMin: pe, autoApprove: true
    });
    assert.equal(reg.status, 200);

    const tick = await call(env, { action: "tick", secret: "tick-secret-1" });
    assert.equal(tick.status, 200);
    assert.equal(tick.body.ok, true);

    // פקודת authorize אחת בדיוק, נקייה (בלי שדות נוספים כמו boost)
    const authPayloads = FakeWS.instances.flatMap(ws => ws.sent).filter(x => x.command === "authorize");
    assert.equal(authPayloads.length, 1);
    assert.deepEqual(Object.keys(authPayloads[0]).sort(), ["chargerIdentifier", "command", "connector"]);
    assert.equal(authPayloads[0].chargerIdentifier, CHARGER);

    // actedKey נשמר בתצורת השומר — הטיק הבא לא יאשר שוב לאותו חיבור
    const cfg = JSON.parse(env.EV_BACKUP._map.get("watch:cfg"));
    assert.match(cfg.plugActedKey, /^plug:777:/);

    // אירוע החיבור נרשם תחת מזהה העסקה
    const events = JSON.parse(env.EV_BACKUP._map.get("watch:events"));
    assert.ok(events["777"] && typeof events["777"].plugInAt === "number");

    // ופעולת האישור נרשמה ביומן השומר
    const log = JSON.parse(env.EV_BACKUP._map.get("watch:log"));
    assert.ok(log.some(e => e.kind === "authorize-first"));
  });
});

describe("watcher worker — דיווח Sentry על כשלי טריגר (גל 1)", () => {
  const FAKE_DSN = "https://0123456789abcdef0123456789abcdef@o123.ingest.sentry.io/4567890";

  it("scheduled: tick שהחזיר 500 מדווח ל־Sentry עם מטען מנוקה", async () => {
    const ingest = [];
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      if (u.includes("ingest.sentry.io")) {
        ingest.push({ url: u, body: opts.body });
        return new Response("{}", { status: 200 });
      }
      return new Response('{"error":"boom password=hunter2"}', { status: 500 });
    };
    let pending = null;
    const ctx = { waitUntil(p) { pending = p; } };
    await workerMod.default.scheduled({}, { TICK_SECRET: "abc-123", SENTRY_DSN: FAKE_DSN }, ctx);
    await pending;
    assert.equal(ingest.length, 1);
    assert.ok(ingest[0].url.includes("/api/4567890/envelope/"));
    const payload = JSON.parse(ingest[0].body.split("\n")[2]);
    assert.equal(payload.transaction, "ev-watch-tick");
    assert.equal(payload.extra.status, 500);
    assert.ok(!ingest[0].body.includes("hunter2"), "סיסמת הקנרית דלפה ל־Sentry");
  });

  it("scheduled: בלי SENTRY_DSN — אפס דיווח גם על tick כושל", async () => {
    const urls = [];
    globalThis.fetch = async (url) => { urls.push(String(url)); return new Response("{}", { status: 500 }); };
    let pending = null;
    const ctx = { waitUntil(p) { pending = p; } };
    await workerMod.default.scheduled({}, { TICK_SECRET: "abc-123" }, ctx);
    await pending;
    // אפס קריאות ל־Sentry; קריאת tick אחת + פעימת־לב Honeybadger אחת
    // (הפעימה יוצאת גם על tick כושל — היא מעידה על חיות ה־Worker)
    assert.equal(urls.filter(u => u.includes("ingest.sentry.io")).length, 0);
    assert.equal(urls.filter(u => u.includes("eden-ev-charge.pages.dev")).length, 1);
    assert.equal(urls.filter(u => u.includes("api.honeybadger.io/v1/check_in/")).length, 1);
  });

  it("fetch עם ?sentry-test=1: אירוע בדיקה נקי מקצה־לקצה", async () => {
    globalThis.fetch = async (url) => {
      if (String(url).includes("ingest.sentry.io")) return new Response("{}", { status: 200 });
      throw new Error("הבדיקה לא אמורה לקרוא ל־tick");
    };
    const res = await workerMod.default.fetch(
      new Request("https://worker.example/?sentry-test=1"),
      { TICK_SECRET: "abc-123", SENTRY_DSN: FAKE_DSN },
      { waitUntil() {} }
    );
    const body = JSON.parse(await res.text());
    assert.equal(body.ok, true);
    assert.equal(body.ingestStatus, 200);
    assert.equal(body.clean, true);
    const s = JSON.stringify(body.payload);
    for (const canary of ["hunter2", "faketoken123456", "FAKE-RFID-1", "FAKE-PRIVATE-D", "test@example.com", "050-1234567", "0501234567"]) {
      assert.ok(!s.includes(canary), "דלף: " + canary);
    }
    assert.equal(body.payload.tags.test, "1");
  });

  it("fetch עם ?sentry-test=1 בלי DSN: ‏503 מסודר, בלי קריאת רשת", async () => {
    let calls = 0;
    globalThis.fetch = async () => { calls++; return new Response("{}", { status: 200 }); };
    const res = await workerMod.default.fetch(
      new Request("https://worker.example/?sentry-test=1"),
      { TICK_SECRET: "abc-123" },
      { waitUntil() {} }
    );
    assert.equal(res.status, 503);
    assert.equal(calls, 0);
  });
});

describe("watcher worker — פעימת־לב Honeybadger (check-in, שלב 5)", () => {
  const HB_URL = "https://api.honeybadger.io/v1/check_in/RYIE6D";

  it("scheduled: פעימת־לב יוצאת אחרי ה־tick, לכתובת ה־check-in המדויקת, ב־GET", async () => {
    const calls = [];
    globalThis.fetch = async (url, opts) => {
      calls.push({ url: String(url), method: (opts && opts.method) || "GET" });
      return new Response("{}", { status: 200 });
    };
    let pending = null;
    const ctx = { waitUntil(p) { pending = p; } };
    await workerMod.default.scheduled({}, { TICK_SECRET: "abc-123" }, ctx);
    await pending;
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, "https://eden-ev-charge.pages.dev/api/wevo-watch");
    assert.equal(calls[1].url, HB_URL);
    assert.equal(calls[1].method, "GET");
  });

  it("scheduled: כשל רשת בפעימת־הלב לא שובר את ה־tick ולא זורק", async () => {
    const calls = [];
    globalThis.fetch = async (url) => {
      const u = String(url);
      calls.push(u);
      if (u.includes("api.honeybadger.io")) throw new Error("hb unreachable");
      return new Response("{\"ok\":true}", { status: 200 });
    };
    let pending = null;
    const ctx = { waitUntil(p) { pending = p; } };
    await workerMod.default.scheduled({}, { TICK_SECRET: "abc-123" }, ctx);
    await pending; // חייב להסתיים בלי rejection
    assert.equal(calls.filter(u => u.includes("eden-ev-charge.pages.dev")).length, 1);
    assert.equal(calls.filter(u => u.includes("api.honeybadger.io")).length, 1);
  });

  it("scheduled: פעימה יוצאת גם כשה־tick עצמו נכשל ברשת", async () => {
    const calls = [];
    globalThis.fetch = async (url) => {
      const u = String(url);
      calls.push(u);
      if (u.includes("eden-ev-charge.pages.dev")) throw new Error("network down");
      return new Response("{}", { status: 200 });
    };
    let pending = null;
    const ctx = { waitUntil(p) { pending = p; } };
    await workerMod.default.scheduled({}, { TICK_SECRET: "abc-123" }, ctx);
    await pending;
    assert.equal(calls.filter(u => u.includes("api.honeybadger.io/v1/check_in/")).length, 1);
  });

  it("fetch ידני: אין פעימת־לב (פעימה היא רק ב־scheduled)", async () => {
    const calls = [];
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      return new Response("{\"ok\":true}", { status: 200 });
    };
    const res = await workerMod.default.fetch(new Request("https://worker.example/"), { TICK_SECRET: "abc-123" });
    assert.equal(res.status, 200);
    assert.equal(calls.filter(u => u.includes("api.honeybadger.io")).length, 0);
  });
});
