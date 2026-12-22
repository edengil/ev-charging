/**
 * src/40-wevo-sync.js — עזרי סנכרון Wevo (API, state, transactions).
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json).
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 */
// ── Wevo sync helpers ──────────────────────────────────────────────────────
// B2: ev_wevo_sync_url = גשר Wevo; ev_data_sync_url (ב־20-storage.js) = גיבוי ענן.
function wevoSyncUrl() {
  try {
    const custom = localStorage.getItem("ev_wevo_sync_url");
    if (custom) return custom;
  } catch {}
  return "/api/wevo-sync";
}

function getWevoCreds() {
  try {
    return JSON.parse(localStorage.getItem(WEVO_CREDS_KEY) || "{}");
  } catch {
    return {};
  }
}

const WEVO_AUTH_INTENT_KEY = "ev_wevo_preauth";
const WEVO_AUTH_INTENT_EVENT = "ev-wevo-auth-intent";
function getWevoAuthIntent() {
  try {
    return normalizeWevoAuthIntent(JSON.parse(localStorage.getItem(WEVO_AUTH_INTENT_KEY) || "null"));
  } catch {
    return null;
  }
}
function setWevoAuthIntent(v) {
  try {
    const next = normalizeWevoAuthIntent(v);
    if (next) localStorage.setItem(WEVO_AUTH_INTENT_KEY, JSON.stringify(next));
    else localStorage.removeItem(WEVO_AUTH_INTENT_KEY);
    try {
      window.dispatchEvent(new CustomEvent(WEVO_AUTH_INTENT_EVENT, { detail: next }));
    } catch {}
  } catch {}
}

async function wevoApi(action, extra = {}) {
  const creds = getWevoCreds();
  if (!creds.email || !creds.password) {
    const err = new Error("NO_CREDS");
    throw err;
  }
  const res = await fetch(wevoSyncUrl(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: creds.email,
      password: creds.password,
      action,
      ...extra
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `שגיאת שרת (${res.status})`);
  }
  return data;
}

/**
 * שולח רשומת התראת־שינוי־תעריף לשרת (תור ההתראות ב־/api/tariff-alert).
 * fire-and-forget מוחלט: הגוף כולו עטוף ב־try, והפונקציה לעולם לא זורקת
 * ולא מחזירה Promise נדחה — כשל בנתיב ההתראה לא מעכב ולא שובר סנכרון.
 * מסירת הרשומה מנקה את דגל הממתינה בתצורה (ownerTariffAlertPending):
 * תשובת 200 (התקבלה/כבר בתור) או 400 (פסולה לצמיתות) מנקות; כל כשל אחר
 * (רשת/5xx) משאיר את הדגל, והסנכרון הבא ישלח שוב (resolveTariffAlert).
 */
async function queueTariffChangeAlert(alert) {
  try {
    const creds = getWevoCreds();
    if (!alert || !creds.email || !creds.password) return;
    const res = await fetch("/api/tariff-alert", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: creds.email,
        password: creds.password,
        alert: { ...alert, detectedAt: Date.now() }
      })
    });
    if (res && (res.ok || res.status === 400)) {
      try {
        const pending = getConfig().ownerTariffAlertPending;
        if (pending && pending.id === alert.id) {
          persistConfig({ ownerTariffAlertPending: null });
        }
      } catch {}
    }
  } catch {}
}

