// ev-scrub.mjs — ניקוי אירועי ניטור (Sentry/Honeybadger) מפרטים רגישים.
// מודול טהור, בלי תלויות. מחווט בגל 1 (lib/ev-sentry.mjs) כ־beforeSend
// חובה: כל אירוע צד־שרת עובר כאן לפני שליחה. כלל ברזל: שום אירוע לא יוצא
// החוצה עם סיסמת Wevo או PIN, סודות Worker, מפתחות VAPID פרטיים, טוקנים,
// פרטי מנוי push, או פרטי לקוחות ורכב (שם/טלפון/לוחית/RFID/VIN) מעבר
// למזהה פנימי.
//
// שמות השדות מכוונים לשדות האמיתיים של הפרויקט (data-sync: pin/pinHash;
// ‏wevo.js: ‏USERNAME/AccessToken/IdToken; ‏push.js: ‏keys.p256dh/endpoint/JWK.d;
// ‏wevo.js inspect: ‏rfidString/vin/idTag/emaid).
// עקרון הבטיחות: הסתרת־יתר עדיפה על דליפה — שדה תמים שיוסתר אינו תקלה.
//
// סבב הקשחה (11.12.2026, ממצאי QA עצמאי): נוספו מזהי הרכב של inspect,
// ‏JWK פרטי גולמי (base64url או JSON במחרוזת), סודות בטקסט חופשי עם מפריד
// רווח ("PIN 482916"), כתובות push חופשיות, תווית בולעת־תווית, ומפתחות
// credsBlob/chargerIdentifier. הבדיקה (containsSensitive) הורחבה לאותן
// מחלקות — קודם היא חלקה את נקודות העיוורון של הניקוי.
//
// שימוש:
//   import { scrubEvent } from "../../lib/ev-scrub.mjs";
//   beforeSend(event) { return scrubEvent(event); }        // Sentry
//   hb.notify(scrubEvent(err))                              // Honeybadger

const REDACTED = "[REDACTED]";

// מפתח נבדק לפי מקטעים (snake_case + camelCase), לא כמחרוזת־משנה —
// כך "author" לא נתפס בגלל "auth", אבל pinHash ו־refreshToken כן.
const SENSITIVE_SEGMENTS = new Set([
  "pass", "password", "passwd", "secret", "token", "auth", "authorization",
  "credential", "credentials", "key", "cookie", "vapid", "private", "email",
  "phone", "pin", "username", "p256dh", "endpoint", "plate", "name", "pwd",
  "jwk", "session", "rfid", "vin", "emaid",
]);

// שורשים שנבדקים גם כמחרוזת־משנה בצורה הדחוסה של המפתח (בלי מפרידים) —
// תופס צורות מודבקות: sessionid, apikey, accesstoken, passphrase, password1.
const SENSITIVE_COMPACT_ROOTS = [
  "password", "passphrase", "secret", "token", "credential", "cookie",
  "session", "email", "phone", "plate", "authorization", "p256dh",
  "username", "private", "rfid", "emaid", "idtag", "chargeridentifier",
  "credsblob",
];

// מפתחות תמימים שמכילים שורש רגיש כצירוף מקרי — לעולם לא מוסתרים.
const INNOCENT_KEYS = new Set([
  "monkey", "keyboard", "turkey", "donkey", "hockey", "jockey", "author",
  "shipping", "pineapple",
]);

function keySegments(key) {
  return String(key)
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .split(/[_\-\s.]+/)
    .map((s) => s.toLowerCase())
    .filter(Boolean);
}

function isSensitiveKey(key) {
  const raw = String(key);
  const compact = raw.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (INNOCENT_KEYS.has(compact)) return false;
  if (keySegments(raw).some((seg) => SENSITIVE_SEGMENTS.has(seg))) return true;
  if (SENSITIVE_COMPACT_ROOTS.some((root) => compact.includes(root))) return true;
  if (/^pin\d*$/.test(compact)) return true; // pin, pin2
  if (compact.length > 3 && compact.endsWith("key")) return true; // *Key מודבק
  return false;
}

// JWK פרטי כמחרוזת גולמית: ‏VAPID_PRIVATE_JWK נשמר כ־base64url של JSON
// עם kty/crv/d. פענוח שמצליח ומוצא מבנה כזה = המפתח הפרטי עצמו, גם בלי
// שום תווית לידו. (הצורה האובייקטית מכוסה בניקוי המפתחות ובבדיקת הצורה.)
function decodeBase64Url(s) {
  try {
    const b64 = String(s).replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    return atob(padded);
  } catch {
    return null;
  }
}

