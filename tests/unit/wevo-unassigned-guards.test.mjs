import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  isSelfClient,
  isUnassignedClient,
  unassignedClientIds,
  clientBalance,
  mergeByIdPreferNewer
} from "../../lib/ev-payments.mjs";
import { UNASSIGNED_CLIENT_ID } from "../../lib/ev-money-core.mjs";
import { monthlyShiftSavings } from "../../lib/ev-pricing.mjs";

// ═══════════════════════════════════════════════════════════════════════════
// טסטי שומרים ללקוח־הדמה "לא משויך" (unassigned-wevo) — דרישות QA ליישום:
// הדמה אינו לקוח אמיתי: בלי חוב פיקטיבי, בלי זיהום סטטיסטיקות עסקיות,
// ועם הקפאת סכומים בעריכה (ענף עלות־בפועל ב־billingForClient).
// דחיית הדמה ב־armAuthIntent/onPickClient היא לוגיקת קומפוננטה (closure של
// הפאנל) — לא ניתנת לחיתוך יחידה; הכיסוי שלה ב־e2e (הדמה לא מופיע בבוחר
// הפאנל + טיהור כוונה שמורה) בקובץ e2e/tests/unassigned.spec.mjs.
// חיתוכי src באותו דפוס כמו wevo-unassigned-mirror.test.mjs.
// ═══════════════════════════════════════════════════════════════════════════

const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");
const readSrc = rel => readFileSync(join(root, rel), "utf8");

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

const billingForClient = cutFunction("src/41-client-domain.js", "function billingForClient", { isSelfClient, isUnassignedClient }, "billingForClient");
const isNeighborSession = cutFunction("src/41-client-domain.js", "function isNeighborSession", { UNASSIGNED_CLIENT_ID }, "isNeighborSession");
const selfClientIds = cutFunction("src/41-client-domain.js", "function selfClientIds", { isSelfClient }, "selfClientIds");
const businessExcludedIds = cutFunction("src/41-client-domain.js", "function businessExcludedIds", { selfClientIds, unassignedClientIds }, "businessExcludedIds");

const EDEN = { id: "eden-self", name: "עדן (עצמי) 🔒", self: true };
const NEIGHBOR = { id: "n1", name: "שכן" };
const DUMMY = { id: "unassigned-wevo", name: "לא משויך", unassigned: true, archived: false };

describe("isUnassignedClient — זיהוי לפי דגל או id קבוע, לעולם לא לפי שם", () => {
  it("דמה מלא, דמה לפי id בלבד, ודמה לפי דגל בלבד — כולם הדמה", () => {
    assert.equal(isUnassignedClient(DUMMY), true);
    assert.equal(isUnassignedClient({ id: "unassigned-wevo", name: "משהו אחר" }), true);
    assert.equal(isUnassignedClient({ id: "x1", name: "אחר", unassigned: true }), true);
  });

  it("לקוח רגיל, עצמי, null ולקוח בשם 'לא משויך' עם id אחר — לא הדמה", () => {
    assert.equal(isUnassignedClient(NEIGHBOR), false);
    assert.equal(isUnassignedClient(EDEN), false);
    assert.equal(isUnassignedClient(null), false);
    assert.equal(isUnassignedClient(undefined), false);
    assert.equal(isUnassignedClient({ id: "x2", name: "לא משויך" }), false);
  });

  it("unassignedClientIds מחזיר רק את מזהי הדמה", () => {
    const ids = unassignedClientIds([EDEN, NEIGHBOR, DUMMY]);
    assert.deepEqual([...ids], ["unassigned-wevo"]);
    assert.deepEqual([...unassignedClientIds([])], []);
    assert.deepEqual([...unassignedClientIds(null)], []);
  });
});

describe("clientBalance — לדמה אין חוב פיקטיבי", () => {
  it("clientBalance(דמה) הוא 0 גם כששורות־המראה שלו נושאות amountBilled", () => {
    const sessions = [
      { id: "m1", clientId: "unassigned-wevo", source: "wevo-sync", amountBilled: 120 },
      { id: "m2", clientId: "unassigned-wevo", source: "wevo-sync", amountBilled: 55.5 }
    ];
    assert.equal(clientBalance(DUMMY, sessions, []), 0);
    assert.equal(clientBalance({ id: "unassigned-wevo", name: "בלי דגל" }, sessions, []), 0);
  });

  it("לקוח רגיל עם אותם סכומים — היתרה היא סכום החיוב (השומר ספציפי לדמה)", () => {
    const sessions = [{ id: "s1", clientId: "n1", amountBilled: 120 }];
    assert.equal(clientBalance(NEIGHBOR, sessions, []), 120);
  });
});

