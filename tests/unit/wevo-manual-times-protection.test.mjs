import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { MANUAL_TIME_FIELDS, withManualTimesProtection } from "../../lib/ev-money-core.mjs";
import { mergeByIdPreferNewer } from "../../lib/ev-payments.mjs";
import { dedupeSessionsByTxn } from "../../lib/ev-matching.mjs";

// ═══════════════════════════════════════════════════════════════════════════
// גל 6 (סגירת ביקורת 20.12) — הגנת תיקון ידני במיזוגי טעינות.
// תקרית 98vugisk7dmve7mb9h: תיקון ידני הקדים את date של הרשומה
// (16:42 ← 14:44), ובהיעדר updatedAt המיזוג דירג לפי date — העותק הישן
// בטלפון "ניצח" ודרס את הזמנים המתוקנים. ההגנה בשתי שכבות:
//  1. שדות זמן של עותק הנושא manualTimes: true שורדים כל מיזוג
//     (mergeByIdPreferNewer + dedupeSessionsByTxn), גם כשהעותק מפסיד בדירוג.
//  2. כל כתיבת session באפליקציה מוחתמת ב־updatedAt, כדי שעריכה תדורג
//     לפי זמן העריכה ולא לפי date של הטעינה.
// קובץ זה משלים את wevo-merge-characterization.test.mjs (אפיון הסנכרון) —
// אין ביניהם כפילות: כאן נבדקים מיזוגי הרשומות עצמם וחתימות הכתיבה.
// ═══════════════════════════════════════════════════════════════════════════

const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");

// רשומת התקרית כפי שתוקנה ידנית (זמנים מאומתים), בלי updatedAt:
const fixedCopy = {
  id: "98vugisk7dmve7mb9h",
  clientId: "eden-self",
  source: "wevo-live",
  wevoTxnId: "6290638",
  manualTimes: true,
  plugInAt: "2026-10-18T14:44",
  chargeStartedAt: "2026-10-18T14:45",
  chargeEndedAt: "2026-10-18T16:42",
  plugOutAt: null,
  date: "2026-10-18T14:44",
  endDate: "2026-10-18T16:42",
  durMin: 118,
  kwhRaw: 18.45,
  amountBilled: 14.76,
  notes: "txn#6290638 מתוקן ידנית"
};

// העותק הישן מהטלפון (זמני המקטע השגויים, date מאוחר יותר — מנצח בדירוג הישן):
const staleCopy = {
  id: "98vugisk7dmve7mb9h",
  clientId: "eden-self",
  source: "wevo-live",
  wevoTxnId: "6290638",
  plugInAt: "2026-10-18T16:42",
  chargeStartedAt: "2026-10-18T16:42",
  chargeEndedAt: "2026-10-18T18:27",
  plugOutAt: "2026-10-18T18:27",
  date: "2026-10-18T16:42",
  endDate: "2026-10-18T18:27",
  durMin: 105,
  kwhRaw: 18.45,
  amountBilled: 14.76,
  notes: "txn#6290638 עותק ישן"
};

function assertFixedTimes(rec) {
  for (const f of MANUAL_TIME_FIELDS) {
    assert.deepEqual(rec[f], fixedCopy[f], `שדה הזמן ${f} מהעותק המתוקן`);
  }
  assert.equal(rec.plugOutAt, null, "plugOutAt: null שורד כ־null (לא מחרוזת ולא undefined)");
  assert.equal(rec.manualTimes, true, "הדגל עובר לתוצאה");
}

describe("withManualTimesProtection — יחידת ההגנה", () => {
  it("רשימת שדות הזמן היא בדיוק השבעה מהעיצוב", () => {
    assert.deepEqual([...MANUAL_TIME_FIELDS].sort(),
      ["chargeEndedAt", "chargeStartedAt", "date", "durMin", "endDate", "plugInAt", "plugOutAt"].sort());
  });

  it("בלי דגל על אף עותק — המנצח חוזר באותה זהות אובייקט", () => {
    const w = { id: "1", date: "2026-10-18T10:00" };
    const l = { id: "1", date: "2026-10-18T09:00" };
    assert.equal(withManualTimesProtection(w, l), w);
  });

  it("מנצח מסומן — חוזר כמו שהוא, באותה זהות", () => {
    const w = { ...fixedCopy };
    const l = { ...staleCopy };
    assert.equal(withManualTimesProtection(w, l), w);
  });

  it("רק המפסיד מסומן — בסיס המנצח, זמני המפסיד, דגל עובר", () => {
    const out = withManualTimesProtection({ ...staleCopy }, { ...fixedCopy });
    assert.equal(out.notes, staleCopy.notes, "שדות לא־זמן מהמנצח");
    assertFixedTimes(out);
  });
});

