import fs from "fs";
import os from "os";
import path from "path";
import { spawnSync } from "child_process";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");

/** חלקי lib/ev-money לפי סדר הבאנדל: core ראשון, ואז תחומים בסדר רשימת הפיצול. */
const MONEY_PARTS = [
  "lib/ev-money-core.mjs",
  "lib/ev-payments.mjs",
  "lib/ev-policy.mjs",
  "lib/ev-pricing.mjs",
  "lib/ev-opens.mjs",
  "lib/ev-timeline.mjs",
  "lib/ev-matching.mjs",
  "lib/ev-misc.mjs"
];

function bundleMoneyLib() {
  const partNames = new Set(MONEY_PARTS.map(p => path.basename(p)));
  const bodies = MONEY_PARTS.map(rel => {
    const raw = fs.readFileSync(path.join(root, rel), "utf8");
    // שורות import בין־חלקים מוסרות (בבאנדל הכול סקופ אחד); import של קובץ
    // שאינו חלק מוכר מפיל את הבנייה — כדי שחלק חדש לא יחמוק מהרשימה בשקט.
    const noImports = raw.replace(/^import\s+[^\n]*$/gm, line => {
      const m = line.match(/from\s+["']([^"']+)["']/);
      if (!m || !partNames.has(path.basename(m[1]))) {
        throw new Error(`bundleMoneyLib: import לא מוכר ב־${rel}: ${line.trim()}`);
      }
      return "";
    });
    return noImports
      .replace(/^export\s+/gm, "")
      .replace(/\nexport\s*\{[\s\S]*?\};?\s*$/m, "\n");
  });
  const body = bodies.join("\n");
  return `/* === lib/ev-money (injected) === */
var __EV_MONEY__ = (function () {
${body}
  return {
    METHODS: METHODS,
    PAYMENT_METHOD_OPTIONS: PAYMENT_METHOD_OPTIONS,
    DEFAULT_PAYMENT_METHOD: DEFAULT_PAYMENT_METHOD,
    DUPLICATE_SAVE_WINDOW_MS: DUPLICATE_SAVE_WINDOW_MS,
    DUPLICATE_DEDUP_WINDOW_MS: DUPLICATE_DEDUP_WINDOW_MS,
    SAME_CHARGE_WINDOW_MS: SAME_CHARGE_WINDOW_MS,
    hasDebt: hasDebt,
    hasCredit: hasCredit,
    isSelfClient: isSelfClient,
    isUnassignedClient: isUnassignedClient,
    unassignedClientIds: unassignedClientIds,
    UNASSIGNED_CLIENT_ID: UNASSIGNED_CLIENT_ID,
    knownCarPatchForName: knownCarPatchForName,
    mergeByIdPreferNewer: mergeByIdPreferNewer,
    normalizePayments: normalizePayments,
    dedupeDuplicatePayments: dedupeDuplicatePayments,
    findRecentDuplicatePayment: findRecentDuplicatePayment,
    findSameDayDuplicatePayment: findSameDayDuplicatePayment,
    validatePaymentInput: validatePaymentInput,
    canSaveNewPayment: canSaveNewPayment,
    clientBalance: clientBalance,
    buildClientLedger: buildClientLedger,
    isDangerousEmptyCloudSnap: isDangerousEmptyCloudSnap,
    buildCloudSnapFromParts: buildCloudSnapFromParts,
    isBillingPremiumAt: isBillingPremiumAt,
    peakOverlapMinutes: peakOverlapMinutes,
    ownerPeakOverlapMinutes: ownerPeakOverlapMinutes,
    ownerPeakWindowFor: ownerPeakWindowFor,
    calcSessionWithConfig: calcSessionWithConfig,
    billingPremiumWindow: billingPremiumWindow,
    billingWindowStatus: billingWindowStatus,
    sessionShiftSaving: sessionShiftSaving,
    monthlyShiftSavings: monthlyShiftSavings,
    timelinePoints: timelinePoints,
    pointAt: pointAt,
    pickMaxBillWindowWithConfig: pickMaxBillWindowWithConfig,
    isChargeTimelineRelevant: isChargeTimelineRelevant,
    BILLING_PREMIUM_START_H: BILLING_PREMIUM_START_H,
    BILLING_PREMIUM_END_H: BILLING_PREMIUM_END_H,
    authorizeShouldConfirmPremium: authorizeShouldConfirmPremium,
    isOffPeakPreauthQueuedOk: isOffPeakPreauthQueuedOk,
    isWevoAuthIntentMode: isWevoAuthIntentMode,
    normalizeWevoAuthIntent: normalizeWevoAuthIntent,
    authRetryDelayMs: authRetryDelayMs,
    AUTH_MAX_ATTEMPTS: AUTH_MAX_ATTEMPTS,
    isScheduleBlocked: isScheduleBlocked,
    offPeakWindowLabel: offPeakWindowLabel,
    wevoOpenTxnId: wevoOpenTxnId,
    isActiveWevoOpen: isActiveWevoOpen,
    findMatchingWevoOpen: findMatchingWevoOpen,
    listConflictingWevoOpens: listConflictingWevoOpens,
    validChargeEndMs: validChargeEndMs,
    wevoOpenLooksFinished: wevoOpenLooksFinished,
    shouldCloseStaleWevoOpen: shouldCloseStaleWevoOpen,
    repairWevoOpenRecord: repairWevoOpenRecord,
    shouldShowNotifyEnable: shouldShowNotifyEnable,
    finalWevoFetchCanClose: finalWevoFetchCanClose,
    openFollowsLiveCharge: openFollowsLiveCharge,
    findChargeStillOnStation: findChargeStillOnStation,
    pickFinishedWevoTx: pickFinishedWevoTx,
    stationStillCharging: stationStillCharging,
    isWaitingForAuthorize: isWaitingForAuthorize,
    pickLiveChargeEndMs: pickLiveChargeEndMs,
    mergeWatchEvents: mergeWatchEvents,
    preferLiveStamps: preferLiveStamps,
    monthlyCollection: monthlyCollection,
    clientMonthlySummary: clientMonthlySummary,
    resolveChargeTimeline: resolveChargeTimeline,
    isUsableStationSample: isUsableStationSample,
    holdLiveStation: holdLiveStation,
    openChargeStatus: openChargeStatus,
    chargeTxnId: chargeTxnId,
    savedSessionMatchesCharge: savedSessionMatchesCharge,
    openIsFinishedPending: openIsFinishedPending,
    shouldDiscardOpen: shouldDiscardOpen,
    dropOpensAlreadySaved: dropOpensAlreadySaved,
    chargerReportsVehicle: chargerReportsVehicle,
    dedupeSessionsByTxn: dedupeSessionsByTxn,
    routeNotifyClick: routeNotifyClick,
    parseManualTimeHHMM: parseManualTimeHHMM,
    combineDateWithTime: combineDateWithTime,
    manualEndDateTime: manualEndDateTime,
    wevoTxTimeMs: wevoTxTimeMs,
    uncataloguedTxKey: uncataloguedTxKey,
    wevoTxIsClosed: wevoTxIsClosed,
    UNCATALOGUED_SINCE_MS: UNCATALOGUED_SINCE_MS,
    findUncataloguedCharges: findUncataloguedCharges,
    wevoTxToOpenSession: wevoTxToOpenSession,
    findDuplicateSuspect: findDuplicateSuspect,
    duplicateSuspectLabel: duplicateSuspectLabel,
    duplicateAssignDecision: duplicateAssignDecision,
    assignedChargeArchiveEntry: assignedChargeArchiveEntry,
    waChargeMessage: waChargeMessage,
    waDebtPing: waDebtPing,
    waMonthlySummary: waMonthlySummary,
    fictionalBilledDisplay: fictionalBilledDisplay
  };
})();
var METHODS = __EV_MONEY__.METHODS;
var PAYMENT_METHOD_OPTIONS = __EV_MONEY__.PAYMENT_METHOD_OPTIONS;
var DEFAULT_PAYMENT_METHOD = __EV_MONEY__.DEFAULT_PAYMENT_METHOD;
var DUPLICATE_SAVE_WINDOW_MS = __EV_MONEY__.DUPLICATE_SAVE_WINDOW_MS;
var DUPLICATE_DEDUP_WINDOW_MS = __EV_MONEY__.DUPLICATE_DEDUP_WINDOW_MS;
var SAME_CHARGE_WINDOW_MS = __EV_MONEY__.SAME_CHARGE_WINDOW_MS;
var hasDebt = __EV_MONEY__.hasDebt;
var hasCredit = __EV_MONEY__.hasCredit;
var isSelfClient = __EV_MONEY__.isSelfClient;
var isUnassignedClient = __EV_MONEY__.isUnassignedClient;
var unassignedClientIds = __EV_MONEY__.unassignedClientIds;
var UNASSIGNED_CLIENT_ID = __EV_MONEY__.UNASSIGNED_CLIENT_ID;
var BILLING_PREMIUM_START_H = __EV_MONEY__.BILLING_PREMIUM_START_H;
var BILLING_PREMIUM_END_H = __EV_MONEY__.BILLING_PREMIUM_END_H;
var knownCarPatchForName = __EV_MONEY__.knownCarPatchForName;
var mergeByIdPreferNewer = __EV_MONEY__.mergeByIdPreferNewer;
var normalizePayments = __EV_MONEY__.normalizePayments;
var dedupeDuplicatePayments = __EV_MONEY__.dedupeDuplicatePayments;
var findRecentDuplicatePayment = __EV_MONEY__.findRecentDuplicatePayment;
var findSameDayDuplicatePayment = __EV_MONEY__.findSameDayDuplicatePayment;
var validatePaymentInput = __EV_MONEY__.validatePaymentInput;
var canSaveNewPayment = __EV_MONEY__.canSaveNewPayment;
var clientBalance = __EV_MONEY__.clientBalance;
var buildClientLedger = __EV_MONEY__.buildClientLedger;
var isDangerousEmptyCloudSnap = __EV_MONEY__.isDangerousEmptyCloudSnap;
var buildCloudSnapFromParts = __EV_MONEY__.buildCloudSnapFromParts;
var isBillingPremiumAt = __EV_MONEY__.isBillingPremiumAt;
var peakOverlapMinutes = __EV_MONEY__.peakOverlapMinutes;
var ownerPeakOverlapMinutes = __EV_MONEY__.ownerPeakOverlapMinutes;
var ownerPeakWindowFor = __EV_MONEY__.ownerPeakWindowFor;
var calcSessionWithConfig = __EV_MONEY__.calcSessionWithConfig;
var billingPremiumWindow = __EV_MONEY__.billingPremiumWindow;
var billingWindowStatus = __EV_MONEY__.billingWindowStatus;
var sessionShiftSaving = __EV_MONEY__.sessionShiftSaving;
var monthlyShiftSavings = __EV_MONEY__.monthlyShiftSavings;
var timelinePoints = __EV_MONEY__.timelinePoints;
var pointAt = __EV_MONEY__.pointAt;
var pickMaxBillWindowWithConfig = __EV_MONEY__.pickMaxBillWindowWithConfig;
var isChargeTimelineRelevant = __EV_MONEY__.isChargeTimelineRelevant;
var authorizeShouldConfirmPremium = __EV_MONEY__.authorizeShouldConfirmPremium;
var isOffPeakPreauthQueuedOk = __EV_MONEY__.isOffPeakPreauthQueuedOk;
var isWevoAuthIntentMode = __EV_MONEY__.isWevoAuthIntentMode;
var normalizeWevoAuthIntent = __EV_MONEY__.normalizeWevoAuthIntent;
var authRetryDelayMs = __EV_MONEY__.authRetryDelayMs;
var AUTH_MAX_ATTEMPTS = __EV_MONEY__.AUTH_MAX_ATTEMPTS;
var isScheduleBlocked = __EV_MONEY__.isScheduleBlocked;
var offPeakWindowLabel = __EV_MONEY__.offPeakWindowLabel;
var wevoOpenTxnId = __EV_MONEY__.wevoOpenTxnId;
var isActiveWevoOpen = __EV_MONEY__.isActiveWevoOpen;
var findMatchingWevoOpen = __EV_MONEY__.findMatchingWevoOpen;
var listConflictingWevoOpens = __EV_MONEY__.listConflictingWevoOpens;
var validChargeEndMs = __EV_MONEY__.validChargeEndMs;
var wevoOpenLooksFinished = __EV_MONEY__.wevoOpenLooksFinished;
var shouldCloseStaleWevoOpen = __EV_MONEY__.shouldCloseStaleWevoOpen;
var repairWevoOpenRecord = __EV_MONEY__.repairWevoOpenRecord;
var shouldShowNotifyEnable = __EV_MONEY__.shouldShowNotifyEnable;
var finalWevoFetchCanClose = __EV_MONEY__.finalWevoFetchCanClose;
var openFollowsLiveCharge = __EV_MONEY__.openFollowsLiveCharge;
var findChargeStillOnStation = __EV_MONEY__.findChargeStillOnStation;
var pickFinishedWevoTx = __EV_MONEY__.pickFinishedWevoTx;
var stationStillCharging = __EV_MONEY__.stationStillCharging;
var isWaitingForAuthorize = __EV_MONEY__.isWaitingForAuthorize;
var pickLiveChargeEndMs = __EV_MONEY__.pickLiveChargeEndMs;
var mergeWatchEvents = __EV_MONEY__.mergeWatchEvents;
var preferLiveStamps = __EV_MONEY__.preferLiveStamps;
var monthlyCollection = __EV_MONEY__.monthlyCollection;
var clientMonthlySummary = __EV_MONEY__.clientMonthlySummary;
var resolveChargeTimeline = __EV_MONEY__.resolveChargeTimeline;
var isUsableStationSample = __EV_MONEY__.isUsableStationSample;
var holdLiveStation = __EV_MONEY__.holdLiveStation;
var openChargeStatus = __EV_MONEY__.openChargeStatus;
var chargeTxnId = __EV_MONEY__.chargeTxnId;
var savedSessionMatchesCharge = __EV_MONEY__.savedSessionMatchesCharge;
var openIsFinishedPending = __EV_MONEY__.openIsFinishedPending;
var shouldDiscardOpen = __EV_MONEY__.shouldDiscardOpen;
var dropOpensAlreadySaved = __EV_MONEY__.dropOpensAlreadySaved;
var chargerReportsVehicle = __EV_MONEY__.chargerReportsVehicle;
var dedupeSessionsByTxn = __EV_MONEY__.dedupeSessionsByTxn;
var routeNotifyClick = __EV_MONEY__.routeNotifyClick;
var parseManualTimeHHMM = __EV_MONEY__.parseManualTimeHHMM;
var combineDateWithTime = __EV_MONEY__.combineDateWithTime;
var manualEndDateTime = __EV_MONEY__.manualEndDateTime;
var wevoTxTimeMs = __EV_MONEY__.wevoTxTimeMs;
var uncataloguedTxKey = __EV_MONEY__.uncataloguedTxKey;
var wevoTxIsClosed = __EV_MONEY__.wevoTxIsClosed;
var UNCATALOGUED_SINCE_MS = __EV_MONEY__.UNCATALOGUED_SINCE_MS;
var findUncataloguedCharges = __EV_MONEY__.findUncataloguedCharges;
var wevoTxToOpenSession = __EV_MONEY__.wevoTxToOpenSession;
var findDuplicateSuspect = __EV_MONEY__.findDuplicateSuspect;
var duplicateSuspectLabel = __EV_MONEY__.duplicateSuspectLabel;
var duplicateAssignDecision = __EV_MONEY__.duplicateAssignDecision;
var assignedChargeArchiveEntry = __EV_MONEY__.assignedChargeArchiveEntry;
var waChargeMessage = __EV_MONEY__.waChargeMessage;
var waDebtPing = __EV_MONEY__.waDebtPing;
var waMonthlySummary = __EV_MONEY__.waMonthlySummary;
var fictionalBilledDisplay = __EV_MONEY__.fictionalBilledDisplay;
/* === end lib/ev-money === */
`;
}

