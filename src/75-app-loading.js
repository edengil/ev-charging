/**
 * 75-app-loading.js — AppLoadingScreen — מסך טעינה ראשוני.
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json).
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 */
function AppLoadingScreen() {
  return /*#__PURE__*/React.createElement("div", {
    style: {
      minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center",
      justifyContent: "center", gap: 18, background: C.bg, fontFamily: "'Heebo', sans-serif"
    }
  }, /*#__PURE__*/React.createElement(BrandLogo, {
    size: 56,
    subtitle: "EV Charge"
  }), /*#__PURE__*/React.createElement(Spinner, {
    s: 26
  }), /*#__PURE__*/React.createElement("div", {
    style: { color: C.meta, fontWeight: 600, fontSize: 14 }
  }, "טוען נתונים…"));
}
