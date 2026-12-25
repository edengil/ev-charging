import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { normTxt } from "../helpers/intl-norm.mjs";

import {
  isSelfClient, isUnassignedClient, unassignedClientIds,
  hasDebt, hasCredit, knownCarPatchForName, UNASSIGNED_CLIENT_ID
} from "../../lib/ev-money.mjs";

// ═══════════════════════════════════════════════════════════════════════════
// תוכנית 24.12, חילוץ 2 — טסטי אפיון (characterization) לבלוק תחום־הלקוח
// של src/40-wevo-sync.js (מקטעים 485–659 + 671–764) לפני החילוץ לקובץ
// src/41-client-domain.js. הטסטים נועלים את ההתנהגות הקיימת כפי שהיא
// היום; אחרי החילוץ אותו קובץ מופנה לקובץ החדש (הטוען מחפש כל פונקציה
// ב־41 קודם, אחר כך ב־40) ונשאר ירוק בלי שינוי בגופי הטסטים.
//
// חובה לפי מיפוי ה־QA: שלושת ענפי הכסף של billingForClient —
//   • עצמי: עלות בפועל בלבד, selfPaid:true, תווית "אשראי (עלות בפועל)".
//   • "לא משויך": הקפאת סכומים כמו עצמי, אבל selfPaid:false ובלי תווית
//     אשראי; ה־adjust מתעלמים ממנו בשני הענפים.
//   • לקוח רגיל: adjust מתווסף לחיוב, הרווח = חיוב − עלות; עלות מ־
//     actualCost מעוגלת, ובלעדיו costToOwner עובר כמו שהוא (בלי עיגול).
// אלה כללי כסף מהחלטות עדן (שיוך־מראה 22.12) — לא נוגעים בניסוח.
// ═══════════════════════════════════════════════════════════════════════════

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const readSrc = (file) => readFileSync(join(root, file), "utf8");

