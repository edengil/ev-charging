import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { isSelfClient } from "../../lib/ev-payments.mjs";
import { isWevoAuthIntentMode, isScheduleBlocked as isScheduleBlockedLib, isChargeTimelineRelevant } from "../../lib/ev-policy.mjs";
import {
  stationStillCharging,
  savedSessionMatchesCharge,
  findChargeStillOnStation,
  findMatchingWevoOpen,
  isActiveWevoOpen
} from "../../lib/ev-opens.mjs";
import { chargerReportsVehicle, isWaitingForAuthorize as isWaitingForAuthorizeLib } from "../../lib/ev-misc.mjs";
import { idleEndMs, idleOpenMatchesStation } from "../../lib/ev-idle.mjs";
import { resolveChargeTimeline } from "../../lib/ev-timeline.mjs";
import { ownerPeakWindowFor } from "../../lib/ev-pricing.mjs";

// ═══════════════════════════════════════════════════════════════════════════
// גל 7 יחידה 7 (פיצול הפאנל החי, יחידה אחרונה) — טסטי אפיון לשורת הפעולות
// התחתונה של WevoLivePanel, לפני החילוץ לרכיב נפרד. השורה מכילה שלושה
// שקעים: (א) שקע הסטטוס/אישור — אחד מארבעה: "✓ בטעינה — מאושר" / סטטוס
// אוטומטי (wevo-auto-auth-status) / כפתור אישור ידני (wevo-authorize-manual)
// / הודעת המתנה (wevo-auth-awaiting-click); (ב) כפתור השיוך (בלי testid —
// מזוהה לפי רקע #f59e0b); (ג) שורת "עודכן" (lastAt).
//
// מנגנון: זהה לקובץ יחידה 6 (wevo-panel-render-block.test.mjs) — קטע
// הרינדור של הפאנל נחתך מילה־במילה ומורץ ב־new Function עם React מדומה;
// ה־panelView מהמימוש האמיתי של deriveWevoPanelView; רכיב יחידה 6
// (WevoStatusSection) נטען אמיתי ומורחב שקוף לתוך השורש. כאן נוספו:
// authAttemptsUi כפרמטר תרחיש, ו־spies על requestAuthorize/assignOpen.
//
// הוראת הפניה אחרי חילוץ יחידה 7: כשהשורה תעבור לרכיב נפרד
// (src/views/wevo-panel-actions.js או שם דומה), קטע הפאנל יכיל רק קריאה
// לרכיב. אז: (1) טענו את הרכיב האמיתי מהקובץ החדש באותו דפוס של
// statusSectionReal; (2) הוסיפו אותו ל־ReactPanelStub כך שהאלמנט שהוא
// מחזיר (דיב ה־flex של השורה) יוחלף/יורחב בעץ באותו מקום; (3) העבירו את
// זהות הרכיב האמיתי ב־values תחת השם שהפאנל משתמש בו. גוף התרחישים
// והאסרשנים לא אמור להשתנות.
// ✅ בוצע (20.12.2026): WevoActionRow נטען אמיתי (actionRowReal) ומורחב
// ב־ReactPanelStub; הנרמול המאושר של תנאי השיוך (assignReady) הופעל —
// מקרי ה"נרמול־רגיש" עוברים כי מונח ה־transactionId נשמר ברכיב. אם החילוץ מנרמל את תנאי כפתור השיוך
// מהחישוב האינליין (chargerReportsVehicle || isActuallyCharging ||
// transactionId) לגזירות vehicleNow/chargingNow — שימו לב: מקרי המטריצה
// המסומנים "נרמול־רגיש" (הדחקת רכב ע״י טעינה־שמורה־תואמת) הם בדיוק
// המקרים שבהם הנרמול ישנה התנהגות, כי vehicleNow של יחידה 5 כבר היום
// שווה ל־chargerReportsVehicle — ההבדל הוא רק מול sessions משתנים בין
// שתי הקריאות, ומול operand ה־transactionId שאין לו מקבילה בגזירות.
//
// מפת כיסוי קיים לשורת הפעולות (אומת 20.12.2026 מול tests/unit + e2e):
//   • יחידה 5 (wevo-panel-derivations): ערכי authBtnKind {busy, premium}
//     ודגלי הכוונה כגזירות — לא הרינדור עצמו.
//   • יחידה 6 (wevo-panel-render-block): שלד השורש (שורת הפעולות היא הילד
//     האחרון, בכל המצבים); שורת "עודכן" בשני מקרים בלבד (סיומת טעינה
//     פעילה; היעדר בלי lastAt); כפתור wevo-force-connect (בלוק הסטטוס,
//     לא שורת הפעולות).
//   • e2e: אפס אזכורים ל־wevo-auto-auth-status / wevo-authorize-manual /
//     wevo-auth-awaiting-click / כפתור השיוך.
//   • הקובץ הזה סוגר: כל נוסחי הסטטוס האוטומטי בכל מצבי הכוונה, מצבי
//     כפתור האישור הידני ברמת הרינדור, תנאי כפתור השיוך על מטריצת
//     state/sessions (כולל החישוב האינליין כמות שהוא), ושאר סיומות
//     שורת "עודכן".
//
// החרגות (כמו יחידה 6): liveChargeEstimate הוא stub דטרמיניסטי; רכיבי־משנה
// שחולצו כבר מוזרקים כ־stubs מזוהים־בשם (מאופיינים ה־props/נוכחות, לא
// הרינדור הפנימי). הטסטים מניחים TZ=Asia/Jerusalem כמו test:unit.
// ═══════════════════════════════════════════════════════════════════════════

const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");

