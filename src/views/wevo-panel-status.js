/**
 * src/views/wevo-panel-status.js — כותרת מצב + מדדי תחנה + כדורי סטטוס + ציר־זמן + כפתור חיבור בכוח של הפאנל החי (רכיב תצוגה שהופרד מהפאנל, גל 7 יחידה 6).
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json).
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 */
// ── WevoStatusSection: בלוק הסטטוס בראש הפאנל — שורת כותרת, שגיאה/hint, תוצאות אבחון, באנר idle, מדדים+כדורים+ציר־זמן, חיבור בכוח ──
function WevoStatusSection({
  st,
  vehicleNow,
  chargingNow,
  waitingAuth,
  peakNow,
  color,
  hint,
  powerKw,
  phase,
  assignName,
  idleOpens,
  savedEcho,
  linkedOpen,
  isSelfSelected,
  clients,
  err,
  busy,
  authBusy,
  probeBusy,
  tariffProbeBusy,
  probeResults,
  tariffProbeResults,
  onRefresh,
  onRunProbe,
  onRunTariffProbe,
  onForceConnect
}) {
  return /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 8,
      gap: 8
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 800,
      fontSize: 15,
      color,
      display: "flex",
      alignItems: "center",
      gap: 7
    },
    "data-testid": "wevo-panel-state"
  }, vehicleNow && /*#__PURE__*/React.createElement(Icon, {
    n: "plug",
    s: 17
  }), chargingNow && /*#__PURE__*/React.createElement("span", {
    className: "ev-live-dot",
    style: {
      width: 9,
      height: 9,
      borderRadius: 999,
      background: C.ok,
      flexShrink: 0
    }
  }), vehicleNow ? "מטען — " + wevoStateLabel(st.state) + (peakNow ? " · פרימיום" : "") : "אין רכב בעמדה"), /*#__PURE__*/React.createElement("button", {
    onClick: onRefresh,
    disabled: busy,
    "data-testid": "wevo-refresh",
    style: {
      background: "none",
      border: "1px solid " + C.lineDash,
      borderRadius: 8,
      padding: "5px 10px",
      fontSize: 13,
      cursor: "pointer",
      color: C.inkSoft,
      fontWeight: 600,
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      gap: 5
    }
  }, busy ? /*#__PURE__*/React.createElement(Spinner, {
    s: 13
  }) : /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement(Icon, {
    n: "refresh",
    s: 13
  }), " רענן")), /*#__PURE__*/React.createElement(WevoDiagnosticsButtons, {
    probeBusy: probeBusy,
    tariffProbeBusy: tariffProbeBusy,
    onRunProbe: onRunProbe,
    onRunTariffProbe: onRunTariffProbe
  })), err && /*#__PURE__*/React.createElement("div", {
    style: {
      ...S.errMsg,
      marginBottom: 8
    }
  }, err), hint && /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 13,
      fontWeight: 600,
      color: waitingAuth ? C.warnInk : chargingNow ? C.okInk : C.inkSoft,
      background: waitingAuth ? C.warnSoft : chargingNow ? C.okSoft : C.pillNeutral,
      borderRadius: 8,
      padding: "8px 10px",
      marginBottom: 8,
      lineHeight: 1.4
    }
  }, hint), /*#__PURE__*/React.createElement(WevoDiagnosticsResults, {
    probeResults: probeResults,
    tariffProbeResults: tariffProbeResults
  }),
  // באנר idle — רכיב IdleBanner בקובץ src/views/wevo-panel-idle.js (גל ב׳ חלק 2)
  idleOpens.length > 0 && /*#__PURE__*/React.createElement(IdleBanner, {
    idleOpens: idleOpens,
    clients: clients
  }), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 13,
      color: C.body,
      marginBottom: 10,
      lineHeight: 1.5
    }
  }, vehicleNow ? /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      flexWrap: "wrap",
      gap: 8,
      marginBottom: 6
    }
  }, st.totalEnergyKwh != null && /*#__PURE__*/React.createElement("span", {
    style: {
      background: C.card,
      border: "1px solid " + C.line,
      borderRadius: 8,
      padding: "4px 8px",
      fontWeight: 800
    }
  }, Number(st.totalEnergyKwh).toFixed(2), ' קוט״ש'), st.rateKw != null && /*#__PURE__*/React.createElement("span", {
    style: {
      background: C.card,
      border: "1px solid " + C.line,
      borderRadius: 8,
      padding: "4px 8px",
      fontWeight: 700,
      color: Number(st.rateKw) < 1.5 ? C.warnText : C.ink
    }
  }, Number(st.rateKw).toFixed(1), " kW"), st.avgRateKW != null && /*#__PURE__*/React.createElement("span", {
    style: {
      background: C.card,
      border: "1px solid " + C.line,
      borderRadius: 8,
      padding: "4px 8px",
      fontWeight: 600,
      fontSize: 13,
      color: C.inkSoft
    }
  }, "ממוצע ", Number(st.avgRateKW).toFixed(1), " kW"), st.maxRateKW != null && /*#__PURE__*/React.createElement("span", {
    style: {
      background: C.card,
      border: "1px solid " + C.line,
      borderRadius: 8,
      padding: "4px 8px",
      fontWeight: 600,
      fontSize: 13,
      color: C.inkSoft
    }
  }, "מקס׳ ", Number(st.maxRateKW).toFixed(1), " kW"), assignName && /*#__PURE__*/React.createElement("span", {
    style: {
      background: C.tintIndigo,
      border: "1px solid " + C.indigoLine,
      borderRadius: 8,
      padding: "4px 8px",
      fontWeight: 700,
      color: C.indigoInk
    }
  }, "לקוח: ", assignName)), /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      flexWrap: "wrap",
      gap: 6,
      marginBottom: 6
    }
  }, st.inWindow === true && /*#__PURE__*/React.createElement("span", {
    style: S.pill(C.tintOk, C.okText)
  }, "בחלון תעריף"), st.inWindow === false && /*#__PURE__*/React.createElement("span", {
    style: S.pill(C.tintWarn, C.orangeText)
  }, "מחוץ לחלון"), st.offPeakStartTime != null && st.offPeakEndTime != null && /*#__PURE__*/React.createElement("span", {
    style: S.pill(C.fillPanel, C.meta)
  }, "Off-peak ", secsToHm(st.offPeakStartTime), "–", secsToHm(st.offPeakEndTime)), st.delayCharge && /*#__PURE__*/React.createElement("span", {
    style: S.pill(C.warnSoft, C.warnInk)
  }, st.delayCharge ? powerKw < 0.2 && (phase === "suspended" || phase === "preparing" || phase === "finishing") ? "מושהה כרגע" : "תזמון Wevo" : null), st.manageCharge && /*#__PURE__*/React.createElement("span", {
    style: S.pill(C.tintBlue, C.blueInk)
  }, "ניהול טעינה"), st.isWaitingAllocation && /*#__PURE__*/React.createElement("span", {
    style: S.pill(C.tintErr, C.errText)
  }, "ממתין להקצאה"), st.isBoost && /*#__PURE__*/React.createElement("span", {
    style: S.pill(C.tintPurple, C.purpleInk)
  }, "Boost"), st.solarChargingType && /*#__PURE__*/React.createElement("span", {
    style: S.pill(C.tintOk2, C.okDeep)
  }, wevoSolarHe(st.solarChargingType)), st.didCompleteFull && /*#__PURE__*/React.createElement("span", {
    style: S.pill(C.primarySoft, C.primaryStrong)
  }, "טעינה מלאה")), (st.plugInTime || linkedOpen) && isChargeTimelineRelevant({
    isSelf: isSelfSelected || isSelfClient(clients.find(c => linkedOpen && c.id === linkedOpen.clientId)),
    plugInAt: linkedOpen && linkedOpen.plugInAt || st.plugInTime,
    chargeEndAt: chargingNow ? null : linkedOpen && linkedOpen.chargeEndedAt || st.chargingFullTime,
    plugOutAt: chargingNow ? null : linkedOpen && linkedOpen.plugOutAt,
    startDate: st.plugInTime,
    endDate: chargingNow ? null : st.chargingFullTime
  }) && /*#__PURE__*/React.createElement(ChargeTimelineBox, {
    compact: true,
    timeline: resolveChargeTimeline({
      plugInTime: st.plugInTime,
      plugOutTime: null,
      netDuration: chargingNow ? null : st.netDuration,
      chargingFullTime: chargingNow ? null : st.chargingFullTime
    }, {
      plugInAt: linkedOpen && linkedOpen.plugInAt,
      chargeStartedAt: linkedOpen && linkedOpen.chargeStartedAt,
      chargeEndedAt: chargingNow ? null : linkedOpen && linkedOpen.chargeEndedAt || st.chargingFullTime,
      plugOutAt: chargingNow ? null : linkedOpen && linkedOpen.plugOutAt
    }),
    billStartKey: linkedOpen && linkedOpen.billStartKey || "plugIn",
    billEndKey: linkedOpen && linkedOpen.billEndKey || "chargeEnd"
  }), st.transactionId && /*#__PURE__*/React.createElement("div", {
    style: {
      color: C.meta,
      fontSize: 13
    }
  }, "txn#", st.transactionId)) : /*#__PURE__*/React.createElement("div", {
    style: {
      color: savedEcho ? C.okText : C.body,
      background: savedEcho ? C.tintOk : C.card,
      border: savedEcho ? "1px solid " + C.tintOkLine : "1px solid " + C.line,
      borderRadius: 10,
      padding: "10px 12px",
      fontSize: 14,
      fontWeight: 700,
      lineHeight: 1.45
    }
  }, savedEcho ? "הטעינה האחרונה כבר אושרה ונשמרה. אין רכב חדש בעמדה." : "אין רכב בעמדה. התחברות עם המשתמש לא מסמנת רכב מחובר.")), /*#__PURE__*/React.createElement("button", {
    type: "button",
    onClick: onForceConnect,
    disabled: authBusy || busy,
    "data-testid": "wevo-force-connect",
    title: "שולח אישור ל-Wevo בכוח — מעיר את המטען גם אם לא זוהה רכב",
    style: {
      ...S.btnS,
      marginTop: 8,
      background: C.warnSoft,
      border: "1.5px dashed " + C.amber,
      color: C.warnInk,
      fontWeight: 700
    }
  }, authBusy ? "מנסה לחבר…" : "🔌 נסה לחבר בכוח"));
}