function bundleIdleLib() {
  const raw = fs.readFileSync(path.join(root, "lib/ev-idle.mjs"), "utf8");
  const body = raw
    .replace(/^export\s+/gm, "")
    .replace(/\nexport\s*\{[\s\S]*?\};?\s*$/m, "\n");
  return `/* === lib/ev-idle (injected) === */
var __EV_IDLE__ = (function () {
${body}
  return {
    IDLE_REMINDER_INTERVAL_MS: IDLE_REMINDER_INTERVAL_MS,
    IDLE_REPLUG_GAP_MS: IDLE_REPLUG_GAP_MS,
    idleEndMs: idleEndMs,
    shouldSendIdleReminder: shouldSendIdleReminder,
    idleReminderText: idleReminderText,
    idleWaDraftText: idleWaDraftText,
    idleOpenMatchesStation: idleOpenMatchesStation
  };
})();
var IDLE_REMINDER_INTERVAL_MS = __EV_IDLE__.IDLE_REMINDER_INTERVAL_MS;
var IDLE_REPLUG_GAP_MS = __EV_IDLE__.IDLE_REPLUG_GAP_MS;
var idleEndMs = __EV_IDLE__.idleEndMs;
var shouldSendIdleReminder = __EV_IDLE__.shouldSendIdleReminder;
var idleReminderText = __EV_IDLE__.idleReminderText;
var idleWaDraftText = __EV_IDLE__.idleWaDraftText;
var idleOpenMatchesStation = __EV_IDLE__.idleOpenMatchesStation;
/* === end lib/ev-idle === */
`;
}

