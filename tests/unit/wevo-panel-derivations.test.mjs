import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { isSelfClient } from "../../lib/ev-payments.mjs";
import { isWevoAuthIntentMode, isScheduleBlocked as isScheduleBlockedLib } from "../../lib/ev-policy.mjs";
import {
  stationStillCharging,
  savedSessionMatchesCharge,
  findChargeStillOnStation,
  findMatchingWevoOpen,
  isActiveWevoOpen
} from "../../lib/ev-opens.mjs";
import { chargerReportsVehicle, isWaitingForAuthorize as isWaitingForAuthorizeLib } from "../../lib/ev-misc.mjs";
import { idleEndMs, idleOpenMatchesStation } from "../../lib/ev-idle.mjs";
import { ownerPeakWindowFor } from "../../lib/ev-pricing.mjs";

// ═══════════════════════════════════════════════════════════════════════════
// גל 7 יחידה 5 (פיצול הפאנל החי) — טסטי אפיון (characterization) לגזירות
// הרינדור של WevoLivePanel, לפני החילוץ לפונקציה הטהורה deriveWevoPanelView.
// הטסטים נועלים את ההתנהגות הקיימת כפי שהיא היום; אחרי החילוץ אותם טסטים
// יופנו לפונקציה החדשה ויישארו ירוקים.
//
// איך זה עובד היום: שני בלוקי הגזירה נחתכים מילה־במילה מתוך
// src/views/wevo-live-panel.js לפי markers מדויקים —
//   • בלוק הכוונה: מ־"const linkedOpen = openForLiveStation(...)" עד
//     "const noPremiumIntent = ..." (סביב שורות 100–108)
//   • בלוק הרינדור: מ־"const st = state || {};" עד סוף authBtnLabel, רגע
//     לפני ה־return של ה־JSX (סביב שורות 719–773)
// ומורצים ב־new Function עם הקלטים והעזרים מוזרקים. העזרים הם המימושים
// האמיתיים (lib + חילוץ מקור מ־src באותו דפוס של wevo-client-picker).
//
// איך מפנים אחרי החילוץ (שינוי מינימלי, רק כאן): מחליפים את גוף
// loadDerivePanelView בקריאה ל־deriveWevoPanelView(input) ממקומה החדש.
// חוזה הקלט המאופיין כאן: { openSess, state, sessions, clients, cid,
// authIntent, authBusy, nowMs } — nowMs אחד מקובע שהקורא לוכד פעם אחת
// לרינדור (Date.now() יחיד), וכל הטסטים מקבעים אותו — דטרמיניסטי מלא.
//
// זמן ושעונים בתוך הבלוקים:
//   • isOwnerPeakNow מוזן ב־nowMs המקובע, עם חלון ברירת־המחדל של
//     ownerPeakWindowFor (17:00–23:00; בפועל החלון נקבע מקונפיג האפליקציה
//     ומתעדכן מסנכרון Wevo — האפיון נועל את ברירת המחדל של הקוד).
//   • isScheduleBlocked מוזן ב־nowMs המקובע — כך גם ענף הנפילה שלו (כש־
//     st.inWindow חסר) דטרמיניסטי.
//   • הטסטים מניחים TZ=Asia/Jerusalem כמו test:unit של הפרויקט; יש טסט
//     שפיות שייכשל בקול אם סביבת ההרצה אחרת.
//
// החרגות מהחתימה (החלטת QA/הורה — לא מאופיינות כאן כחלק מהפונקציה):
//   • est ו־showLiveMoney — נשארים ברכיב: liveChargeEstimate קורא שעון
//     פנימית (new Date). בבלוק החתוך מוזרק לה stub מינימלי רק כדי שהבלוק
//     ירוץ; שני הפלטים לא מוחזרים ולא נאמתים כאן.
//   • sortedClients — useMemo עם שעון נסתר בתוך clientsByMonthlyFrequency;
//     לא חלק מבלוקי הגזירה (מכוסה בנפרד ב־wevo-client-picker.test.mjs).
//   • creds / hasCreds — שער ה־early-return של "אין הרשאות", לא גזירה.
//     הבלוקים מאופיינים על נתיב hasCreds=true (אחרי השער).
//   • authBtnLabel כ־JSX — במקומו הפונקציה תחזיר מתאר authBtnKind
//     { busy, premium }. כאן המתאר נגזר מעץ ה־createElement האמיתי של
//     הבלוק החתוך (busy = יש Spinner בעץ; premium = טקסט התווית מכיל
//     "פרימיום"), ואחרי החילוץ ייקרא ישירות מהפונקציה החדשה.
//
// אזהרת התנגשויות שמות (אומת מול הקוד): phase של הרינדור (שורה 743)
//   ≠ phase של refresh (שורה 234); noPremiumIntent (שורה 108)
//   ≠ noPremium של doAuthorize (שורה 332). האפיון מכוון לזה של הרינדור
//   ולזה של הכוונה — החיתוך לפי markers טקסטואליים, לא מספרי שורות.
// ═══════════════════════════════════════════════════════════════════════════

