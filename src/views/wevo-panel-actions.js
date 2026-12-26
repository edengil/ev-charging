/**
 * src/views/wevo-panel-actions.js — שורת הפעולות התחתונה של הפאנל החי: שקע סטטוס/אישור + כפתור שיוך + שורת "עודכן" (רכיב תצוגה שהופרד מהפאנל, גל 7 יחידה 7).
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json).
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 */
// ── WevoActionRow: שורת הפעולות התחתונה — מחזיר את דיב ה־flex עצמו (הילד האחרון של שורש הפאנל) ──
// onAssignOpen הוא עטיפה צרה מהפאנל (() => assignOpen()): assignOpen עצמו לא יוצא
// כ־prop — חתימתו (clientId = cid) תקלוט את אובייקט אירוע הלחיצה כ־clientId.
function WevoActionRow({
  st,
  vehicleNow,
  chargingNow,
  alreadyAuthorized,
  waitingAuth,
  intentActive,
  isOffPeakIntent,
  isFirstAuthIntent,
  noPremiumIntent,
  peakNow,
  isSelfSelected,
  linkedOpen,
  cid,
  authBusy,
  busy,
  authAttemptsUi,
  authIntentQueued,
  lastAt,
  authBtnLabel,
  onRequestAuthorize,
  onAssignOpen
}) {
  // מוכנות לשיוך — נרמול מאושר של הביטוי האינליין ההיסטורי
  // (chargerReportsVehicle(st, sessions) || isActuallyCharging(st) || st.transactionId):
  // vehicleNow/chargingNow הן אותן גזירות מ־panelView (יחידה 5), ומונח ה־transactionId נשמר כמות שהוא.
  const assignReady = vehicleNow || chargingNow || st.transactionId;
  return /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8,
      flexWrap: "wrap"
    }
  }, alreadyAuthorized ? /*#__PURE__*/React.createElement("div", {
    style: {
      flex: "1 1 160px",
      background: C.tintOk,
      border: "1.5px solid " + C.tintOkLine,
      borderRadius: 12,
      padding: "11px 12px",
      fontWeight: 800,
      fontSize: 14,
      color: C.okText,
      textAlign: "center"
    }
  }, "✓ בטעינה — מאושר") : intentActive && waitingAuth ? /*#__PURE__*/React.createElement("div", {
    style: {
      flex: "1 1 160px",
      background: isOffPeakIntent || isFirstAuthIntent ? C.tintOk : C.tintWarn,
      border: isOffPeakIntent || isFirstAuthIntent ? "1.5px solid " + C.tintOkLine2 : "1.5px solid " + C.warnLine,
      borderRadius: 12,
      padding: "11px 12px",
      fontWeight: 800,
      fontSize: 14,
      color: isOffPeakIntent || isFirstAuthIntent ? C.okText : C.orangeText,
      textAlign: "center"
    },
    "data-testid": "wevo-auto-auth-status"
  }, authBusy
    ? noPremiumIntent ? "מאשר חיבור (בלי פרימיום)..." : peakNow ? "לוחץ אישור פרימיום ב-Wevo..." : "מאשר ב-Wevo..."
    : isFirstAuthIntent
      ? `מאשר חיבור אוטומטית${authAttemptsUi ? ` · ${authAttemptsUi}` : ""}`
      : isOffPeakIntent
        ? authIntentQueued && peakNow
          ? "🌙 ממתין לרגיל — אושר בלי פרימיום"
          : `ממשיך לנסות לרגיל${authAttemptsUi ? ` · ${authAttemptsUi}` : ""}`
        : `ממשיך לנסות כולל פרימיום${authAttemptsUi ? ` · ${authAttemptsUi}` : ""}`) : isSelfSelected || !cid ? /*#__PURE__*/React.createElement("button", {
    style: {
      ...S.btnP,
      background: authBusy ? C.busyBlue : peakNow ? C.orangeBtn : C.primary,
      padding: "11px 12px",
      flex: "1 1 160px",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      gap: 7
    },
    disabled: authBusy || busy || !cid && isSelfSelected,
    onClick: onRequestAuthorize,
    "data-testid": "wevo-authorize-manual"
  }, authBtnLabel) : /*#__PURE__*/React.createElement("div", {
    style: {
      flex: "1 1 160px",
      background: C.fillPanel,
      border: "1.5px dashed " + C.lineDash,
      borderRadius: 12,
      padding: "11px 12px",
      fontWeight: 700,
      fontSize: 13,
      color: C.meta,
      textAlign: "center"
    },
    "data-testid": "wevo-auth-awaiting-click"
  }, waitingAuth ? "ממתין ללחיצה על כפתור אישור למעלה" : "לחץ ׳אשר מראש׳ למעלה (עם אופציה לפרימיום)"), /*#__PURE__*/React.createElement("button", {
    style: {
      ...S.btnP,
      background: C.amberBtn,
      padding: "11px 12px",
      flex: "1 1 140px",
      opacity: assignReady ? 1 : 0.5
    },
    disabled: !assignReady || !cid,
    onClick: onAssignOpen
  }, linkedOpen ? "עדכן שיוך" : "פתח טעינה פתוחה"), lastAt && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 13,
      color: C.meta,
      alignSelf: "center",
      width: "100%"
    }
  }, "עודכן ", ftime(lastAt), alreadyAuthorized ? " · הטעינה פעילה" : waitingAuth ? " · ממתין לאישור במטען" : ""));
}
