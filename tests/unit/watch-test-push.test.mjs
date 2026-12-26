import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL, fileURLToPath } from "node:url";

// ═══════════════════════════════════════════════════════════════════════════
// גל 4 (תוכנית סגירת ביקורת 20.12.2026): פעולת השרת test-push — התראת מבחן
// מהפאנל. עד היום ה־push יצא רק מאירועי טעינה אמיתיים בטיק, ולא הייתה שום
// דרך לוודא שהצינור עובד בלי לחכות לטעינה. הפעולה החדשה מאומתת כמו
// deregister, קוראת ל־pushToAllSubscribers עם payload מבחן קבוע, ומחזירה
// ספירות שליחה — כדי שעדן ילחץ "שלח התראת מבחן" ויאשר שההתראה הגיעה.
//
// ── הנחות חוזה (נכתב במקביל ליישום של הסניור; ההורה מתאים אם סטה) ──
//  1. שם הפעולה: "test-push" ב־onRequestPost של functions/api/wevo-watch.js.
//  2. אימות זהה ל־deregister: verifyCreds מול Cognito (פרטים שגויים → 401,
//     כמו register/deregister; שדות חסרים → 400), ואם קיים watch:cfg —
//     אימייל שאינו תואם את אימייל הרישום → 403. בשני הכשלונות: אפס שליחות.
//  3. ההצלחה מחזירה { ok:true, action:"test-push", subs, sent, failed } —
//     subs/sent הן הספירות שמחזיר pushToAllSubscribers
//     מ־functions/_shared/push.js (אומת מול היישום שנחת).
//  4. payload המבחן קבוע ביישום: כותרת "🔔 התראת מבחן — אפליקציית
//     הטעינה", גוף "זוהי התראת מבחן..." ותג "ev-test-push". טסט ד מפענח
//     את גוף ה־push המוצפן (RFC 8291, צד־מקבל) ומאמת את המחרוזות המדויקות
//     ואת מעטפת web_push 8030.
//  5. ‏pushToAllSubscribers דורש VAPID_PRIVATE_JWK תקין ב־env (בלעדיו הוא
//     מחזיר skipped ולא שולח כלום) — הטסטים מייצרים JWK אמיתי (P-256).
// ═══════════════════════════════════════════════════════════════════════════

// functions/ נכתבו כ־ESM אך package.json הוא commonjs — מעתיקים לעץ זמני עם
// סיומת mjs (אותו דפוס כמו wevo-watch.test.mjs), עם שכתוב מפרטי הייבוא.
const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");
const dir = mkdtempSync(join(tmpdir(), "ev-watch-testpush-"));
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
const pushMod = await import(pathToFileURL(join(dir, "_shared/push.mjs")).href);
rmSync(dir, { recursive: true, force: true });

const { bytesToB64url } = pushMod;

// מפתח VAPID אמיתי לסביבת הטסט (אחרת pushToAllSubscribers מדלג בשקט)
const vapidPair = await crypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]
);
const vapidJwk = await crypto.subtle.exportKey("jwk", vapidPair.privateKey);
const VAPID_JWK_B64 = bytesToB64url(new TextEncoder().encode(JSON.stringify(vapidJwk)));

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

// שלב 4: שער loadCfg דורש כריכת D1 — fake D1 מינימלי (הטסטים כאן לא
// נוגעים במצב השומר עצמו; מנויי ה־push נשארים ב־KV כבייצור).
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
    EV_WATCH_TICK_SECRET: "tick-secret-1",
    VAPID_PRIVATE_JWK: VAPID_JWK_B64
  };
}

// מנוי push אמיתי מבחינה קריפטוגרפית — כדי שאפשר יהיה לפענח את הגוף בצד המקבל
const PUSH_ORIGIN = "https://push.test";
async function makeSubscription(endpoint) {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]
  );
  const pubRaw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const authBytes = crypto.getRandomValues(new Uint8Array(16));
  return {
    sub: {
      endpoint,
      keys: { p256dh: bytesToB64url(pubRaw), auth: bytesToB64url(authBytes) }
    },
    privateKey: pair.privateKey,
    authBytes,
    pubRaw
  };
}

function seedSubs(env, receivers) {
  env.EV_BACKUP._map.set("push:subs", JSON.stringify(receivers.map(r => r.sub)));
}

// פענוח גוף push בצד המקבל (אותו אלגוריתם כמו round-trip ב־push.test.mjs)
async function decryptPushBody(bodyBytes, receiver) {
  const body = new Uint8Array(bodyBytes);
  const salt = body.slice(0, 16);
  const idlen = body[20];
  const senderPub = body.slice(21, 21 + idlen);
  const ct = body.slice(21 + idlen);
  const senderKey = await crypto.subtle.importKey(
    "raw", senderPub, { name: "ECDH", namedCurve: "P-256" }, false, []
  );
  const secret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: senderKey }, receiver.privateKey, 256)
  );
  const hmac = async (key, data) => {
    const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
  };
  const cat = (...ps) => {
    const o = new Uint8Array(ps.reduce((n, p) => n + p.length, 0));
    let off = 0;
    for (const p of ps) { o.set(p, off); off += p.length; }
    return o;
  };
  const enc = new TextEncoder();
  const prkKey = await hmac(receiver.authBytes, secret);
  const ikm = await hmac(prkKey, cat(enc.encode("WebPush: info\0"), receiver.pubRaw, senderPub, new Uint8Array([1])));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, cat(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);
  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["decrypt"]);
  const pt = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, aesKey, ct));
  assert.equal(pt[pt.length - 1], 2, "תוחם הרשומה האחרון של aes128gcm");
  return new TextDecoder().decode(pt.slice(0, -1));
}