// חיתוך גוף פונקציה מקובץ src בהתאמת סוגריים — אותו דפוס כמו יחידות 5–6.
function cutFunction(file, marker, deps, returnName) {
  const src = readFileSync(join(root, file), "utf8");
  const start = src.indexOf(marker);
  assert.notEqual(start, -1, `${marker} לא נמצאה ב־${file}`);
  let depth = 0;
  let end = -1;
  for (let i = src.indexOf("{", start); i < src.length; i++) {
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

// חיתוך ליטרל אובייקט (const X = { ... }) בהתאמת סוגריים.
function cutLiteral(file, marker) {
  const src = readFileSync(join(root, file), "utf8");
  const start = src.indexOf(marker);
  assert.notEqual(start, -1, `${marker} לא נמצא ב־${file}`);
  let depth = 0;
  let end = -1;
  for (let i = src.indexOf("{", start); i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  assert.notEqual(end, -1, `לא נמצא סוף הליטרל ${marker}`);
  return src.slice(src.indexOf("{", start), end);
}

// ── עזרים אמיתיים מה־src (אותו דפוס כמו יחידה 6) ──────────────────────────
const findActiveWevoOpenReal = cutFunction(
  "src/40-wevo-sync.js", "function findActiveWevoOpen",
  { findMatchingWevoOpen }, "findActiveWevoOpen"
);
const openForLiveStationReal = cutFunction(
  "src/40-wevo-sync.js", "function openForLiveStation",
  { stationStillCharging, findChargeStillOnStation, findActiveWevoOpen: findActiveWevoOpenReal, isActiveWevoOpen },
  "openForLiveStation"
);
const wevoStateHintReal = cutFunction("src/40-wevo-sync.js", "function wevoStateHint", {}, "wevoStateHint");
const wevoStateLabelReal = cutFunction("src/40-wevo-sync.js", "function wevoStateLabel", {}, "wevoStateLabel");
const jerusalemPartsReal = cutFunction("src/10-pricing.js", "function jerusalemParts", {}, "jerusalemParts");
const isOwnerPeakAtReal = cutFunction(
  "src/10-pricing.js", "function isOwnerPeakNow",
  { jerusalemParts: jerusalemPartsReal, ownerPeakWindow: () => ownerPeakWindowFor(null) },
  "isOwnerPeakNow"
);
const secsToHmReal = cutFunction("src/20-storage.js", "function secsToHm", {}, "secsToHm");
const wevoSolarHeReal = cutFunction("src/20-storage.js", "function wevoSolarHe", {}, "wevoSolarHe");
const ftimeReal = (() => {
  const src = readFileSync(join(root, "src/30-utils.js"), "utf8");
  const start = src.indexOf("const ftime = ");
  assert.notEqual(start, -1, "ftime לא נמצא");
  const stmt = src.slice(start, src.indexOf(";", start) + 1);
  const expr = stmt.slice("const ftime = ".length).replace(/;$/, "");
  return new Function(`return (${expr});`)();
})();
const Creal = new Function(`return (${cutLiteral("src/60-styles.js", "const C =")});`)();
const Sreal = new Function("C", `return (${cutLiteral("src/60-styles.js", "const S_FACTORY =")});`)(Creal);

// ── React מדומה + רכיבי־משנה מזוהים־בשם ────────────────────────────────────
const ReactStub = {
  Fragment: "React.Fragment",
  createElement: (type, props, ...children) => ({ type, props: props || {}, children })
};
function Icon() {}
function Spinner() {}
function WevoDiagnosticsButtons() {}
function WevoDiagnosticsResults() {}
function IdleBanner() {}
function ClientPicker() {}
function ScheduleBlockedBanner() {}
function WatchBanner() {}
function PreauthControls() {}
function LiveMoneyBox() {}
function ChargeTimelineBox() {}

const liveChargeEstimateStub = st => ({
  kwh: st && st.totalEnergyKwh != null ? Number(st.totalEnergyKwh) : 0,
  calc: null, wevoCost: 0, elec: null, isSelf: false, start: null, end: null
});

// ── חישוב ה־panelView מהמימוש האמיתי (אותו מתאם כמו יחידות 5–6) ────────────
function loadDerivePanelView() {
  const fileSrc = readFileSync(join(root, "src/views/wevo-panel-derivations.js"), "utf8");
  return function derivePanelViewAdapter(
    openSess, state, sessions, clients, cid, authIntent, authBusy, nowMs
  ) {
    const deriveWevoPanelView = new Function(
      "openForLiveStation", "isSelfClient", "isWevoAuthIntentMode",
      "stationStillCharging", "isWaitingForAuthorize", "chargerReportsVehicle",
      "isScheduleBlocked", "idleEndMs", "idleOpenMatchesStation", "savedSessionMatchesCharge",
      "isOwnerPeakNow", "wevoStateHint", "C",
      `${fileSrc}\nreturn deriveWevoPanelView;`
    )(
      openForLiveStationReal, isSelfClient, isWevoAuthIntentMode,
      stationStillCharging,
      st => isWaitingForAuthorizeLib(st, sessions),
      chargerReportsVehicle,
      st => isScheduleBlockedLib(st, nowMs),
      idleEndMs, idleOpenMatchesStation, savedSessionMatchesCharge,
      () => isOwnerPeakAtReal(new Date(nowMs)),
      wevoStateHintReal, Creal
    );
    return deriveWevoPanelView({ state, sessions, openSess, clients, cid, authIntent, authBusy, nowMs: undefined });
  };
}
const deriveView = loadDerivePanelView();

// ── WevoStatusSection האמיתי (יחידה 6) — מורחב שקוף, כמו בקובץ יחידה 6 ──────
const statusSectionReal = (() => {
  const fileSrc = readFileSync(join(root, "src/views/wevo-panel-status.js"), "utf8");
  return new Function(
    "React", "Icon", "Spinner", "C", "S",
    "wevoStateLabel", "secsToHm", "wevoSolarHe",
    "isChargeTimelineRelevant", "resolveChargeTimeline", "ChargeTimelineBox", "isSelfClient",
    "IdleBanner", "WevoDiagnosticsButtons", "WevoDiagnosticsResults",
    `${fileSrc}\nreturn WevoStatusSection;`
  )(
    ReactStub, Icon, Spinner, Creal, Sreal,
    wevoStateLabelReal, secsToHmReal, wevoSolarHeReal,
    isChargeTimelineRelevant, resolveChargeTimeline, ChargeTimelineBox, isSelfClient,
    IdleBanner, WevoDiagnosticsButtons, WevoDiagnosticsResults
  );
})();
// ── WevoActionRow האמיתי (יחידה 7) — מחזיר את דיב ה־flex עצמו ────────────
const actionRowReal = (() => {
  const fileSrc = readFileSync(join(root, "src/views/wevo-panel-actions.js"), "utf8");
  return new Function(
    "React", "S", "C", "ftime",
    `${fileSrc}\nreturn WevoActionRow;`
  )(ReactStub, Sreal, Creal, ftimeReal);
})();
const ReactPanelStub = {
  Fragment: ReactStub.Fragment,
  createElement: (type, props, ...children) => {
    if (type === statusSectionReal) {
      const out = statusSectionReal(props || {});
      return out && out.type === ReactStub.Fragment ? out.children : out;
    }
    if (type === actionRowReal) {
      return actionRowReal(props || {});
    }
    const flat = [];
    for (const ch of children) {
      if (Array.isArray(ch)) flat.push(...ch);
      else flat.push(ch);
    }
    return { type, props: props || {}, children: flat };
  }
};

// ── חיתוך קטע הרינדור מהפאנל (אותו קטע כמו יחידה 6) ────────────────────────
const RENDER_FILE = "src/views/wevo-live-panel.js";
const RENDER_START_MARKER = "// שאר גזירות הרינדור";
function loadRenderSegment() {
  const src = readFileSync(join(root, RENDER_FILE), "utf8");
  const start = src.indexOf(RENDER_START_MARKER);
  assert.notEqual(start, -1, "מרקר תחילת קטע הרינדור לא נמצא");
  const seg = src.slice(start, src.lastIndexOf("\n}"));
  const names = [
    "panelView", "WevoStatusSection", "WevoActionRow", "liveChargeEstimate", "selectedClient", "linkedOpen", "isSelfSelected",
    "intentActive", "isOffPeakIntent", "isFullIntent", "isFirstAuthIntent", "noPremiumIntent",
    "React", "Spinner", "Icon", "C", "S",
    "refresh", "busy", "probeBusy", "tariffProbeBusy", "runProbe", "runTariffProbe",
    "WevoDiagnosticsButtons", "WevoDiagnosticsResults", "probeResults", "tariffProbeResults",
    "err", "IdleBanner", "clients", "wevoStateLabel", "secsToHm", "wevoSolarHe", "ftime",
    "isChargeTimelineRelevant", "resolveChargeTimeline", "ChargeTimelineBox", "isSelfClient",
    "authBusy", "doAuthorize", "ClientPicker", "cid", "sortedClients", "onPickClient",
    "ScheduleBlockedBanner", "WatchBanner", "watchInfo", "hasCreds", "turnOffServerWatch",
    "sendTestPush", "armGuard", "armNotifyWatch",
    "PreauthControls", "authAttemptsUi", "authIntent", "preAuthPremium", "premiumContinue",
    "tryAuthKickRef", "clearAuthIntent", "armAuthIntent", "setPreAuthPremium", "setPremiumContinue",
    "LiveMoneyBox", "requestAuthorize", "chargerReportsVehicle", "sessions", "isActuallyCharging",
    "assignOpen", "lastAt"
  ];
  return { fn: new Function(...names, seg), names };
}
const renderSeg = loadRenderSegment();

const noop = () => {};
// spies של התרחיש האחרון — מתאפסים בכל renderPanel.
const spies = { requestAuthorize: 0, assignOpen: 0 };
function renderPanel(input = {}, opts = {}) {
  const {
    openSess = [], state = null, sessions = [], clients = [],
    cid = "", authIntent = null, authBusy = false
  } = input;
  const nowMs = opts.nowMs ?? new Date(2026, 11, 20, 12, 0).getTime(); // ראשון 12:00, לא שיא
  const view = deriveView(openSess, state, sessions, clients, cid, authIntent, authBusy, nowMs);
  spies.requestAuthorize = 0;
  spies.assignOpen = 0;
  const values = {
    panelView: view,
    WevoStatusSection: statusSectionReal,
    WevoActionRow: actionRowReal,
    liveChargeEstimate: liveChargeEstimateStub,
    selectedClient: view.selectedClient,
    linkedOpen: view.linkedOpen,
    isSelfSelected: view.isSelfSelected,
    intentActive: view.intentActive,
    isOffPeakIntent: view.isOffPeakIntent,
    isFullIntent: view.isFullIntent,
    isFirstAuthIntent: view.isFirstAuthIntent,
    noPremiumIntent: view.noPremiumIntent,
    React: ReactPanelStub, Spinner, Icon, C: Creal, S: Sreal,
    refresh: noop, busy: !!opts.busy,
    probeBusy: false, tariffProbeBusy: false, runProbe: noop, runTariffProbe: noop,
    WevoDiagnosticsButtons, WevoDiagnosticsResults,
    probeResults: null, tariffProbeResults: null,
    err: opts.err ?? null,
    IdleBanner, clients,
    wevoStateLabel: wevoStateLabelReal, secsToHm: secsToHmReal, wevoSolarHe: wevoSolarHeReal, ftime: ftimeReal,
    isChargeTimelineRelevant, resolveChargeTimeline, ChargeTimelineBox, isSelfClient,
    authBusy, doAuthorize: noop, ClientPicker, cid, sortedClients: clients, onPickClient: noop,
    ScheduleBlockedBanner, WatchBanner, watchInfo: null, hasCreds: true,
    turnOffServerWatch: noop, sendTestPush: noop, armGuard: noop, armNotifyWatch: noop,
    PreauthControls, authAttemptsUi: opts.authAttemptsUi ?? null, authIntent,
    preAuthPremium: false, premiumContinue: false,
    tryAuthKickRef: { current: null }, clearAuthIntent: noop, armAuthIntent: noop,
    setPreAuthPremium: noop, setPremiumContinue: noop,
    LiveMoneyBox,
    requestAuthorize: () => { spies.requestAuthorize++; },
    chargerReportsVehicle, sessions,
    isActuallyCharging: st => stationStillCharging(st),
    assignOpen: () => { spies.assignOpen++; },
    lastAt: opts.lastAt ?? null
  };
  return renderSeg.fn(...renderSeg.names.map(n => values[n]));
}

// ── עזרי עץ ────────────────────────────────────────────────────────────────
const isEl = n => !!n && typeof n === "object" && "type" in n && "children" in n;
const typeName = t => (typeof t === "function" ? t.name : t);
function textOf(n) {
  if (n == null || n === false || n === true) return "";
  if (typeof n === "string") return n;
  if (typeof n === "number") return String(n);
  if (Array.isArray(n)) return n.map(textOf).join("");
  if (isEl(n)) return textOf(n.children);
  return "";
}
function findAll(n, pred, out = []) {
  if (Array.isArray(n)) { n.forEach(c => findAll(c, pred, out)); return out; }
  if (!isEl(n)) return out;
  if (pred(n)) out.push(n);
  findAll(n.children, pred, out);
  return out;
}
const byTestId = (tree, id) => findAll(tree, el => el.props["data-testid"] === id)[0] || null;
// שורת הפעולות: הילד האחרון של שורש הפאנל (דיב flex).
function actionRow(tree) {
  const row = tree.children[tree.children.length - 1];
  assert.ok(isEl(row) && row.type === "div" && row.props.style && row.props.style.display === "flex",
    "הילד האחרון של השורש הוא שורת הפעולות");
  return row;
}
// שקע א׳: הילד האלמנטי הראשון של השורה.
const slotA = tree => actionRow(tree).children.find(isEl);
// כפתור השיוך: הכפתור עם רקע #f59e0b (אין לו testid).
const assignBtn = tree => findAll(actionRow(tree),
  el => el.type === "button" && el.props.style && el.props.style.background === "#f59e0b")[0] || null;
// שורת "עודכן": דיב רוחב־מלא בתוך שורת הפעולות.
const lastAtDiv = tree => actionRow(tree).children.find(ch =>
  isEl(ch) && ch.type === "div" && ch.props.style && ch.props.style.width === "100%") || null;

// ── פיקסצ׳רים ───────────────────────────────────────────────────────────────
const SELF = { id: "c-self", name: "עדן עצמי 🔒", self: true };
const AVI = { id: "c-avi", name: "אבי" };
const CLIENTS = [SELF, AVI];
const SUN_NOON = new Date(2026, 11, 20, 12, 0).getTime();   // ראשון 12:00 — לא שיא
const SUN_PEAK = new Date(2026, 11, 20, 18, 0).getTime();   // ראשון 18:00 — שיא בעלים

const CHARGING = {
  state: "Charging", charging: true, waitingAuthorize: false,
  rateKw: 7.2, totalEnergyKwh: 12.5, avgRateKW: 6.8, maxRateKW: 7.4,
  plugInTime: "2026-12-20T11:00", transactionId: 999001,
  delayCharge: true, manageCharge: false, isWaitingAllocation: false, isBoost: false,
  inWindow: true, offPeakStartTime: 82800, offPeakEndTime: 21600,
  didCompleteFull: false, solarChargingType: null, netDuration: 3600
};
const CHARGING_OPEN = {
  id: "o1", clientId: "c-avi", source: "wevo-live", wevoTxnId: "999001",
  plugInAt: "2026-12-20T11:00", chargeStartedAt: "2026-12-20T11:01"
};
const WAIT_AUTH = {
  state: "Preparing", charging: false, waitingAuthorize: true,
  rateKw: 0, totalEnergyKwh: 0, avgRateKW: null, maxRateKW: null,
  plugInTime: "2026-12-20T11:55", transactionId: 999001,
  delayCharge: false, manageCharge: false, isWaitingAllocation: false, isBoost: false,
  inWindow: true, offPeakStartTime: null, offPeakEndTime: null,
  didCompleteFull: false, solarChargingType: null, netDuration: 0
};
// מתוזמן מחוץ לחלון (לבאנר חסימת־התזמון עם כוונת full).
const SCHEDULED = {
  ...WAIT_AUTH, delayCharge: true, inWindow: false, offPeakStartTime: 79200, offPeakEndTime: 0
};
// רכב "כבר נשמר": Preparing בלי txn, עם טעינה שמורה תואמת קוט״ש+סכום+זמן —
// chargerReportsVehicle מחזיר false (הטעינה מודחקת ככבר־מטופלת).
const SAVED_PREP = {
  state: "Preparing", charging: false, waitingAuthorize: true,
  rateKw: 0, totalEnergyKwh: 12, totalCost: 8, avgRateKW: null, maxRateKW: null,
  plugInTime: "2026-12-20T10:00", transactionId: null,
  delayCharge: false, manageCharge: false, isWaitingAllocation: false, isBoost: false,
  inWindow: true, offPeakStartTime: null, offPeakEndTime: null,
  didCompleteFull: false, solarChargingType: null, netDuration: 0
};
const SAVED_SESSION = { id: "sv1", totalEnergyKwh: 12, totalCost: 8, plugInAt: "2026-12-20T10:00" };
// אותו מצב־שמור אבל התחנה מדווחת Charging בהספק נמוך — operand הטעינה מציל.
const SAVED_CHARGING_SLOW = { ...SAVED_PREP, state: "Charging", charging: true, waitingAuthorize: false, rateKw: 0.3 };
// רק txn: העמדה Available (לא מצב־רכב), לא טוענת — operand ה־transactionId מציל.
const TXN_ONLY = {
  state: "Available", charging: false, waitingAuthorize: false,
  rateKw: 0, totalEnergyKwh: 0, avgRateKW: null, maxRateKW: null,
  plugInTime: null, transactionId: 777,
  delayCharge: false, manageCharge: false, isWaitingAllocation: false, isBoost: false,
  inWindow: true, offPeakStartTime: null, offPeakEndTime: null,
  didCompleteFull: false, solarChargingType: null, netDuration: 0
};

const INTENT_OFFPEAK = { clientId: "c-avi", mode: "offpeak-preauth", queued: false };
const INTENT_OFFPEAK_Q = { clientId: "c-avi", mode: "offpeak-preauth", queued: true };
const INTENT_FULL = { clientId: "c-avi", mode: "full-now", queued: false };
const INTENT_FIRST = { clientId: "c-avi", mode: "first-auth", queued: false };
const INTENT_OTHER = { clientId: "c-other", mode: "full-now", queued: false };
const INTENT_SELF = { clientId: "c-self", mode: "full-now", queued: false };

// ── שלד שורת הפעולות ────────────────────────────────────────────────────────
describe("שלד שורת הפעולות", () => {
  it("בלי lastAt: שני ילדים חיים (שקע א׳ + שיוך) ושקע lastAt מוסתר אחרון", () => {
    const row = actionRow(renderPanel({ state: WAIT_AUTH, clients: CLIENTS, cid: "c-avi" }));
    assert.equal(row.children.length, 3);
    assert.ok(isEl(row.children[0]));
    assert.ok(isEl(row.children[1]));
    assert.equal(row.children[2], null); // lastAt=null → הביטוי lastAt && … נותן null
  });

  it("עם lastAt: שלושה ילדים חיים, שורת 'עודכן' אחרונה ברוחב מלא", () => {
    const row = actionRow(renderPanel(
      { state: WAIT_AUTH, clients: CLIENTS, cid: "c-avi" }, { lastAt: "2026-12-20T11:05" }));
    assert.equal(row.children.filter(isEl).length, 3);
    assert.ok(lastAtDiv(renderPanel(
      { state: WAIT_AUTH, clients: CLIENTS, cid: "c-avi" }, { lastAt: "2026-12-20T11:05" })));
  });
});

// ── שקע א׳, ענף 1: כבר מאושר ────────────────────────────────────────────────
describe("שקע א׳ — 'בטעינה — מאושר'", () => {
  it("טעינה פעילה: דיב ירוק בלי testid, והוא גובר גם כשיש כוונה פעילה", () => {
    const tree = renderPanel({
      state: CHARGING, openSess: [CHARGING_OPEN], clients: CLIENTS,
      cid: "c-avi", authIntent: INTENT_FULL
    });
    const a = slotA(tree);
    assert.equal(a.type, "div");
    assert.equal(a.props["data-testid"], undefined);
    assert.equal(textOf(a), "✓ בטעינה — מאושר");
    assert.equal(a.props.style.background, "#ecfdf5");
    assert.equal(a.props.style.color, "#047857");
    assert.equal(a.props.style.border, "1.5px solid #a7f3d0");
    assert.equal(byTestId(tree, "wevo-auto-auth-status"), null);
    assert.equal(byTestId(tree, "wevo-authorize-manual"), null);
  });
});

// ── שקע א׳, ענף 2: סטטוס אוטומטי ────────────────────────────────────────────
describe("סטטוס אוטומטי (wevo-auto-auth-status)", () => {
  const status = (input, opts) => byTestId(renderPanel(input, opts), "wevo-auto-auth-status");
  const base = { state: WAIT_AUTH, clients: CLIENTS, cid: "c-avi" };

  it("off-peak, לא busy, לא queued: 'ממשיך לנסות לרגיל' בצבעי ירוק", () => {
    const s = status({ ...base, authIntent: INTENT_OFFPEAK });
    assert.ok(s);
    assert.equal(textOf(s), "ממשיך לנסות לרגיל");
    assert.equal(s.props.style.background, "#ecfdf5");
    assert.equal(s.props.style.color, "#047857");
    assert.equal(s.props.style.border, "1.5px solid #6ee7b7");
  });

  it("off-peak עם authAttemptsUi: הסיומת ' · …' מתווספת", () => {
    const s = status({ ...base, authIntent: INTENT_OFFPEAK }, { authAttemptsUi: "ניסיון 2" });
    assert.equal(textOf(s), "ממשיך לנסות לרגיל · ניסיון 2");
  });

  it("off-peak queued בשיא: '🌙 ממתין לרגיל — אושר בלי פרימיום' (בלי סיומת ניסיונות)", () => {
    const s = status({ ...base, authIntent: INTENT_OFFPEAK_Q }, { nowMs: SUN_PEAK, authAttemptsUi: "ניסיון 2" });
    assert.equal(textOf(s), "🌙 ממתין לרגיל — אושר בלי פרימיום");
  });

  it("off-peak queued מחוץ לשיא: נופל לנוסח הרגיל 'ממשיך לנסות לרגיל'", () => {
    const s = status({ ...base, authIntent: INTENT_OFFPEAK_Q }, { nowMs: SUN_NOON });
    assert.equal(textOf(s), "ממשיך לנסות לרגיל");
  });

  it("full: 'ממשיך לנסות כולל פרימיום' בצבעי כתום; עם ניסיונות — סיומת", () => {
    const s = status({ ...base, authIntent: INTENT_FULL });
    assert.equal(textOf(s), "ממשיך לנסות כולל פרימיום");
    assert.equal(s.props.style.background, "#fff7ed");
    assert.equal(s.props.style.color, "#c2410c");
    assert.equal(s.props.style.border, "1.5px solid #fdba74");
    const s2 = status({ ...base, authIntent: INTENT_FULL }, { authAttemptsUi: "ניסיון 3" });
    assert.equal(textOf(s2), "ממשיך לנסות כולל פרימיום · ניסיון 3");
  });

  it("first-auth: 'מאשר חיבור אוטומטית' בצבעי ירוק; עם ניסיונות — סיומת", () => {
    const s = status({ ...base, authIntent: INTENT_FIRST });
    assert.equal(textOf(s), "מאשר חיבור אוטומטית");
    assert.equal(s.props.style.background, "#ecfdf5");
    assert.equal(s.props.style.color, "#047857");
    const s2 = status({ ...base, authIntent: INTENT_FIRST }, { authAttemptsUi: "ניסיון 1" });
    assert.equal(textOf(s2), "מאשר חיבור אוטומטית · ניסיון 1");
  });

  it("busy + off-peak (בלי־פרימיום): 'מאשר חיבור (בלי פרימיום)...'", () => {
    const s = status({ ...base, authIntent: INTENT_OFFPEAK, authBusy: true });
    assert.equal(textOf(s), "מאשר חיבור (בלי פרימיום)...");
  });

  it("busy + first-auth (בלי־פרימיום): אותו נוסח 'מאשר חיבור (בלי פרימיום)...'", () => {
    const s = status({ ...base, authIntent: INTENT_FIRST, authBusy: true });
    assert.equal(textOf(s), "מאשר חיבור (בלי פרימיום)...");
  });

  it("busy + full מחוץ לשיא: 'מאשר ב-Wevo...'; בשיא: 'לוחץ אישור פרימיום ב-Wevo...'", () => {
    const noon = status({ ...base, authIntent: INTENT_FULL, authBusy: true }, { nowMs: SUN_NOON });
    assert.equal(textOf(noon), "מאשר ב-Wevo...");
    const peak = status({ ...base, authIntent: INTENT_FULL, authBusy: true }, { nowMs: SUN_PEAK });
    assert.equal(textOf(peak), "לוחץ אישור פרימיום ב-Wevo...");
  });

  it("full חסום־תזמון: הסטטוס נשאר 'ממשיך לנסות כולל פרימיום' ובמקביל באנר החסימה נוכח", () => {
    const tree = renderPanel({ state: SCHEDULED, clients: CLIENTS, cid: "c-avi", authIntent: INTENT_FULL });
    const s = byTestId(tree, "wevo-auto-auth-status");
    assert.equal(textOf(s), "ממשיך לנסות כולל פרימיום");
    assert.equal(findAll(tree, el => typeName(el.type) === "ScheduleBlockedBanner").length, 1);
  });

  it("כוונה מחומשת ללקוח אחר (cid לא תואם): אין סטטוס אוטומטי — נופל להמתנת־לחיצה", () => {
    const tree = renderPanel({ ...base, authIntent: INTENT_OTHER });
    assert.equal(byTestId(tree, "wevo-auto-auth-status"), null);
    assert.ok(byTestId(tree, "wevo-auth-awaiting-click"));
  });

  it("כוונה מחומשת ופעילה אבל התחנה לא ממתינה (אין מצב): אין סטטוס — המתנת־לחיצה בנוסח 'אשר מראש'", () => {
    const tree = renderPanel({ state: null, clients: CLIENTS, cid: "c-avi", authIntent: INTENT_FULL });
    assert.equal(byTestId(tree, "wevo-auto-auth-status"), null);
    assert.equal(textOf(byTestId(tree, "wevo-auth-awaiting-click")),
      "לחץ ׳אשר מראש׳ למעלה (עם אופציה לפרימיום)");
  });

  it("כוונה ללקוח־עצמי: intentActive כבוי (עצמי) — כפתור ידני במקום סטטוס", () => {
    const tree = renderPanel({ state: WAIT_AUTH, clients: CLIENTS, cid: "c-self", authIntent: INTENT_SELF });
    assert.equal(byTestId(tree, "wevo-auto-auth-status"), null);
    assert.ok(byTestId(tree, "wevo-authorize-manual"));
  });
});

// ── שקע א׳, ענף 3: כפתור אישור ידני ─────────────────────────────────────────
describe("כפתור אישור ידני (wevo-authorize-manual)", () => {
  const btn = (input, opts) => byTestId(renderPanel(input, opts), "wevo-authorize-manual");

  it("לקוח־עצמי, צהריים, לא busy: אייקון ✓ + ' אשר טעינה (Wevo)', רקע טורקיז, פעיל", () => {
    const b = btn({ state: WAIT_AUTH, clients: CLIENTS, cid: "c-self" }, { nowMs: SUN_NOON });
    assert.ok(b);
    assert.equal(textOf(b), " אשר טעינה (Wevo)");
    assert.equal(b.props.style.background, "#0ea5c6");
    assert.equal(b.props.disabled, false);
    assert.equal(findAll(b, el => typeName(el.type) === "Icon").length, 1);
    assert.equal(findAll(b, el => typeName(el.type) === "Spinner").length, 0);
  });

  it("לקוח־עצמי בשיא: ' אשר טעינת פרימיום' על רקע כתום", () => {
    const b = btn({ state: WAIT_AUTH, clients: CLIENTS, cid: "c-self" }, { nowMs: SUN_PEAK });
    assert.equal(textOf(b), " אשר טעינת פרימיום");
    assert.equal(b.props.style.background, "#ea580c");
    assert.equal(b.props.disabled, false);
  });

  it("בלי בחירת לקוח (cid ריק): הכפתור מוצג ו—מאופיין—אינו disabled", () => {
    const b = btn({ state: WAIT_AUTH, clients: CLIENTS, cid: "" }, { nowMs: SUN_NOON });
    assert.ok(b);
    assert.equal(b.props.disabled, false);
  });

  it("authBusy: Spinner + ' מאשר...' (צהריים) / ' מאשר פרימיום ב-Wevo...' (שיא), רקע כחול־בהיר, disabled", () => {
    const noon = btn({ state: WAIT_AUTH, clients: CLIENTS, cid: "c-self", authBusy: true }, { nowMs: SUN_NOON });
    assert.equal(textOf(noon), " מאשר...");
    assert.equal(noon.props.style.background, "#93c5fd");
    assert.equal(noon.props.disabled, true);
    assert.equal(findAll(noon, el => typeName(el.type) === "Spinner").length, 1);
    const peak = btn({ state: WAIT_AUTH, clients: CLIENTS, cid: "c-self", authBusy: true }, { nowMs: SUN_PEAK });
    assert.equal(textOf(peak), " מאשר פרימיום ב-Wevo...");
    assert.equal(peak.props.disabled, true);
  });

  it("busy של הפאנל (רענון רץ): הכפתור disabled גם בלי authBusy", () => {
    const b = btn({ state: WAIT_AUTH, clients: CLIENTS, cid: "c-self" }, { busy: true });
    assert.equal(b.props.disabled, true);
  });

  it("לחיצה על הכפתור קוראת ל־requestAuthorize פעם אחת", () => {
    const b = btn({ state: WAIT_AUTH, clients: CLIENTS, cid: "c-self" });
    b.props.onClick();
    assert.equal(spies.requestAuthorize, 1);
  });
});

// ── שקע א׳, ענף 4: המתנת־לחיצה (כוונה כבויה) ────────────────────────────────
describe("המתנת־לחיצה (wevo-auth-awaiting-click) — כוונה כבויה", () => {
  it("לקוח רגיל + ממתין־לאישור בלי כוונה: 'ממתין ללחיצה על כפתור אישור למעלה', מסגרת מקווקוות", () => {
    const tree = renderPanel({ state: WAIT_AUTH, clients: CLIENTS, cid: "c-avi" });
    const d = byTestId(tree, "wevo-auth-awaiting-click");
    assert.ok(d);
    assert.equal(textOf(d), "ממתין ללחיצה על כפתור אישור למעלה");
    assert.equal(d.props.style.background, "#f8fafc");
    assert.equal(d.props.style.border, "1.5px dashed #cbd5e1");
    assert.equal(d.props.style.color, "#62738b"); // C.meta — הומר מ־#64748b בגל סיבוב־2 U4
    assert.equal(byTestId(tree, "wevo-authorize-manual"), null);
  });

  it("לקוח רגיל + אין רכב בלי כוונה: 'לחץ ׳אשר מראש׳ למעלה (עם אופציה לפרימיום)'", () => {
    const tree = renderPanel({ state: null, clients: CLIENTS, cid: "c-avi" });
    assert.equal(textOf(byTestId(tree, "wevo-auth-awaiting-click")),
      "לחץ ׳אשר מראש׳ למעלה (עם אופציה לפרימיום)");
  });
});

// ── כפתור השיוך: מטריצת התנאי האינליין ─────────────────────────────────────
// התנאי כפי שהוא היום: chargerReportsVehicle(st, sessions) ||
// isActuallyCharging(st) || st.transactionId — ואז גם !cid משבית.
// disabled = !condition || !cid; opacity = condition ? 1 : 0.5 (בלי cid!).
describe("כפתור שיוך — מטריצת תנאי ההופעה/השבתה", () => {
  const state = (input, opts) => {
    const b = assignBtn(renderPanel(input, opts));
    assert.ok(b, "כפתור השיוך תמיד נוכח בשורה");
    return { disabled: b.props.disabled, opacity: b.props.style.opacity, text: textOf(b) };
  };

  it("אין מצב תחנה + לקוח נבחר: כל ה־operands כבויים — disabled, opacity 0.5, 'פתח טעינה פתוחה'", () => {
    assert.equal(chargerReportsVehicle(null, []), false);
    assert.deepEqual(state({ state: null, clients: CLIENTS, cid: "c-avi" }),
      { disabled: true, opacity: 0.5, text: "פתח טעינה פתוחה" });
  });

  it("ממתין־לאישור (רכב מדווח, בלי sessions): operand הרכב — פעיל, opacity 1", () => {
    assert.equal(chargerReportsVehicle(WAIT_AUTH, []), true);
    assert.deepEqual(state({ state: WAIT_AUTH, clients: CLIENTS, cid: "c-avi" }),
      { disabled: false, opacity: 1, text: "פתח טעינה פתוחה" });
  });

  it("נרמול־רגיש: טעינה שמורה תואמת txn מדחיקה את הרכב — אבל operand ה־txn מציל: פעיל", () => {
    const sessions = [{ id: "sv2", transactionId: 999001 }];
    assert.equal(chargerReportsVehicle(WAIT_AUTH, sessions), false);
    assert.equal(stationStillCharging(WAIT_AUTH), false);
    assert.deepEqual(state({ state: WAIT_AUTH, sessions, clients: CLIENTS, cid: "c-avi" }),
      { disabled: false, opacity: 1, text: "פתח טעינה פתוחה" });
  });

  it("נרמול־רגיש: טעינה שמורה תואמת קוט״ש+סכום+זמן (בלי txn) מדחיקה רכב, לא טוען — disabled, opacity 0.5", () => {
    assert.equal(chargerReportsVehicle(SAVED_PREP, [SAVED_SESSION]), false);
    assert.equal(stationStillCharging(SAVED_PREP), false);
    assert.deepEqual(state({ state: SAVED_PREP, sessions: [SAVED_SESSION], clients: CLIENTS, cid: "c-avi" }),
      { disabled: true, opacity: 0.5, text: "פתח טעינה פתוחה" });
  });

  it("נרמול־רגיש: אותו מצב־שמור אבל התחנה בטעינה איטית — operand הטעינה מציל למרות הדחקת הרכב", () => {
    assert.equal(chargerReportsVehicle(SAVED_CHARGING_SLOW, [SAVED_SESSION]), false);
    assert.equal(stationStillCharging(SAVED_CHARGING_SLOW), true);
    assert.deepEqual(state({ state: SAVED_CHARGING_SLOW, sessions: [SAVED_SESSION], clients: CLIENTS, cid: "c-avi" }),
      { disabled: false, opacity: 1, text: "פתח טעינה פתוחה" });
  });

  it("רק txn (עמדה Available): operand ה־transactionId לבדו מפעיל", () => {
    assert.equal(chargerReportsVehicle(TXN_ONLY, []), false);
    assert.equal(stationStillCharging(TXN_ONLY), false);
    assert.deepEqual(state({ state: TXN_ONLY, clients: CLIENTS, cid: "c-avi" }),
      { disabled: false, opacity: 1, text: "פתח טעינה פתוחה" });
  });

  it("sessions לא־תואמות לא מדחיקות רכב: Preparing עם שמורה זרה — פעיל", () => {
    const foreign = { id: "sv3", totalEnergyKwh: 99, totalCost: 50, plugInAt: "2026-12-19T08:00" };
    assert.equal(chargerReportsVehicle(SAVED_PREP, [foreign]), true);
    assert.deepEqual(state({ state: SAVED_PREP, sessions: [foreign], clients: CLIENTS, cid: "c-avi" }),
      { disabled: false, opacity: 1, text: "פתח טעינה פתוחה" });
  });

  it("אסימטריית cid: רכב נוכח אבל cid ריק — disabled, ובכל זאת opacity 1 (ה־opacity מתעלם מ־cid)", () => {
    assert.deepEqual(state({ state: WAIT_AUTH, clients: CLIENTS, cid: "" }),
      { disabled: true, opacity: 1, text: "פתח טעינה פתוחה" });
  });

  it("עם open מקושר: התווית 'עדכן שיוך'; לחיצה קוראת ל־assignOpen", () => {
    const tree = renderPanel({
      state: CHARGING, openSess: [CHARGING_OPEN], clients: CLIENTS, cid: "c-avi"
    });
    const b = assignBtn(tree);
    assert.equal(textOf(b), "עדכן שיוך");
    assert.equal(b.props.disabled, false);
    b.props.onClick();
    assert.equal(spies.assignOpen, 1);
  });

  it("בלי open מקושר: התווית 'פתח טעינה פתוחה'; לחיצה קוראת ל־assignOpen", () => {
    const tree = renderPanel({ state: WAIT_AUTH, clients: CLIENTS, cid: "c-avi" });
    const b = assignBtn(tree);
    assert.equal(textOf(b), "פתח טעינה פתוחה");
    b.props.onClick();
    assert.equal(spies.assignOpen, 1);
  });
});

// ── שורת "עודכן": הסיומות שלא כוסו ביחידה 6 ────────────────────────────────
describe("שורת עודכן (lastAt) — סיומות", () => {
  it("ממתין־לאישור: 'עודכן 11:05 · ממתין לאישור במטען'", () => {
    const tree = renderPanel(
      { state: WAIT_AUTH, clients: CLIENTS, cid: "c-avi" }, { lastAt: "2026-12-20T11:05" });
    assert.equal(textOf(lastAtDiv(tree)), "עודכן 11:05 · ממתין לאישור במטען");
  });

  it("בלי מצב פעיל: 'עודכן 11:05' בלי שום סיומת", () => {
    const tree = renderPanel(
      { state: null, clients: CLIENTS }, { lastAt: "2026-12-20T11:05" });
    assert.equal(textOf(lastAtDiv(tree)), "עודכן 11:05");
  });

  it("סגנון השורה: גופן 13 (הורם מ־11 בגל הטיפוגרפיה) בצבע C.meta (#62738b — הועבר מ־#94a3b8 בגל הניגודיות), רוחב מלא", () => {
    const tree = renderPanel(
      { state: WAIT_AUTH, clients: CLIENTS, cid: "c-avi" }, { lastAt: "2026-12-20T11:05" });
    const d = lastAtDiv(tree);
    assert.equal(d.props.style.fontSize, 13);
    assert.equal(d.props.style.color, "#62738b");
  });
});
