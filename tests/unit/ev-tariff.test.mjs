import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  tariffTimeToMinutes,
  extractTariffRanges,
  normalizeWevoTariff,
  detectOwnerTariffChange,
  resolveTariffAlert
} from "../../lib/ev-tariff.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("נרמול תעריף Wevo — המרת זמנים", () => {
  it("שניות־מיום כמו של Wevo (82800 = 23:00)", () => {
    assert.equal(tariffTimeToMinutes(82800), 23 * 60);
    assert.equal(tariffTimeToMinutes(61200), 17 * 60);
    assert.equal(tariffTimeToMinutes(0), 0);
  });
  it("דקות־מיום ומחרוזות HH:mm", () => {
    assert.equal(tariffTimeToMinutes(1020), 17 * 60);
    assert.equal(tariffTimeToMinutes("17:00"), 17 * 60);
    assert.equal(tariffTimeToMinutes("22:30"), 22 * 60 + 30);
    assert.equal(tariffTimeToMinutes("bad"), null);
    assert.equal(tariffTimeToMinutes(null), null);
  });
});

describe("נרמול תעריף Wevo — חלון הפיק", () => {
  it("חלון הפיק נגזר מהלוח: 17:00–22:00 בדקות", () => {
    const body = {
      tariff: {
        rateDetails: { status: 200, json: null },
        variableRanges: {
          status: 200,
          json: [
            { startTime: 0, endTime: 61200, rate: 0.8 },
            { startTime: 61200, endTime: 79200, rate: 0.86 },
            { startTime: 79200, endTime: 86400, rate: 0.8 }
          ]
        }
      }
    };
    const r = normalizeWevoTariff(body);
    assert.equal(r.ownerPeakStartMin, 17 * 60);
    assert.equal(r.ownerPeakEndMin, 22 * 60);
  });

  it("בלי לוח שעות (סקלרים בלבד) חלון הפיק הוא null", () => {
    const r = normalizeWevoTariff({
      tariff: {
        rateDetails: { status: 200, json: { premiumRate: 0.86, standardRate: 0.8 } },
        variableRanges: { status: 500, json: null }
      }
    });
    assert.equal(r.ok, true);
    assert.equal(r.ownerPeakStartMin, null);
    assert.equal(r.ownerPeakEndMin, null);
  });
});

describe("נרמול תעריף Wevo — טווחים", () => {
  it("טווחי שניות־מיום (צורת variable-cost-ranges)", () => {
    const body = {
      ok: true,
      action: "tariff",
      tariff: {
        rateDetails: { status: 200, json: null },
        variableRanges: {
          status: 200,
          json: [
            { startTime: 0, endTime: 61200, rate: 0.8 },
            { startTime: 61200, endTime: 79200, rate: 0.86 },
            { startTime: 79200, endTime: 86400, rate: 0.8 }
          ]
        }
      }
    };
    const r = normalizeWevoTariff(body);
    assert.equal(r.ok, true);
    assert.equal(r.source, "variable-cost-ranges");
    assert.equal(r.ownerPeak, 0.86);
    assert.equal(r.ownerOff, 0.8);
    assert.equal(r.ranges[1].startMin, 17 * 60);
    assert.equal(r.ranges[1].endMin, 22 * 60);
  });

  it("chargingRateRanges עם מחרוזות שעה (צורת rate-details)", () => {
    const body = {
      tariff: {
        rateDetails: {
          status: 200,
          json: {
            tariffName: "ביתי",
            currency: "ILS",
            chargingRateRanges: [
              { startTime: "00:00", endTime: "17:00", rate: 0.8 },
              { startTime: "17:00", endTime: "22:00", rate: 0.86 }
            ]
          }
        },
        variableRanges: { status: 404, json: null }
      }
    };
    const r = normalizeWevoTariff(body);
    assert.equal(r.ok, true);
    assert.equal(r.source, "rate-details");
    assert.equal(r.ownerPeak, 0.86);
    assert.equal(r.ownerOff, 0.8);
    assert.equal(r.ranges.length, 2);
  });

  it("טווח חוצה חצות מקבל סיום מעבר ל־1440", () => {
    const r = extractTariffRanges([
      { startTime: "22:00", endTime: "17:00", rate: 0.8 }
    ]);
    assert.equal(r.length, 1);
    assert.equal(r[0].startMin, 22 * 60);
    assert.equal(r[0].endMin, 17 * 60 + 1440);
  });

  it("תעריפים בודדים בלי טווחים (premiumRate/standardRate)", () => {
    const body = {
      tariff: {
        rateDetails: { status: 200, json: { premiumRate: 0.86, standardRate: 0.8, idleFee: 2.5 } },
        variableRanges: { status: 500, json: null }
      }
    };
    const r = normalizeWevoTariff(body);
    assert.equal(r.ok, true);
    assert.equal(r.ownerPeak, 0.86);
    assert.equal(r.ownerOff, 0.8);
  });

  it("תשובה ריקה או שגויה — ok:false, בלי ערכים", () => {
    const empty = normalizeWevoTariff({ tariff: { rateDetails: { status: 404, json: null }, variableRanges: { status: 404, json: null } } });
    assert.equal(empty.ok, false);
    assert.equal(empty.ownerPeak, null);
    assert.equal(empty.ownerOff, null);
    assert.equal(normalizeWevoTariff(null).ok, false);
    assert.equal(normalizeWevoTariff({}).ok, false);
  });

  it("ברירות מחדל של עלות הבעלים מיושרות לספר הרשמי (תעריף ביתי אחיד, 1.7.2026)", () => {
    // ספר חח״י מהדורת יולי 2026: ביתי אחיד 53.83 אג׳ לפני מע״מ = 0.6352 ₪
    // כולל מע״מ בכל שעה. בייצור לוח Wevo דורס בכל סנכרון; ברירת המחדל היא
    // רק גיבוי למצב שלפני סנכרון ראשון. מהדורת הספר הבאה: 1.1.2027.
    const src = readFileSync(join(root, "src/10-pricing.js"), "utf8");
    assert.match(src, /ownerPeak: 0\.6352,/);
    assert.match(src, /ownerOff: 0\.6352,/);
  });
});

