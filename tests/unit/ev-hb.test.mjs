import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  HB_NOTICES_URL,
  parseHbBacktrace,
  buildRawNotice,
  buildScrubbedNotice,
  buildCheckedNotice,
  sendNoticeToHb,
  createClientReporter,
  initClientErrorReporting,
} from "../../lib/ev-hb.mjs";
import { containsSensitive } from "../../lib/ev-scrub.mjs";

const KEY = "hb-test-key-123";
const flush = () => new Promise(r => setTimeout(r, 25));

function okResponse(body = { id: "hb-id-1" }, status = 201) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

// fetch מזויף שמנתב לפי URL: הודעות ל־Honeybadger נרשמות, ו־/api/hb-config
// מחזיר את גוף הקונפיג שנקבע בבדיקה.
function fakeFetch({ configBody = { ok: true, hbKey: null }, failUrls = [] } = {}) {
  const calls = [];
  const impl = async (url, opts = {}) => {
    const u = String(url);
    calls.push({ url: u, opts });
    if (failUrls.some(f => u.includes(f))) throw new Error("network down");
    if (u === HB_NOTICES_URL) return okResponse();
    if (u.endsWith("/api/hb-config")) return okResponse(configBody, 200);
    throw new Error("unexpected url: " + u);
  };
  impl.calls = calls;
  impl.notices = () => calls.filter(c => c.url === HB_NOTICES_URL);
  impl.configs = () => calls.filter(c => c.url.endsWith("/api/hb-config"));
  return impl;
}

describe("ev-hb — parseHbBacktrace", () => {
  it("מפרק stack של V8 לפורמט Honeybadger, בסדר המחסנית", () => {
    const stack = [
      "Error: boom",
      "    at inner (https://x.dev/a.js:10:5)",
      "    at outer (https://x.dev/b.js:20:7)",
    ].join("\n");
    const frames = parseHbBacktrace(stack);
    assert.equal(frames.length, 2);
    assert.deepEqual(frames[0], { number: 10, file: "https://x.dev/a.js", method: "inner" });
    assert.deepEqual(frames[1], { number: 20, file: "https://x.dev/b.js", method: "outer" });
    assert.deepEqual(parseHbBacktrace(""), []);
    assert.deepEqual(parseHbBacktrace(undefined), []);
  });
});

describe("ev-hb — buildScrubbedNotice", () => {
  it("שגיאה עם פרטים רגישים יוצאת נקייה, והמפתח לא בתוך המטען", () => {
    const err = new Error(
      "login failed for test@example.com password=hunter2 Authorization: Bearer abc123token tel 050-1234567"
    );
    const notice = buildScrubbedNotice(err, { source: "window.onerror", url: "https://eden-ev-charge.pages.dev/" });
    const s = JSON.stringify(notice);
    for (const canary of ["hunter2", "abc123token", "test@example.com", "050-1234567", "0501234567"]) {
      assert.ok(!s.includes(canary), "דלף: " + canary);
    }
    assert.equal(containsSensitive(notice), false);
    assert.equal(notice.error.class, "Error");
    assert.deepEqual(notice.error.tags, ["client"]);
    assert.equal(notice.error.context.source, "window.onerror");
    assert.equal(notice.request.url, "https://eden-ev-charge.pages.dev/");
    assert.ok(!s.includes("X-API-Key"));
  });

  it("context נוסף: רק ערכים פרימיטיביים נכנסים", () => {
    const notice = buildRawNotice(new Error("x"), {
      context: { phase: "sync", retries: 2, nested: { a: 1 }, fn: () => {} },
    });
    assert.equal(notice.error.context.phase, "sync");
    assert.equal(notice.error.context.retries, 2);
    assert.equal("nested" in notice.error.context, false);
    assert.equal("fn" in notice.error.context, false);
  });

  it("buildCheckedNotice: מטען נקי עובר; שער מוזרק שחוסם מחזיר null", () => {
    assert.ok(buildCheckedNotice(new Error("plain failure")) !== null);
    assert.equal(buildCheckedNotice(new Error("plain failure"), { checkSensitive: () => true }), null);
  });
});

describe("ev-hb — sendNoticeToHb", () => {
  it("בלי מפתח — null ואפס קריאות רשת", async () => {
    const f = fakeFetch();
    assert.equal(await sendNoticeToHb("", new Error("x"), { fetchImpl: f }), null);
    assert.equal(await sendNoticeToHb(null, new Error("x"), { fetchImpl: f }), null);
    assert.equal(await sendNoticeToHb("   ", new Error("x"), { fetchImpl: f }), null);
    assert.equal(f.calls.length, 0);
  });

  it("שליחה תקינה: URL, POST, כותרת X-API-Key, מטען מנוקה", async () => {
    const f = fakeFetch();
    const out = await sendNoticeToHb(KEY, new Error("boom password=hunter2"), { fetchImpl: f });
    assert.equal(out.ok, true);
    assert.equal(out.status, 201);
    assert.equal(out.id, "hb-id-1");
    assert.equal(f.calls.length, 1);
    const call = f.calls[0];
    assert.equal(call.url, "https://api.honeybadger.io/v1/notices");
    assert.equal(call.opts.method, "POST");
    assert.equal(call.opts.headers["X-API-Key"], KEY);
    const body = JSON.parse(call.opts.body);
    assert.equal(body.error.class, "Error");
    assert.ok(!call.opts.body.includes("hunter2"));
    assert.ok(!call.opts.body.includes(KEY), "המפתח לא אמור להופיע במטען");
  });

  it("שער הניקיון חוסם: checkSensitive חיובי — לא נשלח כלום", async () => {
    const f = fakeFetch();
    const out = await sendNoticeToHb(KEY, new Error("x"), { fetchImpl: f, checkSensitive: () => true });
    assert.equal(out.ok, false);
    assert.equal(out.blocked, true);
    assert.equal(f.calls.length, 0);
  });

  it("כשל רשת לא זורק; סטטוס שגיאה מוחזר כמו שהוא", async () => {
    const f = fakeFetch({ failUrls: ["api.honeybadger.io"] });
    const out = await sendNoticeToHb(KEY, new Error("x"), { fetchImpl: f });
    assert.equal(out.ok, false);
    assert.equal(out.status, 0);
    const f500 = async () => ({ ok: false, status: 500, json: async () => ({}) });
    const out500 = await sendNoticeToHb(KEY, new Error("x"), { fetchImpl: f500 });
    assert.equal(out500.ok, false);
    assert.equal(out500.status, 500);
  });
});

