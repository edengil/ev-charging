// ev-sentry.mjs — דיווח שגיאות צד־שרת ל־Sentry בלי SDK (גל 1, חיווט ידני).
// רקע: מסמך החיווט (wave1-prep/wiring-design.md) דרש ספייק לפני שימוש
// ב־withSentry של ‎@sentry/cloudflare‎ על Pages Functions; המסלול שנבחר הוא
// שליחת מעטפת (envelope) ב־fetch ישיר ל־ingest של Sentry עם ה־DSN מהסביבה.
//
// כללי ברזל:
// 1. כל אירוע עובר scrubEvent (lib/ev-scrub.mjs) לפני השליחה — נקודת חנק אחת.
//    לא מצורף גוף בקשה, לא כותרות, ולא שדות חופשיים של אובייקט השגיאה
//    (למשל e.detail של Wevo) — רק type/message/stack + תגיות בטוחות.
// 2. בלי env.SENTRY_DSN — no-op מוחלט: אפס קריאות רשת, אפס שינוי התנהגות.
// 3. הדיווח לעולם לא זורק: כשל ב־Sentry לא שובר בקשה אמיתית.

import { scrubEvent } from "./ev-scrub.mjs";

const CLIENT = "ev-sentry/1.0";

// מפרק DSN של Sentry: https://<publicKey>@<host>[:port]/<projectId>
// (נתיב מקדים אפשרי בהתקנות עצמיות נשמר כ־prefix לכתובת ה־ingest)
export function parseDsn(dsn) {
  if (typeof dsn !== "string" || !dsn.trim()) return null;
  let u;
  try {
    u = new URL(dsn.trim());
  } catch {
    return null;
  }
  const publicKey = u.username || "";
  const segments = u.pathname.split("/").filter(Boolean);
  const projectId = segments.length ? segments[segments.length - 1] : "";
  if (!publicKey || !projectId || !/^\d+$/.test(projectId)) return null;
  const prefix = segments.length > 1 ? "/" + segments.slice(0, -1).join("/") : "";
  return {
    origin: `${u.protocol}//${u.host}`,
    prefix,
    projectId,
    publicKey,
  };
}

// פריימים מתוך stack של V8 (הפורמט ב־Workers/Node): מסגרת Sentry מצפה
// לסדר כרונולוגי (הקריאה הישנה ראשונה) — ה־stack מגיע הפוך, לכן הופכים.
export function parseStackFrames(stack) {
  if (typeof stack !== "string" || !stack) return [];
  const frames = [];
  for (const line of stack.split("\n")) {
    const m = line.match(/^\s*at\s+(?:(.+?)\s+\()?(.+?):(\d+):(\d+)\)?\s*$/);
    if (!m) continue;
    frames.push({
      function: m[1] || "?",
      filename: m[2],
      lineno: Number(m[3]),
      colno: Number(m[4]),
    });
  }
  return frames.reverse().slice(-25);
}

