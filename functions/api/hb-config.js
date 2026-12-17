import { corsFor, optionsResponse, requestOrigin } from "../_shared/wevo.js";
import { reportError } from "../../lib/ev-sentry.mjs";

// חשיפת מפתח־הדיווח של Honeybadger ללקוח (שלב 5, גל כלי־הסטודנט): הדפדפן
// צריך את מפתח הפרויקט כדי לדווח שגיאות לקוח ל־Honeybadger (lib/ev-hb.mjs),
// והמפתח האמיתי חי רק כסוד Pages (HONEYBADGER_API_KEY) — לעולם לא במאגר.
// זהו מפתח־דיווח publishable (אותו מודל כמו publicKey של VAPID ב־GET
// /api/push וכמו ה־DSN הציבורי של Sentry): הוא מאפשר רק לשלוח הודעות
// לפרויקט, לא לקרוא נתונים ולא לנהל חשבון, ולכן אין כאן שער אימות.
// בלי הסוד מוגדר — hbKey: null והלקוח נשאר no-op מוחלט. התשובה ניתנת
// למטמון (שעה) כי המפתח משתנה רק כשמסובבים אותו ידנית ב־Pages.
export function hbConfigBody(env) {
  const raw = env && typeof env.HONEYBADGER_API_KEY === "string" ? env.HONEYBADGER_API_KEY.trim() : "";
  return { ok: true, hbKey: raw || null };
}

export async function onRequestGet(context) {
  try {
    return new Response(JSON.stringify(hbConfigBody(context.env)), {
      status: 200,
      headers: {
        ...corsFor(requestOrigin(context)),
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=3600"
      }
    });
  } catch (e) {
    reportError(context, e, { endpoint: "hb-config" });
    throw e;
  }
}

export function onRequestOptions(context) {
  return optionsResponse(requestOrigin(context));
}

export async function onRequest(context) {
  if (context.request.method === "OPTIONS") return onRequestOptions(context);
  if (context.request.method === "GET") return onRequestGet(context);
  return new Response(JSON.stringify({ error: "Method not allowed", ok: false }), {
    status: 405,
    headers: {
      ...corsFor(requestOrigin(context)),
      "Content-Type": "application/json; charset=utf-8"
    }
  });
}
