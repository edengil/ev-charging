import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { clientMonthlySummary, clientBalance, monthlyCollection } from "../../lib/ev-payments.mjs";
import { waMonthlySummary } from "../../lib/ev-misc.mjs";
import { monthlyShiftSavings } from "../../lib/ev-pricing.mjs";
import { normTxt } from "../helpers/intl-norm.mjs";

// סיכום חודשי ללקוח (סקירה שבועית 17.12, פריט 8). רץ תחת TZ=Asia/Jerusalem.
const Y = 2026, M = 9; // אוקטובר 2026

const A = { id: "a", name: "דנה לוי", phone: "0501234567" };
const B = { id: "b", name: "יוסי כהן" };
const SELF = { id: "self", name: "עדן עצמי 🔒" };

const sessions = [
  { clientId: "a", date: "2026-10-05T10:00", kwhInflated: 12.1, kwhRaw: 10, amountBilled: 55 },
  // טעינת תעריף־מותאם: הסכום השמור הוא העובדה — נספר כמו שהוא, בלי חישוב מחדש
  { clientId: "a", date: "2026-10-12T18:30", kwhInflated: 20, kwhRaw: 18, amountBilled: 90.5 },
  { clientId: "a", date: "2026-09-30T23:00", kwhInflated: 99, amountBilled: 999 },
  { clientId: "b", date: "2026-10-07T09:00", kwhInflated: 30, amountBilled: 70 },
  { clientId: "self", date: "2026-10-03T08:00", kwhInflated: 40, amountBilled: 300 }
];
const payments = [
  { clientId: "a", date: "2026-10-20T12:00", amount: 100, method: "cash" },
  // רשומת "חוב" עם סכום חיובי נספרת בגבייה — אותה מוסכמה של monthlyCollection/הדשבורד
  { clientId: "a", date: "2026-10-21T12:00", amount: 40, method: "debt" },
  { clientId: "a", date: "2026-10-22T12:00", amount: -10, method: "cash" },
  { clientId: "a", date: "2026-11-01T09:00", amount: 500, method: "bit" },
  { clientId: "b", date: "2026-10-08T12:00", amount: 70, method: "cash" },
  { clientId: "self", date: "2026-10-04T12:00", amount: 300, method: "cash" }
];

describe("clientMonthlySummary — חישוב", () => {
  it("חודש מלא: טעינות, קוט\"ש, חיוב, גבייה ויתרה — רק של הלקוח, רק החודש", () => {
    const s = clientMonthlySummary(A, sessions, payments, Y, M);
    assert.equal(s.clientId, "a");
    assert.equal(s.sessionsCount, 2);
    assert.equal(s.totalKwh, 32.1);
    assert.equal(s.billed, 145.5);
    assert.equal(s.paid, 140); // 100 מזומן + 40 "חוב"; ה־500 של נובמבר וה־10- לא נספרים
    assert.equal(s.hasActivity, true);
  });

  it("היתרה זהה ל־clientBalance (כל הזמנים, לא רק החודש)", () => {
    const s = clientMonthlySummary(A, sessions, payments, Y, M);
    assert.equal(s.balance, clientBalance(A, sessions, payments));
    assert.equal(s.balance, 514.5); // חויב 1144.5 − שולם 630
  });

  it("חיוב/גבייה זהים ל־monthlyCollection על הרשימות המסוננות ללקוח", () => {
    const coll = monthlyCollection(
      sessions.filter(x => x.clientId === "a"),
      payments.filter(x => x.clientId === "a"),
      [], Y, M
    );
    const s = clientMonthlySummary(A, sessions, payments, Y, M);
    assert.equal(s.billed, coll.billed);
    assert.equal(s.paid, coll.collected);
  });

  it("חודש בלי טעינות ובלי תשלומים: אפסים, אין פעילות, היתרה נשארת כל־הזמנים", () => {
    const s = clientMonthlySummary(A, sessions, payments, Y, 7); // אוגוסט 2026
    assert.deepEqual(
      { n: s.sessionsCount, kwh: s.totalKwh, billed: s.billed, paid: s.paid, act: s.hasActivity },
      { n: 0, kwh: 0, billed: 0, paid: 0, act: false }
    );
    assert.equal(s.balance, 514.5);
  });

  it("חודש עם תשלום בלבד (סגירת חוב ישן): paid בלי טעינות, יש פעילות", () => {
    const s = clientMonthlySummary(A, sessions, payments, Y, 10); // נובמבר 2026
    assert.equal(s.sessionsCount, 0);
    assert.equal(s.billed, 0);
    assert.equal(s.paid, 500);
    assert.equal(s.hasActivity, true);
  });

  it("לקוח עצמי מוחרג לגמרי — גם עם טעינות ותשלומים בחודש", () => {
    const s = clientMonthlySummary(SELF, sessions, payments, Y, M);
    assert.deepEqual(s, {
      clientId: "self", sessionsCount: 0, totalKwh: 0, billed: 0,
      paid: 0, balance: 0, shiftSaving: 0, hasActivity: false
    });
  });

  it("לקוח חסר: לא זורק, סיכום מאופס", () => {
    assert.equal(clientMonthlySummary(null, sessions, payments, Y, M).clientId, null);
    assert.equal(clientMonthlySummary({}, sessions, payments, Y, M).sessionsCount, 0);
    assert.equal(clientMonthlySummary(A, null, null, Y, M).balance, 0);
  });

  it("shiftSaving: עובר מעוגל, שלילי/פסול מתאפס", () => {
    assert.equal(clientMonthlySummary(A, sessions, payments, Y, M, { shiftSaving: 25.4 }).shiftSaving, 25.4);
    assert.equal(clientMonthlySummary(A, sessions, payments, Y, M, { shiftSaving: -5 }).shiftSaving, 0);
    assert.equal(clientMonthlySummary(A, sessions, payments, Y, M, { shiftSaving: "x" }).shiftSaving, 0);
    assert.equal(clientMonthlySummary(A, sessions, payments, Y, M).shiftSaving, 0);
  });

  it("אינטגרציה: חיסכון־ההסטה האמיתי מ־monthlyShiftSavings זורם לסיכום", () => {
    const CFG = {
      ratePremium: 3, rateRegular: 1.5, ownerPeak: 2, ownerOff: 1,
      ownerPeakStartMin: 17 * 60, ownerPeakEndMin: 23 * 60, inflation: 1.2
    };
    const premiumSessions = [
      { clientId: "a", date: "2026-10-05T18:00", kwhInflated: 12, premiumRatio: 1, rateLabel: "פרימיום", amountBilled: 43.2 }
    ];
    const shift = monthlyShiftSavings(CFG, premiumSessions, ["self"], Y, M);
    const entry = shift.byClient.find(v => v.clientId === "a");
    assert.ok(entry && entry.saving > 0);
    const s = clientMonthlySummary(A, premiumSessions, [], Y, M, { shiftSaving: entry.saving });
    assert.equal(s.shiftSaving, entry.saving);
    const text = waMonthlySummary(s, { name: A.name, monthLabel: "אוקטובר 2026" });
    assert.ok(normTxt(text).includes(`חיסכון אפשרי בטעינה בשעות זולות: ${Math.round(entry.saving)} ₪`));
  });
});

