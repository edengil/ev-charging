import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseDsn,
  parseStackFrames,
  buildScrubbedEvent,
  buildEnvelope,
  sendToSentry,
  shouldReport,
  reportError,
} from "../../lib/ev-sentry.mjs";
import { containsSensitive } from "../../lib/ev-scrub.mjs";

const DSN = "https://0123456789abcdef0123456789abcdef@o123.ingest.sentry.io/4567890";

test("parseDsn: מפרק DSN תקין ודוחה פגומים", () => {
  const p = parseDsn(DSN);
  assert.equal(p.origin, "https://o123.ingest.sentry.io");
  assert.equal(p.projectId, "4567890");
  assert.equal(p.publicKey, "0123456789abcdef0123456789abcdef");
  assert.equal(p.prefix, "");
  assert.equal(parseDsn(""), null);
  assert.equal(parseDsn(null), null);
  assert.equal(parseDsn("not a url"), null);
  assert.equal(parseDsn("https://host-no-key/123"), null);
  assert.equal(parseDsn("https://key@host/abc"), null);
});

test("parseStackFrames: מפרק stack של V8 ומחזיר סדר כרונולוגי", () => {
  const stack = [
    "Error: boom",
    "    at inner (https://x.dev/api/f.js:10:5)",
    "    at outer (https://x.dev/api/g.js:20:7)",
  ].join("\n");
  const frames = parseStackFrames(stack);
  assert.equal(frames.length, 2);
  assert.equal(frames[0].function, "outer");
  assert.equal(frames[1].function, "inner");
  assert.equal(frames[1].lineno, 10);
  assert.deepEqual(parseStackFrames(""), []);
  assert.deepEqual(parseStackFrames(undefined), []);
});

test("buildScrubbedEvent: שגיאה עם פרטים רגישים יוצאת נקייה", () => {
  const err = new Error(
    'login failed for edengil94@gmail.com password=hunter2 Authorization: Bearer abcdefgh12345678 tel 053-5217589'
  );
  err.status = 502;
  const ev = buildScrubbedEvent(err, { endpoint: "wevo-sync" });
  assert.equal(containsSensitive(ev), false);
  assert.equal(ev.exception.values[0].type, "Error");
  assert.ok(!JSON.stringify(ev).includes("hunter2"));
  assert.ok(!JSON.stringify(ev).includes("edengil94"));
  assert.equal(ev.tags.api_route, "wevo-sync");
  assert.equal(ev.extra.status, 502);
});

test("buildScrubbedEvent: חותמת־הזמן הנוכחית (epoch float) לא נדגלת כרגישה", () => {
  // רגרסיה 17.12.2026: דפוס הנייד בבדיקת הניקיון תפס את חותמת־הזמן של
  // האירוע עצמו כ"טלפון" — containsSensitive חזר true לפי ספרות המילישנייה,
  // והטסטים כאן ובאינטגרציה נכשלו לסירוגין בלי שום שינוי קוד.
  const ev = buildScrubbedEvent(new Error("plain failure"), { endpoint: "data-sync" });
  assert.equal(containsSensitive({ v: ev.timestamp }), false);
  assert.equal(containsSensitive(ev), false);
});

test("buildScrubbedEvent: שדות חופשיים של השגיאה (detail) לא נכנסים לאירוע", () => {
  const err = new Error("upstream failed");
  err.detail = "raw wevo body with token SECRETDETAIL123";
  err.password = "should-not-leak";
  const ev = buildScrubbedEvent(err, { endpoint: "wevo-sync" });
  const s = JSON.stringify(ev);
  assert.ok(!s.includes("SECRETDETAIL123"));
  assert.ok(!s.includes("should-not-leak"));
});

test("buildEnvelope: שלוש שורות, הכותרת נושאת את מזהה האירוע", () => {
  const ev = buildScrubbedEvent(new Error("x"), {});
  const env = buildEnvelope(parseDsn(DSN), ev, DSN);
  const lines = env.split("\n");
  assert.equal(lines.length, 3);
  assert.equal(JSON.parse(lines[0]).event_id, ev.event_id);
  assert.equal(JSON.parse(lines[1]).type, "event");
  assert.equal(JSON.parse(lines[2]).event_id, ev.event_id);
});

