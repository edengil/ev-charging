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
// גל 7 יחידה 6 (פיצול הפאנל החי) — טסטי אפיון לרמת הרינדור של בלוק
// "כותרת מצב + מדדי תחנה + כדורי סטטוס + ציר־זמן" ב־WevoLivePanel,
// לפני החילוץ לרכיב נפרד. הטסטים נועלים את ההתנהגות הקיימת כפי שהיא
// היום; אחרי החילוץ אותם טסטים יופנו לרכיב החדש ויישארו ירוקים.
//
// איך זה עובד: קטע הרינדור של הפאנל (מההערה "שאר גזירות הרינדור" עד סוף
// הרכיב — ה־destructure מה־panelView, בניית authBtnLabel, וכל ה־return)
// נחתך מילה־במילה מ־src/views/wevo-live-panel.js ומורץ ב־new Function.
// ה־React מדומה: createElement בונה עץ { type, props, children } במקום
// DOM. ה־panelView מחושב מהמימוש האמיתי של deriveWevoPanelView (יחידה 5)
// עם אותם קלטים, כך ששרשרת הנתונים זהה לייצור. עזרי הטקסט/סגנון
// (wevoStateLabel, secsToHm, wevoSolarHe, ftime, S, C) נחתכים מהמקור;
// מסווגי ה־lib הם המימושים האמיתיים.
//
// איך הומרה ההפניה אחרי חילוץ יחידה 6 (בוצע): האסרשנים נועלים את עץ
// השורש המלא (שלד 13 הילדים + שורת ה־lastAt שבשורת הפעולות של יחידה 7),
// ולכן קטע הפאנל ממשיך להיחתך מהפאנל (RENDER_FILE / RENDER_START_MARKER
// ללא שינוי), ורכיב WevoStatusSection האמיתי נטען מהקובץ החדש
// (statusSectionReal למטה) ומורחב לתוך העץ ע״י ReactPanelStub: ה־Fragment
// שהוא מחזיר נספג כילדים ישירים של דיב השורש (Fragment שקוף, כמו ב־React
// אמיתי). גוף התרחישים והאסרשנים לא השתנו.
//
// מפת כיסוי e2e קיים לבלוק (אומת מול e2e/tests, 20.12.2026):
//   • מכוסה: נראות wevo-panel (smoke + wevo-mock); טקסט wevo-panel-state
//     בביטוי־רגקס רופף ב־3 טסטי wevo-mock (טעינה / ממתין / טעינה).
//   • לא מכוסה בכלל בשום spec: wevo-refresh (כולל מצב busy), כפתור
//     wevo-force-connect, שורת המדדים (קוט״ש/kW/ממוצע/מקס׳/לקוח:), כל
//     כדורי הסטטוס (בחלון/מחוץ־לחלון/Off-peak/תזמון/מושהה/ניהול/הקצאה/
//     Boost/שמש/מלאה), ציר־הזמן (charge-timeline — אפס אזכורים ב־e2e),
//     שורת txn#, תיבת "אין רכב" על שני נוסחיה, באנר ה־hint, הודעת err,
//     סיומת "· פרימיום" בכותרת, נקודת־החי (live dot), וסדר ילדי השורש.
//   האפיון כאן סוגר בדיוק את החורים האלה ברמת עץ הרינדור.
//
// החרגות מתועדות (כמו יחידה 5):
//   • liveChargeEstimate מוזרק כ־stub דטרמיניסטי (kwh משקף את
//     st.totalEnergyKwh) — האומדן עצמו קורא שעון פנימית ואינו חלק
//     מהבלוק; מה שמאופיין הוא שער showLiveMoney והעברת est ל־LiveMoneyBox.
//   • רכיבי־המשנה שכבר חולצו (ClientPicker, IdleBanner, ScheduleBlockedBanner,
//     WatchBanner, PreauthControls, LiveMoneyBox, ChargeTimelineBox,
//     WevoDiagnostics*) מוזרקים כ־stubs מזוהים־בשם: מאופיינים ה־props
//     שהבלוק מעביר להם ונוכחות/סדר שלהם בעץ — לא הרינדור הפנימי שלהם
//     (הוא שלהם, ומכוסה בטסטים שלהם). ל־ChargeTimelineBox מאופיין אובייקט
//     ה־timeline שהמימוש האמיתי של resolveChargeTimeline מייצר.
//   • sortedClients מועבר כמות שהוא (המיון מאופיין ב־wevo-client-picker).
//   • הטסטים מניחים TZ=Asia/Jerusalem כמו test:unit של הפרויקט.
// ═══════════════════════════════════════════════════════════════════════════