describe("זיהוי שינוי תעריף בעלים — התראת אימייל", () => {
  const prev = { ownerPeak: 0.81, ownerOff: 0.81, ownerPeakStartMin: 1020, ownerPeakEndMin: 1380 };
  const normSame = { ok: true, ownerPeak: 0.81, ownerOff: 0.81, ownerPeakStartMin: 1020, ownerPeakEndMin: 1380 };

  it("סנכרון ראשון (בלי קו־בסיס) — אין התראה גם כשהערכים שונים מברירות המחדל", () => {
    const fresh = { ownerPeak: 0.6352, ownerOff: 0.6352, ownerPeakStartMin: 1020, ownerPeakEndMin: 1380 };
    assert.equal(detectOwnerTariffChange(fresh, normSame, false), null);
    assert.equal(detectOwnerTariffChange(fresh, normSame, undefined), null);
  });

  it("ערכים זהים עם קו־בסיס — אין התראה", () => {
    assert.equal(detectOwnerTariffChange(prev, normSame, true), null);
  });

  it("שינוי תעריף — בדיוק התראה אחת, עם ישן/חדש ומזהה דטרמיניסטי", () => {
    const norm = { ...normSame, ownerPeak: 0.86 };
    const a = detectOwnerTariffChange(prev, norm, true);
    assert.equal(a.oldPeak, 0.81);
    assert.equal(a.newPeak, 0.86);
    assert.equal(a.oldOff, 0.81);
    assert.equal(a.newOff, 0.81);
    assert.equal(a.peakChanged, true);
    assert.equal(a.offChanged, false);
    assert.equal(a.winChanged, false);
    // אותו שינוי מזוהה שוב (מכשיר שני) — אותו מזהה, כדי שהשרת ידחה ככפילות
    const b = detectOwnerTariffChange(prev, norm, true);
    assert.equal(b.id, a.id);
  });

  it("שינוי חלון בלבד — התראה עם winChanged", () => {
    const norm = { ...normSame, ownerPeakStartMin: 1080 };
    const a = detectOwnerTariffChange(prev, norm, true);
    assert.equal(a.winChanged, true);
    assert.equal(a.peakChanged, false);
    assert.equal(a.oldPeakStartMin, 1020);
    assert.equal(a.newPeakStartMin, 1080);
  });

  it("שינוי מתחת לסף הרגישות (0.001) — אין התראה", () => {
    const norm = { ...normSame, ownerPeak: 0.8105, ownerOff: 0.8095 };
    assert.equal(detectOwnerTariffChange(prev, norm, true), null);
  });

  it("לוח בלי חלון תקין — שינוי תעריף מתריע, והחלון נשאר הישן", () => {
    const norm = { ok: true, ownerPeak: 0.9, ownerOff: 0.9, ownerPeakStartMin: null, ownerPeakEndMin: null };
    const a = detectOwnerTariffChange(prev, norm, true);
    assert.equal(a.newPeak, 0.9);
    assert.equal(a.winChanged, false);
    assert.equal(a.newPeakStartMin, 1020);
    assert.equal(a.newPeakEndMin, 1380);
  });

  it("לוח לא תקין או חסר — אין התראה", () => {
    assert.equal(detectOwnerTariffChange(prev, { ok: false, ownerPeak: null, ownerOff: null }, true), null);
    assert.equal(detectOwnerTariffChange(prev, null, true), null);
    assert.equal(detectOwnerTariffChange(null, normSame, true), null);
  });

  it("ערכי לוח לא־סופיים (NaN) — אין התראה גם עם שינוי אחר אמיתי", () => {
    const norm = { ...normSame, ownerPeak: NaN, ownerOff: 0.9 };
    assert.equal(detectOwnerTariffChange(prev, norm, true), null);
  });

  it("ערכי בסיס שבורים (0 או שלילי) — אין התראה שהשרת ידחה ממילא", () => {
    const broken = { ownerPeak: 0, ownerOff: 0, ownerPeakStartMin: 1020, ownerPeakEndMin: 1380 };
    assert.equal(detectOwnerTariffChange(broken, normSame, true), null);
  });
});