function cutFunction(file, marker, deps, returnName) {
  const src = readSrc(file);
  const start = src.indexOf(marker);
  assert.notEqual(start, -1, `${marker} לא נמצאה ב־${file}`);
  // קודם סוף רשימת הפרמטרים (התאמת סוגריים עגולים) — חתימות עם פירוק
  // אובייקט בפרמטרים (billingForClient) מכילות סוגריים מסולסלים לפני הגוף.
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

const DOMAIN_FILES = ["src/41-client-domain.js", "src/40-wevo-sync.js"];
function cutDomain(marker, deps, returnName) {
  for (const file of DOMAIN_FILES) {
    if (existsSync(join(root, file)) && readSrc(file).includes(marker)) {
      return cutFunction(file, marker, deps, returnName);
    }
  }
  assert.fail(`${marker} לא נמצאה באף אחד מהקבצים: ${DOMAIN_FILES.join(", ")}`);
}

// ── עזרים אמיתיים מ־30-utils (אותם גלובלים שהבלוק קורא בבאנדל) ───────────
const ils = (() => {
  // גל UI יחידה 3: ils נשען על קבועי ה־Intl (ILS_FMT_WHOLE/ILS_FMT_FULL) —
  // חותכים את כל בלוק המעצבים מ־30-utils, לא רק את שורת ils.
  const src = readSrc("src/30-utils.js");
  const start = src.indexOf("const ILS_FMT_WHOLE");
  const anchor = src.indexOf("const ilsFull = ");
  const end = anchor === -1 ? -1 : src.indexOf(";", anchor) + 1;
  assert.ok(start !== -1 && end > start, "בלוק מעצבי המטבע נמצא ב־30-utils");
  return new Function(`${src.slice(start, end)}\nreturn ils;`)();
})();
const formatDurMins = cutFunction("src/30-utils.js", "function formatDurMins", {}, "formatDurMins");
const minsBetweenLocal = cutFunction("src/30-utils.js", "function minsBetweenLocal", {}, "minsBetweenLocal");

// ── פונקציות הבלוק, עם התלויות האמיתיות ───────────────────────────────────
const selfClientIds = cutDomain("function selfClientIds", { isSelfClient }, "selfClientIds");
const businessExcludedIds = cutDomain("function businessExcludedIds", { selfClientIds, unassignedClientIds }, "businessExcludedIds");
const isNeighborSession = cutDomain("function isNeighborSession", { UNASSIGNED_CLIENT_ID }, "isNeighborSession");
const profitMonthToDay = cutDomain("function profitMonthToDay", { businessExcludedIds, isNeighborSession }, "profitMonthToDay");
const billingForClient = cutDomain("function billingForClient", { isSelfClient, isUnassignedClient }, "billingForClient");
const previewFromSession = cutDomain("function previewFromSession", {}, "previewFromSession");
const initialEditDuration = cutDomain("function initialEditDuration", { formatDurMins, minsBetweenLocal }, "initialEditDuration");
const repairSelfSessions = cutDomain("function repairSelfSessions", { isSelfClient }, "repairSelfSessions");
const findEdenClient = cutDomain("function findEdenClient", { isSelfClient }, "findEdenClient");
const applyKnownClientCars = cutDomain("function applyKnownClientCars", { knownCarPatchForName, isSelfClient }, "applyKnownClientCars");
const formatBalanceText = cutDomain("function formatBalanceText", { ils, hasDebt, hasCredit }, "formatBalanceText");
// C האמיתי מהמקור (גל UI יחידה 5): balanceColor/balanceBadgeStyle משתמשים
// בטוקנים אחרי איחוד הטוקנים — חותכים את ליטרל C מ־60-styles כמו בטסטי הפאנל.
const Creal = (() => {
  const src = readSrc("src/60-styles.js");
  const start = src.indexOf("const C =");
  assert.notEqual(start, -1, "const C לא נמצא ב־60-styles");
  let depth = 0, end = -1;
  for (let i = src.indexOf("{", start); i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  assert.notEqual(end, -1, "לא נמצא סוף ליטרל C");
  return new Function(`return (${src.slice(src.indexOf("{", start), end)});`)();
})();
const balanceColor = cutDomain("function balanceColor", { hasDebt, hasCredit, C: Creal }, "balanceColor");
const balanceBadgeStyle = cutDomain("function balanceBadgeStyle",
  { S: { balBadge: (debt) => ({ fromSBalBadge: debt }) }, hasDebt, hasCredit, C: Creal }, "balanceBadgeStyle");
const balanceSumLabel = cutDomain("function balanceSumLabel", { hasDebt, hasCredit }, "balanceSumLabel");
const balanceSumVal = cutDomain("function balanceSumVal", { ils, hasCredit }, "balanceSumVal");

// ── billingForClient — שלושת ענפי הכסף ─────────────────────────────────────
const CALC = {
  kwhRaw: 20, kwhInflated: 24, costToOwner: 16.4, amountBilled: 30,
  profit: 13.6, rate: 1.5, rateLabel: "רגיל", premiumRatio: 0.2, isMixed: true
};
const SELF = { id: "me", name: "עדן (עצמי)", self: true };
const UNASSIGNED = { id: UNASSIGNED_CLIENT_ID, name: "לא משויך", unassigned: true };
const REGULAR = { id: "c1", name: "שכן א" };

describe("אפיון תחום־לקוח — billingForClient", () => {
  it("calc חסר — null בכל שלושת הענפים", () => {
    assert.equal(billingForClient(null, SELF), null);
    assert.equal(billingForClient(null, UNASSIGNED), null);
    assert.equal(billingForClient(null, REGULAR), null);
  });

  it("עצמי: עלות בפועל בלבד, selfPaid ותווית אשראי, רווח 0, בלי ניפוח/פרימיום", () => {
    const out = billingForClient({ ...CALC }, SELF);
    assert.equal(out.costToOwner, 16.4);
    assert.equal(out.amountBilled, 16.4);
    assert.equal(out.profit, 0);
    assert.equal(out.kwhInflated, 20); // = kwhRaw, בלי ניפוח
    assert.equal(out.rate, 0.82); // 16.4/20, מעוגל ל־3 ספרות
    assert.equal(out.rateLabel, "אשראי (עלות בפועל)");
    assert.equal(out.premiumRatio, 0);
    assert.equal(out.isMixed, false);
    assert.equal(out.selfPaid, true);
  });

  it("עצמי: actualCost גובר על costToOwner של החישוב ומעוגל לשתי ספרות", () => {
    const out = billingForClient({ ...CALC }, SELF, { actualCost: 10.006 });
    assert.equal(out.costToOwner, 10.01);
    assert.equal(out.amountBilled, 10.01);
    assert.equal(out.rate, 0.5); // 10.01/20×1000 = 500.4999… בייצוג בינארי — מתעגל ל־500
  });

  it("עצמי: kwhRaw אפס — התעריף 0 (בלי חלוקה באפס)", () => {
    const out = billingForClient({ ...CALC, kwhRaw: 0 }, SELF);
    assert.equal(out.rate, 0);
  });

  it("עצמי: adjust מתעלמים ממנו", () => {
    const out = billingForClient({ ...CALC }, SELF, { adjust: 50 });
    assert.equal(out.amountBilled, 16.4);
  });

  it("לא משויך: הקפאת סכומים כמו עצמי — אבל selfPaid:false ובלי תווית אשראי", () => {
    const out = billingForClient({ ...CALC }, UNASSIGNED);
    assert.equal(out.costToOwner, 16.4);
    assert.equal(out.amountBilled, 16.4);
    assert.equal(out.profit, 0);
    assert.equal(out.kwhInflated, 20);
    assert.equal(out.rate, 0.82);
    assert.equal(out.premiumRatio, 0);
    assert.equal(out.isMixed, false);
    assert.equal(out.selfPaid, false);
    assert.notEqual(out.rateLabel, "אשראי (עלות בפועל)");
    assert.equal(out.rateLabel, "רגיל"); // תווית החישוב המקורית עוברת כמו שהיא (spread)
  });

  it("לא משויך: בלי rateLabel בחישוב — לא נוצרת תווית, ו־adjust מתעלמים ממנו", () => {
    const { rateLabel, ...calcNoLabel } = CALC;
    const out = billingForClient(calcNoLabel, UNASSIGNED, { adjust: 50, actualCost: 9.5 });
    assert.equal(out.rateLabel, undefined);
    assert.equal(out.costToOwner, 9.5);
    assert.equal(out.amountBilled, 9.5);
    assert.equal(out.selfPaid, false);
  });

  it("רגיל: adjust מתווסף לחיוב והרווח הוא חיוב פחות עלות", () => {
    const out = billingForClient({ ...CALC }, REGULAR, { adjust: 5 });
    assert.equal(out.amountBilled, 35);
    assert.equal(out.costToOwner, 16.4);
    assert.equal(out.profit, 18.6);
    assert.equal(out.rateLabel, "רגיל"); // שאר שדות החישוב נשמרים
    assert.equal(out.premiumRatio, 0.2);
  });

  it("רגיל: בלי actualCost העלות עוברת בלי עיגול; עם actualCost היא מעוגלת", () => {
    const raw = billingForClient({ ...CALC, costToOwner: 16.437 }, REGULAR);
    assert.equal(raw.costToOwner, 16.437);
    assert.equal(raw.profit, 13.56); // הרווח עצמו כן מעוגל
    const withActual = billingForClient({ ...CALC }, REGULAR, { actualCost: 12.34 });
    assert.equal(withActual.costToOwner, 12.34);
    assert.equal(withActual.profit, 17.66);
  });

  it("רגיל: adjust ברירת־מחדל 0 — החיוב כמו בחישוב", () => {
    const out = billingForClient({ ...CALC }, REGULAR);
    assert.equal(out.amountBilled, 30);
    assert.equal(out.profit, 13.6);
  });
});

// ── סטים והחרגות ───────────────────────────────────────────────────────────
describe("אפיון תחום־לקוח — סטים והחרגות", () => {
  it("selfClientIds: דגל self או שם עדן+עצמי; businessExcludedIds מוסיף את הדמה", () => {
    const clients = [SELF, { id: "n1", name: "עדן (עצמי)" }, UNASSIGNED, REGULAR];
    assert.deepEqual([...selfClientIds(clients)].sort(), ["me", "n1"]);
    assert.deepEqual([...businessExcludedIds(clients)].sort(), ["me", "n1", UNASSIGNED_CLIENT_ID]);
  });

  it("isNeighborSession: selfPaid/דמה/עצמי מוחרגים, רגילה עוברת, null נדחה", () => {
    assert.equal(isNeighborSession({ clientId: "c1" }), true);
    assert.equal(isNeighborSession({ clientId: "c1", selfPaid: true }), false);
    assert.equal(isNeighborSession({ clientId: UNASSIGNED_CLIENT_ID }), false);
    assert.equal(isNeighborSession({ clientId: "me" }, new Set(["me"])), false);
    assert.equal(isNeighborSession(null), false);
  });

  it("profitMonthToDay: רק שכנים, רק אותו חודש, רק עד היום המבוקש", () => {
    const clients = [SELF, UNASSIGNED, REGULAR];
    const sessions = [
      { clientId: "c1", date: "2026-10-05T12:00:00", profit: 10 },
      { clientId: "c1", date: "2026-10-20T12:00:00", profit: 7 },
      { clientId: "c1", date: "2026-09-05T12:00:00", profit: 100 },
      { clientId: "me", date: "2026-10-05T12:00:00", profit: 100 },
      { clientId: UNASSIGNED_CLIENT_ID, date: "2026-10-05T12:00:00", profit: 100 },
      { clientId: "c1", date: "2026-10-05T12:00:00", profit: 100, selfPaid: true }
    ];
    assert.equal(profitMonthToDay(sessions, clients, 2026, 9, 10), 10);
    assert.equal(profitMonthToDay(sessions, clients, 2026, 9, 31), 17);
    assert.equal(profitMonthToDay(sessions, clients, 2026, 8, 30), 100);
  });
});

// ── שאר פונקציות המקטעים ───────────────────────────────────────────────────
describe("אפיון תחום־לקוח — תצוגה מקדימה, משך, תיקון עצמי, זיהוי ורכבים", () => {
  it("previewFromSession: null → null; המרות מספריות וברירות־מחדל", () => {
    assert.equal(previewFromSession(null), null);
    const out = previewFromSession({
      kwhRaw: "12.5", amountBilled: 30, costToOwner: 16.4, profit: 13.6, selfPaid: 1
    });
    assert.deepEqual(out, {
      kwhRaw: 12.5, kwhInflated: 0, premiumRatio: 0, isMixed: false, rate: 0,
      amountBilled: 30, costToOwner: 16.4, profit: 13.6, rateLabel: "",
      ownerRate: undefined, selfPaid: true
    });
  });

  it("initialEditDuration: durMin קודם, אחריו חישוב מתאריכים, אחרת ריק", () => {
    assert.equal(initialEditDuration({ durMin: 95 }), "1:35");
    assert.equal(initialEditDuration({ date: "2026-10-18T14:44", endDate: "2026-10-18T16:42" }), "1:58");
    assert.equal(initialEditDuration({}), "");
    assert.equal(initialEditDuration(null), "");
  });

  it("repairSelfSessions: מנרמל טעינת עצמי פגומה, לא נוגע בתקינה וברגילה", () => {
    const broken = { id: "s1", clientId: "me", costToOwner: 10, amountBilled: 25, profit: 15, selfPaid: false, kwhRaw: 12.5 };
    const fixed = { id: "s2", clientId: "me", costToOwner: 10, amountBilled: 10, profit: 0, selfPaid: true, kwhRaw: 12.5 };
    const regular = { id: "s3", clientId: "c1", costToOwner: 10, amountBilled: 25, profit: 15 };
    const out = repairSelfSessions([SELF, REGULAR], [broken, fixed, regular]);
    assert.equal(out.changed, true);
    assert.equal(out.sessions[0].amountBilled, 10);
    assert.equal(out.sessions[0].profit, 0);
    assert.equal(out.sessions[0].selfPaid, true);
    assert.equal(out.sessions[0].rateLabel, "אשראי (עלות בפועל)");
    assert.equal(out.sessions[0].rate, 0.8);
    assert.equal(out.sessions[1], fixed); // זהות נשמרת — לא שונה
    assert.equal(out.sessions[2], regular);
    assert.equal(repairSelfSessions([SELF], [fixed]).changed, false);
  });

  it("findEdenClient: לפי self, אחר כך שם עם עצמי/מנעול, אחר כך שם בלבד", () => {
    assert.equal(findEdenClient([{ id: "x", name: "שכן" }, SELF]).id, "me");
    assert.equal(findEdenClient([{ id: "x", name: "שכן" }, { id: "n", name: "עדן (עצמי)" }]).id, "n");
    assert.equal(findEdenClient([{ id: "n", name: "עדן" }]).id, "n");
    assert.equal(findEdenClient([{ id: "x", name: "שכן" }]), undefined);
  });

  it("applyKnownClientCars: ממלא רכב ידוע לפי שם, לא דורס קיים, אלמוני לא משתנה", () => {
    const joy = { id: "j", name: "ג'וי" };
    const known = { id: "k", name: "ג'וי", carBrand: "geometry", carModel: "Geometry C", carPlate: "" };
    const anon = { id: "a", name: "שכן אלמוני" };
    const out = applyKnownClientCars([joy, known, anon, SELF]);
    assert.equal(out.changed, true);
    assert.equal(out.clients[0].carBrand, "geometry");
    assert.equal(out.clients[0].carModel, "Geometry C");
    assert.equal(out.clients[1], known);
    assert.equal(out.clients[2], anon);
    assert.equal(out.clients[3].carBrand, "tesla");
    assert.equal(out.clients[3].carPlate, "31075503");
    assert.equal(applyKnownClientCars([known, anon]).changed, false);
  });
});

// ── פונקציות תצוגת היתרה ───────────────────────────────────────────────────
describe("אפיון תחום־לקוח — תצוגת יתרה", () => {
  it("formatBalanceText: עצמי/חוב/זכות/מסולק וסף החוב", () => {
    assert.equal(formatBalanceText(500, { isSelf: true }), "אשראי ✓");
    assert.equal(normTxt(formatBalanceText(100)), "חוב: 100 ₪");
    assert.equal(normTxt(formatBalanceText(-50)), "יתרת זכות 50 ₪");
    assert.equal(formatBalanceText(0), "מסולק ✓");
    assert.equal(formatBalanceText(0.01), "מסולק ✓"); // סף hasDebt הוא מעל 0.01
  });

  it("balanceColor: צבע לכל מצב", () => {
    assert.equal(balanceColor(0, true), "#0ea5c6");
    assert.equal(balanceColor(100, false), "#f59e0b");
    assert.equal(balanceColor(-5, false), "#059669");
    assert.equal(balanceColor(0, false), "#10b981");
  });

  it("balanceBadgeStyle: עצמי וזכות הם אובייקטים קבועים; אחרת נאצל ל־S.balBadge עם דגל החוב", () => {
    assert.deepEqual(balanceBadgeStyle(0, true), {
      fontSize: 13, fontWeight: 700, borderRadius: 8, padding: "3px 8px",
      background: "#e0f2fe", color: "#0369a1"
    });
    assert.deepEqual(balanceBadgeStyle(-5, false), {
      fontSize: 13, fontWeight: 700, borderRadius: 8, padding: "3px 8px",
      background: "#d1fae5", color: "#047857", border: "1px solid #6ee7b7"
    });
    assert.deepEqual(balanceBadgeStyle(100, false), { fromSBalBadge: true });
    assert.deepEqual(balanceBadgeStyle(0, false), { fromSBalBadge: false });
  });

  it("balanceSumLabel / balanceSumVal: תוויות וערכים לכל מצב", () => {
    assert.equal(balanceSumLabel(0, true), "סטטוס");
    assert.equal(balanceSumLabel(-5, false), "יתרת זכות");
    assert.equal(balanceSumLabel(100, false), "יתרת חוב");
    assert.equal(balanceSumLabel(0, false), "יתרה");
    assert.equal(balanceSumVal(0, true), "אשראי ✓");
    assert.equal(normTxt(balanceSumVal(-50, false)), "50 ₪");
    assert.equal(normTxt(balanceSumVal(100, false)), "100 ₪");
    assert.equal(normTxt(balanceSumVal(0, false)), "0 ₪");
  });
});
