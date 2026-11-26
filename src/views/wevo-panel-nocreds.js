/**
 * src/views/wevo-panel-nocreds.js — מסך "אין הרשאות Wevo" של הפאנל החי (רכיב תצוגה טהור שהופרד מהפאנל, גל ב׳ חלק 1).
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json).
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 */
// ── WevoNoCredsPanel: מסך החיבור הראשוני כשאין פרטי Wevo שמורים ─────────────
function WevoNoCredsPanel({
  go
}) {
  return /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#f0f9ff",
      border: "1.5px solid #bae6fd",
      borderRadius: 14,
      padding: 14,
      marginBottom: 16
    },
    "data-testid": "wevo-panel"
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 800,
      fontSize: 15,
      color: "#0369a1",
      marginBottom: 6
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      display: "inline-flex",
      alignItems: "center",
      gap: 7
    }
  }, /*#__PURE__*/React.createElement(Icon, {
    n: "plug",
    s: 17
  }), "מטען Wevo — מצב חי")), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 13,
      color: "#374151",
      marginBottom: 10
    }
  }, "כדי לראות חיבור בזמן אמת ולאשר טעינה — התחבר פעם אחת עם סיסמה שמורה."), /*#__PURE__*/React.createElement("button", {
    onClick: () => go("wevo-sync"),
    "data-testid": "wevo-connect",
    style: {
      ...S.btnP,
      background: "#0ea5c6",
      padding: "10px",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      gap: 7
    }
  }, /*#__PURE__*/React.createElement(Icon, {
    n: "refresh",
    s: 16
  }), " התחבר ל-Wevo"));
}
