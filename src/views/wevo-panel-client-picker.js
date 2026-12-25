/**
 * src/views/wevo-panel-client-picker.js — בלוק בחירת הלקוח + הודעת ההקשר של הפאנל החי (רכיב תצוגה טהור שהופרד מהפאנל, גל ב׳ חלק 4).
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json).
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 */
// ── ClientPicker: בחירת לקוח לפני אישור + הודעת הקשר לפי מצב הכוונה/הרכב ─────────────
function ClientPicker({
  cid,
  sortedClients,
  linkedOpen,
  vehicleNow,
  isOffPeakIntent,
  isFullIntent,
  isFirstAuthIntent,
  isSelfSelected,
  onPickClient
}) {
  return /*#__PURE__*/React.createElement("div", {
    style: {
      background: "#fff",
      borderRadius: 12,
      padding: 12,
      border: "1px solid #e2e8f0",
      marginBottom: 10
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      fontWeight: 700,
      fontSize: 13,
      marginBottom: 8,
      color: "#0f172a"
    }
  }, linkedOpen ? "טעינה פתוחה משויכת. אפשר להחליף לקוח." : vehicleNow ? "למי שייכת הטעינה?" : "לקוח לטעינה הבאה"), /*#__PURE__*/React.createElement("select", {
    style: {
      ...S.inp,
      marginBottom: 0
    },
    value: cid,
    onChange: onPickClient,
    "data-testid": "wevo-client-select"
  }, /*#__PURE__*/React.createElement("option", {
    value: ""
  }, "— בחר מי מטעין —"), sortedClients.map(c => /*#__PURE__*/React.createElement("option", {
    key: c.id,
    value: c.id
  }, c.name, c.monthChargeCount > 0 ? ` · ${c.monthChargeCount} החודש` : "", isSelfClient(c) ? " (עצמי · ידני)" : ""))), /*#__PURE__*/React.createElement("div", {
    style: {
      fontSize: 13,
      color: "#64748b",
      marginTop: 8,
      lineHeight: 1.4
    }
  }, isOffPeakIntent ? "אישור מראש פעיל — ממשיך לנסות בלי פרימיום; הטעינה תתחיל כשהרגיל נכנס." : isFullIntent ? "מאשר עכשיו כולל פרימיום — ממשיך לנסות עד שהטעינה רצה." : isFirstAuthIntent ? "מאשר חיבור אוטומטית (אישור ראשון, בלי פרימיום). לאישור מראש (עם אופציה לפרימיום) — הכפתור למטה." : isSelfSelected ? "עדן — אשר טעינה רק כשיש רכב בעמדה." : cid && !isSelfSelected ? (vehicleNow ? "רכב בעמדה — אישור ראשון אוטומטי. לאישור מראש (עם אופציה לפרימיום) — הכפתור למטה." : "הלקוח נבחר. אישור ראשון יקרה רק כשיהיה רכב בעמדה.") : "בחר לקוח. רכב בעמדה יופיע למעלה לפני אישור."));
}