function looksLikePrivateJwk(text) {
  if (typeof text !== "string") return false;
  const t = text.trim();
  return t.startsWith("{") && t.includes('"kty"') && t.includes('"d"');
}

function findRawPrivateJwk(s) {
  if (typeof s !== "string" || s.length < 40) return false;
  const re = /[A-Za-z0-9_-]{40,}={0,2}/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    const dec = decodeBase64Url(m[0]);
    if (dec && looksLikePrivateJwk(dec)) return true;
  }
  return false;
}

// רשימת המילים לזיהוי מפתח רגיש בתוך JSON מוטמע במחרוזת (מחרוזת־משנה
// בשם המפתח — הסתרת־יתר מכוונת, כי זה טקסט חופשי ולא מבנה).
const JSON_KEY_WORDS =
  "password|secret|token|pin|auth|key|credential|pwd|session|jwk|email|username|phone|name|plate|endpoint|p256dh|cookie|private|rfid|vin|idtag|emaid|chargeridentifier|credsblob";

// דפוסי ערך שמסוננים גם בתוך מחרוזות חופשיות (הודעות שגיאה, breadcrumbs)
// לכל דפוס מחליף משלו — אין להניח קבוצות לכידה בדפוסים שאין בהם.
const VALUE_SCRUBBERS = [
  // כותרת Authorization בכל סכמה (Token/ApiKey/Digest/חתימה): כל המשך הערך מוסתר,
  // לא רק הטוקן הראשון — הסכמות הייעודיות Bearer/Basic מכוסות גם בלי זה.
  {
    re: /(\bAuthorization\s*[:=]\s*)[^\n]+/gi,
    sub: (m, a) => a + REDACTED,
  },
  { re: /Bearer\s+[A-Za-z0-9._~+/=-]{4,}/gi, sub: () => "Bearer " + REDACTED },
  { re: /Basic\s+[A-Za-z0-9+/=]{4,}/gi, sub: () => "Basic " + REDACTED },
  // JWT גולמי (כולל כותרת ה־vapid t=<JWT> שהקוד עצמו מייצר)
  { re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g, sub: () => REDACTED },
  { re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, sub: () => REDACTED },
  // סיסמה ב־userinfo של URL: scheme://user:pass@host
  {
    re: /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)([^\s/@]+)(@)/gi,
    sub: (m, a, b, c) => a + REDACTED + c,
  },
  // טלפונים ישראליים: ספרה־ספרה עם מפריד אופציונלי מכל סוג בין כל שתי ספרות —
  // מכסה כל קיבוץ: נקודות, סוגריים, לוכסנים, רווח כפול, בינלאומי בלי +
  { re: /(?<!\d)(?:(?:\+972|972)[-\s./()]*)?0?5(?:[-\s./()]*\d){8}(?!\d)/g, sub: () => REDACTED },
  { re: /\b0[2-9](?:[-\s./()]*\d){7}\b/g, sub: () => REDACTED },
  { re: /\b0\d{8,9}\b/g, sub: () => REDACTED },
  // סודות בפרמטרי URL (גם שמות מורכבים כמו api_key, וחתימת sig)
  { re: /([?&][a-z0-9_\-]*(?:token|secret|key|auth|password|pin|sig|signature)=)[^&\s"']+/gi, sub: (m, a) => a + REDACTED },
  // סוד כמקטע בנתיב URL: /token/<value>/
  { re: /\/(token|secret|key|auth|password|session|pwd|credential)\/[^/\s"']+/gi, sub: (m, a) => "/" + a + "/" + REDACTED },
  // כתובת endpoint של מנוי push כ־URL חופשי בתוך משפט (הטוקן הוא הנתיב)
  {
    re: /(https:\/\/(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[A-Za-z0-9-]+\.notify\.windows\.com)\/)[^\s"']+/gi,
    sub: (m, a) => a + REDACTED,
  },
  // JSON מוטמע במחרוזת — מפתח שמכיל מילה רגישה, גם מורכב (AccessToken וכו'), ערך מחרוזתי
  {
    re: new RegExp(`("([^"]*(?:${JSON_KEY_WORDS})[^"]*)"\\s*:\\s*")[^"]*(")`, "gi"),
    sub: (m, a) => a + REDACTED + '"',
  },
  // JSON מוטמע — ערך לא־מחרוזתי (מספר, גם שלילי / בוליאני) או מרכאות בודדות
  {
    re: new RegExp(`(('|")([^'"]*(?:${JSON_KEY_WORDS})[^'"]*)('|")\\s*:\\s*)(-?\\d[\\d.]*|true|false|null|'[^']*')`, "gi"),
    sub: (m, a) => a + REDACTED,
  },
  // JSON מוטמע — ערך שהוא מערך או אובייקט (רמה אחת)
  {
    re: new RegExp(`(('|")([^'"]*(?:${JSON_KEY_WORDS})[^'"]*)('|")\\s*:\\s*)\\[[^\\]]*\\]`, "gi"),
    sub: (m, a) => a + "[" + REDACTED + "]",
  },
  {
    re: new RegExp(`(('|")([^'"]*(?:${JSON_KEY_WORDS})[^'"]*)('|")\\s*:\\s*)\\{[^{}]*\\}`, "gi"),
    sub: (m, a) => a + "{" + REDACTED + "}",
  },
  // JSON מקודד (escaped, גם כפול) בתוך מחרוזת חיצונית
  {
    re: new RegExp(`(\\\\{1,2}"[^"\\\\]*(?:${JSON_KEY_WORDS})[^"\\\\]*\\\\{1,2}"\\s*:\\s*\\\\{1,2}")[^"\\\\]*(\\\\{1,2}")`, "gi"),
    sub: (m, a, b) => a + REDACTED + b,
  },
  // סוד בטקסט חופשי עם מפריד רווח בלבד: "PIN 482916", ‏"password is X",
  // ‏"tick secret X" — תוויות חזקות בלבד, והערך הוא האסימון הראשון אחריהן.
  {
    re: /\b(tick secret|access token|refresh token|api key|apikey|password|passwd|secret|token|pin)\s+(?:is\s+)?(?!\[[A-Za-z]+\])(?!(?:was|is|has|have|had|the|a|an|not|no|expired|invalid|missing|mismatch|failed|rejected|required|changed|updated|empty|wrong|incorrect)\b)[^\s,;"']+/gi,
    sub: (m, label) => label + " " + REDACTED,
  },
  // JWK פרטי כ־base64url גולמי (פורמט VAPID_PRIVATE_JWK): מפענחים כל
  // אסימון ארוך; רק מבנה JWK עם d פרטי מוסתר — האשים ומזהים עוברים.
  {
    re: /[A-Za-z0-9_-]{40,}={0,2}/g,
    sub: (m) => {
      const dec = decodeBase64Url(m);
      return dec && looksLikePrivateJwk(dec) ? REDACTED : m;
    },
  },
];

// פורמטי תווית: `KEY=value`, `key: value`, כותרות — התווית נבדקת באותו
// מנגנון מקטעים כמו מפתחות אובייקט, ולכן EV_WATCH_KEY=, ‏X-Api-Key: ו־Cookie:
// נתפסים, בעוד תוויות תמימות (status:, count:) עוברות.
// הערך כולל "/" (כדי לא לחתוך ערך באמצע), אבל נקודתיים שאחריה "//" (פרוטוקול
// של URL) אינה מפריד־תווית — אחרת "https:" היתה בולעת URL שלם ומסתירה את תוכו.
// תווית תמימה שערכה מכיל בעצמו `תווית=` (למשל "headers: sessionid=X") —
// הערך מנוקה רקורסיבית, אחרת התווית החיצונית בולעת את הפנימית והיא לא נבדקת.
const LABEL_RE = /([A-Za-z][A-Za-z0-9_.\-]{1,40})(\s*:(?!\s*\/\/)\s*|\s*=\s*)("[^"]*"|'[^']*'|[^\s,;"']+)/g;

function labelSub(m, label, sep, val, depth = 0) {
  if (isSensitiveKey(label) || /^(ev_watch|vapid)/i.test(label)) {
    return label + sep + REDACTED;
  }
  if (depth < 3 && typeof val === "string" && val.includes("=")) {
    const inner = val.replace(new RegExp(LABEL_RE.source, "g"), (mm, l2, s2, v2) =>
      labelSub(mm, l2, s2, v2, depth + 1)
    );
    if (inner !== val) return label + sep + inner;
  }
  return m;
}

const LABEL_SCRUBBER = { re: LABEL_RE, sub: (m, l, s, v) => labelSub(m, l, s, v, 0) };

function scrubStringOnce(s) {
  let out = s;
  for (const { re, sub } of VALUE_SCRUBBERS) out = out.replace(re, sub);
  out = out.replace(LABEL_SCRUBBER.re, LABEL_SCRUBBER.sub);
  // JWK כ־JSON גולמי בתוך מחרוזת: כשהמחרוזת נושאת מבנה JWK (kty), שדה ה־d
  // הפרטי מוסתר גם אם הגיע כטקסט ולא כאובייקט.
  if (out.includes('"kty"')) {
    out = out.replace(/("d"\s*:\s*")[^"]*(")/g, (m, a, b) => a + REDACTED + b);
  }
  return out;
}

function scrubString(s) {
  if (typeof s !== "string") return s;
  // שני מעברים: המעבר הראשון חושף לפעמים מבנה שהשני מנקה (קידוד כפול)
  return scrubStringOnce(scrubStringOnce(s));
}

function scrubValue(v, depth, parentKey) {
  if (depth > 6) return REDACTED;
  if (v == null) return v;
  if (typeof v === "string") return scrubString(v);
  if (typeof v !== "object") return v;
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Error) {
    return {
      name: v.name,
      message: scrubString(v.message || ""),
      stack: scrubString(v.stack || ""),
    };
  }
  if (Array.isArray(v)) {
    // זוג/שלישיית כותרת [מפתח, ערך, ...] (פורמט כותרות Sentry):
    // מפתח רגיש מסתיר את הערך שבמקום השני
    if (v.length >= 2 && typeof v[0] === "string" && isSensitiveKey(v[0])) {
      const out = v.map((x, i) => (i === 1 ? REDACTED : scrubValue(x, depth + 1, parentKey)));
      return out;
    }
    return v.map((x) => scrubValue(x, depth + 1, parentKey));
  }
  const isJwkShape = typeof v.kty === "string" && typeof v.crv === "string";
  // אובייקט כותרת {name: "Authorization", value: X} — שם רגיש מסתיר את value
  // (השוואת המפתחות name/value לא־רגישת־אותיות: גם {Name:…, Value:…} נתפס)
  const nameEntry = Object.entries(v).find(([kk]) => kk.toLowerCase() === "name");
  const hasValueKey = Object.keys(v).some((kk) => kk.toLowerCase() === "value");
  const headerNameSensitive =
    !!nameEntry && typeof nameEntry[1] === "string" && isSensitiveKey(nameEntry[1]) && hasValueKey;
  const out = {};
  for (const [k, val] of Object.entries(v)) {
    if (isSensitiveKey(k)) out[k] = REDACTED;
    else if (k.toLowerCase() === "value" && headerNameSensitive) out[k] = REDACTED;
    else if (
      k === "d" &&
      (isJwkShape || /jwk/i.test(parentKey || "") ||
        (typeof val === "string" && /^[A-Za-z0-9_-]{16,}$/.test(val)))
    )
      out[k] = REDACTED;
    else out[k] = scrubValue(val, depth + 1, k);
  }
  return out;
}

// מנקה אירוע ניטור שלם (מבנה חופשי) ומחזיר עותק חדש; המקור לא משתנה.
export function scrubEvent(event) {
  return scrubValue(event, 0, "");
}

function stringifySafe(value) {
  const seen = new WeakSet();
  try {
    return JSON.stringify(value, (k, val) => {
      if (val && typeof val === "object") {
        if (seen.has(val)) return "[Circular]";
        seen.add(val);
      }
      return val;
    }) ?? "";
  } catch {
    return "";
  }
}

// דפוסי הבדיקה של containsSensitive — זהים לדפוסי הניקוי, פרט לכך שהם
// מתעלמים מערכים שכבר הוחלפו בסימון־הסתרה — [REDACTED] שלנו או <redacted>
// של כלים חיצוניים (אחרת כל אירוע מנוקה נכשל בבדיקה).
// תיקון דיוק 17.12.2026: דפוס הטלפון הנייד קיבל גבולות־ספרות (?<!\d)/(?!\d)
// בשני העותקים (ניקוי ובדיקה) — קודם הוא תפס גם תת־מחרוזת בתוך רצף ספרות
// ארוך יותר, למשל חותמת־זמן epoch כ־float ("1797532308.883" נדגלה בגלל
// "532308.883" שחוצה את הנקודה העשרונית), ואירועי שגיאה אמיתיים נזרקו
// בשקט לפי ספרות המילישנייה של רגע היצירה.
const CHECK_PATTERNS = [
  /Authorization\s*[:=](?!\s*(?:\[REDACTED\]|<redacted>))\s*[^\n]+/i,
  /Bearer\s+(?!(?:\[REDACTED\]|<redacted>))[A-Za-z0-9._~+/=-]{4,}/i,
  /Basic\s+(?!(?:\[REDACTED\]|<redacted>))[A-Za-z0-9+/=]{4,}/i,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/,
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:(?!(?:\[REDACTED\]|<redacted>)@)[^\s/@]+@/i,
  /(?<!\d)(?:(?:\+972|972)[-\s./()]*)?0?5(?:[-\s./()]*\d){8}(?!\d)/,
  /\b0[2-9](?:[-\s./()]*\d){7}\b/,
  /[?&][a-z0-9_\-]*(?:token|secret|key|auth|password|pin|sig|signature)=(?!(?:\[REDACTED\]|<redacted>))[^&\s"']+/i,
  /\/(token|secret|key|auth|password|session|pwd|credential)\/(?!(?:\[REDACTED\]|<redacted>))[^/\s"']+/i,
  /https:\/\/(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[A-Za-z0-9-]+\.notify\.windows\.com)\/(?!(?:\[REDACTED\]|<redacted>))[^\s"']+/i,
  new RegExp(`("([^"]*(?:${JSON_KEY_WORDS})[^"]*)"\\s*:\\s*")(?!(?:\\[REDACTED\\]|<redacted>)")[^"]*(")`, "i"),
  new RegExp(`(('|")([^'"]*(?:${JSON_KEY_WORDS})[^'"]*)('|")\\s*:\\s*)(-?\\d[\\d.]*|true|false)`, "i"),
  // סוד עם מפריד רווח: תווית חזקה + אסימון שאינו מילת־קישור ואינו סימון־הסתרה
  /\b(?:tick secret|access token|refresh token|api key|apikey|password|passwd|secret|token|pin)\s+(?:is\s+)?(?!(?:\[REDACTED\]|<redacted>))(?!(?:was|is|has|have|had|the|a|an|not|no|expired|invalid|missing|mismatch|failed|rejected|required|changed|updated|empty|wrong|incorrect)\b)[^\s,;"']+/i,
];

// סריקת תוויות: אותו מנגנון כמו מנקה התוויות — סוד אחרי תווית רגישה
// שלא הוחלף בסימון־הסתרה הוא דליפה. שני הסימונים מוכרים: [REDACTED] שלנו
// ו־<redacted> של כלים חיצוניים — ערך שהוא רק סימון אינו דליפה
// (תיקון דיוק 17.12.2026: "password=<redacted>" נדגלה קודם כדליפה).
function isRedactionMarker(val) {
  return val.includes(REDACTED) || /<redacted>/i.test(val);
}

function labelScanFindsSensitive(s) {
  const re = /([A-Za-z][A-Za-z0-9_.\-]{1,40})(\s*:(?!\s*\/\/)\s*|\s*=\s*)("[^"]*"|'[^']*'|[^\s,;"']+)/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    const [, label, , val] = m;
    if ((isSensitiveKey(label) || /^(ev_watch|vapid)/i.test(label)) && !isRedactionMarker(val)) {
      return true;
    }
    // תווית בולעת־תווית: גם הערך עצמו נסרק כתווית אפשרית
    if (val.includes("=") && labelScanFindsSensitive(val)) return true;
  }
  return false;
}

// בדיקת שער ל־QA/CI: מחזיר true אם נמצא שריד רגיש אחרי הניקוי.
export function containsSensitive(value) {
  const s = typeof value === "string" ? value : stringifySafe(value);
  if (!s) return false;
  if (CHECK_PATTERNS.some((re) => re.test(s))) return true;
  if (labelScanFindsSensitive(s)) return true;
  if (findRawPrivateJwk(s)) return true;
  // JWK כ־JSON במחרוזת עם d פרטי שלא הוחלף
  if (/"kty"\s*:/.test(s) && /"d"\s*:\s*"(?!(?:\[REDACTED\]|<redacted>)")[^"]+"/.test(s)) return true;
  return false;
}

export const __internal = { scrubString, scrubValue, isSensitiveKey, keySegments };
