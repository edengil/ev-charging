/**
 * src/views/wevo-panel-idle.js — באנר טעינות שהסתיימו־מחוברות (idle) של הפאנל החי (רכיב תצוגה טהור שהופרד מהפאנל, גל ב׳ חלק 2).
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json).
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 */
// ── IdleBanner: באנר תזכורת לטעינות שהסתיימו אך הרכב עדיין מחובר ─────────────
function IdleBanner({
  idleOpens,
  clients
}) {
  return /*#__PURE__*/React.createElement("div", {
    style: {
      background: C.tintWarn,
      border: "1.5px solid " + C.warnLine,
      borderRadius: 10,
      padding: "10px 12px",
      marginBottom: 8,
      display: "flex",
      flexDirection: "column",
      gap: 8
    },
    "data-testid": "idle-banner"
  }, idleOpens.map(o => {
    const cl = (clients || []).find(c => c.id === o.clientId) || {};
    const nm = cl.name || "לקוח";
    const mins = Math.max(1, Math.round((Date.now() - idleEndMs(o)) / 60000));
    return /*#__PURE__*/React.createElement("div", {
      key: o.id,
      style: {
        display: "flex",
        alignItems: "center",
        gap: 8
      }
    }, /*#__PURE__*/React.createElement("div", {
      style: {
        flex: 1,
        fontSize: 13,
        fontWeight: 700,
        color: C.warnDeep,
        lineHeight: 1.4
      }
    }, "🔌 " + idleReminderText(nm, mins)), /*#__PURE__*/React.createElement("button", {
      type: "button",
      onClick: () => openWaDraft({
        phone: cl.phone || "",
        name: nm,
        text: idleWaDraftText(nm, mins)
      }),
      style: { ...S.btnXS(C.waSoft, C.waInk),
        whiteSpace: "nowrap"
      },
      title: "טיוטת וואטסאפ",
      "data-testid": `idle-wa-${o.id}`
    }, "שלח תזכורת בוואטסאפ"));
  }));
}