describe("waMonthlySummary — טקסט", () => {
  const oct = () => clientMonthlySummary(A, sessions, payments, Y, M);

  it("טקסט מלא — המספרים בטקסט זהים לחישוב", () => {
    const text = waMonthlySummary(oct(), { name: "דנה לוי", monthLabel: "אוקטובר 2026" });
    assert.equal(normTxt(text), [
      "סיכום טעינות – דנה לוי",
      "חודש: אוקטובר 2026",
      "─────────────────",
      "מספר טעינות: 2",
      "סה\"כ קוט\"ש: 32.1",
      "סה\"כ חיוב: 146 ₪",
      "שולם החודש: 140 ₪",
      "─────────────────",
      "יתרה נוכחית: 515 ₪"
    ].join("\n"));
  });

  it("שורת הסטה רק כשהחיסכון חיובי", () => {
    const withShift = waMonthlySummary({ ...oct(), shiftSaving: 21.6 }, { name: "דנה לוי", monthLabel: "אוקטובר 2026" });
    assert.ok(normTxt(withShift).includes("חיסכון אפשרי בטעינה בשעות זולות: 22 ₪"));
    const without = waMonthlySummary(oct(), { name: "דנה לוי", monthLabel: "אוקטובר 2026" });
    assert.ok(!without.includes("חיסכון אפשרי"));
  });

  it("חודש בלי טעינות: מציין זאת, לא ממציא שורות אפס, היתרה עדיין מוצגת", () => {
    const text = waMonthlySummary(clientMonthlySummary(A, sessions, payments, Y, 7), { name: "דנה לוי", monthLabel: "אוגוסט 2026" });
    assert.ok(text.includes("לא היו טעינות החודש"));
    assert.ok(!text.includes("מספר טעינות"));
    assert.ok(!text.includes("שולם החודש"));
    assert.ok(normTxt(text).includes("יתרה נוכחית: 515 ₪"));
  });

  it("חודש שולם־בלבד: שורת השולם מופיעה לצד 'לא היו טעינות'", () => {
    const text = waMonthlySummary(clientMonthlySummary(A, sessions, payments, Y, 10), { name: "דנה לוי", monthLabel: "נובמבר 2026" });
    assert.ok(text.includes("לא היו טעינות החודש"));
    assert.ok(normTxt(text).includes("שולם החודש: 500 ₪"));
  });

  it("יתרת זכות: ניסוח 'יש לך אצלי' כמו בהודעות הקיימות", () => {
    const C = { id: "c", name: "רוני" };
    const s = clientMonthlySummary(C,
      [{ clientId: "c", date: "2026-10-05T10:00", kwhInflated: 10, amountBilled: 100 }],
      [{ clientId: "c", date: "2026-10-06T12:00", amount: 180, method: "cash" }], Y, M);
    assert.equal(s.balance, -80);
    const text = waMonthlySummary(s, { name: "רוני", monthLabel: "אוקטובר 2026" });
    assert.ok(normTxt(text).includes("יש לך אצלי 80 ₪"));
    assert.ok(!text.includes("יתרה נוכחית"));
  });

  it("חשבון מסולק: 'אין יתרה פתוחה'", () => {
    const D = { id: "d", name: "מיכל" };
    const s = clientMonthlySummary(D,
      [{ clientId: "d", date: "2026-10-05T10:00", kwhInflated: 10, amountBilled: 100 }],
      [{ clientId: "d", date: "2026-10-06T12:00", amount: 100, method: "cash" }], Y, M);
    assert.equal(s.balance, 0);
    assert.ok(waMonthlySummary(s, { name: "מיכל", monthLabel: "אוקטובר 2026" }).includes("אין יתרה פתוחה"));
  });

  it("קלט חסר: לא זורק, מחזיר טקסט תקין", () => {
    const text = waMonthlySummary(null, {});
    assert.ok(text.includes("לא היו טעינות החודש"));
    assert.ok(text.includes("אין יתרה פתוחה"));
  });
});
