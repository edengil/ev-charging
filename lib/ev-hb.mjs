// ev-hb.mjs — דיווח שגיאות דפדפן (צד־לקוח) ל־Honeybadger בלי SDK (גל כלי־הסטודנט,
// שלב 5). חלוקת העבודה המאושרת: Sentry נשאר לדיווח שגיאות צד־שרת
// (functions/api, דרך lib/ev-sentry.mjs); Honeybadger מכסה זמינות (uptime),
// פעימת־לב של השומר (check-in, ב־watcher/worker.js) — ודיווח שגיאות הדפדפן
// שכאן. עד לחיווט הזה שגיאות לקוח היו בלתי־נראות לגמרי (באג ה־ReferenceError
// של 15.12 נתפס רק מצילום מסך של עדן).
//
// כללי ברזל (אותם כללים כמו ev-sentry):
// 1. כל הודעה (notice) עוברת scrubEvent (lib/ev-scrub.mjs) לפני השליחה, ואחרי
//    הניקוי עוברת שער containsSensitive: מטען שעדיין מסומן רגיש לא נשלח בכלל.
//    המפתח עצמו נוסע רק בכותרת X-API-Key, לעולם לא בתוך המטען.
// 2. בלי מפתח מוגדר — no-op מוחלט: אפס קריאות רשת, אפס שינוי התנהגות. המפתח
//    הוא מפתח־דיווח של פרויקט (publishable, כמו DSN של Sentry): הוא מאפשר רק
//    לשלוח הודעות לפרויקט הזה, לא לקרוא נתונים ולא לנהל את החשבון — ולכן
//    מותר לו להגיע לדפדפן. הלקוח מקבל אותו בזמן ריצה מ־GET /api/hb-config
//    (functions/api/hb-config.js קורא את הסוד HONEYBADGER_API_KEY ב־Pages);
//    המפתח האמיתי לעולם לא נכתב במאגר.
// 3. הדיווח לעולם לא זורק ולא מפריע לאפליקציה: כל נתיב עטוף ב־try/catch.

import { scrubEvent, containsSensitive } from "./ev-scrub.mjs";

export const HB_NOTICES_URL = "https://api.honeybadger.io/v1/notices";
export const HB_CONFIG_URL = "/api/hb-config";
const CLIENT = "ev-hb/1.0";
// תקרה קשיחה לדיווחים בהפעלת דף אחת: לולאת שגיאות לא תציף את הפרויקט.
export const HB_MAX_REPORTS_PER_SESSION = 10;

// פריימים מתוך stack של V8 לפורמט ה־backtrace של Honeybadger
// ({number, file, method}), בסדר המחסנית המקורי (הקריאה האחרונה ראשונה) —
// כמו שה־notifier הרשמי של Honeybadger שולח. (ב־ev-sentry אותו פירוק
// מוחזר בסדר כרונולוגי כי כך Sentry מצפה; כאן אין ייבוא משם כדי שהמודול
// יישאר עצמאי לצרור ה־IIFE בבאנדל הדפדפן.)
export function parseHbBacktrace(stack) {
  if (typeof stack !== "string" || !stack) return [];
  const frames = [];
  for (const line of stack.split("\n")) {
    const m = line.match(/^\s*at\s+(?:(.+?)\s+\()?(.+?):(\d+):(\d+)\)?\s*$/);
    if (!m) continue;
    frames.push({ number: Number(m[3]), file: m[2], method: m[1] || "?" });
  }
  return frames.slice(0, 50);
}

function toError(error) {
  if (error instanceof Error) return error;
  if (error && typeof error === "object" && typeof error.message === "string") {
    const e = new Error(error.message);
    if (typeof error.name === "string" && error.name) e.name = error.name;
    if (typeof error.stack === "string") e.stack = error.stack;
    return e;
  }
  return new Error(String(error ?? "unknown error"));
}

