import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const readSrc = rel => readFileSync(join(root, rel), "utf8");

// חיתוך פונקציה מקובץ מקור לפי שם, עם ספירת סוגריים מסולסלים (אותו דפוס כמו
// שאר טסטי החיתוך במאגר).
function cutFunction(rel, name, deps, returnName) {
  const src = readSrc(rel);
  const start = src.indexOf(`function ${name}`);
  assert.notEqual(start, -1, `${name} לא נמצאה ב־${rel}`);
  let paren = 0, bodyOpen = -1;
  for (let i = start; i < src.length; i++) {
    if (src[i] === "(") paren++;
    else if (src[i] === ")") paren--;
    else if (src[i] === "{" && paren === 0) { bodyOpen = i; break; }
  }
  assert.notEqual(bodyOpen, -1, `לא נמצא גוף הפונקציה ${name}`);
  let depth = 0, end = -1;
  for (let i = bodyOpen; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  assert.notEqual(end, -1, `לא נמצא סוף הפונקציה ${name}`);
  const names = Object.keys(deps);
  return new Function(...names, `${src.slice(start, end)}\nreturn ${returnName};`)(...names.map(n => deps[n]));
}

// ── אפיון פיצול השלמת טעינה (גל 6, פריט 5 בסקירת 31.12.2026) ──────────────
// הטסט נכתב כשהבלוקים עוד היו מוטבעים בתוך CompleteSession ב־complete-session.js,
// כדי לנעול את ההתנהגות לפני החילוץ המכני; נתיבי החיתוך מצביעים כעת על
// complete-session-helpers.js, הציפיות לא השתנו.

const HELPERS = "src/views/complete-session-helpers.js";

// התלויות האמיתיות מהבאנדל (pointAt מה־lib, toMs מ־30-utils)
const pointAt = cutFunction("lib/ev-pricing.mjs", "pointAt", {}, "pointAt");
const toMs = cutFunction("src/30-utils.js", "toMs", {}, "toMs");

// ── גזמי תלויות ─────────────────────────────────────────────────────────────
const TL = {
  plugInAt: "2026-10-18T10:00",
  chargeStartAt: "2026-10-18T10:06",
  chargeEndAt: "2026-10-18T12:00",
  plugOutAt: "2026-10-18T12:12"
};
const CLIENT = { id: "cl1", name: "לקוח" };

function billDeps(over = {}) {
  const calls = { calc: [], bill: [] };
  const deps = {
    kwh: "20",
    timelineRelevant: true,
    isSelf: false,
    fr: "auto",
    customRate: "",
    sessionTimeline: TL,
    c: CLIENT,
    adjVal: 0,
    pointAt,
    toMs,
    calcSession: (k, s, e, forceReg, forcePrem, cr) => {
      calls.calc.push({ k, s, e, forceReg, forcePrem, cr });
      return { costToOwner: 7, __mins: Math.round((e - s) / 60000) };
    },
    billingForClient: (raw, client, opts) => {
      calls.bill.push({ raw, client, opts });
      return { amountBilled: raw.__mins + (opts.adjust || 0) };
    },
    formatTimelineClock: v => "T:" + v,
    ...over
  };
  return { deps, calls };
}

function runBill(over = {}) {
  const { deps, calls } = billDeps(over);
  const fn = cutFunction(HELPERS, "computeBillAlternatives", {
    pointAt: deps.pointAt,
    toMs: deps.toMs,
    calcSession: deps.calcSession,
    billingForClient: deps.billingForClient,
    formatTimelineClock: deps.formatTimelineClock
  }, "computeBillAlternatives");
  const out = fn({
    kwh: deps.kwh,
    timelineRelevant: deps.timelineRelevant,
    isSelf: deps.isSelf,
    fr: deps.fr,
    customRate: deps.customRate,
    sessionTimeline: deps.sessionTimeline,
    c: deps.c,
    adjVal: deps.adjVal
  });
  return { out, calls };
}

describe("אפיון פיצול השלמת טעינה — חלונות החיוב (computeBillAlternatives)", () => {
  it("ציר זמן מלא: בדיוק 4 חלונות, בסדר הקנוני, עם תוויות ודקות", () => {
    const { out } = runBill();
    assert.equal(out.length, 4);
    assert.deepEqual(out.map(a => `${a.sk}-${a.ek}`), [
      "plugIn-chargeEnd", "plugIn-plugOut", "chargeStart-chargeEnd", "chargeStart-plugOut"
    ]);
    assert.equal(out[0].label, "חיבור כבל ← סיום טעינה");
    assert.equal(out[1].label, "חיבור כבל ← הוצאת כבל");
    assert.equal(out[2].label, "התחלת טעינה ← סיום טעינה");
    assert.equal(out[3].label, "התחלת טעינה ← הוצאת כבל");
    assert.deepEqual(out.map(a => a.mins), [120, 132, 114, 126]);
    assert.deepEqual(out.map(a => a.amount), [120, 132, 114, 126]);
    assert.equal(out[1].range, "T:2026-10-18T10:00 ← T:2026-10-18T12:12");
  });

  it("הגבוה ביותר הוא חיבור־כבל ← הוצאת־כבל (ברירת המחדל של כלל עדן)", () => {
    const { out } = runBill();
    const max = Math.max(...out.map(a => a.amount));
    assert.equal(out.find(a => a.amount === max).sk + "-" + out.find(a => a.amount === max).ek, "plugIn-plugOut");
  });

  it("לא רלוונטי / עצמי / בלי קוט״ש — רשימה ריקה", () => {
    assert.deepEqual(runBill({ timelineRelevant: false }).out, []);
    assert.deepEqual(runBill({ isSelf: true }).out, []);
    assert.deepEqual(runBill({ kwh: "0" }).out, []);
    assert.deepEqual(runBill({ kwh: "" }).out, []);
  });

  it("נקודת הוצאת־כבל חסרה — רק 2 חלונות של סיום־טעינה", () => {
    const tl = { ...TL };
    delete tl.plugOutAt;
    const { out } = runBill({ sessionTimeline: tl });
    assert.deepEqual(out.map(a => `${a.sk}-${a.ek}`), ["plugIn-chargeEnd", "chargeStart-chargeEnd"]);
  });

  it("חלון שסיומו לפני התחלתו מדולג; חיוב null מדלג חלון", () => {
    const tl = { ...TL, plugOutAt: "2026-10-18T10:03" }; // לפני chargeStart, אחרי plugIn
    const { out } = runBill({ sessionTimeline: tl });
    // chargeStart→plugOut מדולג (סיום לפני התחלה); שאר 3 החלונות נשארים
    assert.deepEqual(out.map(a => `${a.sk}-${a.ek}`), ["plugIn-chargeEnd", "plugIn-plugOut", "chargeStart-chargeEnd"]);
    assert.deepEqual(runBill({ billingForClient: () => null }).out, []);
  });

  it("תעריף: regular מכריח forceReg, custom מעביר customRate, והתאמה עוברת לחיוב", () => {
    const reg = runBill({ fr: "regular" });
    assert.ok(reg.calls.calc.every(x => x.forceReg === true && x.forcePrem === false && x.cr === null));
    const cust = runBill({ fr: "custom", customRate: "2.50", adjVal: 5 });
    assert.ok(cust.calls.calc.every(x => x.cr === 2.5));
    assert.ok(cust.calls.bill.every(x => x.opts.adjust === 5 && x.opts.actualCost === 7));
    assert.equal(cust.out[0].amount, 125); // 120 דקות + התאמה 5
  });
});

// ── שורות התצוגה המקדימה ────────────────────────────────────────────────────
const fakeReact = {
  createElement: (type, props, ...children) => ({
    type,
    props: { ...(props || {}), children: children.length <= 1 ? children[0] : children }
  })
};
function FakeIcon() {}
const CStub = { primary: "P", primarySoft: "PS", primaryInk: "PI", warn: "W", ok: "OK", primaryStrong: "PST", meta: "M", okInk: "OKI" };
const SStub = { pill: (a, b) => ({ pillBg: a, pillFg: b }) };

function rowsDeps(over = {}) {
  return {
    React: fakeReact,
    S: SStub,
    C: CStub,
    Icon: FakeIcon,
    ils: v => "₪" + v,
    ilsFull: v => "₪" + v + ".00",
    prev: { kwhRaw: 20, kwhInflated: 21.5, rate: 1.47, rateLabel: "רגיל", amountBilled: 130, costToOwner: 40, profit: 90 },
    adjVal: 0,
    isSelf: false,
    ...over
  };
}

function runRows(over = {}) {
  const deps = rowsDeps(over);
  const fn = cutFunction(HELPERS, "completePreviewRows", {
    React: deps.React,
    S: deps.S,
    C: deps.C,
    Icon: deps.Icon,
    ils: deps.ils,
    ilsFull: deps.ilsFull
  }, "completePreviewRows");
  return fn(deps.prev, deps.adjVal, deps.isSelf);
}

describe("אפיון פיצול השלמת טעינה — שורות תצוגה מקדימה", () => {
  it("לקוח רגיל בלי התאמה: 6 שורות בסדר הקנוני", () => {
    const rows = runRows();
    assert.deepEqual(rows.map(r => r[0]), ["קוט״ש מנופח", "תעריף", "לחיוב (לפני תוספת)", "סה״כ לחיוב", "עלות בפועל 🔒", "רווח"]);
    assert.equal(rows[0][1], "20 → 21.5");
    assert.equal(rows[1][1], "₪1.47.00 | רגיל");
    assert.equal(rows[2][1], "₪130");
    assert.equal(rows[3][1], "₪130");
    assert.equal(rows[3][2], "PST");
    assert.equal(rows[4][1], "₪40.00");
    assert.equal(rows[5][1], "₪90.00");
  });

  it("התאמה חיובית מוסיפה שורת תוספת בצבע אזהרה; שלילית בצבע תקין", () => {
    const pos = runRows({ adjVal: 10 });
    assert.equal(pos.length, 7);
    assert.deepEqual(pos[3], ["תוספת/הנחה", "+₪10.00", "W"]);
    assert.equal(pos[2][1], "₪120"); // לפני תוספת = סה״כ פחות ההתאמה
    const neg = runRows({ adjVal: -5 });
    assert.deepEqual(neg[3], ["תוספת/הנחה", "₪-5.00", "OK"]);
  });

  it("עלות בפועל חסרה — מחרוזת ריקה", () => {
    const rows = runRows({ prev: { kwhRaw: 20, kwhInflated: 21.5, rate: 1.47, rateLabel: "רגיל", amountBilled: 130, costToOwner: null, profit: 90 } });
    assert.equal(rows[4][1], "");
  });

  it("עצמי: 3 שורות בלבד, שורת הסטטוס היא רכיב אשראי", () => {
    const rows = runRows({ isSelf: true });
    assert.deepEqual(rows.map(r => r[0]), ["קוט״ש", "חיוב אשראי (עלות בפועל)", "סטטוס"]);
    assert.equal(rows[0][1], "20");
    assert.equal(rows[1][1], "₪130.00");
    assert.equal(rows[1][2], "P");
    assert.equal(rows[2][1].type, "span");
    assert.equal(rows[2][2], "P");
  });
});

// ── אובייקט השמירה ──────────────────────────────────────────────────────────
function saveDeps(over = {}) {
  return {
    uid: () => "new-id-1",
    openSession: {
      id: "open1",
      clientId: "cl1",
      plugInAt: "2026-10-18T09:58",
      chargeStartedAt: "2026-10-18T10:01",
      chargeEndedAt: "2026-10-18T11:59",
      plugOutAt: "2026-10-18T12:05",
      wevoTxnId: 12345,
      notes: "הערה",
      liveElecCost: 33.5,
      avgRateKW: 11,
      maxRateKW: 22,
      stopReason: "full",
      wevoOrigin: "live",
      didCompleteFull: true,
      wevoFlags: { isBoost: true }
    },
    saveTl: { plugInAt: "2026-10-18T10:00", chargeStartAt: "2026-10-18T10:06", chargeEndAt: "2026-10-18T12:00", plugOutAt: "2026-10-18T12:12" },
    effectiveStart: "2026-10-18T10:00",
    edt: "2026-10-18T12:12",
    billStartKey: "plugIn",
    billEndKey: "plugOut",
    preferMaxBill: true,
    prev: { kwhRaw: 20, kwhInflated: 21.5, amountBilled: 130, costToOwner: 40, profit: 90, durMin: 132, electricityCost: 30 },
    isWevoLinked: true,
    durMins: 0,
    ...over
  };
}

function runSave(deps) {
  const fn = cutFunction(HELPERS, "buildCompletedSessionData", { uid: deps.uid }, "buildCompletedSessionData");
  const { uid, ...arg } = deps;
  return fn(arg);
}

describe("אפיון פיצול השלמת טעינה — אובייקט השמירה", () => {
  it("שדות הליבה: מזהה חדש, לקוח, תאריכים וחותמות ציר־הזמן מה־saveTl", () => {
    const o = runSave(saveDeps());
    assert.equal(o.id, "new-id-1");
    assert.equal(o.clientId, "cl1");
    assert.equal(o.date, "2026-10-18T10:00");
    assert.equal(o.endDate, "2026-10-18T12:12");
    assert.equal(o.plugInAt, "2026-10-18T10:00");
    assert.equal(o.chargeStartedAt, "2026-10-18T10:06");
    assert.equal(o.chargeEndedAt, "2026-10-18T12:00");
    assert.equal(o.plugOutAt, "2026-10-18T12:12");
    assert.equal(o.billStartKey, "plugIn");
    assert.equal(o.billEndKey, "plugOut");
    assert.equal(o.preferMaxBill, true);
    assert.equal(o.kwhRaw, 20);
    assert.equal(o.amountBilled, 130);
    assert.equal(o.source, "wevo-live");
    assert.equal(o.wevoTxnId, "12345");
  });

  it("הערות: txn# מתווסף פעם אחת בלבד; בלי עסקה ההערה נשארת", () => {
    assert.equal(runSave(saveDeps()).notes, "הערה | txn#12345");
    const again = saveDeps();
    again.openSession = { ...again.openSession, notes: "הערה | txn#12345" };
    assert.equal(runSave(again).notes, "הערה | txn#12345");
    const noTxn = saveDeps();
    noTxn.openSession = { ...noTxn.openSession, wevoTxnId: null };
    const o = runSave(noTxn);
    assert.equal(o.notes, "הערה");
    assert.equal(o.wevoTxnId, null);
  });

  it("נפילות־גיבוי: saveTl ריק נופל לשדות הטעינה הפתוחה; durMin ועלות חשמל", () => {
    const o = runSave(saveDeps({ saveTl: {}, durMins: 95 }));
    assert.equal(o.plugInAt, "2026-10-18T09:58");
    assert.equal(o.chargeStartedAt, "2026-10-18T10:01");
    assert.equal(o.plugOutAt, "2026-10-18T12:05");
    assert.equal(o.durMin, 95);
    assert.equal(o.electricityCost, 33.5); // liveElecCost גובר על prev
    const o2 = runSave(saveDeps({ durMins: 0 }));
    assert.equal(o2.durMin, 132); // prev.durMin כשאין משך ידני
    const noLive = saveDeps();
    noLive.openSession = { ...noLive.openSession, liveElecCost: null };
    assert.equal(runSave(noLive).electricityCost, 30);
  });

  it("ידני (לא Wevo): source=manual; שדות Wevo חסרים הופכים ל־null/false", () => {
    const d = saveDeps({ isWevoLinked: false });
    d.openSession = { id: "open2", clientId: "cl1", notes: "" };
    d.saveTl = {};
    const o = runSave(d);
    assert.equal(o.source, "manual");
    assert.equal(o.wevoTxnId, null);
    assert.equal(o.avgRateKW, null);
    assert.equal(o.maxRateKW, null);
    assert.equal(o.stopReason, null);
    assert.equal(o.didCompleteFull, false);
    assert.equal(o.isBoost, false);
    assert.equal(o.notes, "");
    assert.equal(o.endDate, "2026-10-18T12:12");
  });
});