function bundleTariffLib() {
  const raw = fs.readFileSync(path.join(root, "lib/ev-tariff.mjs"), "utf8");
  const body = raw
    .replace(/^export\s+/gm, "")
    .replace(/\nexport\s*\{[\s\S]*?\};?\s*$/m, "\n");
  return `/* === lib/ev-tariff (injected) === */
var __EV_TARIFF__ = (function () {
${body}
  return {
    normalizeWevoTariff: normalizeWevoTariff,
    detectOwnerTariffChange: detectOwnerTariffChange,
    resolveTariffAlert: resolveTariffAlert
  };
})();
var normalizeWevoTariff = __EV_TARIFF__.normalizeWevoTariff;
var detectOwnerTariffChange = __EV_TARIFF__.detectOwnerTariffChange;
var resolveTariffAlert = __EV_TARIFF__.resolveTariffAlert;
/* === end lib/ev-tariff === */
`;
}

function bundleHbLib() {
  // ev-hb (דיווח שגיאות דפדפן ל־Honeybadger) תלוי ב־ev-scrub (שער הניקוי) —
  // שני החלקים נצררים לאותו IIFE, באותו דפוס כמו חלקי ה־money: שורת
  // ה־import של ev-hb מוסרת רק אחרי אימות שהיא מצביעה על חלק מוכר בצרור,
  // וה־export מוסרים משני החלקים. חשוף החוצה רק את נקודת החיווט שה־src
  // קורא; שאר ה־API נבדק ביחידה מול המודול עצמו.
  const partNames = new Set(["ev-scrub.mjs", "ev-hb.mjs"]);
  const stripExports = raw => raw
    .replace(/^export\s+/gm, "")
    .replace(/\nexport\s*\{[\s\S]*?\};?\s*$/m, "\n");
  const scrubBody = stripExports(fs.readFileSync(path.join(root, "lib/ev-scrub.mjs"), "utf8"));
  const hbRaw = fs.readFileSync(path.join(root, "lib/ev-hb.mjs"), "utf8");
  const hbNoImports = hbRaw.replace(/^import\s+[^\n]*$/gm, line => {
    const m = line.match(/from\s+["']([^"']+)["']/);
    if (!m || !partNames.has(path.basename(m[1]))) {
      throw new Error(`bundleHbLib: import לא מוכר ב־lib/ev-hb.mjs: ${line.trim()}`);
    }
    return "";
  });
  const body = scrubBody + "\n" + stripExports(hbNoImports);
  return `/* === lib/ev-hb (injected) === */
var __EV_HB__ = (function () {
${body}
  return {
    initClientErrorReporting: initClientErrorReporting
  };
})();
var initClientErrorReporting = __EV_HB__.initClientErrorReporting;
/* === end lib/ev-hb === */
`;
}