const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");

// חיתוך גוף פונקציה מקובץ src בהתאמת סוגריים — אותו דפוס כמו
// wevo-client-picker.test.mjs וטסטי השומר.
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

// חיתוך ליטרל אובייקט (const X = { ... }) בהתאמת סוגריים — אותו דפוס כמו
// wevo-panel-render-block.test.mjs. נדרש מ־25.12.2026 (גל UI יחידה 5):
// deriveWevoPanelView משתמש בטוקני C אחרי איחוד הטוקנים, אז מזריקים את
// ה־C האמיתי מהמקור.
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
const Creal = new Function(`return (${cutLiteral("src/60-styles.js", "const C =")});`)();

// ── עזרים אמיתיים מה־src (העתקים חיים של מה שהבאנדל מריץ) ─────────────────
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
const jerusalemPartsReal = cutFunction("src/10-pricing.js", "function jerusalemParts", {}, "jerusalemParts");
// ownerPeakWindow מוזרק עם ברירת־המחדל הטהורה של lib (בלי קונפיג שמור):
// 17:00–23:00. בפועל החלון מגיע מקונפיג האפליקציה — ראו הערת ההחרגות.
const isOwnerPeakAtReal = cutFunction(
  "src/10-pricing.js", "function isOwnerPeakNow",
  { jerusalemParts: jerusalemPartsReal, ownerPeakWindow: () => ownerPeakWindowFor(null) },
  "isOwnerPeakNow"
);

// stub בלבד — est/showLiveMoney מוחרגים מהאפיון (ראו כותרת). קיים רק כדי
// ששתי השורות שלהם בבלוק החתוך ירוצו בלי לקרוא שעון אמיתי.
const liveChargeEstimateStub = () => ({ kwh: 0, calc: null, wevoCost: 0, elec: null, isSelf: false, start: null, end: null });

// React מינימלי: בונה עץ { type, props, children } במקום DOM — מספיק כדי
// לקרוא מתוך authBtnLabel את המתאר { busy, premium }.
const ReactStub = {
  Fragment: "React.Fragment",
  createElement: (type, props, ...children) => ({ type, props: props || {}, children })
};

