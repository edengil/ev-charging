// מתאם אחסון למצב השומר (מעבר KV → D1, 25.10.2026; שלב 3 — סמכות D1, 25.12.2026).
// ממשק בצורת KV עם JSON מעל שני מאגרים:
//   • D1 (env.EV_WATCH_DB) — כשקיימת הכריכה: מקור הקריאה הראשי ומאגר הכתיבה היחיד.
//   • KV (env.EV_BACKUP) — מאז שלב 3 קפוא: קריאה בלבד ב־miss של D1 + כתיבה־דרך ל־D1.
//     put/delete לעולם לא נוגעים ב־KV כשכריכת D1 קיימת — ה־KV נשאר עתודת
//     rollback במצבו מרגע ההקפאה (הסרת הכריכה מחזירה את ההתנהגות ל־KV בלבד).
// בלי כריכת D1 ההתנהגות זהה למקור (KV בלבד). המתאם לעולם לא זורק:
// כל שגיאת D1 נבלעת עם נפילה ל־KV בקריאה, ושגיאת KV בקריאה מחזירה null.
const DDL =
  "CREATE TABLE IF NOT EXISTS watch_state (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)";
const SQL_GET = "SELECT value FROM watch_state WHERE key = ?";
const SQL_PUT =
  "INSERT INTO watch_state (key, value, updated_at) VALUES (?, ?, ?) " +
  "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at";

// שלב 3: מחיקה כותבת טומבסטון ב־D1 במקום DELETE פיזי. בלי זה, ערך קפוא ב־KV
// (עותק rollback) היה קם לתחייה בקריאה הבאה: miss ב־D1 → נפילה ל־KV → כתיבה־דרך.
// הטומבסטון הוא מסמך JSON חוקי שאף אחד מארבעת מפתחות השומר לא יכול לשאת כשדה
// (cfg/status הם אובייקטים בלי השדה הזה, log הוא מערך, events אובייקט לפי txnId),
// ו־put רגיל דורס אותו (upsert) — כך שרישום־מחדש אחרי deregister עובד כרגיל.
// השדה __watchTombstone שמור למתאם — אסור למסמך שומר לגיטימי לשאת אותו.
const TOMBSTONE_TEXT = JSON.stringify({ __watchTombstone: true });
function isTombstone(v) {
  return !!v && typeof v === "object" && !Array.isArray(v) && v.__watchTombstone === true;
}

// ה־DDL רץ פעם אחת לכל אובייקט מסד (cache של ה־Promise; כשל מנוקה כדי לאפשר ניסיון חוזר)
const ddlByDb = new WeakMap();

function ensureTable(db) {
  let p = ddlByDb.get(db);
  if (!p) {
    p = (async () => { await db.prepare(DDL).run(); })();
    p.catch(() => { if (ddlByDb.get(db) === p) ddlByDb.delete(db); });
    ddlByDb.set(db, p);
  }
  return p;
}

async function d1GetJson(db, key) {
  await ensureTable(db);
  const row = await db.prepare(SQL_GET).bind(key).first();
  if (!row || row.value == null) return null;
  try { return JSON.parse(row.value); } catch { return null; }
}

async function d1PutText(db, key, text) {
  await ensureTable(db);
  await db.prepare(SQL_PUT).bind(key, text, Date.now()).run();
}

function kvOf(env) { return (env && env.EV_BACKUP) || null; }
function dbOf(env) { return (env && env.EV_WATCH_DB) || null; }

// קריאה: D1 תחילה; ב־miss → KV, וערך שנמצא ב־KV נכתב־דרך ל־D1 (best-effort).
// מחזיר אובייקט מפוענח או null. לעולם לא זורק.
export async function storeGetJson(env, key) {
  const db = dbOf(env);
  if (db) {
    try {
      const v = await d1GetJson(db, key);
      if (v != null) return isTombstone(v) ? null : v; // מחוק = null, בלי נפילה ל־KV
    } catch { /* נפילה ל־KV */ }
  }
  const kv = kvOf(env);
  if (!kv) return null;
  let value = null;
  try {
    const raw = await kv.get(key);
    if (raw != null) {
      try { value = JSON.parse(raw); } catch { value = null; }
    }
  } catch { value = null; }
  if (value != null && db) {
    try { await d1PutText(db, key, JSON.stringify(value)); } catch {}
  }
  return value;
}

// כתיבה (שלב 3): כשכריכת D1 קיימת — ל־D1 בלבד, וה־KV לא נכתב כלל (קפוא ל־rollback).
// מחזיר את תוצאת D1 לבדה: כשל D1 מחזיר false גם אם ה־KV היה כותב בהצלחה —
// אחרת דגל kvWriteFailed בטיק היה מוסווה והמצב היה מתפצל בשקט בין המאגרים.
// בלי כריכה — KV בלבד, זהה למקור. לעולם לא זורק — הקורא מחליט איך להתייחס
// לכשל (למשל דגל kvWriteFailed בטיק, שמשמעותו מעתה "כתיבת המאגר הסמכותי נכשלה").
export async function storePutJson(env, key, value) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const db = dbOf(env);
  if (db) {
    try { await d1PutText(db, key, text); return true; } catch { return false; }
  }
  const kv = kvOf(env);
  if (!kv) return false;
  try { await kv.put(key, text); return true; } catch { return false; }
}

// מחיקה (שלב 3): כשכריכת D1 קיימת — טומבסטון ב־D1 בלבד; ה־KV לא נמחק ולא נכתב
// (העותק הקפוא נשאר ל־rollback, והטומבסטון מונע ממנו לקום לתחייה בקריאה).
// כשל בכתיבת הטומבסטון נבלע כמו בעבר (אין חוזה החזרה).
// בלי כריכה — מחיקת KV כהיום. לעולם לא זורק.
export async function storeDelete(env, key) {
  const db = dbOf(env);
  if (db) {
    try { await d1PutText(db, key, TOMBSTONE_TEXT); } catch {}
    return;
  }
  const kv = kvOf(env);
  if (kv) {
    try { await kv.delete(key); } catch {}
  }
}