/** Concatenate src/ modules in manifest order (single classic <script> bundle). */
function bundleAppSources() {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "src/manifest.json"), "utf8"));
  return manifest.order
    .map(rel => {
      const abs = path.join(root, rel);
      const check = spawnSync(process.execPath, ["--check", abs], { encoding: "utf8" });
      if (check.status !== 0) {
        console.error(`syntax error in ${rel}:\n${check.stderr || check.stdout}`);
        process.exit(1);
      }
      return fs.readFileSync(abs, "utf8");
    })
    .join("\n");
}

const money = bundleMoneyLib();
const idle = bundleIdleLib();
const tariff = bundleTariffLib();
const hb = bundleHbLib();
const app = bundleAppSources();

// חתימת גרסה: קומיט + תאריך בנייה — מוצג במסך ההגדרות כדי לדעת מה פרוס בפועל.
function appVersionBanner() {
  let commit = "unknown";
  try {
    const r = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" });
    if (r.status === 0 && r.stdout) commit = r.stdout.trim();
  } catch {}
  const builtAt = new Date().toISOString();
  return `/* === app version (injected) === */\nwindow.__APP_VERSION__ = ${JSON.stringify({ commit, builtAt })};\n`;
}
// הבאנר אינו חלק מקלט המזעור: הוא מצורף לפלט אחרי המזעור (ראו למטה).
// חותמת הגרסה היא מטא־דאטה משתנה, ואם היא נכנסת לקלט המזעור היא משפיעה על
// הקצאת שמות המזהים בכל הבאנדל (אלפבית השמות של esbuild ממוין לפי שכיחות
// תווי הקלט) ומשברת כל השוואת־בתים של הפלט. (תיקון שורשי — פריט 2, סקירת 31.12.2026.)
const rawSrc = money + "\n" + idle + "\n" + tariff + "\n" + hb + "\n" + app;

