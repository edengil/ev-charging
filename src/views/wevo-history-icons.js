/**
 * src/views/wevo-history-icons.js — רכיבי אייקון, סימון ולוגו של מסך היסטוריית Wevo (הופרד מ־wevo-history-view, גל 6).
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json).
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 */
function WevoBoltIcon({
  color = "#fff",
  size = 18
}) {
  return /*#__PURE__*/React.createElement("svg", {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: color,
    "aria-hidden": "true"
  }, /*#__PURE__*/React.createElement("path", {
    d: "M13 2L4.5 13.5H11L10 22l9.5-13H13L13 2z"
  }));
}

function WevoSessionMark({
  premium
}) {
  const c = premium ? WEVO.orange : WEVO.blue;
  return /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      alignItems: "center",
      gap: 3,
      flexShrink: 0,
      width: 28
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      flexDirection: "column",
      gap: 3
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      width: 4,
      height: 4,
      borderRadius: "50%",
      background: c,
      display: "block"
    }
  }), /*#__PURE__*/React.createElement("span", {
    style: {
      width: 4,
      height: 4,
      borderRadius: "50%",
      background: c,
      display: "block"
    }
  })), /*#__PURE__*/React.createElement(WevoBoltIcon, {
    size: 18,
    color: c
  }));
}

function WevoCalIcon() {
  return /*#__PURE__*/React.createElement("svg", {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: WEVO.blueDeep,
    strokeWidth: 1.8,
    "aria-hidden": "true"
  }, /*#__PURE__*/React.createElement("rect", {
    x: 3,
    y: 5,
    width: 18,
    height: 16,
    rx: 3
  }), /*#__PURE__*/React.createElement("path", {
    d: "M3 10h18M8 3v4M16 3v4"
  }));
}

function WevoLogoMark() {
  return /*#__PURE__*/React.createElement("div", {
    style: {
      textAlign: "left",
      direction: "ltr",
      lineHeight: 1
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontFamily: "'Outfit', 'Heebo', sans-serif",
      fontWeight: 800,
      fontSize: 28,
      color: WEVO.blue,
      letterSpacing: "-0.045em"
    }
  }, "wevo"), /*#__PURE__*/React.createElement("div", {
    style: {
      fontFamily: "'Heebo', sans-serif",
      fontSize: 13,
      fontWeight: 400,
      color: "#222",
      marginTop: 1,
      letterSpacing: "0.01em"
    }
  }, "by SolarEdge"));
}

function WevoPill({
  label,
  value,
  tone
}) {
  const soft = tone === "orange" ? WEVO.orangeSoft : WEVO.blueSoft;
  const color = tone === "orange" ? WEVO.orange : WEVO.blueDeep;
  return /*#__PURE__*/React.createElement("div", {
    style: {
      background: soft,
      color,
      borderRadius: 999,
      padding: "8px 14px",
      fontSize: 14,
      fontWeight: 700,
      display: "inline-flex",
      alignItems: "center",
      gap: 8,
      whiteSpace: "nowrap"
    }
  }, /*#__PURE__*/React.createElement("span", {
    style: {
      width: 8,
      height: 8,
      borderRadius: "50%",
      background: color,
      display: "inline-block",
      flexShrink: 0
    }
  }), `${label} (${value})`);
}
