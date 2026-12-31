/**
 * src/views/wevo-history-data.js — פלטה ועוזרי נתונים של מסך היסטוריית Wevo (הופרד מ־wevo-history-view, גל 6).
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json).
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 */
// ── WevoHistoryView: שיבוט ויזואלי של מסך היסטוריית Wevo ───────────────
// חריגת נגישות מכוונת מהשיבוט (גל סיבוב־2 U1, 25.12.2026): muted כהה מהמקור
// (#8E8E93 ← #6E6E73, ‏5.07:1 על לבן) ותוויות הצירים על אותו muted (היו
// #B0B0B5, ‏2.16:1) — טקסט אמיתי חייב ≥4.5:1; שאר הפלטה נאמנה למקור.
const WEVO = {
  blue: "#4EC4E8",
  blueDeep: "#3DB8E0",
  blueSoft: "#E8F7FC",
  orange: "#F5A623",
  orangeSoft: "#FFF3E0",
  text: "#1A1A1A",
  muted: "#6E6E73",
  line: "#E8E8EA",
  cardBg: "#FFFFFF",
  bg: "#FFFFFF"
};
const MONTH_SHORT = ["ינו'", "פבר'", "מרץ", "אפר'", "מאי", "יונ'", "יול'", "אוג'", "ספט'", "אוק'", "נוב'", "דצמ'"];

function ownerPremRatio(s) {
  // Wevo "פרימיום" = חלק האנרגיה בחלון הפיק החי של Wevo (לא בסופ״ש)
  // M1 (ביקורת 30.10): החפיפה נספרת רק על ימי חול (ownerPeakOverlapMinutes),
  // בדיוק כמו עלות הבעלים ב־calcSession — לא לפי יום ההתחלה בלבד.
  const start = new Date(s.date);
  if (isNaN(start)) return 0;
  const durMin = Number(s.durMin) > 0 ? Number(s.durMin) : 60;
  const end = new Date(start.getTime() + durMin * 60000);
  const w = ownerPeakWindow();
  const totalOwnerMin = Math.max((end - start) / 60000, 1);
  const peakOwnerMin = ownerPeakOverlapMinutes(start, end, w.startMin, w.endMin);
  return Math.max(0, Math.min(1, peakOwnerMin / totalOwnerMin));
}

// פורמטי זמן/תאריך/משך מאוחדים למוסכמות האפליקציה (גל UI יחידה 4, 25.12.2026):
// שעה 24 שעות דרך ftime, תאריך דרך fdate, משך כשעון H:MM דרך formatDurMins —
// כמו בכל שאר המסכים. הפלט הישן (12 שעות עם לפנה״צ/אחה״צ, תאריך מילולי,
// "3h 24m") מאופיין ב־tests/unit/wevo-history-formats.test.mjs.
function fmtWevoTime(d) {
  const dt = new Date(d);
  if (isNaN(dt)) return "";
  return ftime(dt);
}

function fmtWevoDate(d) {
  const dt = new Date(d);
  if (isNaN(dt)) return "";
  return `${fdate(dt)} ${ftime(dt)}`;
}

function fmtDuration(s) {
  const notes = s.notes || "";
  const m1 = notes.match(/(\d+)\s*h\s*(\d+)\s*m/i);
  if (m1) return formatDurMins(Number(m1[1]) * 60 + Number(m1[2]));
  const m2 = notes.match(/(\d+)\s*:\s*(\d+)\s*h/i);
  if (m2) return formatDurMins(Number(m2[1]) * 60 + Number(m2[2]));
  if (s.durMin > 0) return formatDurMins(s.durMin);
  return "";
}

function sessionTypeLabel(ratio) {
  if (ratio >= 0.85) return "טעינה פרימיום";
  if (ratio <= 0.15) return "טעינה רגילה";
  return "טעינה משולבת";
}