// מיניפיקציה של הבאנדל (esbuild): שמות גלובליים נשמרים, רק לוקאליים מתקצרים.
// target es2018 — לא מכניס תחביר חדש מהקלט (תאימות ספארי ישן).
const requireHere = createRequire(import.meta.url);
let transformSync = null;
try {
  ({ transformSync } = requireHere("esbuild"));
} catch {}
if (!transformSync) {
  console.error("esbuild not found — run npm install (wrangler brings it) before inject");
  process.exit(1);
}
const minified = transformSync(rawSrc, { minify: true, target: "es2018", loader: "js" }).code;
// הבאנר מצורף כאן — אחרי המזעור, לא־ממוזער, בראש הפלט ובאותו מיקום בדיוק
// כמו קודם (ראש תגית ה־script, רץ לפני כל קוד האפליקציה).
const src = appVersionBanner() + minified;
// אימות תחביר של הפלט המלא (באנר + באנדל ממוזער) לפני כתיבה לדף
const tmpBundle = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ev-bundle-")), "bundle.js");
fs.writeFileSync(tmpBundle, src);
const bundleCheck = spawnSync(process.execPath, ["--check", tmpBundle], { encoding: "utf8" });
if (bundleCheck.status !== 0) {
  console.error("minified bundle syntax check failed:\n" + (bundleCheck.stderr || bundleCheck.stdout));
  process.exit(1);
}
console.log(`bundle minified: ${rawSrc.length} -> ${minified.length} bytes`);

