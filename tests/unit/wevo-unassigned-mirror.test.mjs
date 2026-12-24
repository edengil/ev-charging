import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { chargeTxnId, savedSessionMatchesCharge, dropOpensAlreadySaved } from "../../lib/ev-opens.mjs";
import { dedupeSessionsByTxn } from "../../lib/ev-matching.mjs";
import { resolveChargeTimeline } from "../../lib/ev-timeline.mjs";
import { isSelfClient, isUnassignedClient, hasDebt } from "../../lib/ev-payments.mjs";
import { SAME_CHARGE_WINDOW_MS } from "../../lib/ev-money-core.mjs";
import { calcSessionWithConfig, pickMaxBillWindowWithConfig } from "../../lib/ev-pricing.mjs";

// ═══════════════════════════════════════════════════════════════════════════
// טסטי אפיון + יעד — שיוך שורות־מראה Wevo ללקוח־דמה "לא משויך"
// (הכנה לתיקון מתוכנן ב־src/40-wevo-sync.js, mergeWevoTransactions)
//
// ── המצב שלפני התיקון (אומת מול הקוד) ──
// ‏addWevoRow בנה שורות־מראה (source "wevo-sync") לעסקאות Wevo לא־מזוהות
// עם clientId של לקוח "עדן (עצמי)" (findEdenClient). כלומר טעינה של אדם
// לא־מזוהה נספרה כטעינה עצמית של עדן: נכנסה לסיכומי העצמי, ועלותה נרשמה
// כעלות של עדן.
//
// ── התיקון (נחת) ──
// שורות־המראה מקבלות לקוח־דמה ייעודי "לא משויך", ב־find-or-create לפי
// ה־id הקבוע בלבד, באותה תבנית כמו יצירת עדן:
//   { id: "unassigned-wevo", name: "לא משויך", unassigned: true, archived: false }
//
// ── מבנה הקובץ ──
// • describe ראשון: אפיון — תיעד את המצב הישן והתהפך עם התיקון.
// • שאר ה־describe: התנהגות היעד — כולם ירוקים אחרי התיקון. שני
//   טסטי־שמירה (סיכומי עצמי, נראות עם archived:false) היו ירוקים גם
//   לפניו ומסומנים ככאלה — אסור שיתהפכו.
//
// הרצה בדפוס wevo-merge-characterization: פונקציות הבאנדל נחתכות מילה־
// במילה מהמקור עם התלויות האמיתיות; uid מוחלף במונה דטרמיניסטי.
// ═══════════════════════════════════════════════════════════════════════════

const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");
const readSrc = rel => readFileSync(join(root, rel), "utf8");

// חיתוך פונקציה מקובץ src: מדלג על רשימת הפרמטרים וסופר סוגריים מהגוף.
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

function cutConstNumber(file, marker) {
  const src = readSrc(file);
  const start = src.indexOf(marker);
  assert.notEqual(start, -1, `${marker} לא נמצאה ב־${file}`);
  const eq = src.indexOf("=", start);
  const semi = src.indexOf(";", eq);
  assert.notEqual(semi, -1, `לא נמצא סוף הקבוע ${marker}`);
  return new Function(`return (${src.slice(eq + 1, semi)});`)();
}

// ── הרכבת תלויות לפונקציות הבאנדל ─────────────────────────────────────────
const DEFAULT_CONFIG = cutConstObject("src/10-pricing.js", "const DEFAULT_CONFIG");
const getConfig = () => DEFAULT_CONFIG;
let uidCounter = 0;
const uid = () => `test-uid-${++uidCounter}`;

const calcSession = cutFunction("src/10-pricing.js", "function calcSession(", { getConfig, calcSessionWithConfig }, "calcSession");
const pickMaxBillWindow = cutFunction("src/30-utils.js", "function pickMaxBillWindow", { getConfig, pickMaxBillWindowWithConfig }, "pickMaxBillWindow");
const toLocalDT = cutFunction("src/30-utils.js", "function toLocalDT", {}, "toLocalDT");
const findEdenClient = cutFunction("src/41-client-domain.js", "function findEdenClient", { isSelfClient }, "findEdenClient");
const billingForClient = cutFunction("src/41-client-domain.js", "function billingForClient", { isSelfClient, isUnassignedClient }, "billingForClient");
const txnIdFromNotes = cutFunction("src/40-wevo-sync.js", "function txnIdFromNotes", {}, "txnIdFromNotes");
const selfClientIds = cutFunction("src/41-client-domain.js", "function selfClientIds", { isSelfClient }, "selfClientIds");
const ARCHIVE_INACTIVE_MS = cutConstNumber("src/41-client-domain.js", "const ARCHIVE_INACTIVE_MS");
const isClientInactive = cutFunction("src/41-client-domain.js", "function isClientInactive", { isSelfClient, ARCHIVE_INACTIVE_MS }, "isClientInactive");
const hideClientFromDashboard = cutFunction("src/41-client-domain.js", "function hideClientFromDashboard", { isSelfClient, isUnassignedClient, hasDebt, isClientInactive }, "hideClientFromDashboard");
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
// לקוח־הדמה בדיוק בצורת התיקון המתוכנן:
const DUMMY = { id: "unassigned-wevo", name: "לא משויך", unassigned: true, archived: false };