describe("mergeByIdPreferNewer — תרחיש התקרית", () => {
  it("עותק מתוקן מסומן מול עותק ישן: הזמנים המתוקנים שורדים למרות הפסד בדירוג (date)", () => {
    const out = mergeByIdPreferNewer([fixedCopy], [staleCopy]);
    assert.equal(out.length, 1);
    assert.equal(out[0].notes, staleCopy.notes, "הבסיס הוא המנצח בדירוג (העותק הישן)");
    assertFixedTimes(out[0]);
  });

  it("אותו תרחיש בסדר קלט הפוך — אותה תוצאה מוגנת", () => {
    const out = mergeByIdPreferNewer([staleCopy], [fixedCopy]);
    assert.equal(out.length, 1);
    assert.equal(out[0].notes, staleCopy.notes);
    assertFixedTimes(out[0]);
  });

  it("בלי הדגל — התנהגות היום נשמרת: העותק הישן דורס הכול (אפיון הבאג)", () => {
    const unflagged = { ...fixedCopy };
    delete unflagged.manualTimes;
    const out = mergeByIdPreferNewer([unflagged], [staleCopy]);
    assert.equal(out.length, 1);
    assert.deepEqual(out[0], staleCopy);
  });

  it("ההגנה מתרכבת: מיזוג נוסף מול עותק חדש עוד יותר בלי דגל — הזמנים והדגל שורדים", () => {
    const first = mergeByIdPreferNewer([fixedCopy], [staleCopy]);
    const evenNewer = { ...staleCopy, updatedAt: "2026-12-20T00:00:00.000Z", notes: "עותק שלישי" };
    const out = mergeByIdPreferNewer(first, [evenNewer]);
    assert.equal(out.length, 1);
    assert.equal(out[0].notes, "עותק שלישי", "הבסיס הוא העותק החדש ביותר");
    assertFixedTimes(out[0]);
  });

  it("זוג בלי דגלים — המנצח חוזר באותה זהות אובייקט (אפס שינוי התנהגות)", () => {
    const older = { id: "z", date: "2026-10-18T10:00" };
    const newer = { id: "z", date: "2026-10-18T12:00" };
    const out = mergeByIdPreferNewer([older], [newer]);
    assert.equal(out[0], newer);
    const out2 = mergeByIdPreferNewer([newer], [older]);
    assert.equal(out2[0], newer);
  });
});

describe("dedupeSessionsByTxn — הגנה בכפילות txn", () => {
  const mk = over => ({
    id: "d1", clientId: "eden-self", source: "wevo-live", wevoTxnId: "6290638",
    kwhRaw: 18.45, amountBilled: 14.76, ...over
  });

  it("עותק חדש בלי דגל מנצח בדירוג, אבל זמני העותק המסומן הישן מועתקים לתוצאה", () => {
    const flaggedOld = mk({ ...fixedCopy, id: "d-old", updatedAt: "2026-10-19T00:00:00.000Z" });
    const plainNew = mk({ ...staleCopy, id: "d-new", updatedAt: "2026-10-20T00:00:00.000Z" });
    delete plainNew.manualTimes;
    const out = dedupeSessionsByTxn([flaggedOld, plainNew]);
    assert.equal(out.length, 1);
    assert.equal(out[0].id, "d-new", "הבסיס הוא המנצח בדירוג");
    for (const f of MANUAL_TIME_FIELDS) assert.deepEqual(out[0][f], fixedCopy[f], `השדה ${f}`);
    assert.equal(out[0].plugOutAt, null);
    assert.equal(out[0].manualTimes, true);
  });

  it("עותק מסומן מפסיד כמאתגר — העותק היושב נשאר בסיס אבל מקבל את הזמנים והדגל", () => {
    const plainNew = mk({ ...staleCopy, id: "d-new", updatedAt: "2026-10-20T00:00:00.000Z" });
    delete plainNew.manualTimes;
    const flaggedOld = mk({ ...fixedCopy, id: "d-old", updatedAt: "2026-10-19T00:00:00.000Z" });
    const out = dedupeSessionsByTxn([plainNew, flaggedOld]);
    assert.equal(out.length, 1);
    assert.equal(out[0].id, "d-new");
    for (const f of MANUAL_TIME_FIELDS) assert.deepEqual(out[0][f], fixedCopy[f], `השדה ${f}`);
    assert.equal(out[0].manualTimes, true);
  });

  it("בלי דגלים — התנהגות זהה להיום: המנצח בדירוג, באותה זהות", () => {
    const a = mk({ id: "d-a", date: "2026-10-18T10:00" });
    const b = mk({ id: "d-b", date: "2026-10-18T12:00" });
    const out = dedupeSessionsByTxn([a, b]);
    assert.equal(out.length, 1);
    assert.equal(out[0], b);
  });
});

describe("חתימת updatedAt בכתיבות session (מקור src/70-app.js)", () => {
  const appSrc = readFileSync(join(root, "src/70-app.js"), "utf8");
  const block = (from, to) => {
    const a = appSrc.indexOf(from);
    const b = appSrc.indexOf(to, a);
    assert.notEqual(a, -1, `${from} נמצא`);
    assert.notEqual(b, -1, `${to} נמצא אחרי ${from}`);
    return appSrc.slice(a, b);
  };

  it("saveSession מחתים את הרשומה הנשמרת ב־updatedAt", () => {
    const body = block("const saveSession", "const savePayment");
    assert.match(body, /updatedAt: new Date\(\)\.toISOString\(\)/);
  });

  it("updateSession מחתים את הרשומה המעודכנת ב־updatedAt", () => {
    const body = block("const updateSession", "const delClient");
    assert.match(body, /updatedAt: new Date\(\)\.toISOString\(\)/);
  });

  it("completeOpen כותב session רק דרך saveSession — ולכן מוחתם דרכה", () => {
    const body = block("const completeOpen", "const assignUncatalogued");
    assert.match(body, /saveSession\(sd\)/);
    assert.doesNotMatch(body, /DB\.set\("ev_sessions"/);
  });
});

describe("הדגל manualTimes לא נקבע בשום נתיב אוטומטי", () => {
  it("אף קובץ ב־src לא מזכיר manualTimes (הדגל נקבע רק מתיקון ידני חיצוני)", () => {
    const offenders = [];
    const walk = dir => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (name.endsWith(".js") && readFileSync(p, "utf8").includes("manualTimes")) offenders.push(p);
      }
    };
    walk(join(root, "src"));
    assert.deepEqual(offenders, []);
  });
});