for (const rel of ["lib/ev-money.mjs", ...MONEY_PARTS]) {
  const checkMoney = spawnSync(process.execPath, ["--check", path.join(root, rel)], { encoding: "utf8" });
  if (checkMoney.status !== 0) {
    console.error(checkMoney.stderr || checkMoney.stdout);
    process.exit(1);
  }
}
const checkIdle = spawnSync(process.execPath, ["--check", path.join(root, "lib/ev-idle.mjs")], { encoding: "utf8" });
if (checkIdle.status !== 0) {
  console.error(checkIdle.stderr || checkIdle.stdout);
  process.exit(1);
}
const checkTariff = spawnSync(process.execPath, ["--check", path.join(root, "lib/ev-tariff.mjs")], { encoding: "utf8" });
if (checkTariff.status !== 0) {
  console.error(checkTariff.stderr || checkTariff.stdout);
  process.exit(1);
}
for (const rel of ["lib/ev-scrub.mjs", "lib/ev-hb.mjs"]) {
  const checkHb = spawnSync(process.execPath, ["--check", path.join(root, rel)], { encoding: "utf8" });
  if (checkHb.status !== 0) {
    console.error(checkHb.stderr || checkHb.stdout);
    process.exit(1);
  }
}

function inject(file) {
  const abs = path.join(root, file);
  if (!fs.existsSync(abs)) return false;
  const html = fs.readFileSync(abs, "utf8");
  const idx = html.lastIndexOf("<script>");
  const end = html.lastIndexOf("</script>");
  if (idx < 0 || end < idx) throw new Error("no script in " + file);
  const next =
    html.slice(0, idx) + "<script>\n" + src + "\n</script>" + html.slice(end + "</script>".length);
  fs.writeFileSync(abs, next);
  console.log("injected", file);
  return next;
}

// מקור אמת אחד וקובץ כניסה אחד: index.html בלבד.
inject("index.html");