let cognitoOk = true;
let pushCalls = [];
const realFetch = globalThis.fetch;
beforeEach(() => {
  cognitoOk = true;
  pushCalls = [];
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    if (u.includes("cognito-idp")) {
      if (cognitoOk) {
        return new Response(JSON.stringify({ AuthenticationResult: { AccessToken: "tok-1" } }), {
          status: 200, headers: { "Content-Type": "application/json" }
        });
      }
      return new Response(JSON.stringify({ message: "Incorrect username or password.", __type: "NotAuthorizedException" }), {
        status: 400, headers: { "Content-Type": "application/json" }
      });
    }
    if (u.startsWith(PUSH_ORIGIN)) {
      pushCalls.push({ url: u, opts });
      return new Response("", { status: 201 });
    }
    throw new Error("fetch לא צפוי בבדיקות test-push: " + u);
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
const TEST_PUSH = { action: "test-push", ...CREDS };

describe("wevo-watch — test-push (התראת מבחן, גל 4)", () => {
  it("א: בקשה מאומתת עם מנוי אחד — push אחד יוצא ל־endpoint, תשובה ok עם ספירות", async () => {
    const env = makeEnv();
    await call(env, REGISTER);
    const receiver = await makeSubscription(`${PUSH_ORIGIN}/sub/abc`);
    seedSubs(env, [receiver]);

    const r = await call(env, TEST_PUSH);
    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true);
    assert.equal(r.body.action, "test-push");
    assert.equal(r.body.sent, 1, "מנוי אחד קיבל");
    assert.equal(r.body.subs, 1, "מנוי אחד רשום");

    assert.equal(pushCalls.length, 1, "בדיוק קריאת push אחת");
    assert.equal(pushCalls[0].url, `${PUSH_ORIGIN}/sub/abc`);
    assert.equal(pushCalls[0].opts.method, "POST");
    assert.ok(
      String(pushCalls[0].opts.headers.Authorization || "").startsWith("vapid t="),
      "הקריאה חתומה ב־VAPID"
    );
    assert.equal(pushCalls[0].opts.headers["Content-Encoding"], "aes128gcm");
  });

  it("ב1: אימייל שאינו תואם את רישום השומר — 403 ואפס קריאות push", async () => {
    const env = makeEnv();
    await call(env, REGISTER);
    const receiver = await makeSubscription(`${PUSH_ORIGIN}/sub/abc`);
    seedSubs(env, [receiver]);

    const r = await call(env, { action: "test-push", email: "other@example.com", password: CREDS.password });
    assert.equal(r.status, 403);
    assert.equal(r.body.ok, false);
    assert.equal(pushCalls.length, 0, "שום push לא יצא על אימות שנכשל");
  });

  it("ב2: פרטי Wevo שגויים (Cognito דוחה) — 401 ואפס קריאות push", async () => {
    const env = makeEnv();
    await call(env, REGISTER);
    const receiver = await makeSubscription(`${PUSH_ORIGIN}/sub/abc`);
    seedSubs(env, [receiver]);

    cognitoOk = false;
    const r = await call(env, TEST_PUSH);
    assert.equal(r.status, 401);
    assert.equal(r.body.ok, false);
    assert.equal(pushCalls.length, 0, "שום push לא יצא על אימות שנכשל");
  });

  it("ג: אין מנויים (מפתח חסר או רשימה ריקה) — ok עם 0 נשלחו, בלי שגיאה ובלי קריאות", async () => {
    const envMissing = makeEnv();
    await call(envMissing, REGISTER);
    const r1 = await call(envMissing, TEST_PUSH);
    assert.equal(r1.status, 200);
    assert.equal(r1.body.ok, true);
    assert.equal(r1.body.sent, 0);
    assert.equal(r1.body.subs, 0);

    const envEmpty = makeEnv();
    await call(envEmpty, REGISTER);
    envEmpty.EV_BACKUP._map.set("push:subs", "[]");
    const r2 = await call(envEmpty, TEST_PUSH);
    assert.equal(r2.status, 200);
    assert.equal(r2.body.ok, true);
    assert.equal(r2.body.sent, 0);
    assert.equal(r2.body.subs, 0);

    assert.equal(pushCalls.length, 0);
  });

  it("ד: גוף ה־push המפוענח הוא payload המבחן במעטפת ההצהרתית", async () => {
    const env = makeEnv();
    await call(env, REGISTER);
    const receiver = await makeSubscription(`${PUSH_ORIGIN}/sub/abc`);
    seedSubs(env, [receiver]);

    const r = await call(env, TEST_PUSH);
    assert.equal(r.status, 200);
    assert.equal(pushCalls.length, 1);

    const plain = await decryptPushBody(pushCalls[0].opts.body, receiver);
    const payload = JSON.parse(plain);
    assert.equal(payload.web_push, 8030, "מעטפת Declarative Web Push");
    assert.equal(payload.title, "🔔 התראת מבחן — אפליקציית הטעינה");
    assert.equal(payload.body, "זוהי התראת מבחן. אם היא הגיעה אליך — התראות הטעינה עובדות כרגיל.");
    assert.equal(payload.tag, "ev-test-push");
    assert.equal(payload.notification.title, payload.title);
    assert.equal(payload.notification.body, payload.body);
    assert.equal(payload.notification.tag, payload.tag);
    assert.ok(
      payload.notification.navigate.endsWith("?notify=" + encodeURIComponent(payload.tag)),
      "כתובת הניווט נגזרת מהתג"
    );
  });
});