// בונה את ה־notice הגולמי (לפני ניקוי). רק שדות בטוחים נכנסים: סוג/הודעת/
// מחסנית של השגיאה + מטא־דאטה מובנה (רכיב, מקור, גרסת אפליקציה, כתובת עמוד).
// שום גוף בקשה, שום כותרות, שום שדות חופשיים של אובייקט השגיאה.
export function buildRawNotice(error, opts = {}) {
  const err = toError(error);
  const frames = parseHbBacktrace(err.stack || "");
  const context = { component: typeof opts.component === "string" && opts.component ? opts.component : "web-client" };
  if (typeof opts.source === "string" && opts.source) context.source = opts.source;
  if (opts.context && typeof opts.context === "object") {
    for (const [k, v] of Object.entries(opts.context)) {
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") context[k] = v;
    }
  }
  // שדות שנעדרים בכוונה (התנגשות עם מילון ה־scrub, אומת בניסוי):
  // ‏server.environment_name ו־server.hostname — המפתח environment_name
  // מוסתר בגלל מקטע "name", והערך של hostname נדגל בבדיקת המחרוזת של
  // containsSensitive (מילת־המפתח "name" בתוך שם המפתח) — הראשון היה
  // מגיע כ־"[REDACTED]" והשני חוסם כל הודעה בשער. הסביבה נרשמת במקום
  // זאת ב־context.environment, ו־Honeybadger ממילא קובע production
  // כברירת מחדל לצד־לקוח. גם request.session נעדר: מפתח "session"
  // רגיש, וה־{} היה מוחלף במחרוזת "[REDACTED]" ושובר את צורת השדה.
  // (לפי תורת ה־scrub של המאגר, הסתרת־יתר של שדה תמים אינה תקלה —
  // אבל כאן ההשמטה נקייה יותר מערך מוסתר.)
  const notice = {
    notifier: { name: CLIENT, url: "https://eden-ev-charge.pages.dev", version: "1.0", language: "javascript" },
    error: {
      class: err.name || "Error",
      message: err.message || String(err),
      backtrace: frames,
      tags: ["client"],
      context: { environment: "production", ...context },
    },
    request: {
      url: typeof opts.url === "string" ? opts.url : "",
      component: context.component,
      action: "",
      params: {},
      cgi_data: {},
    },
    server: {
      project_root: "/",
      ...(typeof opts.revision === "string" && opts.revision ? { revision: opts.revision } : {}),
    },
  };
  return notice;
}

// ה־notice כפי שיישלח בפועל — אחרי הניקוי.
export function buildScrubbedNotice(error, opts = {}) {
  return scrubEvent(buildRawNotice(error, opts));
}

// שער הניקיון: מחזיר את ה־notice המנוקה, או null אם גם אחרי הניקוי הוא
// מסומן רגיש — ואז לא שולחים כלום (הסתרת־יתר עדיפה על דליפה).
export function buildCheckedNotice(error, opts = {}) {
  const notice = buildScrubbedNotice(error, opts);
  const check = typeof opts.checkSensitive === "function" ? opts.checkSensitive : containsSensitive;
  return check(notice) ? null : notice;
}

// שולח הודעת שגיאה אחת ל־Honeybadger. מחזיר null כשאין מפתח תקין (no-op),
// { ok:false, blocked:true } כשהשער חסם, אחרת { ok, status, id, notice }
// כשה־notice הוא המטען המנוקה שנשלח. לעולם לא זורק.
// opts.fetchImpl ו־opts.checkSensitive ניתנים להזרקה בטסטים (אותו דפוס
// כמו opts.fetchImpl ב־ev-sentry).
export async function sendNoticeToHb(apiKey, error, opts = {}) {
  try {
    const key = typeof apiKey === "string" ? apiKey.trim() : "";
    if (!key) return null;
    const notice = buildCheckedNotice(error, opts);
    if (!notice) return { ok: false, status: 0, id: null, blocked: true, notice: null };
    const fetchImpl = opts.fetchImpl || fetch;
    const res = await fetchImpl(HB_NOTICES_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "X-API-Key": key,
      },
      body: JSON.stringify(notice),
    });
    let id = null;
    if (res && typeof res.json === "function") {
      const data = await res.json().catch(() => null);
      if (data && typeof data.id === "string") id = data.id;
    }
    return { ok: !!(res && res.ok), status: res ? res.status : 0, id, blocked: false, notice };
  } catch {
    return { ok: false, status: 0, id: null, blocked: false, notice: null };
  }
}

function pageUrl() {
  try {
    return typeof location !== "undefined" && location && typeof location.href === "string" ? location.href : "";
  } catch {
    return "";
  }
}

function appRevision() {
  try {
    const v = typeof globalThis !== "undefined" ? globalThis.__APP_VERSION__ : null;
    return v && typeof v.commit === "string" ? v.commit : "";
  } catch {
    return "";
  }
}