// בונה את אובייקט האירוע הגולמי (לפני ניקוי). רק שדות בטוחים נכנסים:
// הודעת השגיאה וה־stack שלה (יינוקו ב־scrubEvent), שם נקודת הקצה, סטטוס.
export function buildRawEvent(error, opts = {}) {
  const err = error instanceof Error ? error : new Error(String(error ?? "unknown error"));
  const frames = parseStackFrames(err.stack || "");
  const event = {
    event_id: (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`)
      .replace(/-/g, ""),
    timestamp: Date.now() / 1000,
    platform: "javascript",
    level: "error",
    logger: "ev-server",
    environment: "production",
    exception: {
      values: [
        {
          type: err.name || "Error",
          value: err.message || String(err),
          ...(frames.length ? { stacktrace: { frames } } : {}),
        },
      ],
    },
  };
  if (opts.endpoint) {
    event.transaction = String(opts.endpoint);
    // מפתח התגית הוא api_route ולא endpoint: המילה endpoint מסווגת רגישה
    // ב־ev-scrub (מנויי push) וערכה היה מוסתר — הסתרת־יתר מיותרת למטא־דאטה שלנו
    event.tags = { api_route: String(opts.endpoint) };
  }
  if (opts.test) {
    event.tags = { ...(event.tags || {}), test: "1" };
  }
  const extra = {};
  if (Number.isFinite(err.status)) extra.status = err.status;
  if (!frames.length && err.stack) extra.stack = String(err.stack).slice(0, 2000);
  if (opts.extra && typeof opts.extra === "object") {
    for (const [k, v] of Object.entries(opts.extra)) {
      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") extra[k] = v;
    }
  }
  if (Object.keys(extra).length) event.extra = extra;
  return event;
}

// האירוע כפי שיישלח בפועל — אחרי הניקוי. מיוצא כדי שבדיקת־החי (test hook)
// ובטסטים אפשר יהיה לראות בדיוק את המטען המנוקה.
export function buildScrubbedEvent(error, opts = {}) {
  return scrubEvent(buildRawEvent(error, opts));
}

export function buildEnvelope(parsed, event, dsnRaw) {
  const header = JSON.stringify({
    event_id: event.event_id,
    dsn: dsnRaw,
    sdk: { name: "ev-sentry", version: "1.0" },
    sent_at: new Date().toISOString(),
  });
  const itemHeader = JSON.stringify({ type: "event", content_type: "application/json" });
  return `${header}\n${itemHeader}\n${JSON.stringify(event)}`;
}

// שולח אירוע שגיאה אחד ל־Sentry. מחזיר null כשאין DSN תקין (no-op),
// אחרת { ok, status, eventId, event } — וה־event הוא המטען המנוקה שנשלח.
// לעולם לא זורק. opts.fetchImpl ניתן להזרקה בטסטים.
export async function sendToSentry(env, error, opts = {}) {
  try {
    const dsnRaw = env && typeof env.SENTRY_DSN === "string" ? env.SENTRY_DSN : "";
    const parsed = parseDsn(dsnRaw);
    if (!parsed) return null;
    const event = buildScrubbedEvent(error, opts);
    const fetchImpl = opts.fetchImpl || fetch;
    // בלי פרמטרי sentry_key ב־URL: המפתח כבר נמצא בכותרת X-Sentry-Auth
    // וב־dsn של כותרת המעטפה; שליחתו גם ב־query גורמת ל־ingest לדחות
    // ב־401 "multiple authorization payloads detected" (אומת חי 14.12.2026).
    const url = `${parsed.origin}${parsed.prefix}/api/${parsed.projectId}/envelope/`;
    const res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth":
          `Sentry sentry_version=7, sentry_client=${CLIENT}, sentry_key=${parsed.publicKey}`,
      },
      body: buildEnvelope(parsed, event, dsnRaw),
    });
    return { ok: !!(res && res.ok), status: res ? res.status : 0, eventId: event.event_id, event };
  } catch {
    return { ok: false, status: 0, eventId: null, event: null };
  }
}

// מדיניות הדיווח מנקודות הקצה: מדווחים רק על שגיאות לא־צפויות —
// שגיאה בלי status (קריסת רשת/קוד) או status של 5xx. שגיאות 4xx מכוונות
// (אימות, ולידציה, קצב) הן רעש ולא מדווחות.
export function shouldReport(error) {
  const status = error && Number.isFinite(error.status) ? error.status : null;
  return status === null || status >= 500;
}

// נקודת החיווט של ה־Functions: נקראת מתוך ה־catch העליון של כל נקודת קצה.
// רושמת את השליחה ב־waitUntil כדי שהתשובה ללקוח לא תתעכב, ולא חוסמת אותה
// גם אם אין waitUntil. מחזירה true אם נקבע דיווח. לעולם לא זורקת.
export function reportError(context, error, opts = {}) {
  try {
    const env = context && context.env;
    if (!env || !env.SENTRY_DSN) return false;
    if (!shouldReport(error)) return false;
    const p = sendToSentry(env, error, opts).catch(() => null);
    if (context && typeof context.waitUntil === "function") context.waitUntil(p);
    else void p;
    return true;
  } catch {
    return false;
  }
}
