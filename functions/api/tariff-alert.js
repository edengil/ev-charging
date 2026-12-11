import { json, optionsResponse, requestOrigin, verifyCreds } from "../_shared/wevo.js";
import { reportError } from "../../lib/ev-sentry.mjs";

// התראות שינוי־תעריף Wevo (11.12.2026): האפליקציה מדווחת כאן שינוי תעריף
// בעלים שזיהתה בסנכרון מול לוח Wevo (הזיהוי עצמו ב־lib/ev-tariff.mjs,
// detectOwnerTariffChange). השער הוא אימות פרטי Wevo — אותו שער כמו רישום
// השומר ומנויי ה־push. הרשומה נכנסת לתור ממתין ב־KV (מפתח tariff:alerts);
// קרון חיצוני שולח את האימייל בפועל אל עדן ומסמן את הרשומה כנשלחה.
// כאן רק קבלה, אימות צורה ודה־דופ לפי מזהה דטרמיניסטי — בדיוק התראה
// אחת לכל שינוי, גם אם שני מכשירים זיהו אותו במקביל.
export const TARIFF_ALERTS_KEY = "tariff:alerts";
const MAX_ALERTS = 50;
// חלון הדה־דופ לרשומות שכבר נשלחו: אותו מעבר שמדווח שוב בתוך 24 שעות הוא
// כמעט תמיד שידור חוזר של אותו שינוי (תגובת שרת שאבדה, מכשיר שני) ונדחה;
// אותו מעבר אחרי יותר מ־24 שעות הוא שינוי חדש לכל דבר (התעריף חזר והשתנה
// שוב) ונקלט כהתראה חדשה. רשומה שעדיין ממתינה חוסמת כפילות תמיד.
export const TARIFF_ALERT_DEDUPE_MS = 24 * 3600 * 1000;

// אותם גבולות שפיות כמו ב־saneRate של ה־lib: עלות לקוט״ש בשקלים
function saneRateValue(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 && n <= 50 ? n : null;
}

// דקות־מיום של חלון הפיק: null או שדה חסר (undefined) = אין חלון (חוקי),
// מספר שלם 0–2880 חוקי, כל השאר — פסול (מחזיר undefined כסמן פסילה)
function saneMinValue(v) {
  if (v == null) return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 2880 ? n : undefined;
}

/**
 * מאמת ומנרמל רשומת התראה מהלקוח. מחזיר אובייקט נקי עם השדות המוכרים
 * בלבד, או null כשהרשומה פסולה. פונקציה טהורה — נבדקת ביחידה.
 */
export function validateTariffAlert(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = typeof raw.id === "string" ? raw.id : "";
  if (!id.startsWith("wevo:") || id.length > 220) return null;
  const oldPeak = saneRateValue(raw.oldPeak);
  const oldOff = saneRateValue(raw.oldOff);
  const newPeak = saneRateValue(raw.newPeak);
  const newOff = saneRateValue(raw.newOff);
  if (oldPeak == null || oldOff == null || newPeak == null || newOff == null) return null;
  const oldPeakStartMin = saneMinValue(raw.oldPeakStartMin);
  const oldPeakEndMin = saneMinValue(raw.oldPeakEndMin);
  const newPeakStartMin = saneMinValue(raw.newPeakStartMin);
  const newPeakEndMin = saneMinValue(raw.newPeakEndMin);
  if (oldPeakStartMin === undefined || oldPeakEndMin === undefined ||
      newPeakStartMin === undefined || newPeakEndMin === undefined) return null;
  // חלון חייב להיות מרווח אמיתי, כמו winOk בזיהוי: התחלה בשעות היום
  // (0–1439) וסיום אחריה (עד 2880 בחציית חצות)
  for (const [s, e] of [[oldPeakStartMin, oldPeakEndMin], [newPeakStartMin, newPeakEndMin]]) {
    if (s != null && s > 1439) return null;
    if (s != null && e != null && e <= s) return null;
  }
  const detectedAt = Number(raw.detectedAt);
  return {
    id,
    oldPeak,
    oldOff,
    newPeak,
    newOff,
    oldPeakStartMin,
    oldPeakEndMin,
    newPeakStartMin,
    newPeakEndMin,
    peakChanged: raw.peakChanged === true,
    offChanged: raw.offChanged === true,
    winChanged: raw.winChanged === true,
    test: raw.test === true,
    detectedAt: Number.isFinite(detectedAt) && detectedAt > 0 ? detectedAt : null
  };
}

/**
 * מוסיף רשומה לתור, עם דה־דופ לפי מזהה: רשומה ממתינה עם אותו מזהה חוסמת
 * תמיד; רשומה שנשלחה חוסמת רק בתוך חלון הדה־דופ (ראו TARIFF_ALERT_DEDUPE_MS)
 * — מעבר חוזר אחרי החלון הוא שינוי חדש ונקלט שוב. התור נחתך ל־MAX_ALERTS:
 * קודם נושרות הרשומות הנשלחות הישנות ביותר, ורק אם כולן ממתינות — הישנות
 * ביותר בכלל. טהורה.
 */
export function appendTariffAlert(list, alert, now) {
  const cur = Array.isArray(list) ? list.filter(r => r && typeof r === "object") : [];
  const dup = cur.some(r => r.id === alert.id &&
    (r.status === "pending" || now - Number(r.receivedAt || 0) < TARIFF_ALERT_DEDUPE_MS));
  if (dup) return { list: cur, added: false };
  const next = [...cur, { ...alert, status: "pending", receivedAt: now }];
  while (next.length > MAX_ALERTS) {
    const sentIdx = next.findIndex(r => r.status === "sent");
    next.splice(sentIdx >= 0 ? sentIdx : 0, 1);
  }
  return { list: next, added: true };
}

async function handleTariffAlert(env, body) {
  const kv = env.EV_BACKUP;
  if (!kv) {
    const err = new Error("אחסון ההתראות לא מוגדר (KV חסר)");
    err.status = 503;
    throw err;
  }
  const email = String(body.email || "").trim();
  const password = String(body.password || "");
  await verifyCreds(email, password);
  const alert = validateTariffAlert(body.alert);
  if (!alert) {
    const err = new Error("רשומת התראה לא תקינה");
    err.status = 400;
    throw err;
  }
  let list = null;
  try {
    list = await kv.get(TARIFF_ALERTS_KEY, { type: "json" });
  } catch {
    list = null;
  }
  const { list: next, added } = appendTariffAlert(list, alert, Date.now());
  if (added) await kv.put(TARIFF_ALERTS_KEY, JSON.stringify(next));
  return { ok: true, action: "tariff-alert", queued: added, deduped: !added };
}

export async function onRequestOptions(context) {
  return optionsResponse(requestOrigin(context));
}

export async function onRequestPost(context) {
  try {
    const body = await context.request.json().catch(() => ({}));
    const result = await handleTariffAlert(context.env, body);
    return json(200, result, requestOrigin(context));
  } catch (e) {
    // גל 1: דיווח שגיאות לא־צפויות ל־Sentry (מנוקה ב־ev-scrub; בלי DSN — no-op)
    reportError(context, e, { endpoint: "tariff-alert" });
    return json(e.status || 500, { error: e.message || "שגיאה לא צפויה", ok: false }, requestOrigin(context));
  }
}

export async function onRequest(context) {
  if (context.request.method === "OPTIONS") return optionsResponse(requestOrigin(context));
  if (context.request.method === "POST") return onRequestPost(context);
  return json(405, { error: "Method not allowed", ok: false }, requestOrigin(context));
}
