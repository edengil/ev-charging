import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  billingPremiumWindow,
  billingWindowStatus,
  sessionShiftSaving,
  monthlyShiftSavings,
  calcSessionWithConfig
} from "../../lib/ev-pricing.mjs";

// תובנת "חלונות זולים" (סקירה שבועית 17.12, פריט 7). הבדיקות רצות תחת
// TZ=Asia/Jerusalem (סקריפט test:unit) — אותה מוסכמת שעון כמו מתמטיקת הגבייה.
// תצורת בדיקה: פרימיום 3, רגיל 1.5 (הפרש 1.5), ניפוח 1.2.
const CFG = {
  ratePremium: 3,
  rateRegular: 1.5,
  ownerPeak: 2,
  ownerOff: 1,
  ownerPeakStartMin: 17 * 60,
  ownerPeakEndMin: 23 * 60,
  inflation: 1.2
};

// אוקטובר 2026: 28 = ד׳, 31 = שבת
const d = (day, h, m = 0) => new Date(2026, 9, day, h, m);
const sess = (over = {}) => ({
  clientId: "a",
  date: "2026-10-05T18:00",
  kwhInflated: 12,
  premiumRatio: 1,
  rateLabel: "פרימיום",
  ...over
});

describe("billingPremiumWindow", () => {
  it("נגזר מקבועי ה־policy: 16:00–23:00", () => {
    assert.deepEqual(billingPremiumWindow(), { startMin: 960, endMin: 1380 });
  });
});

describe("billingWindowStatus — גבולות החלון", () => {
  it("15:59 — זול, היפוך בעוד דקה ב־16:00", () => {
    const st = billingWindowStatus(d(28, 15, 59));
    assert.equal(st.premiumNow, false);
    assert.equal(st.minutesToChange, 1);
    assert.equal(st.nextChangeAt.getHours(), 16);
    assert.equal(st.nextChangeAt.getDate(), 28);
  });
  it("16:00 בדיוק — פרימיום, היפוך ב־23:00 (420 דק׳)", () => {
    const st = billingWindowStatus(d(28, 16, 0));
    assert.equal(st.premiumNow, true);
    assert.equal(st.minutesToChange, 420);
    assert.equal(st.nextChangeAt.getHours(), 23);
  });
  it("22:59 — עדיין פרימיום, דקה להיפוך", () => {
    const st = billingWindowStatus(d(28, 22, 59));
    assert.equal(st.premiumNow, true);
    assert.equal(st.minutesToChange, 1);
  });
  it("23:00 בדיוק — זול, הפרימיום הבא מחר ב־16:00 (1020 דק׳)", () => {
    const st = billingWindowStatus(d(28, 23, 0));
    assert.equal(st.premiumNow, false);
    assert.equal(st.minutesToChange, 1020);
    assert.equal(st.nextChangeAt.getDate(), 29);
    assert.equal(st.nextChangeAt.getHours(), 16);
  });
  it("00:30 — זול, היפוך היום ב־16:00", () => {
    const st = billingWindowStatus(d(28, 0, 30));
    assert.equal(st.premiumNow, false);
    assert.equal(st.minutesToChange, 930);
    assert.equal(st.nextChangeAt.getDate(), 28);
  });
  it("שבת 17:00 — פרימיום (חלון הגבייה חל כל יום, בניגוד לפיק הבעלים)", () => {
    assert.equal(billingWindowStatus(d(31, 17, 0)).premiumNow, true);
  });
  it("תאריך פגום — לא זורק, premiumNow=false", () => {
    const st = billingWindowStatus(new Date("junk"));
    assert.equal(st.premiumNow, false);
    assert.equal(st.nextChangeAt, null);
  });
});