const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");

// חיתוך גוף פונקציה מקובץ src בהתאמת סוגריים — אותו דפוס כמו יחידה 5.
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

// ── עזרים אמיתיים מה־src (אותו דפוס כמו יחידה 5) ──────────────────────────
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
// ftime הוא const חץ עם אובייקט אפשרויות — נחתך עד נקודה־פסיק של ההצהרה.
const ftimeReal = (() => {
  const src = readFileSync(join(root, "src/30-utils.js"), "utf8");
  const start = src.indexOf("const ftime = ");
  assert.notEqual(start, -1, "ftime לא נמצא");
  const stmt = src.slice(start, src.indexOf(";", start) + 1);
  const expr = stmt.slice("const ftime = ".length).replace(/;$/, "");
  return new Function(`return (${expr});`)();
})();
// סגנונות אמיתיים: C ואז S (שמפנה ל־C בערכיו).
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

// stub דטרמיניסטי לאומדן החי — ראו הערת ההחרגות בכותרת.
const liveChargeEstimateStub = st => ({
  kwh: st && st.totalEnergyKwh != null ? Number(st.totalEnergyKwh) : 0,
  calc: null, wevoCost: 0, elec: null, isSelf: false, start: null, end: null
});

// ── חישוב ה־panelView מהמימוש האמיתי (אותו מתאם כמו יחידה 5) ──────────────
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

// ── WevoStatusSection האמיתי (יחידה 6) + React מרחיב לפאנל ────────────────
// הרכיב נטען מקובץ המקור שלו עם אותם עזרים/רכיבי־stub שהפאנל רואה.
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
// React לקטע הפאנל: כשסוג הרכיב הוא WevoStatusSection האמיתי — מרנדר אותו
// ומחזיר את ילדי ה־Fragment שלו כמערך, שנספג בילדי השורש; כשסוג הרכיב הוא
// WevoActionRow האמיתי — מרנדר אותו ומחזיר את דיב ה־flex שהוא מחזיר כמות
// שהוא (הילד האחרון של השורש); ילדים־מערכים אחרים (אין כאלה בקטע)
// מושטחים רמה אחת. שאר הרכיבים נשארים צמתי־stub.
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