// ── טעינת שני בלוקי הגזירה מהפאנל, מילה־במילה ─────────────────────────────
// אחרי חילוץ יחידה 5: להחליף את גוף הפונקציה הזו בקריאה ל־
// deriveWevoPanelView(input) — שאר הקובץ לא משתנה.
function loadDerivePanelView() {
  // יחידה 5 בוצעה: הגזירות חיות ב־src/views/wevo-panel-derivations.js
  // בפונקציה הטהורה deriveWevoPanelView(input). הגוף כאן רק מעריך את
  // הקובץ עם אותם עזרים מוזרקים ומחזיר מתאם באותה חתימה מיקומית.
  // שעון: ה־nowMs של הטסט מגיע דרך עטיפות העזרים המוזרקות בדיוק כמו
  // לפני החילוץ (isScheduleBlocked בלי ארגומנט שני ו־isOwnerPeakNow
  // בלי ארגומנט — שתיהן סוגרות על nowMs), ולכן מועבר nowMs: undefined
  // והעטיפות הן שמכריעות את שתי קריאות השעון של הפונקציה החדשה.
  const fileSrc = readFileSync(join(root, "src/views/wevo-panel-derivations.js"), "utf8");
  return function derivePanelViewAdapter(
    openSess, state, sessions, clients, cid, authIntent, authBusy,
    openForLiveStation, isSelfClient, isWevoAuthIntentMode,
    isActuallyCharging, isWaitingForAuthorize, chargerReportsVehicle,
    isScheduleBlocked, idleEndMs, idleOpenMatchesStation, savedSessionMatchesCharge,
    liveChargeEstimate, isOwnerPeakNow, wevoStateHint,
    React, Spinner, Icon
  ) {
    const deriveWevoPanelView = new Function(
      "openForLiveStation", "isSelfClient", "isWevoAuthIntentMode",
      "stationStillCharging", "isWaitingForAuthorize", "chargerReportsVehicle",
      "isScheduleBlocked", "idleEndMs", "idleOpenMatchesStation", "savedSessionMatchesCharge",
      "isOwnerPeakNow", "wevoStateHint", "C",
      `${fileSrc}\nreturn deriveWevoPanelView;`
    )(
      openForLiveStation, isSelfClient, isWevoAuthIntentMode,
      isActuallyCharging, isWaitingForAuthorize, chargerReportsVehicle,
      isScheduleBlocked, idleEndMs, idleOpenMatchesStation, savedSessionMatchesCharge,
      isOwnerPeakNow, wevoStateHint, Creal
    );
    const view = deriveWevoPanelView({
      state, sessions, openSess, clients, cid, authIntent, authBusy, nowMs: undefined
    });
    // authBtnLabel נבנה כאן מעץ ה־createElement, בדיוק כפי שהפאנל בונה
    // אותו מ־authBtnKind — כדי שקריאת המתאר ב־derive() לא תשתנה.
    const authBtnLabel = view.authBtnKind.busy
      ? React.createElement(React.Fragment, null, React.createElement(Spinner, {
        s: 15,
        style: { borderTopColor: "#fff", borderColor: "rgba(255,255,255,0.35)" }
      }), view.authBtnKind.premium ? " מאשר פרימיום ב-Wevo..." : " מאשר...")
      : React.createElement(React.Fragment, null, React.createElement(Icon, {
        n: "check",
        s: 16
      }), view.authBtnKind.premium ? " אשר טעינת פרימיום" : " אשר טעינה (Wevo)");
    return { ...view, authBtnLabel };
  };
}

const deriveRaw = loadDerivePanelView();

// מתאר כפתור האישור מתוך עץ התווית האמיתי: busy = יש Spinner;
// premium = נוסח פרימיום מופיע בטקסט. אחרי החילוץ — authBtnKind של
// deriveWevoPanelView ישירות.
function authBtnKind(label) {
  const types = [];
  const texts = [];
  (function walk(n) {
    if (n == null) return;
    if (typeof n === "string") { texts.push(n); return; }
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (typeof n === "object") { types.push(n.type); walk(n.children); }
  })(label);
  return { kind: { busy: types.includes("Spinner"), premium: texts.join("").includes("פרימיום") }, text: texts.join("") };
}

// ראשון 20.12.2026, 12:00 שעון ישראל — יום חול, לא שיא, ברירת מחדל למי
// שלא אכפת לו מהשעון.
const DEFAULT_NOW = new Date(2026, 11, 20, 12, 0).getTime();

function derive(input = {}, nowMs = DEFAULT_NOW) {
  const {
    openSess = [], state = null, sessions = [], clients = [],
    cid = "", authIntent = null, authBusy = false
  } = input;
  const out = deriveRaw(
    openSess, state, sessions, clients, cid, authIntent, authBusy,
    openForLiveStationReal, isSelfClient, isWevoAuthIntentMode,
    // שתי הכריכות המקומיות של הרכיב, משוחזרות בדיוק:
    // isActuallyCharging = stationStillCharging; isWaitingForAuthorize =
    // הגלובל מה־lib עם ה־sessions של הרכיב.
    st => stationStillCharging(st),
    st => isWaitingForAuthorizeLib(st, sessions),
    chargerReportsVehicle,
    st => isScheduleBlockedLib(st, nowMs),
    idleEndMs, idleOpenMatchesStation, savedSessionMatchesCharge,
    liveChargeEstimateStub,
    () => isOwnerPeakAtReal(new Date(nowMs)),
    wevoStateHintReal,
    ReactStub, "Spinner", "Icon"
  );
  const btn = authBtnKind(out.authBtnLabel);
  out.authBtnKind = btn.kind;
  out.authBtnText = btn.text;
  return out;
}

// ── פיקסצ׳רים ───────────────────────────────────────────────────────────────
const SELF = { id: "c-self", name: "עדן עצמי 🔒", self: true };
const SELF_BY_NAME = { id: "c-selfname", name: "עדן עצמי" }; // בלי self:true — שם בלבד
const EDEN_PLAIN = { id: "c-eden", name: "עדן" };            // "עדן" לבדו אינו עצמי
const AVI = { id: "c-avi", name: "אבי" };
const BENI = { id: "c-beni", name: "בני" };
const CLIENTS = [SELF, SELF_BY_NAME, EDEN_PLAIN, AVI, BENI];

