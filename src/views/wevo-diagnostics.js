/**
 * src/views/wevo-diagnostics.js — כפתורי אבחון Wevo ותוצאותיהם (רכיבי תצוגה טהורים שהופרדו מהפאנל החי).
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json).
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 */
// ── WevoDiagnostics: כפתורי אבחון (פרימיום/מחיר) + הצגת תוצאותיהם ──────────
function WevoDiagnosticsButtons({
  probeBusy,
  tariffProbeBusy,
  onRunProbe,
  onRunTariffProbe
}) {
  return /*#__PURE__*/React.createElement(React.Fragment, null, /*#__PURE__*/React.createElement("button", {
    onClick: onRunProbe,
    disabled: probeBusy,
    "data-testid": "wevo-probe-commands",
    title: "אבחון: בודק איזו פקודת פרימיום Wevo מקבלת",
    style: {
      background: "none",
      border: "1px dashed " + C.dashGray,
      borderRadius: 8,
      padding: "5px 10px",
      fontSize: 13,
      cursor: "pointer",
      color: C.grayText,
      fontWeight: 600
    }
  }, probeBusy ? "מאבחן…" : "🔍 אבחון פרימיום"), /*#__PURE__*/React.createElement("button", {
    onClick: onRunTariffProbe,
    disabled: tariffProbeBusy,
    "data-testid": "wevo-probe-tariff",
    title: "אבחון: בודק אם אפשר לעדכן מחיר בשרת Wevo (בלי לשנות כלום)",
    style: {
      background: "none",
      border: "1px dashed " + C.dashGray,
      borderRadius: 8,
      padding: "5px 10px",
      fontSize: 13,
      cursor: "pointer",
      color: C.grayText,
      fontWeight: 600
    }
  }, tariffProbeBusy ? "בודק…" : "💰 אבחון מחיר"));
}

function WevoDiagnosticsResults({
  probeResults,
  tariffProbeResults
}) {
  return /*#__PURE__*/React.createElement(React.Fragment, null, tariffProbeResults && tariffProbeResults.map((r, i) => /*#__PURE__*/React.createElement("div", {
    key: "tp" + i,
    style: {
      background: C.tintAmber,
      border: "1px solid " + C.amberLine,
      borderRadius: 8,
      padding: "6px 10px",
      marginBottom: 6,
      fontSize: 13,
      direction: "ltr",
      textAlign: "left"
    },
    "data-testid": "wevo-tariff-probe-results"
  }, /*#__PURE__*/React.createElement("code", { style: { fontWeight: 700 } }, r.path), " → ", r.error ? "❌ " + String(r.error).slice(0, 80) : "סטטוס " + r.status)), probeResults && /*#__PURE__*/React.createElement("div", {
    style: {
      background: C.fillPanel,
      border: "1.5px solid " + C.lineDash,
      borderRadius: 12,
      padding: "10px 12px",
      marginBottom: 10,
      fontSize: 13,
      direction: "ltr",
      textAlign: "left"
    },
    "data-testid": "wevo-probe-results"
  }, /*#__PURE__*/React.createElement("div", {
    style: { fontWeight: 700, marginBottom: 6, direction: "rtl", textAlign: "start" }
  }, "🔍 תוצאות אבחון פקודות (", probeResults.length, "):"), probeResults.map((r, i) => /*#__PURE__*/React.createElement("div", {
    key: i,
    style: {
      padding: "4px 0",
      borderBottom: i < probeResults.length - 1 ? "1px solid " + C.line : "none",
      color: r.status === "responded" ? C.ok : C.warnInk
    }
  }, /*#__PURE__*/React.createElement("code", {
    style: { fontWeight: 700 }
  }, r.command), " → ", r.status === "responded" ? "✅ הגיב" : "❌ נכשל", r.response ? /*#__PURE__*/React.createElement("div", {
    style: { color: C.inkSoft, fontSize: 13, wordBreak: "break-all", marginTop: 2 }
  }, r.response.slice(0, 200)) : null, r.error ? /*#__PURE__*/React.createElement("div", {
    style: { color: C.warnInk, fontSize: 13 }
  }, r.error.slice(0, 150)) : null))));
}

