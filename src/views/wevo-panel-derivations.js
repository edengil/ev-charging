/**
 * src/views/wevo-panel-derivations.js — גזירות הרינדור של הפאנל החי כפונקציה טהורה (הופרד מהפאנל, גל ב׳ יחידה 5).
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json).
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 */
// ── deriveWevoPanelView: כל גזירות הרינדור של WevoLivePanel במקום אחד ──────
// פונקציה טהורה: הקורא לוכד Date.now() פעם אחת לרינדור ומעביר nowMs; אין
// קריאות שעון פנימיות. המסווגים נקראים ישירות מה־lib (stationStillCharging,
// isWaitingForAuthorize(st, sessions), isScheduleBlocked(st, nowMs) וכו') —
// לא מעטיפות ה־closure המקומיות של הפאנל. est/showLiveMoney נשארים ברכיב
// (liveChargeEstimate קורא שעון פנימית), וגם sortedClients/creds.
// authBtnKind הוא מתאר בלבד ({ busy, premium }) — הפאנל בונה ממנו את
// ה־JSX הקיים של authBtnLabel. linkedOpen מוחזר בזהותו (האובייקט עצמו).
function deriveWevoPanelView(input) {
  const { state, sessions, openSess, clients, cid, authIntent, authBusy, nowMs } = input;

  const linkedOpen = openForLiveStation(openSess, state, sessions);
  const selectedClient = clients.find(c => c.id === cid) || null;
  const isSelfSelected = !!(selectedClient && isSelfClient(selectedClient));
  const intentArmed = !!(authIntent && isWevoAuthIntentMode(authIntent.mode) && authIntent.clientId);
  const intentActive = !!(intentArmed && cid && authIntent.clientId === cid && !isSelfSelected);
  const isOffPeakIntent = !!(intentActive && authIntent.mode === "offpeak-preauth");
  const isFullIntent = !!(intentActive && authIntent.mode === "full-now");
  const isFirstAuthIntent = !!(intentActive && authIntent.mode === "first-auth");
  const noPremiumIntent = isOffPeakIntent || isFirstAuthIntent;

  const st = state || {};
  const chargingNow = stationStillCharging(st);
  const waitingAuth = isWaitingForAuthorize(st, sessions);
  const vehicleNow = chargerReportsVehicle(st, sessions);
  // מטען חסום ע"י תזמון Wevo מחוץ לחלון הרגיל — authorize לא יתחיל טעינה
  const scheduleBlocked = isScheduleBlocked(st, nowMs);
  const scheduleBlockedFullIntent = !!(isFullIntent && scheduleBlocked && !st.isBoost);
  // טעינות שסיימו אבל הרכב עדיין מחובר — באנר תזכורת (רק לחיבור הנוכחי, לא לטעינה ישנה)
  const idleOpens = vehicleNow ? (openSess || []).filter(o => o && o.id && idleEndMs(o) && !o.plugOutAt && idleOpenMatchesStation(o, st)) : [];
  const savedEcho = !vehicleNow && (sessions || []).some(s => savedSessionMatchesCharge(s, {
    wevoTxnId: st.transactionId,
    transactionId: st.transactionId,
    liveKwh: st.totalEnergyKwh,
    liveWevoCost: st.totalCost,
    plugInTime: st.plugInTime
  }));
  const color = chargingNow ? C.okInk : waitingAuth ? C.warn : C.body;
  const bg = chargingNow ? C.tintOk : waitingAuth ? C.tintAmber : C.fillPanel;
  const border = chargingNow ? C.tintOkLine2 : waitingAuth ? C.amberLine : C.lineDash;
  const peakNow = isOwnerPeakNow(new Date(nowMs));
  const hint = vehicleNow ? wevoStateHint(st) : "";
  const powerKw = st.rateKw != null ? Number(st.rateKw) : 0;
  const phase = chargingNow
    ? "charging"
    : waitingAuth
      ? "preparing"
      : String(st.state || "").toLowerCase().includes("suspend")
        ? "suspended"
        : String(st.state || "").toLowerCase() === "finishing"
          ? "finishing"
          : "idle";
  const assignName = linkedOpen
    ? (clients.find(c => c.id === linkedOpen.clientId) || {}).name
    : selectedClient && selectedClient.name;
  // רק כשבאמת בטעינה — לא כשמחכים לאישור (Preparing)
  const alreadyAuthorized = chargingNow;
  const authBtnKind = { busy: !!authBusy, premium: peakNow };

  return {
    st,
    chargingNow,
    waitingAuth,
    vehicleNow,
    linkedOpen,
    selectedClient,
    isSelfSelected,
    intentArmed,
    intentActive,
    isOffPeakIntent,
    isFullIntent,
    isFirstAuthIntent,
    noPremiumIntent,
    scheduleBlocked,
    scheduleBlockedFullIntent,
    idleOpens,
    savedEcho,
    color,
    bg,
    border,
    peakNow,
    hint,
    powerKw,
    phase,
    assignName,
    alreadyAuthorized,
    authBtnKind
  };
}