describe("שפיות סביבה (האפיון מניח שעון ישראל כמו test:unit)", () => {
  it("20.12.2026 הוא יום ראשון, 25.12 שישי, 26.12 שבת", () => {
    assert.equal(new Date(2026, 11, 20).getDay(), 0);
    assert.equal(new Date(2026, 11, 25).getDay(), 5);
    assert.equal(new Date(2026, 11, 26).getDay(), 6);
  });
});

// ── (א) שרשרת דגלי הכוונה ──────────────────────────────────────────────────
describe("(א) דגלי כוונה: mode × התאמת cid × לקוח־עצמי", () => {
  const MODES = ["offpeak-preauth", "full-now", "first-auth"];
  for (const mode of MODES) {
    for (const match of [true, false]) {
      for (const selfSel of [true, false]) {
        it(`mode=${mode} | התאמה=${match} | עצמי=${selfSel}`, () => {
          const cid = selfSel ? SELF.id : AVI.id;
          const clientId = match ? cid : (selfSel ? AVI.id : BENI.id);
          const out = derive({ clients: CLIENTS, cid, authIntent: { clientId, mode } });
          assert.equal(out.intentArmed, true);
          assert.equal(out.isSelfSelected, selfSel);
          const active = match && !selfSel;
          assert.equal(out.intentActive, active);
          assert.equal(out.isOffPeakIntent, active && mode === "offpeak-preauth");
          assert.equal(out.isFullIntent, active && mode === "full-now");
          assert.equal(out.isFirstAuthIntent, active && mode === "first-auth");
          assert.equal(out.noPremiumIntent, active && mode !== "full-now");
        });
      }
    }
  }

  it("כוונה לא חמושה (בלי כוונה / mode לא תקין / בלי clientId) — כל השרשרת כבויה", () => {
    const badIntents = [
      null, undefined,
      { clientId: "c-avi", mode: "bogus" },
      { mode: "full-now" },
      { clientId: "", mode: "full-now" },
      { clientId: null, mode: "first-auth" }
    ];
    for (const authIntent of badIntents) {
      const out = derive({ clients: CLIENTS, cid: "c-avi", authIntent });
      assert.equal(out.intentArmed, false, JSON.stringify(authIntent));
      assert.equal(out.intentActive, false);
      assert.equal(out.isOffPeakIntent, false);
      assert.equal(out.isFullIntent, false);
      assert.equal(out.isFirstAuthIntent, false);
      assert.equal(out.noPremiumIntent, false);
    }
  });

  it("כוונה חמושה אבל cid ריק — armed=true, active=false", () => {
    const out = derive({ clients: CLIENTS, cid: "", authIntent: { clientId: "c-avi", mode: "full-now" } });
    assert.equal(out.intentArmed, true);
    assert.equal(out.intentActive, false);
  });
});

// ── (ב) peakNow על גבולות החלון ────────────────────────────────────────────
describe("(ב) peakNow — חלון שיא הבעלים עם nowMs מקובע (ברירת מחדל 17:00–23:00)", () => {
  const at = (day, h, m) => new Date(2026, 11, day, h, m).getTime();
  const cases = [
    [at(20, 16, 59), false, "ראשון 16:59 — דקה לפני תחילת החלון"],
    [at(20, 17, 0), true, "ראשון 17:00 — תחילת החלון (כולל)"],
    [at(20, 22, 59), true, "ראשון 22:59 — דקה לפני סוף החלון"],
    [at(20, 23, 0), false, "ראשון 23:00 — סוף החלון (לא כולל)"],
    [at(20, 12, 0), false, "ראשון 12:00 — צהרי יום חול"],
    [at(24, 18, 0), true, "חמישי 18:00 — בתוך החלון"],
    [at(25, 18, 0), false, "שישי 18:00 — בתוך החלון אבל פטור"],
    [at(26, 18, 0), false, "שבת 18:00 — בתוך החלון אבל פטור"]
  ];
  for (const [nowMs, expected, label] of cases) {
    it(label, () => {
      assert.equal(derive({}, nowMs).peakNow, expected);
    });
  }
});