// מדווח לקוח עם מצב: דה־דופ (אותו אובייקט שגיאה או אותה חתימת הודעה לא
// מדווחים פעמיים באותה הפעלת דף) + תקרת דיווחים. המפתח נפתר פעם אחת
// להפעלה (opts.apiKey ישיר, או שליפה מ־/api/hb-config) וגם תוצאת "אין
// מפתח" נשמרת — כדי שהיעדר מפתח יישאר no-op שקט ולא סדרת שליפות.
export function createClientReporter(opts = {}) {
  const fetchImpl = opts.fetchImpl || null;
  const configUrl = typeof opts.configUrl === "string" && opts.configUrl ? opts.configUrl : HB_CONFIG_URL;
  const maxReports = Number.isFinite(opts.maxReports) ? opts.maxReports : HB_MAX_REPORTS_PER_SESSION;
  const seenObjects = new WeakSet();
  const seenSignatures = new Set();
  let sent = 0;
  let keyPromise = null;

  function resolveKey() {
    if (typeof opts.apiKey === "string" && opts.apiKey.trim()) return Promise.resolve(opts.apiKey.trim());
    if (!keyPromise) {
      keyPromise = (async () => {
        try {
          const doFetch = fetchImpl || fetch;
          const res = await doFetch(configUrl, { method: "GET" });
          if (!res || !res.ok) return null;
          const data = typeof res.json === "function" ? await res.json().catch(() => null) : null;
          const k = data && typeof data.hbKey === "string" ? data.hbKey.trim() : "";
          return k || null;
        } catch {
          return null;
        }
      })();
    }
    return keyPromise;
  }

  // מחזיר true אם הדיווח נשלח והתקבל. לעולם לא זורק.
  async function report(error, meta = {}) {
    try {
      const isObj = !!error && (typeof error === "object" || typeof error === "function");
      if (isObj) {
        if (seenObjects.has(error)) return false;
        seenObjects.add(error);
      }
      const err = toError(error);
      const signature = `${err.name}|${err.message}|${(err.stack || "").split("\n")[1] || ""}`;
      if (seenSignatures.has(signature)) return false;
      seenSignatures.add(signature);
      if (seenSignatures.size > 100) {
        // חיתוך FIFO גס: מונע צמיחה אינסופית של קבוצת החתימות בהפעלה ארוכה
        const first = seenSignatures.values().next().value;
        seenSignatures.delete(first);
      }
      if (sent >= maxReports) return false;
      const key = await resolveKey();
      if (!key) return false;
      sent++;
      const out = await sendNoticeToHb(key, err, {
        fetchImpl: fetchImpl || undefined,
        checkSensitive: opts.checkSensitive,
        url: typeof meta.url === "string" ? meta.url : pageUrl(),
        source: typeof meta.source === "string" ? meta.source : "",
        component: typeof meta.component === "string" ? meta.component : undefined,
        revision: typeof meta.revision === "string" ? meta.revision : appRevision(),
        context: meta.context,
      });
      return !!(out && out.ok);
    } catch {
      return false;
    }
  }

  return { report, resolveKey };
}

// מחבר את המדווח ל־window: שגיאות לא־נתפסות (error) ודחיות לא־מטופלות
// (unhandledrejection). בלי מפתח מ־/api/hb-config — ה־handlers נשארים
// שקטים לחלוטין (no-op). opts.target ניתן להזרקה בטסטים; ברירת המחדל
// היא window כשקיים, אחרת globalThis. מחזיר את המדווח. לעולם לא זורק.
export function initClientErrorReporting(opts = {}) {
  const reporter = createClientReporter(opts);
  try {
    const target =
      opts.target ||
      (typeof window !== "undefined" ? window : null) ||
      (typeof globalThis !== "undefined" ? globalThis : null);
    if (!target || typeof target.addEventListener !== "function") return reporter;
    target.addEventListener("error", (event) => {
      try {
        const err =
          (event && event.error) ||
          (event && typeof event.message === "string" && event.message ? new Error(event.message) : null);
        if (err) void reporter.report(err, { source: "window.onerror" });
      } catch { /* דיווח לעולם לא מפריע לאפליקציה */ }
    });
    target.addEventListener("unhandledrejection", (event) => {
      try {
        const reason = event && "reason" in event ? event.reason : null;
        if (reason != null) void reporter.report(reason, { source: "unhandledrejection" });
      } catch { /* דיווח לעולם לא מפריע לאפליקציה */ }
    });
  } catch { /* אותו כלל */ }
  return reporter;
}