describe("sessionShiftSaving", () => {
  it("יחס 0 (טעינה זולה בלבד) → 0", () => {
    assert.equal(sessionShiftSaving(CFG, sess({ premiumRatio: 0 })), 0);
  });
  it("יחס מלא: 12 קוט״ש × הפרש 1.5 = 18", () => {
    assert.equal(sessionShiftSaving(CFG, sess()), 18);
  });
  it("יחס חצי: 12 × 0.5 × 1.5 = 9", () => {
    assert.equal(sessionShiftSaving(CFG, sess({ premiumRatio: 0.5 })), 9);
  });
  it("תעריף מותאם אישית → 0 גם עם יחס שמור חריג", () => {
    assert.equal(sessionShiftSaving(CFG, sess({ rateLabel: "מותאם" })), 0);
  });
  it("טעינה עצמית (selfPaid) → 0", () => {
    assert.equal(sessionShiftSaving(CFG, sess({ selfPaid: true })), 0);
  });
  it("נתונים חסרים/פגומים → 0 בלי לזרוק", () => {
    assert.equal(sessionShiftSaving(CFG, null), 0);
    assert.equal(sessionShiftSaving(CFG, {}), 0);
    assert.equal(sessionShiftSaving(CFG, sess({ kwhInflated: 0 })), 0);
    assert.equal(sessionShiftSaving(null, sess()), 0);
  });
  it("הפרש תעריפים אפס/שלילי → 0", () => {
    assert.equal(sessionShiftSaving({ ratePremium: 1.5, rateRegular: 1.5 }, sess()), 0);
    assert.equal(sessionShiftSaving({ ratePremium: 1, rateRegular: 1.5 }, sess()), 0);
  });
  it("יחס מעל 1 נחתך ל־1", () => {
    assert.equal(sessionShiftSaving(CFG, sess({ premiumRatio: 1.4 })), 18);
  });
  it("אמת מול calcSession: טעינה מלאה בפרימיום = הפרש החיוב המדויק", () => {
    // 10 קוט״ש גולמי, 17:00–19:00 (כולו בפרימיום): מנופח 12, חיוב 36
    const calc = calcSessionWithConfig(CFG, 10, d(28, 17), d(28, 19));
    assert.equal(calc.premiumRatio, 1);
    assert.equal(calc.amountBilled, 36);
    const stored = { clientId: "a", kwhInflated: calc.kwhInflated, premiumRatio: calc.premiumRatio, rateLabel: calc.rateLabel };
    const allRegular = calcSessionWithConfig(CFG, 10, d(28, 17), d(28, 19), true).amountBilled;
    assert.equal(sessionShiftSaving(CFG, stored), calc.amountBilled - allRegular);
  });
  it("אמת מול calcSession: טעינה מעורבת — ההערכה בתוך שקל מההפרש המדויק", () => {
    // 15:00–18:00: שעתיים מתוך שלוש בפרימיום. חיוב 30, הכל־רגיל 18, הפרש 12.
    // היחס השמור מעוגל ל־2 ספרות (0.67) ולכן ההערכה 12.06 — סטייה מתועדת.
    const calc = calcSessionWithConfig(CFG, 10, d(28, 15), d(28, 18));
    assert.equal(calc.amountBilled, 30);
    const stored = { clientId: "a", kwhInflated: calc.kwhInflated, premiumRatio: calc.premiumRatio, rateLabel: calc.rateLabel };
    const est = sessionShiftSaving(CFG, stored);
    assert.ok(Math.abs(est - 12) <= 0.1, `הערכה ${est} רחוקה מההפרש המדויק 12`);
  });
});

describe("monthlyShiftSavings", () => {
  const sessions = [
    sess({ clientId: "a", kwhInflated: 12, premiumRatio: 1 }),              // 18
    sess({ clientId: "a", kwhInflated: 20, premiumRatio: 0.5, date: "2026-10-20T17:30" }), // 15
    sess({ clientId: "b", kwhInflated: 30, premiumRatio: 0, rateLabel: "רגיל" }),           // אין פרימיום → בחוץ
    sess({ clientId: "self", kwhInflated: 100, premiumRatio: 1 }),          // עצמי → בחוץ
    sess({ clientId: "a", kwhInflated: 50, premiumRatio: 1, date: "2026-11-02T18:00" }),    // חודש אחר → בחוץ
    sess({ clientId: "c", kwhInflated: 10, premiumRatio: 1, date: "2026-10-31T23:30" })     // 15, סוף חודש
  ];
  it("מצרף לפי לקוח, מדלג על עצמי/חודש אחר/אפס, ממיין יורד", () => {
    const r = monthlyShiftSavings(CFG, sessions, ["self"], 2026, 9);
    assert.equal(r.total, 48);
    assert.equal(r.sessions, 3);
    assert.equal(r.premiumKwh, 32); // 12 + 10 + 10
    assert.equal(r.byClient.length, 2);
    assert.equal(r.byClient[0].clientId, "a");
    assert.equal(r.byClient[0].saving, 33);
    assert.equal(r.byClient[0].sessions, 2);
    assert.equal(r.byClient[1].clientId, "c");
    assert.equal(r.byClient[1].saving, 15);
  });
  it("לקוח שנטען רק מחוץ לפרימיום — חיסכון 0 ולא מופיע בפירוט", () => {
    const r = monthlyShiftSavings(CFG, [sess({ clientId: "b", premiumRatio: 0 })], [], 2026, 9);
    assert.equal(r.total, 0);
    assert.equal(r.sessions, 0);
    assert.deepEqual(r.byClient, []);
  });
  it("חודש ריק / רשימה ריקה → אפסים", () => {
    const r = monthlyShiftSavings(CFG, [], [], 2026, 9);
    assert.deepEqual(r, { total: 0, premiumKwh: 0, sessions: 0, byClient: [] });
    assert.equal(monthlyShiftSavings(CFG, sessions, ["self"], 2025, 0).total, 0);
  });
  it("תאריך פגום ברשומה — מדולג בלי לזרוק", () => {
    const r = monthlyShiftSavings(CFG, [sess({ date: "junk" }), null, sess()], [], 2026, 9);
    assert.equal(r.total, 18);
    assert.equal(r.sessions, 1);
  });
});
