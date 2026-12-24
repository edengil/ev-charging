import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { chargeTxnId, savedSessionMatchesCharge, dropOpensAlreadySaved } from "../../lib/ev-opens.mjs";
import { dedupeSessionsByTxn } from "../../lib/ev-matching.mjs";
import { mergeByIdPreferNewer } from "../../lib/ev-payments.mjs";
import { resolveChargeTimeline } from "../../lib/ev-timeline.mjs";
import { isSelfClient, isUnassignedClient } from "../../lib/ev-payments.mjs";
import { SAME_CHARGE_WINDOW_MS } from "../../lib/ev-money-core.mjs";
import { calcSessionWithConfig, pickMaxBillWindowWithConfig } from "../../lib/ev-pricing.mjs";

// ═══════════════════════════════════════════════════════════════════════════
// גל 6 (סגירת ביקורת 20.12) — אפיון מיזוגי הרשומות + טסטי יעד להגנת
// "זמנים ידניים" (manualTimes). הטסטים הפעילים נועלים את ההתנהגות הקיימת;
// טסטי היעד מסומנים TODO ומדולגים (it.skip) עד שההגנה תמומש.
//
// ── מנגנון הדריסה האמיתי (ממצא QA, אומת מול הקוד 20.12) ──
// הדריסה של תיקון הזמנים ברשומה 98vugisk7dmve7mb9h לא קרתה בסנכרון Wevo:
// ‏mergeWevoTransactions כלל לא נוגע ברשומות שמורות עם txn (אפיון למטה).
// היא קרתה במיזוג מקומי↔ענן באתחול (src/70-app.js:90, :206):
// ‏  mergeByIdPreferNewer (lib/ev-payments.mjs:70) — מנצח לפי updatedAt||date
// ‏  dedupeSessionsByTxn/sessionKeepRank (lib/ev-matching.mjs:43) — אותו דירוג
// רשומות sessions לא מוחתמות ב־updatedAt בשום נתיב כתיבה:
// ‏  saveSession (70-app.js:470), ‏updateSession (שם:725) ו־completeOpen
// ‏  (שם:628, דרך saveSession) — אף אחת לא חותמת; לעומת זאת saveClient/
// ‏  updateClient כן חותמים (שם:523, :548). לכן הדירוג נופל תמיד ל־date —
// והתיקון הידני הזיז את date אחורה (16:42 ← 14:44), כך שהעותק המתוקן דורג
// "ישן" מהעותק המיושן בטלפון (date ‏16:42) והפסיד במיזוג. הזמנים הלכו לאיבוד.
//
// ── כיסוי קיים לפני קובץ זה ──
// ‏mergeByIdPreferNewer: נטען בחבילת הבאנדל בלבד, בלי טסט התנהגות.
// ‏dedupeSessionsByTxn: טסט אחד ב־ev-money.test.mjs (הפרדת תפקידים, תאריך
// מאוחר, חסרות־txn) — דירוג updatedAt וצורת התקרית לא כוסו.
// ‏mergeWevoTransactions: בלי טסט יחידה ישיר (רק אזכור ב־bundle-globals).
// ‏txToEndFields: אסרשני regex על המקור בלבד (wevo-contract.test.mjs).
//
// ── איך הטסטים רצים ──
// פונקציות ה־lib מיובאות ישירות. פונקציות בסקופ הבאנדל (src) נחתכות
// מילה־במילה מהמקור (cutFunction, דפוס wevo-panel-derivations) עם
// התלויות האמיתיות. סטיות מתועדות: uid מוחלף במונה דטרמיניסטי (מזהים
// חדשים בלבד; אין אסרשן על ערכם), ו־getConfig מחזיר את DEFAULT_CONFIG
// כפי שנחתך מ־src/10-pricing.js. מניחים TZ=Asia/Jerusalem כמו test:unit.
// ═══════════════════════════════════════════════════════════════════════════

const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");
const readSrc = rel => readFileSync(join(root, rel), "utf8");

