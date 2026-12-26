/**
 * src/views/wevo-panel-schedule.js — באנר "מטען בתזמון Wevo" (schedule-blocked) של הפאנל החי (רכיב תצוגה טהור שהופרד מהפאנל, גל ב׳ חלק 3).
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json).
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 */
// ── ScheduleBlockedBanner: באנר מטען בתזמון Wevo — הניסיונות האוטומטיים מושהים, עם כפתור עקיפת פרימיום ידני ─────────────
function ScheduleBlockedBanner({
  st,
  onTryOverride
}) {
  return /*#__PURE__*/React.createElement("div", {
    style: {
      background: C.tintAmber,
      border: "1.5px solid " + C.amber,
      borderRadius: 12,
      padding: "10px 12px",
      marginBottom: 10,
      fontSize: 13,
      color: C.warnInk,
      lineHeight: 1.6
    },
    "data-testid": "wevo-schedule-blocked"
  }, "⏸ המטען בתזמון Wevo — הטעינה תתחיל ב־", offPeakWindowLabel(st) || "חלון הרגיל", ". פקודת האישור לא עוקפת תזמון, לכן הניסיונות האוטומטיים מושהים. ", /*#__PURE__*/React.createElement("button", {
    type: "button",
    style: {
      ...S.btnS,
      padding: "6px 10px",
      marginInlineStart: 6
    },
    onClick: onTryOverride,
    "data-testid": "wevo-boost-try"
  }, "נסה עקיפת פרימיום"), " — או הפעל “התחל טעינת פרימיום כעת” באפליקציית Wevo.");
}