// ── (ג) scheduleBlocked ─────────────────────────────────────────────────────
describe("(ג) scheduleBlocked ו־scheduleBlockedFullIntent", () => {
  it("ענף רגיל — inWindow נתון", () => {
    assert.equal(derive({ state: { state: "Available", delayCharge: true, inWindow: false } }).scheduleBlocked, true);
    assert.equal(derive({ state: { state: "Available", delayCharge: true, inWindow: true } }).scheduleBlocked, false);
    assert.equal(derive({ state: { state: "Available", delayCharge: false, inWindow: false } }).scheduleBlocked, false);
    assert.equal(derive({ state: { state: "Available", inWindow: false } }).scheduleBlocked, false);
    assert.equal(derive({ state: null }).scheduleBlocked, false);
  });

  it("ענף נפילה — inWindow חסר, חלון חוצה־חצות 22:00–07:00, על הגבולות", () => {
    const st = { state: "Available", delayCharge: true, offPeakStartTime: 22 * 3600, offPeakEndTime: 7 * 3600 };
    const at = (day, h, m) => new Date(2026, 11, day, h, m).getTime();
    assert.equal(derive({ state: st }, at(20, 21, 59)).scheduleBlocked, true, "לפני תחילת החלון");
    assert.equal(derive({ state: st }, at(20, 22, 0)).scheduleBlocked, false, "תחילת החלון (כולל)");
    assert.equal(derive({ state: st }, at(20, 23, 30)).scheduleBlocked, false, "בתוך החלון");
    assert.equal(derive({ state: st }, at(21, 6, 59)).scheduleBlocked, false, "אחרי חצות, לפני סוף החלון");
    assert.equal(derive({ state: st }, at(21, 7, 0)).scheduleBlocked, true, "סוף החלון (לא כולל)");
    assert.equal(derive({ state: st }, at(21, 12, 0)).scheduleBlocked, true, "אמצע היום");
  });

  it("ענף נפילה בלי שדות חלון בכלל — לא חסום", () => {
    assert.equal(derive({ state: { state: "Available", delayCharge: true } }).scheduleBlocked, false);
  });

  it("scheduleBlockedFullIntent — רק full פעיל + חסום + בלי boost", () => {
    const blocked = { state: "Preparing", delayCharge: true, inWindow: false };
    const full = { clients: CLIENTS, cid: "c-avi", authIntent: { clientId: "c-avi", mode: "full-now" } };
    assert.equal(derive({ ...full, state: blocked }).scheduleBlockedFullIntent, true);
    assert.equal(derive({ ...full, state: { ...blocked, isBoost: true } }).scheduleBlockedFullIntent, false);
    const offpeak = { clients: CLIENTS, cid: "c-avi", authIntent: { clientId: "c-avi", mode: "offpeak-preauth" } };
    assert.equal(derive({ ...offpeak, state: blocked }).scheduleBlockedFullIntent, false);
    assert.equal(derive({ state: blocked }).scheduleBlockedFullIntent, false);
  });
});

// ── (ד) phase של הרינדור ────────────────────────────────────────────────────
describe("(ד) phase של הרינדור (שורה 743 — לא ה־phase של refresh בשורה 234)", () => {
  const cases = [
    [{ state: "Charging", rateKw: 7 }, "charging", true, false],
    [{ state: "SuspendedEV" }, "charging", true, false],
    [{ state: "SuspendedEVSE" }, "charging", true, false],
    [{ state: "Preparing" }, "preparing", false, true],
    [{ state: "Occupied" }, "preparing", false, true],
    [{ state: "Reserved" }, "preparing", false, true],
    [{ state: "Finishing" }, "finishing", false, false],
    [{ state: "Finishing", waitingAuthorize: true }, "finishing", false, false],
    [{ state: "Available" }, "idle", false, false],
    [{ state: "Available", waitingAuthorize: true }, "idle", false, false],
    [{ state: "Suspended" }, "suspended", false, false],
    [{ state: "Faulted" }, "idle", false, false],
    [null, "idle", false, false]
  ];
  for (const [state, phase, chargingNow, waitingAuth] of cases) {
    it(`state=${state ? state.state : state} → phase=${phase}`, () => {
      const out = derive({ state });
      assert.equal(out.phase, phase);
      assert.equal(out.chargingNow, chargingNow);
      assert.equal(out.waitingAuth, waitingAuth);
      // alreadyAuthorized הוא chargingNow בדיוק (הערת הקוד: "רק כשבאמת בטעינה")
      assert.equal(out.alreadyAuthorized, chargingNow);
    });
  }

  it("Preparing שהרכב בו מדוכא בגלל טעינה שמורה — waitingAuth=false ו־phase=idle", () => {
    const out = derive({
      state: { state: "Preparing", transactionId: "T5", rateKw: 0 },
      sessions: [{ id: "s1", transactionId: "T5", totalEnergyKwh: 10, totalCost: 5 }]
    });
    assert.equal(out.vehicleNow, false);
    assert.equal(out.waitingAuth, false);
    assert.equal(out.phase, "idle");
  });

  it("צבעי הכרטיס לפי קבוצת המצב", () => {
    const charging = derive({ state: { state: "Charging", rateKw: 7 } });
    assert.deepEqual([charging.color, charging.bg, charging.border], ["#065f46", "#ecfdf5", "#6ee7b7"]);
    const waiting = derive({ state: { state: "Preparing" } });
    assert.deepEqual([waiting.color, waiting.bg, waiting.border], ["#b45309", "#fffbeb", "#fcd34d"]);
    const idle = derive({ state: { state: "Available" } });
    assert.deepEqual([idle.color, idle.bg, idle.border], ["#334155", "#f8fafc", "#cbd5e1"]);
  });
});