test("sendToSentry: בלי DSN — null ואפס קריאות רשת", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return { ok: true, status: 200 }; };
  assert.equal(await sendToSentry({}, new Error("x"), { fetchImpl }), null);
  assert.equal(await sendToSentry({ SENTRY_DSN: "garbage" }, new Error("x"), { fetchImpl }), null);
  assert.equal(calls, 0);
});

test("sendToSentry: שולח מעטפת לכתובת ה־ingest הנכונה ומחזיר את המטען המנוקה", async () => {
  let seen = null;
  const fetchImpl = async (url, init) => { seen = { url, init }; return { ok: true, status: 200 }; };
  const err = new Error("sync blew up for user@example.com token: abcdefgh12345678");
  const out = await sendToSentry({ SENTRY_DSN: DSN }, err, { fetchImpl, endpoint: "data-sync", test: true });
  assert.equal(out.ok, true);
  assert.equal(out.status, 200);
  assert.ok(seen.url.startsWith("https://o123.ingest.sentry.io/api/4567890/envelope/"));
  // רגרסיה 14.12.2026: sentry_key ב־query בנוסף לכותרת ולמעטפה נדחה ב־401
  assert.ok(!seen.url.includes("?"), "envelope URL must not carry a query string");
  assert.ok(seen.init.headers["X-Sentry-Auth"].includes("sentry_key=0123456789abcdef0123456789abcdef"));
  assert.equal(seen.init.method, "POST");
  assert.equal(containsSensitive(out.event), false);
  assert.equal(out.event.tags.test, "1");
  const bodyLines = seen.init.body.split("\n");
  assert.equal(JSON.parse(bodyLines[2]).event_id, out.eventId);
});

test("sendToSentry: כשל רשת לא זורק", async () => {
  const fetchImpl = async () => { throw new Error("network down"); };
  const out = await sendToSentry({ SENTRY_DSN: DSN }, new Error("x"), { fetchImpl });
  assert.equal(out.ok, false);
  assert.equal(out.status, 0);
});

test("shouldReport: רק לא־צפויות ו־5xx", () => {
  assert.equal(shouldReport(new Error("plain")), true);
  assert.equal(shouldReport(Object.assign(new Error("x"), { status: 500 })), true);
  assert.equal(shouldReport(Object.assign(new Error("x"), { status: 503 })), true);
  assert.equal(shouldReport(Object.assign(new Error("x"), { status: 401 })), false);
  assert.equal(shouldReport(Object.assign(new Error("x"), { status: 400 })), false);
  assert.equal(shouldReport(Object.assign(new Error("x"), { status: 429 })), false);
});

test("reportError: בלי DSN או עם 4xx — לא מדווח; עם 5xx נרשם ב־waitUntil", async () => {
  let waited = null;
  const ctxNoDsn = { env: {}, waitUntil(p) { waited = p; } };
  assert.equal(reportError(ctxNoDsn, Object.assign(new Error("x"), { status: 500 })), false);
  assert.equal(waited, null);

  const ctx = {
    env: { SENTRY_DSN: DSN },
    waitUntil(p) { waited = p; },
  };
  assert.equal(reportError(ctx, Object.assign(new Error("x"), { status: 401 })), false);
  assert.equal(reportError(ctx, Object.assign(new Error("x"), { status: 500 })), true);
  assert.ok(waited instanceof Promise);
  await waited; // לא זורק גם כשה־fetch האמיתי נכשל/מצליח
});

test("שומר סחף: עותק ה־scrub המוטמע ב־watcher/worker.js זהה למקור ב־lib", async () => {
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");
  const lib = readFileSync(join(root, "lib/ev-scrub.mjs"), "utf8");
  const worker = readFileSync(join(root, "watcher/worker.js"), "utf8");
  const m = worker.match(/\/\/ === ev-scrub inline copy[\s\S]*?===\n([\s\S]*?)\n\/\/ === end ev-scrub inline copy ===/);
  assert.ok(m, "בלוק ה־scrub המוטמע לא נמצא ב־worker.js");
  assert.equal(m[1].trim(), lib.trim());
});