let _ownerTariffBusy = false;
let _ownerTariffLastMs = 0;
/** דקות־מיום → "HH:MM" (סוף חוצה חצות מוצג כשעת היעד למחרת). */
function mhMin(min) {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
/**
 * מושך את לוח התעריפים מ־Wevo ומעדכן אוטומטית את עלויות הבעלים בלבד
 * (פיק = התעריף הגבוה בלוח, רגילה = הנמוך).
 * תעריפי הגבייה מלקוחות נשארים ידניים — לעולם לא נוגעים בהם כאן.
 * מוגבל לפעם אחת ב־5 דקות, אלא אם force=true (כפתור ההגדרות).
 * @returns {Promise<{ok:true, norm:object} | {ok:false, error:string} | null>}
 */
async function refreshOwnerCostsFromWevo(force = false) {
  if (_ownerTariffBusy) return null;
  const now = Date.now();
  if (!force && now - _ownerTariffLastMs < 5 * 60 * 1000) return null;
  _ownerTariffBusy = true;
  try {
    const data = await wevoApi("tariff");
    const norm = normalizeWevoTariff(data);
    _ownerTariffLastMs = Date.now();
    if (!norm || !norm.ok) {
      return { ok: false, error: "PARSE", norm };
    }
    const cfg = getConfig();
    const peakChanged = Math.abs(Number(cfg.ownerPeak || 0) - norm.ownerPeak) > 0.001;
    const offChanged = Math.abs(Number(cfg.ownerOff || 0) - norm.ownerOff) > 0.001;
    // חלון הפיק גם הוא של Wevo — נשמר כשהלוח מחזיר טווחים תקינים
    const winOk =
      norm.ownerPeakStartMin != null && norm.ownerPeakEndMin != null &&
      norm.ownerPeakEndMin > norm.ownerPeakStartMin && norm.ownerPeakEndMin <= 2880;
    const winChanged =
      winOk &&
      (Number(cfg.ownerPeakStartMin) !== norm.ownerPeakStartMin ||
        Number(cfg.ownerPeakEndMin) !== norm.ownerPeakEndMin);
    // התראת אימייל על שינוי תעריף: הזיהוי מול התצורה השמורה, בפונקציות
    // הטהורות של ה־lib. בסנכרון הראשון של המנגנון (ownerTariffSeen חסר)
    // נקבע רק קו־בסיס — בלי התראה, גם אם הערכים השתנו מברירות המחדל.
    // התראה שלא נמסרה (דגל ממתינה בתצורה) נשלחת שוב כאן עד לאישור קבלה.
    const tariffAlert = resolveTariffAlert(cfg, norm);
    if (peakChanged || offChanged || winChanged) {
      const patch = { ownerPeak: norm.ownerPeak, ownerOff: norm.ownerOff, ownerTariffSeen: true };
      if (tariffAlert) patch.ownerTariffAlertPending = tariffAlert;
      if (winOk) {
        patch.ownerPeakStartMin = norm.ownerPeakStartMin;
        patch.ownerPeakEndMin = norm.ownerPeakEndMin;
      }
      persistConfig(patch);
      const winTxt = winOk ? ` · פיק ${mhMin(norm.ownerPeakStartMin)}–${mhMin(norm.ownerPeakEndMin)}` : "";
      const msg = `תעריף Wevo עודכן אוטומטית: פיק ₪${norm.ownerPeak.toFixed(2)} · רגיל ₪${norm.ownerOff.toFixed(2)}${winTxt}`;
      try {
        pushWevoLog("tariff", msg, true);
      } catch {}
      appAlert(`⚡ ${msg}`, "ok", 5000);
    } else if (cfg.ownerTariffSeen !== true) {
      // סנכרון ראשון בלי שינוי ערכים — קובעים את קו־הבסיס בשקט
      persistConfig({ ownerTariffSeen: true });
    }
    // התראה אחת לכל שינוי — נשלח (או נשלח שוב, אם מסירה קודמת נכשלה)
    // לתור השרת בלי לחכות ובלי לסכן את הסנכרון
    if (tariffAlert) {
      try {
        void queueTariffChangeAlert(tariffAlert);
      } catch {}
    }
    return { ok: true, norm };
  } catch (e) {
    const msg = e && e.message === "NO_CREDS" ? "NO_CREDS" : (e && e.message) || "שגיאה במשיכת התעריף";
    return { ok: false, error: msg };
  } finally {
    _ownerTariffBusy = false;
  }
}

let _liveStationSnap = null;
function rememberLiveStation(st) {
  _liveStationSnap = st && typeof st === "object" ? st : null;
  try {
    window.dispatchEvent(new CustomEvent("ev-live-station"));
  } catch {}
}
function readLiveStation() {
  return _liveStationSnap;
}

/** חותמת סיום רק כשהעמדה כבר לא בטעינה. chargingFullTime באמצע טעינה אינו סיום. */
function liveChargeEndStamp(st, existing, plugMs) {
  // סיום שכבר נקבע על הרשומה לא זז — ראה pickLiveChargeEndMs ב־lib
  const ms = pickLiveChargeEndMs(st, existing, plugMs);
  return ms != null ? toLocalDT(ms) : null;
}

function clearFinishedIfStillCharging(payload, st) {
  if (!stationStillCharging(st)) return payload;
  // רכב שהגיע לפול — הסיום שנלכד מחותמת ה־full תקף גם כשהעמדה עדיין
  // מדווחת SuspendedEV; מחיקתו כאן היא שאיבדה את סיום 17.10.
  if (st && st.didCompleteFull) return payload;
  return {
    ...payload,
    chargeEndedAt: null,
    chargingFullTime: null,
    verifiedEndAt: null,
    endDate: null,
    plugOutAt: null,
    readyToComplete: false,
    wevoEnded: false
  };
}

/**
 * בונה ה־payload היחיד לרשומת טעינה פתוחה מדגימת מצב חיה.
 * עד 16.10 היו שני בונים כמעט־זהים (במנוע הסנכרון ובפאנל) שסטו זה מזה
 * (שמירת liveKwh מונוטונית רק באחד, שדות קצב/דגלים רק בשני) — מקור למחלקת
 * תקלות הסיום הכפול. זו גרסת האיחוד: מונוטוניות + כל השדות.
 */
function buildLiveOpenPayload(st, clientId, existing, clients) {
  const list = clients || [];
  const plugIn = st && st.plugInTime ? toLocalDT(new Date(st.plugInTime)) : toLocalDT(new Date());
  const txn = st && st.transactionId ? String(st.transactionId) : null;
  const est = liveChargeEstimate(st || {}, list.find(c => c.id === clientId));
  const fullMs = toMs(st && st.chargingFullTime);
  const plugMs = toMs(existing && (existing.plugInAt || existing.startDate) || plugIn);
  const chargeEndedAt = liveChargeEndStamp(st, existing, plugMs);
  return clearFinishedIfStillCharging({
    id: existing ? existing.id : uid(),
    clientId,
    startDate: existing && existing.startDate ? existing.startDate : plugIn,
    plugInAt: existing && existing.plugInAt ? existing.plugInAt : plugIn,
    chargeStartedAt: existing && existing.chargeStartedAt || null,
    chargeEndedAt,
    chargingFullTime: fullMs || existing && existing.chargingFullTime || null,
    didCompleteFull: !!(st && st.didCompleteFull) || !!(existing && existing.didCompleteFull),
    // סיום זרם מאומת ממקור חי (חותמת full / מעבר Finishing) — נפרד מ־endDate
    // שהוא סיום חלון החיוב. רק הוא רשאי להזין finalEndAt בעדיפות עליונה;
    // endDate כגיבוי רק לרשומות ישנות בלי שדה זה (התנהגות 13.10).
    verifiedEndAt: chargeEndedAt || (existing && existing.verifiedEndAt) || null,
    notes: txn ? `txn#${txn} | Wevo live` : existing && existing.notes || "Wevo live",
    wevoTxnId: txn || existing && existing.wevoTxnId || null,
    source: "wevo-live",
    // קוט״ש של טעינה אחת לא יורד לעולם — דגימת מצב ריקה לא דורסת ערך שנצפה
    liveKwh: Math.max(est.kwh || 0, Number(existing && existing.liveKwh) || 0),
    liveKw: st && st.rateKw != null ? Number(st.rateKw) : null,
    liveWevoCost: est.wevoCost,
    liveElecCost: est.elec,
    liveBilled: est.isSelf ? null : est.calc.amountBilled,
    liveRate: est.isSelf ? null : est.calc.rate,
    liveRateLabel: est.isSelf ? null : est.calc.rateLabel,
    liveProfit: est.isSelf ? null : est.calc.profit,
    updatedAt: new Date().toISOString(),
    avgRateKW: st && st.avgRateKW != null ? Number(st.avgRateKW) : existing && existing.avgRateKW,
    maxRateKW: st && st.maxRateKW != null ? Number(st.maxRateKW) : existing && existing.maxRateKW,
    // B10 (ביקורת 30.10): רק isBoost נקרא מהאובייקט הזה (באשף) — שאר הדגלים
    // נקראים מהמצב החי (st) ישירות, לא מהרשומה הפתוחה.
    wevoFlags: {
      isBoost: !!(st && st.isBoost)
    }
  }, st);
}

/** מי מטעין: אותה עסקה, גם אם סומנה בטעות כמוכנה, או הטעינה הפעילה היחידה. */
function openForLiveStation(opens, st, sessions) {
  if (st && stationStillCharging(st)) {
    const live = findChargeStillOnStation(opens, st, sessions);
    if (live) return live;
  }
  if (!st) return findActiveWevoOpen(opens, null);
  const hit = findActiveWevoOpen(opens, st);
  if (hit) return hit;
  if (!stationStillCharging(st) && String(st.state || "") !== "Finishing") return null;
  const active = (opens || []).filter(isActiveWevoOpen);
  return active.length === 1 ? active[0] : null;
}

function wevoStateLabel(state) {
  const map = {
    Available: "רכב לא מחובר",
    Preparing: "מחובר — ממתין לאישור",
    Charging: "בטעינה",
    SuspendedEV: "מושהה (רכב)",
    SuspendedEVSE: "מושהה (מטען)",
    Finishing: "מסיים טעינה",
    Occupied: "תפוס",
    Reserved: "שמור",
    Unavailable: "לא זמין",
    Faulted: "תקלה"
  };
  return map[state] || state || "לא ידוע";
}

/** הסבר קצר למצבים מבלבלים במטען חי */
function wevoStateHint(st) {
  if (!st) return "";
  const s = String(st.state || "");
  const kw = st.rateKw != null ? Number(st.rateKw) : null;
  if (st.isWaitingAllocation) {
    return "ממתין להקצאת הספק בבניין — המהירות עלולה להיות נמוכה.";
  }
  // delayCharge ב-Wevo = הגדרת תזמון/השהיה קיימת, לא בהכרח שהטעינה עצורה עכשיו
  if (st.delayCharge && (s === "SuspendedEVSE" || s === "Preparing") && (kw == null || kw < 0.3)) {
    return "הטעינה מושהית כרגע (תזמון/השהיה ב-Wevo).";
  }
  if (st.waitingAuthorize || s === "Preparing" || s === "Occupied") {
    return "רכב מחובר — ממתין לאישור טעינה במטען.";
  }
  if (s === "SuspendedEV") {
    return "מושהה מצד הרכב (סוללה מלאה / הגבלת רכב).";
  }
  if (s === "SuspendedEVSE") {
    return "מושהה מצד המטען — ניהול עומסים / תעריף / הגבלה.";
  }
  if (s === "Charging" && kw != null && kw > 0 && kw < 1.5) {
    return "מהירות נמוכה — הרכב, הקצאה או השהיה מגבילים הספק כרגע.";
  }
  if (s === "Finishing") {
    return "מסיים טעינה — עוד רגע אפשר לאשר ולשמור.";
  }
  if (s === "Faulted") {
    return "תקלה במטען — כדאי לבדוק גם באפליקציית Wevo.";
  }
  return "";
}

function txnIdFromNotes(notes) {
  const m = String(notes || "").match(/txn#(\d+)/i);
  return m ? m[1] : null;
}

/** מוצא טעינה פתוחה משויכת למטען חי — לא ממזג txn חדש לתוך טעינה ישנה */
function findActiveWevoOpen(opens, stOrTxn) {
  const txn = stOrTxn && typeof stOrTxn === "object"
    ? stOrTxn.transactionId != null ? String(stOrTxn.transactionId) : null
    : stOrTxn != null && stOrTxn !== "" ? String(stOrTxn) : null;
  return findMatchingWevoOpen(opens, txn);
}

/**
 * סוגר טעינות פעילות עם txn שונה מהחי — התראה בלי לחסום פתיחת חדשה.
 * מחזיר כמה נסגרו.
 */
function sealConflictingWevoOpens(opens, liveState, onUpsertOpen, clients, alertedSet, prevState) {
  if (!liveState || typeof onUpsertOpen !== "function") return 0;
  const liveTxn = liveState.transactionId != null ? String(liveState.transactionId) : null;
  let conflicts = listConflictingWevoOpens(opens, liveTxn);
  // חיבור חדש אחרי idle, לפני txn — כל open פעיל עם txn ישן נחשב סתור
  if (!conflicts.length && !liveTxn) {
    const nowFresh =
      !!(liveState.waitingAuthorize || liveState.connected) &&
      String(liveState.state || "") !== "Charging";
    const wasIdle =
      !prevState ||
      (!prevState.connected &&
        !prevState.charging &&
        !prevState.waitingAuthorize &&
        String(prevState.state || "") !== "Charging");
    if (nowFresh && wasIdle) {
      conflicts = (opens || []).filter(o => isActiveWevoOpen(o) && wevoOpenTxnId(o) != null);
    }
  }
  for (const old of conflicts) {
    const endedAt = old.chargeEndedAt || old.endDate || toLocalDT(new Date());
    // חיבור חדש = הרכב הישן בטוח כבר לא מחובר — מסמנים ניתוק כדי לא לשלוח
    // תזכורת "עדיין מחובר" שגויה על הטעינה הישנה (באג: ניתוק בבוקר + חיבור מחדש)
    const plugOutAt = old.plugOutAt ||
      (liveState && liveState.plugInTime ? toLocalDT(liveState.plugInTime) : toLocalDT(new Date()));
    onUpsertOpen({
      ...old,
      readyToComplete: true,
      wevoEnded: true,
      endDate: old.endDate || endedAt,
      chargeEndedAt: old.chargeEndedAt || endedAt,
      plugOutAt
    }, {
      silent: true
    });
    if (alertedSet && old.id && !alertedSet.has(`seal:${old.id}`)) {
      alertedSet.add(`seal:${old.id}`);
      const cl = (clients || []).find(c => c.id === old.clientId);
      const name = cl && cl.name || "לקוח";
      pushWevoLog("ready", `${name}: טעינה ישנה לא נסגרה — סומנה לאישור (חיבור חדש)`, true);
      appAlert(`יש טעינה שלא נסגרה ל־${name} — אפשר לאשר מהבאנר. נפתחת טעינה חדשה.`, "info", 7000);
    }
  }
  return conflicts.map(o => o.id);
}

function txToEndFields(tx, fallback = {}) {
  const kwh = Number(tx && tx.totalEnergyKwh != null ? tx.totalEnergyKwh : fallback.liveKwh) || 0;
  const cost = tx && tx.totalCost != null
    ? Math.round(Number(tx.totalCost) * 100) / 100
    : fallback.liveWevoCost != null ? Number(fallback.liveWevoCost) : null;
  const elec = tx && tx.electricityCost != null
    ? Math.round(Number(tx.electricityCost) * 100) / 100
    : fallback.liveElecCost != null ? Number(fallback.liveElecCost) : null;
  const tl = resolveChargeTimeline(tx || {}, {
    plugInAt: fallback.startDate || fallback.plugInAt,
    plugOutAt: fallback.plugOutAt,
    chargeEndedAt: fallback.chargeEndedAt || fallback.endDate,
    finalEndAt: fallback.verifiedEndAt || (fallback.wevoEnded && fallback.endDate ? fallback.endDate : null),
    chargeStartedAt: fallback.chargeStartedAt,
    chargingFullTime: (tx && tx.chargingFullTime) || fallback.chargingFullTime,
    netDuration: tx && tx.netDuration != null ? tx.netDuration : fallback.netDuration
  });
  const maxWin = kwh > 0 ? pickMaxBillWindow(kwh, tl) : null;
  const start = maxWin && maxWin.start || tl.plugInAt || fallback.startDate || null;
  const plugOutEnd = tl.plugOutAt || null;
  const end = maxWin && maxWin.end || tl.chargeEndAt || fallback.endDate || plugOutEnd || toLocalDT(new Date());
  const durMins = maxWin && maxWin.mins || (start && end ? minsBetweenLocal(start, end) : tl.billMins) || 0;
  return {
    kwh,
    cost,
    elec,
    end,
    start,
    durMins,
    plugOutEnd,
    chargeEndAt: tl.chargeEndAt || end,
    chargeStartAt: tl.chargeStartAt,
    plugInAt: tl.plugInAt || start,
    plugOutAt: tl.plugOutAt,
    timeline: tl,
    billStartKey: maxWin && maxWin.startKey || "plugIn",
    billEndKey: maxWin && maxWin.endKey || "chargeEnd",
    netMins: tl.netMins,
    avgRateKW: tx && tx.avgRateKW != null ? Number(tx.avgRateKW) : fallback.avgRateKW != null ? Number(fallback.avgRateKW) : null,
    maxRateKW: tx && tx.maxRateKW != null ? Number(tx.maxRateKW) : fallback.maxRateKW != null ? Number(fallback.maxRateKW) : null,
    stopReason: tx && tx.stopReason || fallback.stopReason || null,
    chargingFullTime: (tx && tx.chargingFullTime) || fallback.chargingFullTime || null,
    // ב2 (18.10): האם הסיום נגזר מקירוב — אין אף מקור סיום פיזי (לא חותמת
    // full, לא סיום מאומת, לא סיום שמור). רשומה כזו מסומנת בתגית אזהרה.
    endApprox: !(fallback.verifiedEndAt || fallback.chargeEndedAt || fallback.chargingFullTime || (tx && tx.chargingFullTime)),
    // B10 (ביקורת 30.10): שם אחד למקור — wevoOrigin, כמו ברשומות. בעבר נקרא
    // כאן origin וה־fallback.origin מעולם לא נכתב בשום מקום (תמיד undefined).
    wevoOrigin: tx && (tx.originStr || tx.origin) || fallback.wevoOrigin || null,
    didCompleteFull: !!(tx && tx.didCompleteFull),
    isBoost: !!(tx && tx.isBoost)
  };
}

/** אם כבר datetime-local — לא לעטוף ב-Date (מונע הזזת שעה) */
function asLocalDT(v) {
  if (v == null || v === "") return "";
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) {
    return v.slice(0, 16);
  }
  const d = new Date(typeof v === "number" ? v : v);
  if (isNaN(d.getTime())) return "";
  return toLocalDT(d);
}

/** מוצא עסקת Wevo שהסתיימה עבור טעינה פתוחה */
function matchFinishedWevoTx(transactions, open) {
  return pickFinishedWevoTx(transactions, open);
}

/** שולף מ-Wevo שעת סיום + קוט״ש סופי לטעינה פתוחה */
async function fetchWevoFinalForOpen(open, opts = {}) {
  const retries = opts.retries != null ? opts.retries : 3;
  const gapMs = opts.gapMs != null ? opts.gapMs : 1500;
  let lastFields = null;
  for (let i = 0; i < retries; i++) {
    try {
      const sync = await wevoApi("sync");
      const tx = matchFinishedWevoTx(sync.transactions || [], open);
      if (tx) {
        const fields = txToEndFields(tx, open);
        lastFields = {
          ...fields,
          wevoTxnId: tx.transactionId != null ? String(tx.transactionId) : open.wevoTxnId
        };
        if (fields.kwh > 0 && fields.end) return lastFields;
      }
    } catch (e) {
      if (i === retries - 1 && !lastFields) throw e;
    }
    if (i < retries - 1) await new Promise(r => setTimeout(r, gapMs));
  }
  return lastFields;
}

// M29 (ביקורת 30.10): המימוש של isSelfClient חי רק ב־lib/ev-payments.mjs —
// העותק שהיה כאן נמחק; הבאנדל חושף אותו כגלובל דרך scripts/inject-app.mjs
// (var isSelfClient = __EV_MONEY__.isSelfClient). בלי שורת החשיפה הזו כל
// קריאה חשופה קורסת ב־ReferenceError והאפליקציה לא עולה (נתפס ב־e2e של גל 5).
function selfClientIds(clients) {
  return new Set((clients || []).filter(isSelfClient).map(c => c.id));
}

/**
 * סט החרגה לאגרגציות "לקוחות בלבד": עצמי + "לא משויך". שורות־המראה של
 * הדמה אינן הכנסה/הוצאה/רווח/חיסכון של לקוח — כל קריאת אגרגציה עסקית
 * (stats, dashboard, report, profitMonthToDay) עוברת דרך הסט הזה.
 */
function businessExcludedIds(clients) {
  const ids = selfClientIds(clients);
  unassignedClientIds(clients).forEach(id => ids.add(id));
  return ids;
}

/** טעינות לקוחות בלבד — בלי עדן/עצמי ובלי "לא משויך" (לממוצעים והשוואת רווח עסקי) */
function isNeighborSession(s, selfIds) {
  if (!s) return false;
  if (s.selfPaid) return false;
  // שורת־מראה של הדמה אינה טעינת לקוח — מוחרגת גם אם הקורא העביר selfIds בלבד
  if (s.clientId === UNASSIGNED_CLIENT_ID) return false;
  if (selfIds && selfIds.has(s.clientId)) return false;
  return true;
}

/** רווח מצטבר מתחילת החודש עד יום D (כולל), ללא טעינות עצמי/לא־משויך */
function profitMonthToDay(sessions, clients, y, m, day) {
  const selfIds = businessExcludedIds(clients);
  return (sessions || []).reduce((a, s) => {
    if (!isNeighborSession(s, selfIds)) return a;
    const d = new Date(s.date);
    if (isNaN(d) || d.getFullYear() !== y || d.getMonth() !== m || d.getDate() > day) return a;
    return a + (Number(s.profit) || 0);
  }, 0);
}

/** עדן (עצמי): רק עלות בפועל, בלי ניפוח / פרימיום / תוספות — יורד באשראי */
function billingForClient(calc, client, {
  adjust = 0,
  actualCost
} = {}) {
  if (!calc) return null;
  if (isSelfClient(client)) {
    const cost = Math.round(Number(actualCost != null ? actualCost : calc.costToOwner) * 100) / 100;
    const kwhRaw = Number(calc.kwhRaw) || 0;
    return {
      ...calc,
      costToOwner: cost,
      kwhInflated: kwhRaw,
      amountBilled: cost,
      profit: 0,
      rate: kwhRaw > 0 ? Math.round(cost / kwhRaw * 1000) / 1000 : 0,
      rateLabel: "אשראי (עלות בפועל)",
      premiumRatio: 0,
      isMixed: false,
      selfPaid: true
    };
  }
  if (isUnassignedClient(client)) {
    // "לא משויך": הקפאת סכומים כמו עצמי — עלות בפועל בלבד, בלי חישוב מחדש
    // בתעריף לקוח/פרימיום ובלי תוספות; אבל לא selfPaid ולא תווית אשראי —
    // זו לא טעינה של עדן, ואסור שתיספר ככזו בשום סיכום.
    const cost = Math.round(Number(actualCost != null ? actualCost : calc.costToOwner) * 100) / 100;
    const kwhRaw = Number(calc.kwhRaw) || 0;
    return {
      ...calc,
      costToOwner: cost,
      kwhInflated: kwhRaw,
      amountBilled: cost,
      profit: 0,
      rate: kwhRaw > 0 ? Math.round(cost / kwhRaw * 1000) / 1000 : 0,
      premiumRatio: 0,
      isMixed: false,
      selfPaid: false
    };
  }
  const adj = Number(adjust) || 0;
  const cost = actualCost != null && !isNaN(Number(actualCost))
    ? Math.round(Number(actualCost) * 100) / 100
    : calc.costToOwner;
  const billed = calc.amountBilled + adj;
  return {
    ...calc,
    costToOwner: cost,
    amountBilled: billed,
    profit: Math.round((billed - cost) * 100) / 100
  };
}

/** תצוגה מקדימה מעריכת טעינה — הערכים השמורים, בלי חישוב מחדש */
function previewFromSession(s) {
  if (!s) return null;
  return {
    kwhRaw: Number(s.kwhRaw) || 0,
    kwhInflated: Number(s.kwhInflated) || 0,
    premiumRatio: Number(s.premiumRatio) || 0,
    isMixed: !!s.isMixed,
    rate: Number(s.rate) || 0,
    amountBilled: Number(s.amountBilled) || 0,
    costToOwner: Number(s.costToOwner) || 0,
    profit: Number(s.profit) || 0,
    rateLabel: s.rateLabel || "",
    ownerRate: s.ownerRate,
    selfPaid: !!s.selfPaid
  };
}

function initialEditDuration(session) {
  if (!session) return "";
  if (Number(session.durMin) > 0) return formatDurMins(session.durMin);
  if (session.endDate && session.date) {
    const m = minsBetweenLocal(session.date, session.endDate);
    if (m > 0) return formatDurMins(m);
  }
  return "";
}

function repairSelfSessions(clients, sessions) {
  let changed = false;
  const out = (sessions || []).map(s => {
    const c = (clients || []).find(x => x.id === s.clientId);
    if (!isSelfClient(c)) return s;
    const cost = Math.round(Number(s.costToOwner) * 100) / 100;
    const billed = Math.round(Number(s.amountBilled) * 100) / 100;
    const kwhRaw = Number(s.kwhRaw) || 0;
    if (billed === cost && Number(s.profit) === 0 && s.selfPaid) return s;
    changed = true;
    return {
      ...s,
      kwhInflated: kwhRaw || s.kwhInflated,
      amountBilled: cost,
      profit: 0,
      rate: kwhRaw > 0 ? Math.round(cost / kwhRaw * 1000) / 1000 : s.rate,
      rateLabel: "אשראי (עלות בפועל)",
      premiumRatio: 0,
      isMixed: false,
      selfPaid: true
    };
  });
  return {
    sessions: out,
    changed
  };
}

function findEdenClient(clients) {
  return clients.find(c => isSelfClient(c)) || clients.find(c => /עדן/.test(c.name) && (/עצמי/.test(c.name) || /🔒/.test(c.name))) || clients.find(c => /עדן/.test(c.name));
}

/** פרטי רכב ידועים לשכנים — נמרחים בטעינת נתונים */
function applyKnownClientCars(clients) {
  let changed = false;
  const out = (clients || []).map(c => {
    if (!c || !c.name) return c;
    const patch = knownCarPatchForName(c.name, isSelfClient(c));
    if (!patch) return c;
    const next = {
      carBrand: patch.carBrand || c.carBrand || "",
      carModel: patch.carModel ? patch.carModel : c.carModel || "",
      carPlate: patch.carPlate ? patch.carPlate : c.carPlate || ""
    };
    if (c.carBrand === next.carBrand && (c.carPlate || "") === next.carPlate && (c.carModel || "") === next.carModel) {
      return c;
    }
    changed = true;
    return {
      ...c,
      ...next
    };
  });
  return {
    clients: out,
    changed
  };
}

/* clientBalance/hasDebt/hasCredit/waChargeMessage/waDebtPing: lib/ev-money via inject */

// לדיבוג/בדיקות E2E
try {
  if (typeof window !== "undefined") {
    window.__EV_WA__ = { waChargeMessage, waDebtPing, waMonthlySummary, clientMonthlySummary, waLink, openWaDraft, hasDebt, hasCredit };
    window.__EV_MONEY__ = typeof __EV_MONEY__ !== "undefined" ? __EV_MONEY__ : null;
  }
} catch {}

function formatBalanceText(balance, {
  isSelf = false
} = {}) {
  if (isSelf) return "אשראי ✓";
  const bal = Number(balance) || 0;
  if (hasDebt(bal)) return `חוב: ${ils(bal)}`;
  if (hasCredit(bal)) return `יתרת זכות ${ils(Math.abs(bal))}`;
  return "מסולק ✓";
}
function balanceColor(balance, isSelf) {
  if (isSelf) return "#0ea5c6";
  if (hasDebt(balance)) return "#f59e0b";
  if (hasCredit(balance)) return "#059669";
  return "#10b981";
}
function balanceBadgeStyle(balance, isSelf) {
  if (isSelf) {
    return {
      fontSize: 11,
      fontWeight: 700,
      borderRadius: 8,
      padding: "3px 8px",
      background: "#e0f2fe",
      color: "#0369a1"
    };
  }
  if (hasCredit(balance)) {
    return {
      fontSize: 11,
      fontWeight: 700,
      borderRadius: 8,
      padding: "3px 8px",
      background: "#d1fae5",
      color: "#047857",
      border: "1px solid #6ee7b7"
    };
  }
  return S.balBadge(hasDebt(balance));
}
function balanceSumLabel(balance, isSelf) {
  if (isSelf) return "סטטוס";
  if (hasCredit(balance)) return "יתרת זכות";
  if (hasDebt(balance)) return "יתרת חוב";
  return "יתרה";
}
function balanceSumVal(balance, isSelf) {
  if (isSelf) return "אשראי ✓";
  if (hasCredit(balance)) return ils(Math.abs(balance));
  return ils(balance);
}

/** ארכיון לקוחות לא פעילים — ברירת מחדל חודש אחד */
const ARCHIVE_INACTIVE_MS = 30 * 24 * 60 * 60 * 1000;

function clientLastActivityMs(clientId, sessions, openSess) {
  let max = 0;
  (sessions || []).forEach(s => {
    if (s.clientId !== clientId) return;
    const t = new Date(s.date).getTime();
    if (t > max) max = t;
  });
  (openSess || []).forEach(o => {
    if (o.clientId !== clientId) return;
    const t = new Date(o.endDate || o.startDate || 0).getTime();
    if (t > max) max = t;
  });
  return max > 0 ? max : null;
}

function isClientArchived(c) {
  return !!(c && c.archived);
}

/** לא פעיל לפי תאריך טעינה אחרונה — עדן אף פעם לא נחשב לא פעיל */
function isClientInactive(c, lastActivityMs, nowMs = Date.now()) {
  if (!c || isSelfClient(c)) return false;
  if (!lastActivityMs) return false; // לקוח חדש בלי טעינות — נשאר ברשימה
  return nowMs - lastActivityMs > ARCHIVE_INACTIVE_MS;
}

/** מוסתר מדשבורד: בארכיון ידני, או לא פעיל אוטומטית — אלא אם שוחזר ידנית (archived: false).
 *  חוב פתוח לעולם לא נכנס לארכיון (החלטת עדן, 15.12.2026): לקוח שחייב כסף תמיד גלוי —
 *  גם בארכיון ידני וגם אחרי 30 ימי חוסר פעילות. ההסתרה נגזרת מהיתרה בכל רינדור,
 *  לא נשמרת על הלקוח: כשהחוב נסגר, התנהגות הארכיון הקודמת חוזרת אוטומטית. */
function hideClientFromDashboard(c, lastActivityMs, balance) {
  // שומר מפורש ל"לא משויך": הדמה לעולם לא מוסתר — לא דרך ארכיון ולא דרך
  // חוסר פעילות (שורות־מראה ישנות הן המקרה השכיח אצלו). לא להסתמך על
  // archived:false בלבד: עותק שיגיע ממיזוג/שחזור בלי השדה עדיין מוגן כאן.
  if (!c || isSelfClient(c) || isUnassignedClient(c)) return false;
  if (hasDebt(balance)) return false; // חוב פתוח — לעולם לא מוסתר
  if (c.archived === true) return true;
  if (c.archived === false) return false; // שוחזר מהארכיון — נשאר גלוי
  return isClientInactive(c, lastActivityMs);
}

function mergeWevoTransactions(clients, sessions, transactions, openSess = []) {
  let clientsOut = [...clients];
  let eden = findEdenClient(clientsOut);
  let edenCreated = false;
  if (!eden) {
    eden = {
      id: uid(),
      name: "עדן (עצמי) 🔒",
      phone: "",
      notes: "אשראי Wevo — ללא חוב",
      self: true
    };
    clientsOut.push(eden);
    edenCreated = true;
  }

  // לקוח־הדמה "לא משויך" (UNASSIGNED_CLIENT_ID מה־lib): שורות־מראה של
  // עסקאות לא־מזוהות משויכות אליו במקום לעדן. find-or-create לפי ה־id
  // הקבוע בלבד (לעולם לא לפי שם), באותה תבנית כמו עדן — אבל בעצלות:
  // הדמה נוצר רק כשנוספת שורת מראה ראשונה, כדי שסנכרון בלי מראות לא
  // ישנה את רשימת הלקוחות.
  let unassigned = null;
  let unassignedCreated = false;
  const ensureUnassigned = () => {
    if (!unassigned) {
      unassigned = clientsOut.find(c => c && c.id === "unassigned-wevo") || null;
      if (!unassigned) {
        unassigned = {
          id: "unassigned-wevo",
          name: "לא משויך",
          phone: "",
          notes: "טעינות Wevo שלא שויכו ללקוח",
          unassigned: true,
          archived: false
        };
        clientsOut.push(unassigned);
        unassignedCreated = true;
      }
    }
    return unassigned;
  };

  const linked = new Set();
  const wevoIds = new Set();
  // M26: חלון "אותה טעינה" — הקבוע הקנוני SAME_CHARGE_WINDOW_MS מ־lib/ev-money-core.
  const sameChargeWindowMs = SAME_CHARGE_WINDOW_MS;
  sessions.forEach(s => {
    const id = chargeTxnId(s);
    if (!id) return;
    if (s.source === "wevo-sync") wevoIds.add(String(id));
    else linked.add(String(id));
  });

  let added = 0,
    skipped = 0,
    tagged = 0,
    pendingApprove = 0;
  const newSessions = [];
  const openByTxn = {};
  (openSess || []).forEach(o => {
    if (o.wevoTxnId != null) openByTxn[String(o.wevoTxnId)] = o;
    const fromNotes = txnIdFromNotes(o.notes);
    if (fromNotes) openByTxn[fromNotes] = o;
  });
  const closedOpenIds = new Set();
  const openUpdates = {};
  const addWevoRow = tx => {
    const tid = String(tx.transactionId);
    if (wevoIds.has(tid)) return false;
    // החלטת עדן (21.12.2026): עסקה אחת — רשומה אחת. כשכבר יש רשומת חיוב
    // (linked) או טעינה פתוחה עם אותו txn, לא יוצרים שורת מראה — היא הייתה
    // נשמרת כפול לצד רשומת החיוב (838.4 קוט"ש כפולים באוקטובר–דצמבר 2026).
    // הפתוחה תהפוך לרשומת החיוב בסגירתה; אם תימחק בלי סגירה — בסנכרון הבא
    // כבר לא תהיה פתוחה ולא רשומה, והמראה תיווצר אז (לא־מקוטלגת).
    if (linked.has(tid) || openByTxn[tid]) return false;
    const rowKwh = Number(tx.totalEnergyKwh) || 0;
    if (!(rowKwh > 0)) return false;
    const rowCost = Math.round(Number(tx.totalCost) * 100) / 100;
    const rowElec = Math.round(Number(tx.electricityCost) * 100) / 100;
    const rowOpen = openByTxn[tid];
    const rowWin = resolveChargeTimeline(tx, {
      chargeEndedAt: rowOpen && rowOpen.chargeEndedAt,
      chargeStartedAt: rowOpen && rowOpen.chargeStartedAt,
      chargingFullTime: rowOpen && rowOpen.chargingFullTime
    });
    const rowMax = rowKwh > 0 ? pickMaxBillWindow(rowKwh, rowWin) : null;
    const rowStart = rowMax && rowMax.start || rowWin.plugInAt || toLocalDT(new Date(tx.plugInTime));
    const rowEnd = rowMax && rowMax.end || rowWin.chargeEndAt || (tx.plugOutTime ? toLocalDT(new Date(tx.plugOutTime)) : rowStart);
    const rowDur = rowMax && rowMax.mins
      ? rowMax.mins
      : rowWin.billMins > 0
        ? rowWin.billMins
        : tx.netDuration > 0
          ? Math.round(Number(tx.netDuration) / 60)
          : tx.plugOutTime && tx.plugInTime
            ? Math.round((tx.plugOutTime - tx.plugInTime) / 60000)
            : 0;
    const rowCalc = calcSession(rowKwh, rowStart, rowEnd);
    newSessions.push({
      id: uid(),
      clientId: ensureUnassigned().id,
      date: rowStart,
      kwhRaw: rowKwh,
      kwhInflated: rowCalc.kwhInflated,
      premiumRatio: rowCalc.premiumRatio,
      isMixed: rowCalc.isMixed,
      rate: rowCalc.rate,
      amountBilled: rowCost,
      costToOwner: rowCost,
      profit: 0,
      rateLabel: rowCalc.rateLabel,
      source: "wevo-sync",
      notes: `txn#${tid}`,
      durMin: rowDur,
      electricityCost: rowElec,
      avgRateKW: tx.avgRateKW != null ? Number(tx.avgRateKW) : null,
      maxRateKW: tx.maxRateKW != null ? Number(tx.maxRateKW) : null,
      stopReason: tx.stopReason || null,
      wevoOrigin: tx.originStr || tx.origin || null,
      didCompleteFull: !!tx.didCompleteFull,
      isBoost: !!tx.isBoost
    });
    wevoIds.add(tid);
    added++;
    return true;
  };

  const sessionsOut = sessions.map(s => {
    if (chargeTxnId(s)) return s;
    const d = new Date(s.date);
    const kwh = Number(s.kwhRaw) || 0;
    const tx = (transactions || []).find(t => {
      if (!t || t.isOngoing || linked.has(String(t.transactionId))) return false;
      const plugIn = new Date(t.plugInTime);
      const dtMin = Math.abs(d - plugIn) / 60000;
      const dk = Math.abs((Number(t.totalEnergyKwh) || 0) - kwh);
      if (dtMin <= 20 && dk <= 0.15) return true;
      const cost = Math.round(Number(t.totalCost) * 100) / 100;
      const sc = Number(s.costToOwner);
      const dtMs = Math.abs(d - plugIn);
      return kwh > 0 && dk <= 0.05 && Number.isFinite(sc) && Math.abs(cost - sc) <= 0.05 && dtMs <= sameChargeWindowMs;
    });
    if (!tx) return s;
    linked.add(String(tx.transactionId));
    tagged++;
    const tag = `txn#${tx.transactionId}`;
    const notes = s.notes ? `${s.notes} | ${tag}` : tag;
    const cost = Math.round(Number(tx.totalCost) * 100) / 100;
    // M2 (ביקורת 30.10): costToOwner מוקפא ביצירת הרשומה. גם שיוך שמצא עסקה
    // בענף הרופף (זמן+אנרגיה בלבד) לא דורס אותו — דריסה רק כשהעלות הרשמית
    // קרובה לשמורה (אותו תנאי כמו בענף ההתאמה המחמיר).
    const savedCost = Number(s.costToOwner);
    const costClose = Number.isFinite(cost) && Number.isFinite(savedCost) && Math.abs(cost - savedCost) <= 0.05;
    const finalCost = costClose ? cost : s.costToOwner;
    return {
      ...s,
      notes,
      wevoTxnId: String(tx.transactionId),
      costToOwner: finalCost,
      profit: costClose ? Math.round((s.amountBilled - finalCost) * 100) / 100 : s.profit
    };
  });

  for (const tx of transactions || []) {
    if (!tx || tx.isOngoing) {
      skipped++;
      continue;
    }
    const tid = String(tx.transactionId);
    if (linked.has(tid)) {
      if (openByTxn[tid]) closedOpenIds.add(openByTxn[tid].id);
      if (!addWevoRow(tx)) skipped++;
      continue;
    }
    const openMatch = openByTxn[tid];
    const kwh = Number(tx.totalEnergyKwh) || 0;
    const cost = Math.round(Number(tx.totalCost) * 100) / 100;
    const elec = Math.round(Number(tx.electricityCost) * 100) / 100;
    const win = resolveChargeTimeline(tx, {
      // F1 (19.10): חותמות הלכידה החיה של הרשומה קודמות לחותמות העסקה — Wevo רושמת
      // עסקאות קטעים עם שעת חיבור שגויה (6290638: ‏16:42 במקום 14:44)
      plugInAt: openMatch && (openMatch.plugInAt || openMatch.startDate),
      chargeEndedAt: openMatch && openMatch.chargeEndedAt,
      chargeStartedAt: openMatch && openMatch.chargeStartedAt,
      chargingFullTime: openMatch && openMatch.chargingFullTime
    });
    const maxWin = kwh > 0 ? pickMaxBillWindow(kwh, win) : null;
    const start = maxWin && maxWin.start || win.plugInAt || toLocalDT(new Date(tx.plugInTime));
    const end = maxWin && maxWin.end || win.chargeEndAt || (tx.plugOutTime ? toLocalDT(new Date(tx.plugOutTime)) : start);
    const durMin = maxWin && maxWin.mins
      ? maxWin.mins
      : win.billMins > 0
        ? win.billMins
        : tx.netDuration > 0
          ? Math.round(Number(tx.netDuration) / 60)
          : tx.plugOutTime && tx.plugInTime
            ? Math.round((tx.plugOutTime - tx.plugInTime) / 60000)
            : 0;

    // טעינה ששויכה ללקוח — ממלאים סיום+קוט״ש וממתינים לאישור ידני (גם אם הקוט״ש עוד 0 זמנית)
    if (openMatch && openMatch.clientId) {
      const kwhUse = kwh > 0 ? kwh : Number(openMatch.liveKwh) || 0;
      const calc = maxWin && kwhUse > 0 ? maxWin.calc : calcSession(Math.max(kwhUse, 0.001), start, end);
      const cl = clientsOut.find(x => x.id === openMatch.clientId);
      const billedCalc = billingForClient(calc, cl, {
        actualCost: cost
      }) || calc;
      openUpdates[openMatch.id] = {
        liveKwh: kwhUse > 0 ? kwhUse : openMatch.liveKwh != null ? openMatch.liveKwh : kwh,
        liveWevoCost: cost || openMatch.liveWevoCost,
        liveElecCost: elec || openMatch.liveElecCost,
        endDate: end,
        startDate: openMatch.startDate || start,
        plugInAt: openMatch.plugInAt || win.plugInAt || start,
        chargeStartedAt: openMatch.chargeStartedAt || win.chargeStartAt || null,
        chargeEndedAt: win.chargeEndAt || end,
        plugOutAt: win.plugOutAt || openMatch.plugOutAt || null,
        billStartKey: maxWin && maxWin.startKey || "plugIn",
        billEndKey: maxWin && maxWin.endKey || (win.chargeEndAt ? "chargeEnd" : "plugOut"),
        netDuration: tx.netDuration != null ? Number(tx.netDuration) : openMatch.netDuration,
        wevoTxnId: tid,
        readyToComplete: true,
        wevoEnded: true,
        liveBilled: isSelfClient(cl) ? null : kwhUse > 0 ? billedCalc.amountBilled : openMatch.liveBilled,
        liveRate: kwhUse > 0 ? billedCalc.rate : openMatch.liveRate,
        liveRateLabel: kwhUse > 0 ? billedCalc.rateLabel : openMatch.liveRateLabel,
        liveProfit: isSelfClient(cl) ? 0 : kwhUse > 0 ? billedCalc.profit : openMatch.liveProfit,
        notes: openMatch.notes && String(openMatch.notes).includes(`txn#${tid}`)
          ? openMatch.notes
          : openMatch.notes
            ? `${openMatch.notes} | txn#${tid}`
            : `txn#${tid}`
      };
      linked.add(tid);
      pendingApprove++;
      addWevoRow(tx);
      continue;
    }

    if (kwh <= 0) {
      skipped++;
      continue;
    }
    const plugMs = Number(tx.plugInTime) || new Date(tx.plugInTime).getTime() || 0;
    const alreadySaved = sessionsOut.some(s => {
      if (s.source === "wevo-sync") return false;
      if (chargeTxnId(s) === tid) return true;
      if (!savedSessionMatchesCharge(s, {
        transactionId: tid,
        kwhRaw: kwh,
        costToOwner: cost,
        plugInTime: plugMs || null
      })) return false;
      const sessionMs = new Date(s.date).getTime();
      if (!Number.isFinite(sessionMs) || !plugMs) return true;
      return Math.abs(plugMs - sessionMs) <= sameChargeWindowMs;
    });
    if (alreadySaved) {
      linked.add(tid);
      if (openByTxn[tid]) closedOpenIds.add(openByTxn[tid].id);
      if (!addWevoRow(tx)) skipped++;
      continue;
    }
    if (!addWevoRow(tx)) skipped++;
  }

  const sessionsMerged = dedupeSessionsByTxn([...newSessions, ...sessionsOut]);
  const openOut = dropOpensAlreadySaved((openSess || []).map(o => openUpdates[o.id] ? {
    ...o,
    ...openUpdates[o.id]
  } : o).filter(o => !closedOpenIds.has(o.id)), sessionsMerged);

  return {
    clients: clientsOut,
    sessions: sessionsMerged,
    openSess: openOut,
    added,
    skipped,
    tagged,
    closedOpen: closedOpenIds.size,
    pendingApprove,
    edenCreated,
    unassignedCreated,
    fetched: (transactions || []).length
  };
}