// ── vehicleNow / hint / powerKw ─────────────────────────────────────────────
describe("vehicleNow / hint / powerKw", () => {
  it("Charging מהיר — רכב נוכח, אין hint, powerKw מהמדינה", () => {
    const out = derive({ state: { state: "Charging", rateKw: 7 } });
    assert.equal(out.vehicleNow, true);
    assert.equal(out.hint, "");
    assert.equal(out.powerKw, 7);
  });

  it("Charging איטי (0.8kW) — hint מהירות נמוכה", () => {
    const out = derive({ state: { state: "Charging", rateKw: 0.8 } });
    assert.equal(out.vehicleNow, true);
    assert.equal(out.hint, "מהירות נמוכה — הרכב, הקצאה או השהיה מגבילים הספק כרגע.");
  });

  it("Preparing — hint ממתין לאישור; SuspendedEV — hint מושהה מצד הרכב", () => {
    assert.equal(derive({ state: { state: "Preparing" } }).hint, "רכב מחובר — ממתין לאישור טעינה במטען.");
    assert.equal(derive({ state: { state: "SuspendedEV" } }).hint, "מושהה מצד הרכב (סוללה מלאה / הגבלת רכב).");
  });

  it("בלי רכב — hint תמיד ריק (גם Faulted: הענף ב־wevoStateHint לא נגיש דרך הפאנל)", () => {
    assert.equal(derive({ state: { state: "Faulted" } }).hint, "");
    assert.equal(derive({ state: { state: "Available" } }).hint, "");
    assert.equal(derive({ state: null }).hint, "");
  });

  it("powerKw — מחרוזת מומרת למספר; null/חסר → 0", () => {
    assert.equal(derive({ state: { state: "Charging", rateKw: "7.4" } }).powerKw, 7.4);
    assert.equal(derive({ state: { state: "Charging", rateKw: null } }).powerKw, 0);
    assert.equal(derive({ state: { state: "Charging" } }).powerKw, 0);
  });
});

