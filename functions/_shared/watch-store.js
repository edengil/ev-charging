// מתאם אחסון למצב השומר — D1 בלבד (גל 5 שלב 4, 26.12.2026).
// ממשק בצורת KV עם JSON מעל טבלת watch_state ב־D1 (env.EV_WATCH_DB):
// ארבעת מפתחות השומר (watch:cfg / watch:status / watch:log / watch:events)
// חיים רק שם. כריכת ה־KV (env.EV_BACKUP) כבר לא נקראת ולא נכתבת מהמתאם —
// היא נשארת בפרויקט בשביל אחסון ה־push (push:subs) בלבד.
//
// היסטוריה קצרה: שלב 3 (25.12.2026) הפך את D1 לסמכותי והקפיא את ה־KV
// כעתודת rollback (קריאת fallback + כתיבה־דרך, מחיקה כטומבסטון). שלב 4
// מסיר את כל נתיבי ה־KV מהמתאם.
//
// הכרעות שלב 4:
// • מחיקה = טומבסטון ב־D1 (כמו בשלב 3) — DELETE פיזי נדחה. נימוקי
//   תאימות־נתונים: שורות טומבסטון משלב 3 כבר יושבות ב־D1 הייצור,
//   וסמנטיקת מחיקה אחת אחידה עדיפה על טבלה מעורבת; הטומבסטון גם
//   מבחין בין "נמחק" לבין "מעולם לא היה" (אבחון/שחזור), וטסטי
//   האפיון של נקודות הקצה (watch-step4-characterization) נועלים אותו
//   כהתנהגות deregister. העלות אפסית (ארבעה מפתחות לכל היותר), ו־put
//   דורס טומבסטון ב־upsert — כך שחימוש־מחדש אחרי deregister עובד.
//   storeGetJson מזהה טומבסטון ומחזיר עליו null. השדה __watchTombstone
//   שמור למתאם — אסור למסמך שומר לגיטימי לשאת אותו.
// • storeDelete מחזיר חוזה ברור: true = המחיקה בוצעה, false = נכשלה.
//   בעבר הכשל נבלע בשקט (אין חוזה החזרה) — כעת הקורא מחליט: deregister
//   מפורש הופך כשל ל־503 גלוי, ופקיעת הטיק רושמת כשל ומנסה שוב בטיק הבא.
// • אין כריכת D1 = מאגר ריק מוגדר: get → null, put → false, delete → false.
//   אין נפילה לאחסון אחר ואין זריקה — המתאם לעולם לא זורק, והקוראים
//   הופכים כשל כתיבה/מחיקה לשגיאה גלויה לפי ההקשר שלהם.
//
// rollback מעתה: אין מתג תוכנה. חזרה לאחור = פריסה מחדש של קוד שלב 3
// (המתאם הדו־מאגרי) + שחזור גיבוי ה־KV מרגע ההקפאה; מצב שנכתב ל־D1
// אחרי שלב 4 לא קיים ב־KV ולא ישוחזר — לכן שחזור כזה הוא חזרה לנקודת
// ההקפאה של שלב 3, לא המשך חלק.
const DDL =
  "CREATE TABLE IF NOT EXISTS watch_state (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)";
const SQL_GET = "SELECT value FROM watch_state WHERE key = ?";
const SQL_PUT =
  "INSERT INTO watch_state (key, value, updated_at) VALUES (?, ?, ?) " +
  "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at";
const TOMBSTONE_TEXT = JSON.stringify({ __watchTombstone: true });

// שורת טומבסטון היא JSON עם הדגל הזה בלבד. אף אחד מארבעת
// מפתחות השומר לא יכול לשאת את השדה במסמך לגיטימי (cfg/status אובייקטים
// בלעדיו, log מערך, events אובייקט לפי txnId) — לכן הזיהוי חד־משמעי.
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

function dbOf(env) { return (env && env.EV_WATCH_DB) || null; }

// קריאה: D1 בלבד. מחזיר אובייקט מפוענח או null — גם על מפתח חסר, גם על
// שורת טומבסטון משלב 3, וגם בכשל D1/בלי כריכה. לעולם לא זורק.
export async function storeGetJson(env, key) {
  const db = dbOf(env);
  if (!db) return null;
  try {
    await ensureTable(db);
    const row = await db.prepare(SQL_GET).bind(key).first();
    if (!row || row.value == null) return null;
    let value;
    try { value = JSON.parse(row.value); } catch { return null; }
    return isTombstone(value) ? null : value;
  } catch { return null; }
}

// כתיבה: D1 בלבד (upsert — דורס גם שורת טומבסטון). מחזיר true/false.
// לעולם לא זורק — הקורא מחליט איך להתייחס לכשל (למשל דגל בתשובת הטיק).
export async function storePutJson(env, key, value) {
  const db = dbOf(env);
  if (!db) return false;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  try {
    await ensureTable(db);
    await db.prepare(SQL_PUT).bind(key, text, Date.now()).run();
    return true;
  } catch { return false; }
}

// מחיקה: כתיבת טומבסטון ב־D1 (ראה הכרעת שלב 4 בכותרת). מחזיר
// true = בוצע, false = נכשל/אין כריכה. לעולם לא זורק — מסלולי
// deregister בודקים את ההחזרה והופכים כשל לגלוי.
export async function storeDelete(env, key) {
  const db = dbOf(env);
  if (!db) return false;
  try {
    await ensureTable(db);
    await db.prepare(SQL_PUT).bind(key, TOMBSTONE_TEXT, Date.now()).run();
    return true;
  } catch { return false; }
}