// חיתוך פונקציה מקובץ src: מדלג על רשימת הפרמטרים (שעלולה להכיל {} של
// ערך ברירת־מחדל) ורק אז סופר סוגריים מסולסלים מגוף הפונקציה.
function cutFunction(file, marker, deps, returnName) {
  const src = readSrc(file);
  const start = src.indexOf(marker);
  assert.notEqual(start, -1, `${marker} לא נמצאה ב־${file}`);
  const parenStart = src.indexOf("(", start);
  let pDepth = 0;
  let parenEnd = -1;
  for (let i = parenStart; i < src.length; i++) {
    if (src[i] === "(") pDepth++;
    else if (src[i] === ")") {
      pDepth--;
      if (pDepth === 0) { parenEnd = i; break; }
    }
  }
  assert.notEqual(parenEnd, -1, `לא נמצא סוף חתימה של ${marker}`);
  let depth = 0;
  let end = -1;
  for (let i = src.indexOf("{", parenEnd); i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  assert.notEqual(end, -1, `לא נמצא סוף הפונקציה ${marker}`);
  const names = Object.keys(deps);
  return new Function(...names, `${src.slice(start, end)}\nreturn ${returnName};`)(...names.map(n => deps[n]));
}

function cutConstObject(file, marker) {
  const src = readSrc(file);
  const start = src.indexOf(marker);
  assert.notEqual(start, -1, `${marker} לא נמצאה ב־${file}`);
  const braceStart = src.indexOf("{", start);
  let depth = 0;
  let end = -1;
  for (let i = braceStart; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  assert.notEqual(end, -1, `לא נמצא סוף האובייקט ${marker}`);
  return new Function(`return (${src.slice(braceStart, end)});`)();
}

// גוף של פונקציית־const ב־70-app.js: מהסמן עד ההצהרה הבאה באותה רמה.
function cutAppSection(marker) {
  const src = readSrc("src/70-app.js");
  const start = src.indexOf(marker);
  assert.notEqual(start, -1, `${marker} לא נמצאה ב־src/70-app.js`);
  const next = src.indexOf("\n  const ", start + marker.length);
  return src.slice(start, next === -1 ? undefined : next);
}

// ── הרכבת תלויות לפונקציות הבאנדל ─────────────────────────────────────────
const DEFAULT_CONFIG = cutConstObject("src/10-pricing.js", "const DEFAULT_CONFIG");
const getConfig = () => DEFAULT_CONFIG;
let uidCounter = 0;
const uid = () => `test-uid-${++uidCounter}`;

const calcSession = cutFunction("src/10-pricing.js", "function calcSession(", { getConfig, calcSessionWithConfig }, "calcSession");
const pickMaxBillWindow = cutFunction("src/30-utils.js", "function pickMaxBillWindow", { getConfig, pickMaxBillWindowWithConfig }, "pickMaxBillWindow");
const toLocalDT = cutFunction("src/30-utils.js", "function toLocalDT", {}, "toLocalDT");
const minsBetweenLocal = cutFunction("src/30-utils.js", "function minsBetweenLocal", {}, "minsBetweenLocal");
const findEdenClient = cutFunction("src/41-client-domain.js", "function findEdenClient", { isSelfClient }, "findEdenClient");
const billingForClient = cutFunction("src/41-client-domain.js", "function billingForClient", { isSelfClient, isUnassignedClient }, "billingForClient");
const txnIdFromNotes = cutFunction("src/40-wevo-sync.js", "function txnIdFromNotes", {}, "txnIdFromNotes");
const repairSelfSessions = cutFunction("src/41-client-domain.js", "function repairSelfSessions", { isSelfClient }, "repairSelfSessions");
const txToEndFields = cutFunction("src/40-wevo-sync.js", "function txToEndFields",
  { resolveChargeTimeline, pickMaxBillWindow, toLocalDT, minsBetweenLocal }, "txToEndFields");
const mergeWevoTransactions = cutFunction("src/40-wevo-sync.js", "function mergeWevoTransactions",
  {
    findEdenClient, uid, chargeTxnId, SAME_CHARGE_WINDOW_MS, txnIdFromNotes,
    resolveChargeTimeline, pickMaxBillWindow, toLocalDT, calcSession,
    billingForClient, isSelfClient, savedSessionMatchesCharge,
    dedupeSessionsByTxn, dropOpensAlreadySaved
  }, "mergeWevoTransactions");

// ── נתוני תרחיש ────────────────────────────────────────────────────────────
const ms = s => Date.parse(s);
const EDEN = { id: "eden-self", name: "עדן (עצמי) 🔒", self: true };
const NEIGHBOR = { id: "n1", name: "שכן" };
const CLIENTS = [EDEN, NEIGHBOR];

// שבעת שדות הזמן המפוננים (העתקה מילולית, כולל null):
const TIME_FIELDS = ["plugInAt", "chargeStartedAt", "chargeEndedAt", "plugOutAt", "date", "endDate", "durMin"];

// זוג התקרית: אותו id, אותם כספים — העותק המתוקן (ענן) מול המיושן (טלפון).
// avgRateKW שונה ביניהם רק כדי שיהיה אפשר לראות מאיזה עותק הגיע שדה לא־זמן.
const incidentCorrected = {
  id: "98vugisk7dmve7mb9h",
  clientId: "eden-self",
  source: "wevo-live",
  wevoTxnId: "6290638",
  plugInAt: "2026-10-18T14:44",
  chargeStartedAt: "2026-10-18T14:45",
  chargeEndedAt: "2026-10-18T16:42",
  plugOutAt: null,
  date: "2026-10-18T14:44",
  endDate: "2026-10-18T16:42",
  durMin: 118,
  kwhRaw: 18.45,
  amountBilled: 14.76,
  costToOwner: 14.76,
  electricityCost: 8.23,
  avgRateKW: 10.1,
  notes: "txn#6290638"
};
const incidentStale = {
  ...incidentCorrected,
  plugInAt: "2026-10-18T16:42",
  chargeStartedAt: "2026-10-18T16:42",
  chargeEndedAt: "2026-10-18T18:27",
  plugOutAt: "2026-10-18T18:27",
  date: "2026-10-18T16:42",
  endDate: "2026-10-18T18:27",
  durMin: 105,
  avgRateKW: 10.5
};

// עסקת המקטע של Wevo לאותה טעינה (זמני מקטע שגויים, כסף תקין):
const segTx = {
  transactionId: 6290638,
  isOngoing: false,
  plugInTime: ms("2026-10-18T16:42:00"),
  plugOutTime: ms("2026-10-18T18:27:00"),
  netDuration: 105 * 60,
  totalEnergyKwh: 18.45,
  totalCost: 14.76,
  electricityCost: 8.23,
  avgRateKW: 10.5,
  maxRateKW: 11.02,
  stopReason: null,
  originStr: null,
  didCompleteFull: false,
  isBoost: false,
  chargingFullTime: "2026-10-18T18:27"
};

// ═══════════════════════════════════════════════════════════════════════════
// אפיון: mergeByIdPreferNewer — מיזוג מקומי↔ענן (מנגנון הדריסה)
// ═══════════════════════════════════════════════════════════════════════════
describe("אפיון mergeByIdPreferNewer — מי מנצח בין שני עותקים של אותה רשומה", () => {
  it("בלי updatedAt: העותק עם ה־date המאוחר מנצח, בלי תלות בסדר הרשימות; בשוויון — עותק הרשימה השנייה", () => {
    const older = { id: "r1", date: "2026-10-18T10:00", tag: "old" };
    const newer = { id: "r1", date: "2026-10-18T12:00", tag: "new" };
    assert.equal(mergeByIdPreferNewer([older], [newer])[0].tag, "new");
    assert.equal(mergeByIdPreferNewer([newer], [older])[0].tag, "new");
    const tie = { id: "r1", date: "2026-10-18T12:00", tag: "tie-b" };
    assert.equal(mergeByIdPreferNewer([newer], [tie])[0].tag, "tie-b");
  });

  it("כשיש updatedAt — הוא קובע, גם מול date מאוחר יותר", () => {
    const byDate = { id: "r1", date: "2026-10-20T10:00", updatedAt: "2026-10-18T10:00:00.000Z", tag: "date" };
    const byStamp = { id: "r1", date: "2026-10-18T09:00", updatedAt: "2026-10-19T10:00:00.000Z", tag: "stamp" };
    assert.equal(mergeByIdPreferNewer([byDate], [byStamp])[0].tag, "stamp");
    assert.equal(mergeByIdPreferNewer([byStamp], [byDate])[0].tag, "stamp");
  });

  it("צורת התקרית: העותק המתוקן (date מוקדם, בלי updatedAt) מפסיד למיושן — הזמנים המתוקנים הולכים לאיבוד", () => {
    const boot = mergeByIdPreferNewer([incidentStale], [incidentCorrected]);
    assert.equal(boot.length, 1);
    assert.equal(boot[0].date, "2026-10-18T16:42");
    assert.equal(boot[0].plugInAt, "2026-10-18T16:42");
    assert.equal(boot[0].chargeEndedAt, "2026-10-18T18:27");
    assert.equal(boot[0].plugOutAt, "2026-10-18T18:27");
    assert.equal(boot[0].durMin, 105);
    // וגם בכיוון ההפוך — הדירוג, לא הסדר, מכריע:
    const reversed = mergeByIdPreferNewer([incidentCorrected], [incidentStale]);
    assert.equal(reversed[0].date, "2026-10-18T16:42");
  });

  it("רשומות שקיימות רק בצד אחד שורדות; רשומה בלי id נזרקת", () => {
    const out = mergeByIdPreferNewer(
      [{ id: "a", date: "2026-10-18T10:00" }, { date: "2026-10-18T10:00" }],
      [{ id: "b", date: "2026-10-18T10:00" }]
    );
    assert.deepEqual(out.map(x => x.id).sort(), ["a", "b"]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// אפיון: dedupeSessionsByTxn / sessionKeepRank — אותו דירוג, אותה נפילה
// ═══════════════════════════════════════════════════════════════════════════
describe("אפיון dedupeSessionsByTxn — דירוג המנצח באותו (תפקיד, txn)", () => {
  it("המאוחר לפי updatedAt מנצח גם כשה־date שלו מוקדם יותר — בלי תלות בסדר הקלט", () => {
    const a = { id: "a", source: "wevo-sync", notes: "txn#5", date: "2026-10-18T10:00", updatedAt: "2026-10-19T00:00:00.000Z" };
    const b = { id: "b", source: "wevo-sync", notes: "txn#5", date: "2026-10-18T12:00" };
    assert.deepEqual(dedupeSessionsByTxn([a, b]).map(s => s.id), ["a"]);
    assert.deepEqual(dedupeSessionsByTxn([b, a]).map(s => s.id), ["a"]);
  });

  it("צורת התקרית: באותו (תפקיד, txn) ובלי updatedAt — העותק המתוקן נזרק, המיושן נשמר", () => {
    const corrected = { ...incidentCorrected, id: "rec-corrected" };
    const stale = { ...incidentStale, id: "rec-stale" };
    const out = dedupeSessionsByTxn([corrected, stale]);
    assert.equal(out.length, 1);
    assert.equal(out[0].id, "rec-stale");
    assert.equal(out[0].durMin, 105);
  });

  it("בלי updatedAt — המאוחר לפי date מנצח; רשומות בלי txn אף פעם לא מדולגות", () => {
    const a = { id: "a", source: "wevo-sync", notes: "txn#5", date: "2026-10-18T10:00" };
    const b = { id: "b", source: "wevo-sync", notes: "txn#5", date: "2026-10-18T12:00" };
    assert.deepEqual(dedupeSessionsByTxn([a, b]).map(s => s.id), ["b"]);
    const noTxn = dedupeSessionsByTxn([{ id: "x", kwhRaw: 1 }, { id: "y", kwhRaw: 1 }]);
    assert.equal(noTxn.length, 2);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// אפיון: mergeWevoTransactions — לא נתיב הדריסה (רשומה שמורה עם txn לא נגעת),
// אבל כן בונה רשומות מעסקאות ומתייג רשומות בלי txn.
// ═══════════════════════════════════════════════════════════════════════════
const fixedSession = {
  id: "fixed-rec-1",
  clientId: "eden-self",
  source: "wevo-live",
  wevoTxnId: "6290638",
  date: "2026-10-18T14:44",
  plugInAt: "2026-10-18T14:44",
  chargeStartedAt: "2026-10-18T14:45",
  chargeEndedAt: "2026-10-18T16:42",
  endDate: "2026-10-18T16:42",
  plugOutAt: null,
  durMin: 118,
  kwhRaw: 18.45,
  kwhInflated: 22,
  amountBilled: 14.76,
  costToOwner: 14.76,
  electricityCost: 8.23,
  profit: 0,
  notes: "txn#6290638"
};

describe("אפיון mergeWevoTransactions — רשומה קיימת מול בנייה מחדש", () => {
  it("רשומת wevo-sync שמורה עם אותו txn עוברת זהה — לא נבנית מחדש ולא נכפלת", () => {
    const mirror = {
      id: "w1", source: "wevo-sync", clientId: "eden-self",
      notes: "txn#6290638", date: "2026-10-18T14:44", durMin: 118,
      kwhRaw: 18.45, amountBilled: 14.76, costToOwner: 14.76, electricityCost: 8.23
    };
    const out = mergeWevoTransactions(CLIENTS, [mirror], [segTx], []);
    assert.equal(out.added, 0);
    assert.equal(out.sessions.length, 1);
    assert.deepEqual(out.sessions[0], mirror);
  });

  it("רשומה שמורה לא־wevo עם txn: עוברת בלי שינוי בכל שדותיה, ולא נוצרת לצדה שורת מראה (החלטת עדן 21.12.2026 — עסקה אחת, רשומה אחת)", () => {
    const out = mergeWevoTransactions(CLIENTS, [fixedSession], [segTx], []);
    const saved = out.sessions.find(s => s.id === "fixed-rec-1");
    assert.ok(saved, "הרשומה השמורה קיימת בפלט");
    assert.deepEqual(saved, fixedSession);
    const rebuilt = out.sessions.find(s => s.source === "wevo-sync" && s.notes === "txn#6290638");
    assert.equal(rebuilt, undefined, "לא נוצרת שורת wevo-sync מקבילה לרשומה קיימת");
    assert.equal(out.added, 0);
    assert.equal(out.sessions.length, 1);
  });

  it("רשומה בלי txn שמתאימה רופף: מתויגת בלבד — זמנים ולקוח לא משתנים; costToOwner מוחלף רק כשהעלות הרשמית קרובה (M2)", () => {
    const base = {
      id: "m1", clientId: "n1", source: "manual",
      date: "2026-10-18T16:40", kwhRaw: 18.45,
      amountBilled: 40, profit: 25.3, notes: "ידני"
    };
    const far = mergeWevoTransactions(CLIENTS, [{ ...base, costToOwner: 14.7 }], [segTx], []);
    const taggedFar = far.sessions.find(s => s.id === "m1");
    assert.equal(taggedFar.wevoTxnId, "6290638");
    assert.match(taggedFar.notes, /txn#6290638/);
    assert.equal(taggedFar.date, "2026-10-18T16:40");
    assert.equal(taggedFar.clientId, "n1");
    assert.equal(taggedFar.costToOwner, 14.7);
    assert.equal(taggedFar.profit, 25.3);
    assert.equal(far.tagged, 1);
    const close = mergeWevoTransactions(CLIENTS, [{ ...base, costToOwner: 14.74 }], [segTx], []);
    const taggedClose = close.sessions.find(s => s.id === "m1");
    assert.equal(taggedClose.costToOwner, 14.76);
    assert.equal(taggedClose.profit, 25.24);
  });

  it("בנייה מחדש חסרת שדות: בלי plugOutTime ובלי netDuration — durMin=0 והסיום נופל להתחלה; kwh=0 או isOngoing — אין שורה", () => {
    const bareTx = {
      transactionId: 777, isOngoing: false,
      plugInTime: ms("2026-10-19T09:00:00"),
      totalEnergyKwh: 10, totalCost: 20, electricityCost: 9
    };
    const out = mergeWevoTransactions(CLIENTS, [], [bareTx], []);
    assert.equal(out.added, 1);
    const row = out.sessions.find(s => s.notes === "txn#777");
    assert.ok(row);
    assert.equal(row.date, "2026-10-19T09:00");
    assert.equal(row.durMin, 0);

    const zeroTx = { ...bareTx, transactionId: 888, totalEnergyKwh: 0 };
    const outZero = mergeWevoTransactions(CLIENTS, [], [zeroTx], []);
    assert.equal(outZero.sessions.some(s => s.notes === "txn#888"), false);

    const ongoingTx = { ...bareTx, transactionId: 889, isOngoing: true };
    const outOngoing = mergeWevoTransactions(CLIENTS, [], [ongoingTx], []);
    assert.equal(outOngoing.sessions.some(s => s.notes === "txn#889"), false);
  });

  it("ענף open תואם: חותמות החיבור/התחלה של ה־open מנצחות את העסקה; סיום וסוף נבנים מציר־הזמן של העסקה", () => {
    const open = {
      id: "o1", clientId: "n1", wevoTxnId: "6290638",
      plugInAt: "2026-10-18T14:44", startDate: "2026-10-18T14:44",
      chargeStartedAt: "2026-10-18T14:45", liveKwh: 18.4
    };
    const out = mergeWevoTransactions(CLIENTS, [], [segTx], [open]);
    assert.equal(out.pendingApprove, 1);
    const updated = out.openSess.find(o => o.id === "o1");
    assert.ok(updated, "ה־open שורד בפלט (לא נזרק — אין רשומה שמורה תואמת)");
    assert.equal(updated.plugInAt, "2026-10-18T14:44");
    assert.equal(updated.chargeStartedAt, "2026-10-18T14:45");
    assert.equal(updated.chargeEndedAt, "2026-10-18T18:27");
    assert.equal(updated.endDate, "2026-10-18T18:27");
    assert.equal(updated.liveKwh, 18.45);
    assert.equal(updated.readyToComplete, true);
    assert.equal(updated.wevoEnded, true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// אפיון: txToEndFields — בניית שדות סיום מעסקה + fallback
// ═══════════════════════════════════════════════════════════════════════════
describe("אפיון txToEndFields — מה מנצח בבניית שדות הסיום", () => {
  const fullTx = {
    transactionId: 55,
    plugInTime: ms("2026-10-18T10:00:00"),
    plugOutTime: ms("2026-10-18T12:00:00"),
    netDuration: 7200,
    totalEnergyKwh: 10, totalCost: 20, electricityCost: 9
  };

  it("עסקה בלבד: הכסף והזמנים מהעסקה; בלי שום מקור סיום פיזי — endApprox=true", () => {
    const f = txToEndFields(fullTx, {});
    assert.equal(f.kwh, 10);
    assert.equal(f.cost, 20);
    assert.equal(f.elec, 9);
    assert.equal(f.plugInAt, "2026-10-18T10:00");
    assert.equal(f.end, "2026-10-18T12:00");
    assert.equal(f.endApprox, true);
  });

  it("חותמת full של העסקה קובעת את סיום הזרם ומבטלת endApprox", () => {
    const f = txToEndFields({ ...fullTx, chargingFullTime: "2026-10-18T11:30" }, {});
    assert.equal(f.chargeEndAt, "2026-10-18T11:30");
    assert.equal(f.endApprox, false);
  });

  it("verifiedEndAt של הרשומה השמורה קודם לכל סיום מהעסקה (finalEndAt)", () => {
    const f = txToEndFields(
      { ...fullTx, chargingFullTime: "2026-10-18T11:30" },
      { verifiedEndAt: "2026-10-18T11:00" }
    );
    assert.equal(f.chargeEndAt, "2026-10-18T11:00");
    assert.equal(f.endApprox, false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// TODO (גל 6) — טסטי יעד להגנת manualTimes, לפי רשימת ה־QA.
// הדגל: manualTimes על הרשומה המתוקנת. שבעת שדות הזמן המפוננים נמצאים
// ב־TIME_FIELDS למעלה. טסטים 1,2,4,5,8 מדולגים עד המימוש; 3,6,7 פעילים
// כבר היום (ביקורת/רגרסיה — חייבים להישאר ירוקים גם אחרי המימוש).
// ═══════════════════════════════════════════════════════════════════════════
describe("יעד (TODO גל 6) — הגנת manualTimes במיזוגים", () => {
  const flaggedCorrected = { ...incidentCorrected, manualTimes: true };

  it("1) mergeByIdPreferNewer: מיושן מקומי מול מתוקן עם הדגל — שבעת שדות הזמן מהמתוקן מילולית, שאר השדות מהחדש יותר, הדגל שורד", () => {
    const out = mergeByIdPreferNewer([incidentStale], [flaggedCorrected]);
    assert.equal(out.length, 1);
    const merged = out[0];
    for (const f of TIME_FIELDS) assert.deepEqual(merged[f], flaggedCorrected[f], `השדה ${f} מהמתוקן`);
    assert.equal(merged.plugOutAt, null);
    // שדה לא־זמן מהעותק החדש יותר בדירוג (המיושן): avgRateKW ‏10.5, לא 10.1
    assert.equal(merged.avgRateKW, 10.5);
    assert.equal(merged.manualTimes, true);
  });

  it("2) mergeByIdPreferNewer: אותו תרחיש בכיוון הפוך (המתוקן ברשימה הראשונה)", () => {
    const out = mergeByIdPreferNewer([flaggedCorrected], [incidentStale]);
    assert.equal(out.length, 1);
    const merged = out[0];
    for (const f of TIME_FIELDS) assert.deepEqual(merged[f], flaggedCorrected[f], `השדה ${f} מהמתוקן`);
    assert.equal(merged.avgRateKW, 10.5);
    assert.equal(merged.manualTimes, true);
  });

  it("3) ביקורת: בלי דגל — mergeByIdPreferNewer מתנהג בדיוק כהיום (המיושן מנצח בשלמותו)", () => {
    const out = mergeByIdPreferNewer([incidentStale], [incidentCorrected]);
    assert.deepEqual(out[0], incidentStale);
    const outRev = mergeByIdPreferNewer([incidentCorrected], [incidentStale]);
    assert.deepEqual(outRev[0], incidentStale);
  });

  it("4) dedupeSessionsByTxn: המפסיד בדירוג מסומן בדגל — הנשמר נושא את זמני המסומן", () => {
    const corrected = { ...flaggedCorrected, id: "rec-corrected" };
    const stale = { ...incidentStale, id: "rec-stale" };
    const out = dedupeSessionsByTxn([corrected, stale]);
    assert.equal(out.length, 1);
    for (const f of TIME_FIELDS) assert.deepEqual(out[0][f], corrected[f], `השדה ${f} מהמסומן`);
    assert.equal(out[0].manualTimes, true);
  });

  it("5) חתימת updatedAt בכתיבת sessions: ‏saveSession / updateSession / completeOpen חותמים updatedAt על הרשומה", () => {
    // טסט מקור (בדפוס wevo-contract): גופי פונקציות הכתיבה ב־70-app.js.
    // saveSession ו־updateSession חותמים updatedAt בעצמם. ‏completeOpen לא
    // כותב session ישירות — כתיבתו היחידה עוברת דרך saveSession המחתים,
    // ולכן נדרש: קריאת saveSession ואפס כתיבות DB ישירות ל־ev_sessions.
    for (const marker of ["const saveSession = ", "const updateSession = "]) {
      assert.match(cutAppSection(marker), /updatedAt/, `${marker} חותם updatedAt`);
    }
    const completeOpenBody = cutAppSection("const completeOpen = ");
    assert.match(completeOpenBody, /saveSession\(/, "completeOpen כותב session דרך saveSession המחתים");
    assert.doesNotMatch(completeOpenBody, /DB\.set\("ev_sessions"/, "completeOpen לא עוקף את saveSession בכתיבת session ישירה");
  });

  it("6) רגרסיה: session מסומן עם txn עובר mergeWevoTransactions זהה (הסנכרון לא נוגע בו)", () => {
    const flagged = { ...fixedSession, manualTimes: true };
    const out = mergeWevoTransactions(CLIENTS, [flagged], [segTx], []);
    const saved = out.sessions.find(s => s.id === "fixed-rec-1");
    assert.deepEqual(saved, flagged);
  });

  it("7) repairSelfSessions עדיין מנרמל כסף ברשומה מסומנת — וזמניה והדגל לא משתנים", () => {
    const flaggedSelf = {
      ...fixedSession,
      manualTimes: true,
      amountBilled: 99, profit: 5, selfPaid: false, rateLabel: "רגיל"
    };
    const { sessions } = repairSelfSessions(CLIENTS, [flaggedSelf]);
    assert.equal(sessions[0].amountBilled, 14.76);
    assert.equal(sessions[0].profit, 0);
    assert.equal(sessions[0].selfPaid, true);
    assert.equal(sessions[0].rateLabel, "אשראי (עלות בפועל)");
    for (const f of TIME_FIELDS) assert.deepEqual(sessions[0][f], flaggedSelf[f], `השדה ${f} לא השתנה`);
    assert.equal(sessions[0].manualTimes, true);
  });

// ═══════════════════════════════════════════════════════════════════════════
// החלטת עדן (21.12.2026) — עסקה אחת, רשומה אחת: שורת מראה wevo-sync שיש
// לה רשומת חיוב עם אותו txn היא כפילות אחסון (838.4 קוט"ש נספרו פעמיים
// באוקטובר–דצמבר 2026). המראה מוסרת בכל נתיבי הטעינה/מיזוג, והסנכרון
// לא יוצר מראה חדשה לעסקה עם רשומה או עם טעינה פתוחה.
// ═══════════════════════════════════════════════════════════════════════════
describe("החלטת עדן 21.12.2026 — הסרת כפילות מראה/חיוב", () => {
  it("dedupeSessionsByTxn: מראה + חיוב — החיוב נשאר, חסרים טכניים מושלמים מהמראה, שדות חיוב לא נדרסים", () => {
    const bill = {
      id: "b1", clientId: "n1", source: "wevo-live", wevoTxnId: "555",
      date: "2026-10-18T14:44", kwhRaw: 18.45, amountBilled: 40, costToOwner: 20, profit: 20
    };
    const mirror = {
      id: "w1", clientId: "eden-self", source: "wevo-sync", notes: "txn#555",
      date: "2026-10-18T16:42", kwhRaw: 18.45, amountBilled: 14.76, costToOwner: 14.76,
      electricityCost: 8.23, durMin: 105, avgRateKW: 10.5, maxRateKW: 11.02,
      stopReason: "EV_SIDE", wevoOrigin: "RFID"
    };
    const out = dedupeSessionsByTxn([mirror, bill]);
    assert.equal(out.length, 1);
    const kept = out[0];
    assert.equal(kept.id, "b1");
    assert.equal(kept.electricityCost, 8.23);
    assert.equal(kept.durMin, 105);
    assert.equal(kept.avgRateKW, 10.5);
    assert.equal(kept.maxRateKW, 11.02);
    assert.equal(kept.stopReason, "EV_SIDE");
    assert.equal(kept.wevoOrigin, "RFID");
    // שדות החיוב של רשומת החיוב לא נדרסים מערכי המראה
    assert.equal(kept.costToOwner, 20);
    assert.equal(kept.amountBilled, 40);
    assert.equal(kept.profit, 20);
    assert.equal(kept.date, "2026-10-18T14:44");
  });

  it("dedupeSessionsByTxn: מראה מסומנת manualTimes — זמניה עוברים לרשומת החיוב והדגל שורד", () => {
    const bill = {
      id: "b1", clientId: "eden-self", source: "wevo-live", wevoTxnId: "556",
      date: "2026-10-18T16:42", plugInAt: "2026-10-18T16:42", durMin: 105, kwhRaw: 18.45
    };
    const mirror = {
      id: "w1", clientId: "eden-self", source: "wevo-sync", notes: "txn#556", manualTimes: true,
      date: "2026-10-18T14:44", plugInAt: "2026-10-18T14:44",
      chargeStartedAt: "2026-10-18T14:45", chargeEndedAt: "2026-10-18T16:42",
      plugOutAt: null, endDate: "2026-10-18T16:42", durMin: 118, kwhRaw: 18.45
    };
    const out = dedupeSessionsByTxn([bill, mirror]);
    assert.equal(out.length, 1);
    for (const f of TIME_FIELDS) assert.deepEqual(out[0][f], mirror[f], `השדה ${f} מהמראה המסומנת`);
    assert.equal(out[0].manualTimes, true);
  });

  it("dedupeSessionsByTxn: מראה בלי חיוב נשארת כמות שהיא; חיוב בלי מראה עובר בזהות אובייקט", () => {
    const mirror = { id: "w1", source: "wevo-sync", notes: "txn#557", date: "2026-10-18T10:00", kwhRaw: 5 };
    const bill = { id: "b1", source: "manual", wevoTxnId: "558", date: "2026-10-18T11:00", kwhRaw: 6 };
    const out = dedupeSessionsByTxn([mirror, bill]);
    assert.equal(out.length, 2);
    assert.equal(out[0], mirror);
    assert.equal(out[1], bill);
  });

  it("mergeWevoTransactions: מראה שמורה + רשומת חיוב לאותה עסקה — הפלט מכיל רק את רשומת החיוב, עם חסרים מהמראה", () => {
    const mirror = {
      id: "w1", source: "wevo-sync", clientId: "eden-self",
      notes: "txn#6290638", date: "2026-10-18T16:42", durMin: 105,
      kwhRaw: 18.45, amountBilled: 14.76, costToOwner: 14.76, electricityCost: 8.23,
      avgRateKW: 10.5, maxRateKW: 11.02
    };
    const out = mergeWevoTransactions(CLIENTS, [fixedSession, mirror], [segTx], []);
    assert.equal(out.sessions.length, 1);
    const kept = out.sessions[0];
    assert.equal(kept.id, "fixed-rec-1");
    assert.equal(kept.avgRateKW, 10.5);
    assert.equal(kept.maxRateKW, 11.02);
    assert.equal(kept.durMin, 118, "durMin של רשומת החיוב לא נדרס");
    assert.equal(kept.costToOwner, 14.76);
  });

  it("mergeWevoTransactions: עסקה עם טעינה פתוחה תואמת — לא נוצרת שורת מראה לצד הפתוחה", () => {
    const open = {
      id: "o1", clientId: "n1", wevoTxnId: "6290638",
      plugInAt: "2026-10-18T14:44", startDate: "2026-10-18T14:44",
      chargeStartedAt: "2026-10-18T14:45", liveKwh: 18.4
    };
    const out = mergeWevoTransactions(CLIENTS, [], [segTx], [open]);
    assert.equal(out.pendingApprove, 1);
    assert.equal(out.sessions.some(s => s.source === "wevo-sync"), false);
    assert.equal(out.added, 0);
  });
});

  it("8) תרחיש התקרית המלא: מתוקן בענן + ישן מקומי ← מיזוג אתחול ← הזמנים המתוקנים נשמרים", () => {
    // בדיוק כפי שהאתחול מריץ (src/70-app.js:90): מקומי ראשון, ענן שני.
    const merged = mergeByIdPreferNewer([incidentStale], [flaggedCorrected]);
    const rec = merged.find(s => s.id === "98vugisk7dmve7mb9h");
    assert.ok(rec);
    assert.equal(rec.plugInAt, "2026-10-18T14:44");
    assert.equal(rec.chargeStartedAt, "2026-10-18T14:45");
    assert.equal(rec.chargeEndedAt, "2026-10-18T16:42");
    assert.equal(rec.plugOutAt, null);
    assert.equal(rec.date, "2026-10-18T14:44");
    assert.equal(rec.endDate, "2026-10-18T16:42");
    assert.equal(rec.durMin, 118);
  });
});