// ── (ה) idleOpens ו־savedEcho ───────────────────────────────────────────────
describe("(ה) idleOpens ו־savedEcho", () => {
  const END = "2026-12-20T10:30";
  const chargingSt = { state: "Charging", transactionId: "T1", rateKw: 7, plugInTime: "2026-12-20T11:00" };
  const idleMatch = { id: "i1", clientId: "c-avi", source: "wevo-live", wevoTxnId: "T1", chargeEndedAt: END };

  it("open תואם־תחנה שסיים ולא נותק — נכנס ל־idleOpens", () => {
    const out = derive({ state: chargingSt, openSess: [idleMatch] });
    assert.deepEqual(out.idleOpens.map(o => o.id), ["i1"]);
  });

  it("txn אחר / plugOutAt קיים / בלי זמן סיום — בחוץ", () => {
    const out = derive({
      state: chargingSt,
      openSess: [
        idleMatch,
        { ...idleMatch, id: "i2", wevoTxnId: "T2" },
        { ...idleMatch, id: "i3", plugOutAt: "2026-12-20T10:45" },
        { id: "i4", clientId: "c-avi", source: "wevo-live", wevoTxnId: "T1" }
      ]
    });
    assert.deepEqual(out.idleOpens.map(o => o.id), ["i1"]);
  });

  it("open בלי txn מול תחנה עם txn — לא תואם; ובלי txn משני הצדדים — לפי פער חיבור", () => {
    // לחי יש txn ול־open אין — idleOpenMatchesStation דורש שוויון txn כשאחד קיים
    const noTxnOpen = { id: "i8", clientId: "c-avi", source: "wevo-live", chargeEndedAt: END, plugInAt: "2026-12-20T10:55" };
    assert.deepEqual(derive({ state: chargingSt, openSess: [noTxnOpen] }).idleOpens, []);
    // בלי txn בכלל: חיבור ישן (>30 דק׳ לפני החיבור הנוכחי) — ישן, בחוץ;
    // חיבור קרוב (10 דק׳) — בפנים
    const stNoTxn = { state: "Charging", rateKw: 7, plugInTime: "2026-12-20T11:00" };
    const stale = { id: "i9", clientId: "c-avi", source: "wevo-live", chargeEndedAt: END, plugInAt: "2026-12-20T08:00" };
    const fresh = { id: "i10", clientId: "c-avi", source: "wevo-live", chargeEndedAt: END, plugInAt: "2026-12-20T10:50" };
    assert.deepEqual(derive({ state: stNoTxn, openSess: [stale] }).idleOpens, []);
    assert.deepEqual(derive({ state: stNoTxn, openSess: [fresh] }).idleOpens.map(o => o.id), ["i10"]);
  });

  it("בלי רכב בעמדה — idleOpens ריק גם אם יש open תואם", () => {
    assert.deepEqual(derive({ state: { state: "Available" }, openSess: [idleMatch] }).idleOpens, []);
  });

  it("savedEcho — טעינה שכבר נשמרה (אותו txn) כשהרכב לא מדווח — true", () => {
    const out = derive({
      state: { state: "Available", transactionId: "T5", totalEnergyKwh: 12, totalCost: 8, plugInTime: "2026-12-20T10:00" },
      sessions: [{ id: "s1", transactionId: "T5" }]
    });
    assert.equal(out.vehicleNow, false);
    assert.equal(out.savedEcho, true);
  });

  it("savedEcho — התאמה בלי txn: אותו קוט״ש + סכום + זמן קרוב — true", () => {
    const out = derive({
      state: { state: "Available", totalEnergyKwh: 12, totalCost: 8, plugInTime: "2026-12-20T10:00" },
      sessions: [{ id: "s1", totalEnergyKwh: 12, totalCost: 8, date: "2026-12-20T10:05" }]
    });
    assert.equal(out.savedEcho, true);
  });

  it("savedEcho — רכב מדווח עכשיו, או session לא תואם — false", () => {
    const charging = derive({
      state: { state: "Charging", transactionId: "T5", rateKw: 7, totalEnergyKwh: 12, totalCost: 8 },
      sessions: [{ id: "s1", transactionId: "T5" }]
    });
    assert.equal(charging.vehicleNow, true);
    assert.equal(charging.savedEcho, false);
    const noMatch = derive({
      state: { state: "Available", transactionId: "T5", totalEnergyKwh: 12, totalCost: 8, plugInTime: "2026-12-20T10:00" },
      sessions: [{ id: "s1", transactionId: "T6" }]
    });
    assert.equal(noMatch.savedEcho, false);
  });
});