describe("isNeighborSession — שורת־מראה של הדמה אינה טעינת לקוח", () => {
  it("מוחרגת גם כשהקורא מעביר רק את selfIds (בלי הדמה בסט)", () => {
    const selfIds = selfClientIds([EDEN, NEIGHBOR, DUMMY]);
    assert.equal(selfIds.has("unassigned-wevo"), false, "הנחת הטסט: הסט לא כולל את הדמה");
    const mirror = { id: "m1", clientId: "unassigned-wevo", source: "wevo-sync" };
    assert.equal(isNeighborSession(mirror, selfIds), false);
    assert.equal(isNeighborSession(mirror, new Set()), false);
    assert.equal(isNeighborSession(mirror, null), false);
  });

  it("טעינת שכן רגילה עדיין נספרת, וטעינת עצמי/selfPaid עדיין מוחרגות", () => {
    const selfIds = selfClientIds([EDEN, NEIGHBOR, DUMMY]);
    assert.equal(isNeighborSession({ clientId: "n1" }, selfIds), true);
    assert.equal(isNeighborSession({ clientId: "eden-self" }, selfIds), false);
    assert.equal(isNeighborSession({ clientId: "n1", selfPaid: true }, selfIds), false);
  });
});

describe("businessExcludedIds — סט ההחרגה המורחב לאגרגציות", () => {
  it("כולל עצמי + דמה, לא כולל שכן", () => {
    const ids = businessExcludedIds([EDEN, NEIGHBOR, DUMMY]);
    assert.equal(ids.has("eden-self"), true);
    assert.equal(ids.has("unassigned-wevo"), true);
    assert.equal(ids.has("n1"), false);
  });
});

describe("monthlyShiftSavings — סשני דמה לא יוצרים חיסכון־הסטה פיקטיבי", () => {
  const cfg = { ratePremium: 1.6, rateRegular: 1.2 };
  const inMonth = { date: "2026-12-10T18:00", kwhInflated: 100, premiumRatio: 0.5 };

  it("שורת־מראה של הדמה לא נספרת — גם כשה־selfIds שהועברו לא כוללים אותה", () => {
    const sessions = [
      { ...inMonth, id: "m1", clientId: "unassigned-wevo", source: "wevo-sync" },
      { ...inMonth, id: "s1", clientId: "n1", source: "manual" }
    ];
    const out = monthlyShiftSavings(cfg, sessions, new Set(["eden-self"]), 2026, 11);
    assert.equal(out.sessions, 1, "רק טעינת השכן נספרת");
    assert.equal(out.total, 20, "100 × 0.5 × (1.6 − 1.2) = ₪20 — של השכן בלבד");
    assert.deepEqual(out.byClient.map(v => v.clientId), ["n1"]);
  });
});

describe("billingForClient — הקפאת סכומים לדמה בענף עלות־בפועל", () => {
  const calc = {
    kwhRaw: 40,
    kwhInflated: 48,
    premiumRatio: 0.5,
    isMixed: true,
    rate: 1.4,
    amountBilled: 68,
    costToOwner: 31,
    profit: 37,
    rateLabel: "משולב (50% פרימיום)"
  };

  it("דמה: amountBilled נופל לעלות בפועל, רווח 0, בלי selfPaid ובלי תווית אשראי", () => {
    const out = billingForClient(calc, DUMMY, { adjust: 25, actualCost: 29.9 });
    assert.equal(out.costToOwner, 29.9);
    assert.equal(out.amountBilled, 29.9, "התוספת (adjust) לא חלה על הדמה");
    assert.equal(out.profit, 0);
    assert.equal(out.selfPaid, false);
    assert.equal(out.kwhInflated, 40, "בלי ניפוח — כמו עצמי");
    assert.equal(out.premiumRatio, 0);
    assert.equal(out.isMixed, false);
    assert.notEqual(out.rateLabel, "אשראי (עלות בפועל)");
  });

  it("דמה בלי actualCost — העלות מה־calc, והחיוב שווה לה", () => {
    const out = billingForClient(calc, DUMMY, {});
    assert.equal(out.costToOwner, 31);
    assert.equal(out.amountBilled, 31);
    assert.equal(out.profit, 0);
  });

  it("שכן רגיל לא מושפע: תעריף לקוח + תוספת כרגיל", () => {
    const out = billingForClient(calc, NEIGHBOR, { adjust: 25, actualCost: 29.9 });
    assert.equal(out.amountBilled, 93);
    assert.equal(out.costToOwner, 29.9);
    assert.equal(out.profit, 63.1);
  });
});

describe("mergeByIdPreferNewer — שיוך־מחדש לדמה שורד מיזוג מול עותק־עצמי ישן", () => {
  it("עותק עם clientId של הדמה ו־updatedAt חדש מנצח עותק עם clientId של עדן ו־updatedAt ישן", () => {
    const reassigned = {
      id: "s1",
      clientId: "unassigned-wevo",
      date: "2026-12-19T09:00",
      updatedAt: "2026-12-22T10:00:00.000Z",
      amountBilled: 20
    };
    const staleSelfCopy = {
      id: "s1",
      clientId: "eden-self",
      date: "2026-12-19T09:00",
      updatedAt: "2026-12-20T10:00:00.000Z",
      amountBilled: 20
    };
    const out1 = mergeByIdPreferNewer([staleSelfCopy], [reassigned]);
    assert.equal(out1.length, 1);
    assert.equal(out1[0].clientId, "unassigned-wevo");
    const out2 = mergeByIdPreferNewer([reassigned], [staleSelfCopy]);
    assert.equal(out2.length, 1);
    assert.equal(out2[0].clientId, "unassigned-wevo", "גם בסדר ההפוך — הדירוג לפי updatedAt, לא לפי סדר המערכים");
  });
});