describe("ev-hb — createClientReporter", () => {
  it("מפתח ישיר: מדווח בלי לגעת ב־/api/hb-config", async () => {
    const f = fakeFetch();
    const r = createClientReporter({ apiKey: KEY, fetchImpl: f });
    assert.equal(await r.report(new Error("client boom")), true);
    assert.equal(f.notices().length, 1);
    assert.equal(f.configs().length, 0);
    assert.equal(f.notices()[0].opts.headers["X-API-Key"], KEY);
  });

  it("דה־דופ: אותו אובייקט שגיאה, ואותה חתימה מאותו אתר — דיווח אחד", async () => {
    const f = fakeFetch();
    const r = createClientReporter({ apiKey: KEY, fetchImpl: f });
    const err = new Error("dup boom");
    assert.equal(await r.report(err), true);
    assert.equal(await r.report(err), false);
    const mk = () => new Error("same site boom");
    assert.equal(await r.report(mk()), true);
    assert.equal(await r.report(mk()), false);
    assert.equal(f.notices().length, 2);
  });

  it("מפתח מהקונפיג: נשלף פעם אחת ומשמש לשליחה", async () => {
    const f = fakeFetch({ configBody: { ok: true, hbKey: "cfg-key-9" } });
    const r = createClientReporter({ fetchImpl: f });
    assert.equal(await r.report(new Error("via config")), true);
    assert.equal(await r.report(new Error("via config 2")), true);
    assert.equal(f.configs().length, 1);
    assert.equal(f.notices().length, 2);
    assert.equal(f.notices()[0].opts.headers["X-API-Key"], "cfg-key-9");
  });

  it("אין מפתח בשרת: no-op שקט, הקונפיג נשלף פעם אחת בלבד", async () => {
    const f = fakeFetch({ configBody: { ok: true, hbKey: null } });
    const r = createClientReporter({ fetchImpl: f });
    assert.equal(await r.report(new Error("a")), false);
    assert.equal(await r.report(new Error("b")), false);
    assert.equal(f.configs().length, 1);
    assert.equal(f.notices().length, 0);
  });

  it("תקרת דיווחים: מעבר למכסה לא נשלח יותר", async () => {
    const f = fakeFetch();
    const r = createClientReporter({ apiKey: KEY, fetchImpl: f, maxReports: 2 });
    assert.equal(await r.report(new Error("one")), true);
    assert.equal(await r.report(new Error("two")), true);
    assert.equal(await r.report(new Error("three")), false);
    assert.equal(f.notices().length, 2);
  });

  it("כשל רשת בכל מקום: report מחזיר false ולא זורק", async () => {
    const f = fakeFetch({ failUrls: ["api.honeybadger.io", "/api/hb-config"] });
    const r1 = createClientReporter({ apiKey: KEY, fetchImpl: f });
    assert.equal(await r1.report(new Error("x")), false);
    const r2 = createClientReporter({ fetchImpl: f });
    assert.equal(await r2.report(new Error("y")), false);
  });

  it("סיבת דחייה שאינה Error (מחרוזת) מנורמלת ומדווחת", async () => {
    const f = fakeFetch();
    const r = createClientReporter({ apiKey: KEY, fetchImpl: f });
    assert.equal(await r.report("plain string rejection"), true);
    const body = JSON.parse(f.notices()[0].opts.body);
    assert.equal(body.error.message, "plain string rejection");
  });
});

describe("ev-hb — initClientErrorReporting", () => {
  function fakeTarget() {
    const handlers = {};
    return {
      handlers,
      addEventListener(type, fn) { (handlers[type] ||= []).push(fn); },
      fire(type, event) { for (const fn of handlers[type] || []) fn(event); },
    };
  }

  it("מחבר error ו־unhandledrejection; אותו אירוע לא מדווח פעמיים", async () => {
    const f = fakeFetch();
    const target = fakeTarget();
    initClientErrorReporting({ apiKey: KEY, fetchImpl: f, target });
    const err = new Error("uncaught boom");
    target.fire("error", { error: err });
    await flush();
    assert.equal(f.notices().length, 1);
    target.fire("error", { error: err });
    await flush();
    assert.equal(f.notices().length, 1);
    target.fire("unhandledrejection", { reason: new Error("rejected boom") });
    await flush();
    assert.equal(f.notices().length, 2);
    const body = JSON.parse(f.notices()[1].opts.body);
    assert.equal(body.error.context.source, "unhandledrejection");
  });

  it("בלי מפתח בשרת: ה־handlers שקטים לגמרי", async () => {
    const f = fakeFetch({ configBody: { ok: true, hbKey: null } });
    const target = fakeTarget();
    initClientErrorReporting({ fetchImpl: f, target });
    target.fire("error", { error: new Error("silent") });
    await flush();
    assert.equal(f.notices().length, 0);
  });

  it("target בלי addEventListener: לא זורק ומחזיר מדווח", () => {
    const r = initClientErrorReporting({ target: {} });
    assert.equal(typeof r.report, "function");
  });
});