// ── linkedOpen ──────────────────────────────────────────────────────────────
describe("linkedOpen — שיוך ה־open החי (openForLiveStation האמיתי)", () => {
  const orphan = { id: "o1", clientId: "c-avi", source: "wevo-live" };
  const withTxn = { id: "o2", clientId: "c-avi", source: "wevo-live", wevoTxnId: "T1" };

  it("בלי state ובלי opens — null", () => {
    assert.equal(derive({ state: null, openSess: [] }).linkedOpen, null);
  });

  it("בלי state: orphan יחיד נבחר; שני orphans — null; יחיד עם txn — null", () => {
    assert.equal(derive({ state: null, openSess: [orphan] }).linkedOpen, orphan);
    assert.equal(derive({ state: null, openSess: [orphan, { ...orphan, id: "o9" }] }).linkedOpen, null);
    assert.equal(derive({ state: null, openSess: [withTxn] }).linkedOpen, null);
  });

  it("Charging עם אותו txn — נבחר, גם אם כבר סומן readyToComplete", () => {
    const st = { state: "Charging", transactionId: "T1", rateKw: 7 };
    assert.equal(derive({ state: st, openSess: [withTxn] }).linkedOpen, withTxn);
    const ready = { ...withTxn, readyToComplete: true };
    assert.equal(derive({ state: st, openSess: [ready] }).linkedOpen, ready);
  });

  it("Preparing עם txn אחר — null (לא ממזגים טעינה ישנה לחיבור חדש)", () => {
    assert.equal(derive({ state: { state: "Preparing", transactionId: "T9" }, openSess: [withTxn] }).linkedOpen, null);
  });

  it("Finishing — open פעיל יחיד נבחר גם עם txn שונה; שניים — null", () => {
    const st = { state: "Finishing", transactionId: "T9" };
    assert.equal(derive({ state: st, openSess: [withTxn] }).linkedOpen, withTxn);
    assert.equal(derive({ state: st, openSess: [withTxn, { ...withTxn, id: "o3", wevoTxnId: "T2" }] }).linkedOpen, null);
  });

  it("open שכבר הסתיים (readyToComplete) לא נבחר כשהתחנה רק מחוברת", () => {
    const done = { ...orphan, readyToComplete: true };
    assert.equal(derive({ state: { state: "Preparing" }, openSess: [done] }).linkedOpen, null);
  });
});

// ── selectedClient / assignName ─────────────────────────────────────────────
describe("selectedClient / isSelfSelected / assignName", () => {
  it("cid לא קיים — selectedClient=null ו־assignName=null", () => {
    const out = derive({ clients: CLIENTS, cid: "c-ghost" });
    assert.equal(out.selectedClient, null);
    assert.equal(out.isSelfSelected, false);
    assert.equal(out.assignName, null);
  });

  it("עצמי לפי שם בלבד (בלי self:true) — true; השם 'עדן' לבדו — false", () => {
    assert.equal(derive({ clients: CLIENTS, cid: "c-selfname" }).isSelfSelected, true);
    assert.equal(derive({ clients: CLIENTS, cid: "c-eden" }).isSelfSelected, false);
  });

  it("assignName — נופל לשם הנבחר; linkedOpen גובר; clientId לא מוכר — undefined", () => {
    assert.equal(derive({ clients: CLIENTS, cid: "c-avi" }).assignName, "אבי");
    const st = { state: "Charging", transactionId: "T1", rateKw: 7 };
    const openBeni = { id: "o2", clientId: "c-beni", source: "wevo-live", wevoTxnId: "T1" };
    assert.equal(derive({ clients: CLIENTS, cid: "c-avi", state: st, openSess: [openBeni] }).assignName, "בני");
    const openGhost = { id: "o3", clientId: "c-ghost", source: "wevo-live", wevoTxnId: "T1" };
    assert.equal(derive({ clients: CLIENTS, cid: "c-avi", state: st, openSess: [openGhost] }).assignName, undefined);
  });
});

// ── authBtnKind ─────────────────────────────────────────────────────────────
describe("authBtnKind — מתאר כפתור האישור (במקום authBtnLabel ה־JSX)", () => {
  const at = (h, m) => new Date(2026, 11, 20, h, m).getTime(); // יום ראשון

  it("busy → spinner, בשיא ומחוץ לשיא", () => {
    assert.deepEqual(derive({ authBusy: true }, at(12, 0)).authBtnKind, { busy: true, premium: false });
    assert.deepEqual(derive({ authBusy: true }, at(18, 0)).authBtnKind, { busy: true, premium: true });
  });

  it("לא־busy + שיא → נוסח פרימיום; לא־busy + לא־שיא → נוסח רגיל", () => {
    const peak = derive({ authBusy: false }, at(18, 0));
    assert.deepEqual(peak.authBtnKind, { busy: false, premium: true });
    assert.match(peak.authBtnText, /אשר טעינת פרימיום/);
    const off = derive({ authBusy: false }, at(12, 0));
    assert.deepEqual(off.authBtnKind, { busy: false, premium: false });
    assert.match(off.authBtnText, /אשר טעינה \(Wevo\)/);
  });

  it("busy — טקסט ה־spinner עצמו מתחלף לפי שיא (המתאר שומר את שני הדגלים בנפרד)", () => {
    assert.match(derive({ authBusy: true }, at(18, 0)).authBtnText, /מאשר פרימיום/);
    assert.match(derive({ authBusy: true }, at(12, 0)).authBtnText, /מאשר\.\.\./);
  });
});