// עסקת Wevo לא־מזוהה: אין לה רשומת חיוב, אין טעינה פתוחה — נבנית שורת מראה.
const makeTx = (transactionId, over = {}) => ({
  transactionId,
  isOngoing: false,
  plugInTime: ms("2026-12-19T09:00:00"),
  plugOutTime: ms("2026-12-19T11:00:00"),
  netDuration: 2 * 3600,
  totalEnergyKwh: 10,
  totalCost: 20,
  electricityCost: 9,
  avgRateKW: 7.2,
  maxRateKW: 7.4,
  stopReason: null,
  originStr: null,
  didCompleteFull: true,
  isBoost: false,
  ...over
});

const mirrorRowOf = (out, tid) => out.sessions.find(s => s.source === "wevo-sync" && s.notes === `txn#${tid}`);
const dummiesOf = clients => (clients || []).filter(c => c.id === "unassigned-wevo");

// ═══════════════════════════════════════════════════════════════════════════
// אפיון — הטסט הזה תיעד את המצב שלפני התיקון (שיוך לעדן) והתהפך כשהתיקון
// נחת: כעת הוא נועל את ההתנהגות החדשה, והכיסוי המלא בטסטי היעד למטה.
// ═══════════════════════════════════════════════════════════════════════════
describe("אפיון מעודכן — שורת־מראה משויכת ללקוח־הדמה (התהפך בתיקון)", () => {
  it("שורת־מראה חדשה מקבלת את clientId של הדמה, ולקוח־הדמה נוצר בסנכרון", () => {
    const out = mergeWevoTransactions([EDEN, NEIGHBOR], [], [makeTx(777)], []);
    assert.equal(out.added, 1);
    const row = mirrorRowOf(out, 777);
    assert.ok(row, "נוצרה שורת מראה");
    assert.equal(row.clientId, "unassigned-wevo");
    assert.equal(dummiesOf(out.clients).length, 1, "נוצר לקוח 'לא משויך'");
    assert.equal(out.clients.length, 3, "נוסף רק לקוח־הדמה");
    assert.equal(out.unassignedCreated, true);
  });

  it("סנכרון בלי שורות־מראה לא יוצר את הדמה (find-or-create בעצלות)", () => {
    const out = mergeWevoTransactions([EDEN, NEIGHBOR], [], [], []);
    assert.equal(out.added, 0);
    assert.equal(dummiesOf(out.clients).length, 0, "בלי מראה — בלי דמה");
    assert.equal(out.clients.length, 2, "רשימת הלקוחות לא השתנתה");
    assert.equal(out.unassignedCreated, false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// יעד — שיוך שורות־המראה ללקוח־הדמה (ירוק אחרי התיקון)
// ═══════════════════════════════════════════════════════════════════════════
describe("יעד — שורת־מראה מקבלת את לקוח־הדמה 'לא משויך'", () => {
  it("(א) שורת־מראה חדשה מקבלת clientId ‏'unassigned-wevo' — לא את עדן", () => {
    const out = mergeWevoTransactions([EDEN, NEIGHBOR], [], [makeTx(777)], []);
    assert.equal(out.added, 1);
    const row = mirrorRowOf(out, 777);
    assert.ok(row, "נוצרה שורת מראה");
    assert.equal(row.clientId, "unassigned-wevo");
    assert.notEqual(row.clientId, EDEN.id);
  });

  it("(א2) לקוח־הדמה שנוצר בסנכרון נושא את צורת התיקון: שם 'לא משויך', unassigned:true, archived:false", () => {
    const out = mergeWevoTransactions([EDEN, NEIGHBOR], [], [makeTx(777)], []);
    const dummies = dummiesOf(out.clients);
    assert.equal(dummies.length, 1, "נוצר לקוח־דמה אחד");
    assert.equal(dummies[0].name, "לא משויך");
    assert.equal(dummies[0].unassigned, true);
    assert.equal(dummies[0].archived, false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// יעד — find-or-create: הדמה נוצר פעם אחת בלבד (ירוק אחרי התיקון)
// ═══════════════════════════════════════════════════════════════════════════
describe("יעד — לקוח־הדמה נוצר פעם אחת בלבד", () => {
  it("(ב) שני סנכרונים רצופים: הדמה נוצר בסנכרון הראשון בלבד, לא נכפל, ושתי המראות משויכות אליו", () => {
    const first = mergeWevoTransactions([EDEN, NEIGHBOR], [], [makeTx(777)], []);
    assert.equal(dummiesOf(first.clients).length, 1, "אחרי סנכרון ראשון — דמה אחד");
    const clientsAfterFirst = first.clients.length;

    const second = mergeWevoTransactions(first.clients, first.sessions, [makeTx(778)], []);
    assert.equal(second.added, 1, "העסקה השנייה יצרה מראה משלה");
    assert.equal(dummiesOf(second.clients).length, 1, "אחרי סנכרון שני — עדיין דמה אחד בלבד");
    assert.equal(second.clients.length, clientsAfterFirst, "רשימת הלקוחות לא גדלה בסנכרון השני");
    assert.equal(mirrorRowOf(second, 777).clientId, "unassigned-wevo");
    assert.equal(mirrorRowOf(second, 778).clientId, "unassigned-wevo");
  });

  it("(ג) הדמה כבר קיים ברשימת הלקוחות — לא נוצר חדש, והמראה משויכת לקיים", () => {
    const clients = [EDEN, NEIGHBOR, { ...DUMMY }];
    const out = mergeWevoTransactions(clients, [], [makeTx(777)], []);
    assert.equal(out.clients.length, 3, "לא נוסף שום לקוח");
    assert.equal(dummiesOf(out.clients).length, 1);
    assert.equal(mirrorRowOf(out, 777).clientId, "unassigned-wevo");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// יעד/שמירה — סשנים של "לא משויך" אינם סשנים של הלקוח העצמי.
// ירוק כבר היום (הדמה אינו self לפי isSelfClient) — אסור שיתהפך בתיקון:
// התיקון לא מסמן את הדמה כ־self בשום צורה.
// ═══════════════════════════════════════════════════════════════════════════
describe("יעד — 'לא משויך' לא נספר בסיכומי הלקוח העצמי", () => {
  it("(ד) isSelfClient(דמה) הוא false, ו־selfClientIds לא כולל את 'unassigned-wevo'", () => {
    assert.equal(isSelfClient(DUMMY), false);
    const ids = selfClientIds([EDEN, NEIGHBOR, DUMMY]);
    assert.ok(ids.has(EDEN.id), "עדן בפנים");
    assert.equal(ids.has("unassigned-wevo"), false, "הדמה בחוץ");
    assert.equal(ids.has(NEIGHBOR.id), false);
  });

  it("(ד2) סינון סשנים של העצמי (לפי selfClientIds) לא תופס שורת־מראה של הדמה", () => {
    const ids = selfClientIds([EDEN, NEIGHBOR, DUMMY]);
    const sessions = [
      { id: "s-self", clientId: EDEN.id, source: "wevo-live" },
      { id: "s-mirror", clientId: "unassigned-wevo", source: "wevo-sync" },
      { id: "s-neighbor", clientId: NEIGHBOR.id, source: "manual" }
    ];
    const selfSessions = sessions.filter(s => ids.has(s.clientId));
    assert.deepEqual(selfSessions.map(s => s.id), ["s-self"]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// יעד — נראות בדשבורד: לקוח־הדמה לעולם לא מוסתר אוטומטית, גם כשהפעילות
// האחרונה שלו ישנה (שורות־מראה ישנות הן בדיוק המקרה השכיח).
// (ה1) בצורת התיקון (archived:false) — השדה מקצר להצגה.
// (ה2) גם בלי שדה archived בכלל — בזכות השומר המפורש ל־unassigned
// ב־hideClientFromDashboard, לא רק archived:false ביצירה (עותק לקוח
// שיגיע ממיזוג/שחזור בלי השדה לא מסתיר את הדמה).
// ═══════════════════════════════════════════════════════════════════════════
describe("יעד — hideClientFromDashboard לא מסתיר את לקוח־הדמה", () => {
  const longAgo = Date.now() - 90 * 24 * 60 * 60 * 1000; // הרבה מעבר לחלון 30 הימים

  it("(ה1) דמה בצורת התיקון (archived:false) עם פעילות ישנה — לא מוסתר", () => {
    assert.equal(hideClientFromDashboard({ ...DUMMY }, longAgo, 0), false);
  });

  it("(ה2) דמה בלי שדה archived, עם פעילות ישנה — לא מוסתר (דורש שומר unassigned מפורש)", () => {
    const noArchivedField = { id: "unassigned-wevo", name: "לא משויך", unassigned: true };
    assert.equal(hideClientFromDashboard(noArchivedField, longAgo, 0), false);
  });
});