describe("resolveTariffAlert — התראה אפקטיבית עם שליחה חוזרת של ממתינה", () => {
  const normSame = { ok: true, ownerPeak: 0.81, ownerOff: 0.81, ownerPeakStartMin: 1020, ownerPeakEndMin: 1380 };
  const normChanged = { ...normSame, ownerPeak: 0.86 };
  const pending = {
    id: "wevo:0.8/0.8/1020-1380->0.81/0.81/1020-1380",
    oldPeak: 0.8, oldOff: 0.8, newPeak: 0.81, newOff: 0.81,
    oldPeakStartMin: 1020, oldPeakEndMin: 1380, newPeakStartMin: 1020, newPeakEndMin: 1380
  };
  const cfgBase = { ownerPeak: 0.81, ownerOff: 0.81, ownerPeakStartMin: 1020, ownerPeakEndMin: 1380, ownerTariffSeen: true };

  it("סנכרון ראשון — אין התראה ואין ממתינה", () => {
    const cfg = { ownerPeak: 0.6352, ownerOff: 0.6352, ownerPeakStartMin: 1020, ownerPeakEndMin: 1380 };
    assert.equal(resolveTariffAlert(cfg, normChanged), null);
  });

  it("שינוי טרי — מוחזר, גם בלי ממתינה", () => {
    const a = resolveTariffAlert(cfgBase, normChanged);
    assert.equal(a.newPeak, 0.86);
  });

  it("אין שינוי אבל יש ממתינה ממסירה שנכשלה — הממתינה נשלחת שוב", () => {
    const cfg = { ...cfgBase, ownerTariffAlertPending: pending };
    assert.equal(resolveTariffAlert(cfg, normSame), pending);
  });

  it("שינוי טרי + ממתינה ישנה — הטרי גובר (הישנה מתייתרת)", () => {
    const cfg = { ...cfgBase, ownerTariffAlertPending: pending };
    const a = resolveTariffAlert(cfg, normChanged);
    assert.equal(a.newPeak, 0.86);
    assert.notEqual(a.id, pending.id);
  });

  it("לוח לא תקין — לא שולחים גם ממתינה (הסנכרון עצמו נכשל)", () => {
    const cfg = { ...cfgBase, ownerTariffAlertPending: pending };
    assert.equal(resolveTariffAlert(cfg, { ok: false }), null);
    assert.equal(resolveTariffAlert(cfg, null), null);
  });

  it("ממתינה פגומה בצורתה — מתעלמים ממנה", () => {
    const cfg = { ...cfgBase, ownerTariffAlertPending: { nope: 1 } };
    assert.equal(resolveTariffAlert(cfg, normSame), null);
    const cfg2 = { ...cfgBase, ownerTariffAlertPending: "wevo:string" };
    assert.equal(resolveTariffAlert(cfg2, normSame), null);
  });
});