// ── חיתוך קטע הרינדור מהפאנל ───────────────────────────────────────────────
// הקטע נשאר בפאנל גם אחרי יחידה 6 (השורש + יחידה 7 חיים בו); הרכיב החדש
// מורחב לתוכו דרך ReactPanelStub — ראו הערת ההפניה בכותרת הקובץ.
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
// מרנדר את הפאנל (קטע הרינדור) לתרחיש נתון ומחזיר את עץ ה־createElement.
function renderPanel(input = {}, opts = {}) {
  const {
    openSess = [], state = null, sessions = [], clients = [],
    cid = "", authIntent = null, authBusy = false
  } = input;
  const nowMs = opts.nowMs ?? new Date(2026, 11, 20, 12, 0).getTime(); // ראשון 12:00, לא שיא
  const view = deriveView(openSess, state, sessions, clients, cid, authIntent, authBusy, nowMs);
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
    PreauthControls, authAttemptsUi: null, authIntent,
    preAuthPremium: false, premiumContinue: false,
    tryAuthKickRef: { current: null }, clearAuthIntent: noop, armAuthIntent: noop,
    setPreAuthPremium: noop, setPremiumContinue: noop,
    LiveMoneyBox, requestAuthorize: noop, chargerReportsVehicle, sessions,
    isActuallyCharging: st => stationStillCharging(st),
    assignOpen: noop, lastAt: opts.lastAt ?? null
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
const byType = (tree, name) => findAll(tree, el => typeName(el.type) === name);
// שלד ילדי השורש לפי סדר: testid, שם רכיב, תגית, או "·" לשקע מוסתר.
function rootSkeleton(tree) {
  return tree.children.map(ch => {
    if (!isEl(ch)) return "·";
    return ch.props["data-testid"] || typeName(ch.type);
  });
}
// מכל המדדים: ה־div הישיר של השורש עם fontSize 13 ו־lineHeight 1.5 (שורת המדדים+הכדורים).
// ה־lineHeight נוסף כמבדיל בגל הטיפוגרפיה (25.12.2026): באנר ה־hint הורם גם הוא ל־13px
// והוא קודם למכל בסדר הילדים, אז fontSize לבדו כבר לא מזהה את המכל באופן יחיד.
function metricsBox(tree) {
  return tree.children.find(ch => isEl(ch) && ch.type === "div" && ch.props.style && ch.props.style.fontSize === 13 && ch.props.style.lineHeight === 1.5) || null;
}
// שורות span בתוך שורת־div נתונה: [{ text, style }] לפי סדר, רק ילדים חיים.
function rowSpans(rowDiv) {
  if (!rowDiv) return [];
  return rowDiv.children.filter(isEl).map(el => ({ text: textOf(el), style: el.props.style || {} }));
}
// שתי שורות ה־div שבתוך פרגמנט המדדים (מדדים, כדורים) + שאר ילדי הפרגמנט.
function metricsFragment(tree) {
  const box = metricsBox(tree);
  if (!box) return null;
  const frag = box.children[0];
  return isEl(frag) ? frag : null;
}

// ── פיקסצ׳רים ───────────────────────────────────────────────────────────────
const SELF = { id: "c-self", name: "עדן עצמי 🔒", self: true };
const AVI = { id: "c-avi", name: "אבי" };
const CLIENTS = [SELF, AVI];
const SUN_NOON = new Date(2026, 11, 20, 12, 0).getTime();   // ראשון 12:00 — לא שיא
const SUN_PEAK = new Date(2026, 11, 20, 18, 0).getTime();   // ראשון 18:00 — שיא בעלים

// מצבי תחנה בצורת ה־mock של e2e (scripts/e2e-server.mjs), עם זמנים מקובעים.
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
const SCHEDULED = {
  ...WAIT_AUTH, delayCharge: true, inWindow: false, offPeakStartTime: 79200, offPeakEndTime: 0
};
// הסתיימה, כבל מחובר, חציית גבול פרימיום־חיוב (16:00): חיבור 15:30, סיום 17:30.
const DONE_CROSS = {
  state: "Occupied", charging: false, waitingAuthorize: false,
  rateKw: 0, totalEnergyKwh: 12.5, avgRateKW: null, maxRateKW: null,
  plugInTime: "2026-12-20T15:30", chargingFullTime: "2026-12-20T17:30", transactionId: 999002,
  delayCharge: false, manageCharge: false, isWaitingAllocation: false, isBoost: false,
  inWindow: true, offPeakStartTime: null, offPeakEndTime: null,
  didCompleteFull: false, solarChargingType: null, netDuration: 7200
};
const DONE_OPEN = {
  id: "o2", clientId: "c-avi", source: "wevo-live", wevoTxnId: "999002",
  plugInAt: "2026-12-20T15:30", chargeStartedAt: "2026-12-20T15:31", chargeEndedAt: "2026-12-20T17:30"
};
// הסתיימה בלי חציית גבול (10:00→11:00, שניהם מחוץ לפרימיום).
const DONE_FLAT = { ...DONE_CROSS, plugInTime: "2026-12-20T10:00", chargingFullTime: "2026-12-20T11:00", netDuration: 3600 };
const DONE_FLAT_OPEN = { ...DONE_OPEN, plugInAt: "2026-12-20T10:00", chargeStartedAt: "2026-12-20T10:01", chargeEndedAt: "2026-12-20T11:00" };

describe("שפיות סביבה", () => {
  it("20.12.2026 הוא יום ראשון (האפיון מניח שעון ישראל כמו test:unit)", () => {
    assert.equal(new Date(2026, 11, 20).getDay(), 0);
  });
});

// ── שורש ושלד ילדים ─────────────────────────────────────────────────────────
describe("שורש הפאנל ושלד הילדים", () => {
  it("טעינה פעילה: שורש wevo-panel עם צבעי מצב, וסדר הילדים המלא נעול", () => {
    const tree = renderPanel({ state: CHARGING, openSess: [CHARGING_OPEN], clients: CLIENTS, cid: "c-avi" });
    assert.equal(tree.type, "div");
    assert.equal(tree.props["data-testid"], "wevo-panel");
    assert.equal(tree.props.style.background, "#ecfdf5");
    assert.equal(tree.props.style.border, "1.5px solid #6ee7b7");
    assert.deepEqual(rootSkeleton(tree), [
      "div",                    // שורת כותרת
      "·",                      // err מוסתר
      "·",                      // hint ריק בטעינה מהירה
      "WevoDiagnosticsResults",
      "·",                      // IdleBanner — אין idleOpens
      "div",                    // מכל מדדים
      "wevo-force-connect",
      "ClientPicker",
      "·",                      // ScheduleBlockedBanner מוסתר
      "WatchBanner",
      "PreauthControls",
      "LiveMoneyBox",
      "div"                     // שורת פעולות
    ]);
  });

  it("בלי מצב תחנה (טעינה ראשונית): שלד מצומצם — בלי PreauthControls/LiveMoneyBox", () => {
    const tree = renderPanel({ state: null, clients: CLIENTS });
    assert.deepEqual(rootSkeleton(tree), [
      "div", "·", "·", "WevoDiagnosticsResults", "·", "div",
      "wevo-force-connect", "ClientPicker", "·", "WatchBanner", "·", "·", "div"
    ]);
    assert.equal(tree.props.style.background, "#f8fafc");
  });
});

// ── כותרת מצב ───────────────────────────────────────────────────────────────
describe("כותרת מצב (wevo-panel-state)", () => {
  const headerText = tree => textOf(byTestId(tree, "wevo-panel-state"));
  const headerHas = (tree, name) => byTestId(tree, "wevo-panel-state").children
    .some(ch => isEl(ch) && typeName(ch.type) === name);
  const hasLiveDot = tree => findAll(byTestId(tree, "wevo-panel-state"),
    el => el.props.className === "ev-live-dot").length === 1;

  it("בלי רכב: 'אין רכב בעמדה', בלי אייקון תקע ובלי נקודת־חי", () => {
    const tree = renderPanel({ state: null, clients: CLIENTS });
    assert.equal(headerText(tree), "אין רכב בעמדה");
    assert.equal(headerHas(tree, "Icon"), false);
    assert.equal(hasLiveDot(tree), false);
  });

  it("ממתין לאישור: 'מטען — מחובר — ממתין לאישור' + אייקון תקע, בלי נקודת־חי", () => {
    const tree = renderPanel({ state: WAIT_AUTH, clients: CLIENTS });
    assert.equal(headerText(tree), "מטען — מחובר — ממתין לאישור");
    assert.equal(headerHas(tree, "Icon"), true);
    assert.equal(hasLiveDot(tree), false);
  });

  it("טעינה פעילה מחוץ לשיא: 'מטען — בטעינה' + נקודת־חי, בלי סיומת פרימיום", () => {
    const tree = renderPanel({ state: CHARGING, openSess: [CHARGING_OPEN], clients: CLIENTS, cid: "c-avi" }, { nowMs: SUN_NOON });
    assert.equal(headerText(tree), "מטען — בטעינה");
    assert.equal(hasLiveDot(tree), true);
  });

  it("טעינה פעילה בשיא הבעלים: סיומת ' · פרימיום' מתווספת לכותרת", () => {
    const tree = renderPanel({ state: CHARGING, openSess: [CHARGING_OPEN], clients: CLIENTS, cid: "c-avi" }, { nowMs: SUN_PEAK });
    assert.equal(headerText(tree), "מטען — בטעינה · פרימיום");
  });

  it("הסתיימה־מחוברת (Occupied): 'מטען — תפוס', בלי נקודת־חי", () => {
    const tree = renderPanel({ state: DONE_CROSS, openSess: [DONE_OPEN], clients: CLIENTS, cid: "c-avi" });
    assert.equal(headerText(tree), "מטען — תפוס");
    assert.equal(hasLiveDot(tree), false);
  });

  it("צבע הכותרת נגזר מהמצב: טעינה ירוק / ממתין ענבר / פנוי אפור", () => {
    const colorOf = tree => byTestId(tree, "wevo-panel-state").props.style.color;
    assert.equal(colorOf(renderPanel({ state: CHARGING, clients: CLIENTS })), "#065f46");
    assert.equal(colorOf(renderPanel({ state: WAIT_AUTH, clients: CLIENTS })), "#b45309");
    assert.equal(colorOf(renderPanel({ state: null, clients: CLIENTS })), "#334155");
  });
});

// ── כפתור רענון ─────────────────────────────────────────────────────────────
describe("כפתור רענון (wevo-refresh)", () => {
  it("במנוחה: אייקון רענון + הטקסט ' רענן', לא disabled", () => {
    const btn = byTestId(renderPanel({ state: null, clients: CLIENTS }), "wevo-refresh");
    assert.equal(textOf(btn), " רענן");
    assert.equal(btn.props.disabled, false);
    assert.equal(findAll(btn, el => typeName(el.type) === "Spinner").length, 0);
  });

  it("ב־busy: Spinner במקום האייקון והטקסט, והכפתור disabled", () => {
    const btn = byTestId(renderPanel({ state: null, clients: CLIENTS }, { busy: true }), "wevo-refresh");
    assert.equal(textOf(btn), "");
    assert.equal(btn.props.disabled, true);
    assert.equal(findAll(btn, el => typeName(el.type) === "Spinner").length, 1);
  });
});

// ── err ו־hint ───────────────────────────────────────────────────────────────
describe("הודעת שגיאה ובאנר hint", () => {
  const hintDiv = tree => findAll(tree, el => el.type === "div" && el.props.style
    && el.props.style.fontSize === 13 && el.props.style.lineHeight === 1.4)[0] || null;

  it("err: לא מוצג בלי שגיאה; עם שגיאה — div עם הנוסח המדויק", () => {
    assert.equal(findAll(renderPanel({ state: null, clients: CLIENTS }),
      el => el.props.style && el.props.style.marginBottom === 8 && textOf(el) === "שגיאת רשת").length, 0);
    const tree = renderPanel({ state: null, clients: CLIENTS }, { err: "שגיאת רשת" });
    const errs = findAll(tree, el => el.type === "div" && textOf(el) === "שגיאת רשת");
    assert.equal(errs.length, 1);
  });

  it("hint ממתין־לאישור: נוסח מדויק בצבעי ענבר", () => {
    const h = hintDiv(renderPanel({ state: WAIT_AUTH, clients: CLIENTS }));
    assert.ok(h, "באנר hint קיים");
    assert.equal(textOf(h), "רכב מחובר — ממתין לאישור טעינה במטען.");
    assert.equal(h.props.style.color, "#92400e");
    assert.equal(h.props.style.background, "#fef3c7");
  });

  it("hint טעינה איטית: נוסח מהירות־נמוכה בצבעי ירוק; טעינה מהירה — אין hint", () => {
    const slow = hintDiv(renderPanel({ state: { ...CHARGING, rateKw: 0.8 }, clients: CLIENTS }));
    assert.ok(slow);
    assert.equal(textOf(slow), "מהירות נמוכה — הרכב, הקצאה או השהיה מגבילים הספק כרגע.");
    assert.equal(slow.props.style.color, "#065f46");
    assert.equal(slow.props.style.background, "#d1fae5");
    assert.equal(hintDiv(renderPanel({ state: CHARGING, clients: CLIENTS })), null);
  });
});

// ── תיבת "אין רכב" ──────────────────────────────────────────────────────────
describe("תיבת אין־רכב (הענף השלילי של מכל המדדים)", () => {
  const noVehicleBox = tree => {
    const box = metricsBox(tree);
    return box ? box.children[0] : null;
  };

  it("נוסח רגיל: 'אין רכב בעמדה. התחברות עם המשתמש לא מסמנת רכב מחובר.' על רקע לבן", () => {
    const b = noVehicleBox(renderPanel({ state: null, clients: CLIENTS }));
    assert.ok(isEl(b));
    assert.equal(textOf(b), "אין רכב בעמדה. התחברות עם המשתמש לא מסמנת רכב מחובר.");
    assert.equal(b.props.style.background, "#ffffff");
    assert.equal(b.props.style.color, "#334155");
  });

  it("savedEcho: נוסח 'כבר אושרה ונשמרה' על רקע ירוק", () => {
    const tree = renderPanel({
      state: { state: "Available", transactionId: "T5", totalEnergyKwh: 12, totalCost: 8, plugInTime: "2026-12-20T10:00" },
      sessions: [{ id: "s1", transactionId: "T5" }],
      clients: CLIENTS
    });
    const b = noVehicleBox(tree);
    assert.equal(textOf(b), "הטעינה האחרונה כבר אושרה ונשמרה. אין רכב חדש בעמדה.");
    assert.equal(b.props.style.background, "#ecfdf5");
    assert.equal(b.props.style.color, "#047857");
  });
});

// ── שורת מדדים ──────────────────────────────────────────────────────────────
describe("שורת מדדי תחנה", () => {
  const metricTexts = tree => {
    const frag = metricsFragment(tree);
    return frag ? rowSpans(frag.children[0]).map(s => s.text) : null;
  };

  it("טעינה מלאה: קוט״ש, הספק, ממוצע, מקס׳ ולקוח — בסדר הזה", () => {
    const tree = renderPanel({ state: CHARGING, openSess: [CHARGING_OPEN], clients: CLIENTS, cid: "c-avi" });
    assert.deepEqual(metricTexts(tree), ["12.50 קוט״ש", "7.2 kW", "ממוצע 6.8 kW", "מקס׳ 7.4 kW", "לקוח: אבי"]);
  });

  it("שדות חסרים נושרים: רק קוט״ש והספק בממתין־לאישור (בלי ממוצע/מקס׳/לקוח)", () => {
    const tree = renderPanel({ state: WAIT_AUTH, clients: CLIENTS });
    assert.deepEqual(metricTexts(tree), ["0.00 קוט״ש", "0.0 kW"]);
  });

  it("בלי totalEnergyKwh ובלי rateKw — שורת המדדים ריקה מטקסטים", () => {
    const st = { ...WAIT_AUTH, totalEnergyKwh: null, rateKw: null };
    assert.deepEqual(metricTexts(renderPanel({ state: st, clients: CLIENTS })), []);
  });

  it("הספק איטי (<1.5kW) נצבע אזהרה; רגיל — כהה", () => {
    const spansOf = tree => rowSpans(metricsFragment(tree).children[0]);
    const slow = spansOf(renderPanel({ state: { ...CHARGING, rateKw: 0.8 }, clients: CLIENTS }));
    assert.equal(slow[1].style.color, "#b45309");
    const fast = spansOf(renderPanel({ state: CHARGING, clients: CLIENTS }));
    assert.equal(fast[1].style.color, "#0f172a");
  });

  it("צ׳יפ הלקוח מגיע מה־open המקושר, לא מהבחירה (linkedOpen גובר)", () => {
    // cid מצביע על עצמי אבל ה־open שייך לאבי — הצ׳יפ מציג את אבי
    const tree = renderPanel({ state: CHARGING, openSess: [CHARGING_OPEN], clients: CLIENTS, cid: "c-self" });
    const texts = metricTexts(tree);
    assert.equal(texts[texts.length - 1], "לקוח: אבי");
  });
});

// ── כדורי סטטוס ─────────────────────────────────────────────────────────────
describe("כדורי סטטוס", () => {
  const pillTexts = tree => {
    const frag = metricsFragment(tree);
    return frag ? rowSpans(frag.children[1]).map(s => s.text) : null;
  };

  it("טעינה בחלון עם Off-peak ותזמון: 'בחלון תעריף', חלון Off-peak, 'תזמון Wevo'", () => {
    const tree = renderPanel({ state: CHARGING, openSess: [CHARGING_OPEN], clients: CLIENTS, cid: "c-avi" });
    assert.deepEqual(pillTexts(tree), ["בחלון תעריף", "Off-peak 23:00–06:00", "תזמון Wevo"]);
  });

  it("מתוזמן מחוץ לחלון: 'מחוץ לחלון', חלון Off-peak, ו'מושהה כרגע' (Preparing בהספק 0)", () => {
    const tree = renderPanel({ state: SCHEDULED, clients: CLIENTS });
    assert.deepEqual(pillTexts(tree), ["מחוץ לחלון", "Off-peak 22:00–00:00", "מושהה כרגע"]);
  });

  it("delayCharge בטעינה מהירה — 'תזמון Wevo', לא 'מושהה כרגע'", () => {
    const texts = pillTexts(renderPanel({ state: CHARGING, clients: CLIENTS }));
    assert.ok(texts.includes("תזמון Wevo"));
    assert.ok(!texts.includes("מושהה כרגע"));
  });

  it("דגלי תחנה נוספים לפי סדר קבוע: ניהול טעינה, ממתין להקצאה, Boost, שמש, טעינה מלאה", () => {
    const st = {
      ...CHARGING, delayCharge: false, inWindow: null,
      manageCharge: true, isWaitingAllocation: true, isBoost: true,
      solarChargingType: "SOLAR_ONLY", didCompleteFull: true, offPeakStartTime: null, offPeakEndTime: null
    };
    assert.deepEqual(pillTexts(renderPanel({ state: st, clients: CLIENTS })),
      ["ניהול טעינה", "ממתין להקצאה", "Boost", "רק משמש", "טעינה מלאה"]);
  });

  it("inWindow=null — אין כדור חלון כלל (רק true/false מציגים)", () => {
    const st = { ...CHARGING, delayCharge: false, inWindow: null, offPeakStartTime: null, offPeakEndTime: null };
    assert.deepEqual(pillTexts(renderPanel({ state: st, clients: CLIENTS })), []);
  });
});

// ── ציר־זמן ושורת txn ───────────────────────────────────────────────────────
describe("ציר־זמן (ChargeTimelineBox) ושורת txn", () => {
  it("בזמן טעינה פעילה — אין ציר־זמן גם עם plugInTime", () => {
    const tree = renderPanel({ state: CHARGING, openSess: [CHARGING_OPEN], clients: CLIENTS, cid: "c-avi" });
    assert.equal(byType(tree, "ChargeTimelineBox").length, 0);
  });

  it("הסתיימה־מחוברת עם חציית גבול פרימיום: ציר־זמן עם ארבע הנקודות מהמימוש האמיתי", () => {
    const tree = renderPanel({ state: DONE_CROSS, openSess: [DONE_OPEN], clients: CLIENTS, cid: "c-avi" });
    const boxes = byType(tree, "ChargeTimelineBox");
    assert.equal(boxes.length, 1);
    const p = boxes[0].props;
    assert.equal(p.compact, true);
    assert.equal(p.billStartKey, "plugIn");
    assert.equal(p.billEndKey, "chargeEnd");
    assert.equal(p.timeline.plugInMs, new Date("2026-12-20T15:30").getTime());
    assert.equal(p.timeline.chargeStartMs, new Date("2026-12-20T15:31").getTime());
    assert.equal(p.timeline.chargeEndMs, new Date("2026-12-20T17:30").getTime());
    assert.equal(p.timeline.plugOutMs, null);
    assert.equal(p.timeline.netMins, 120);
    assert.equal(p.timeline.billMins, 120);
  });

  it("הסתיימה בלי חציית גבול פרימיום — אין ציר־זמן", () => {
    const tree = renderPanel({ state: DONE_FLAT, openSess: [DONE_FLAT_OPEN], clients: CLIENTS, cid: "c-avi" });
    assert.equal(byType(tree, "ChargeTimelineBox").length, 0);
  });

  it("טעינה עצמית — ציר־הזמן מדוכא גם עם חציית גבול", () => {
    const openSelf = { ...DONE_OPEN, clientId: "c-self" };
    const tree = renderPanel({ state: DONE_CROSS, openSess: [openSelf], clients: CLIENTS, cid: "c-self" });
    assert.equal(byType(tree, "ChargeTimelineBox").length, 0);
  });

  it("שורת txn#: מוצגת כשיש transactionId עם המספר המדויק, ונעדרת בלעדיו", () => {
    const withTxn = renderPanel({ state: CHARGING, clients: CLIENTS });
    assert.ok(findAll(withTxn, el => el.type === "div" && textOf(el) === "txn#999001").length === 1);
    const noTxn = renderPanel({ state: { ...CHARGING, transactionId: null }, clients: CLIENTS });
    assert.equal(findAll(noTxn, el => typeof el.children[0] === "string" && el.children[0] === "txn#").length, 0);
    assert.ok(!textOf(noTxn).includes("txn#"));
  });
});

// ── כפתור חיבור בכוח ────────────────────────────────────────────────────────
describe("כפתור 'נסה לחבר בכוח' (wevo-force-connect)", () => {
  it("מוצג תמיד אחרי מכל המדדים, עם הטקסט וה־title המדויקים", () => {
    const tree = renderPanel({ state: null, clients: CLIENTS });
    const btn = byTestId(tree, "wevo-force-connect");
    assert.ok(btn);
    assert.equal(textOf(btn), "🔌 נסה לחבר בכוח");
    assert.equal(btn.props.title, "שולח אישור ל-Wevo בכוח — מעיר את המטען גם אם לא זוהה רכב");
    assert.equal(btn.props.disabled, false);
  });

  it("ב־authBusy: נוסח 'מנסה לחבר…' והכפתור disabled", () => {
    const btn = byTestId(renderPanel({ state: CHARGING, clients: CLIENTS, authBusy: true }), "wevo-force-connect");
    assert.equal(textOf(btn), "מנסה לחבר…");
    assert.equal(btn.props.disabled, true);
  });
});

// ── שורת 'עודכן' (אגב נעילה — חיה בשורת הפעולות) ────────────────────────────
describe("שורת עודכן (lastAt)", () => {
  it("עם lastAt וטעינה פעילה: 'עודכן 11:05 · הטעינה פעילה' דרך ftime האמיתי", () => {
    const tree = renderPanel(
      { state: CHARGING, openSess: [CHARGING_OPEN], clients: CLIENTS, cid: "c-avi" },
      { lastAt: "2026-12-20T11:05" }
    );
    assert.ok(textOf(tree).includes("עודכן 11:05 · הטעינה פעילה"));
  });

  it("בלי lastAt — אין שורת עודכן", () => {
    const tree = renderPanel({ state: CHARGING, clients: CLIENTS });
    assert.ok(!textOf(tree).includes("עודכן"));
  });
});
