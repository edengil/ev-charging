/**
 * src/60-styles.js — עיצוב (S) + טוקני עיצוב (C).
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json).
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 *
 * עקרונות (שדרוג עיצוב 30.09.2026):
 * - צבע ראשי אחד: ציאן (משפחת #0ea5c6) — זהה למותג/כותרת/תפריט.
 * - ניגודיות WCAG AA (4.5:1) לטקסט: primaryStrong/warn/err כהים על לבן.
 * - סקאלת טיפוגרפיה: 13/14/16/18/22. מטא מינימום 13px, גוף 16px/1.7 (גל טיפוגרפיה 25.12.2026;
 *   הרצפה הושלמה גם באתרים המקומיים בגל סיבוב־2 U2 — חריג יחיד מתועד: ספרת תגית
 *   הניווט התחתון, 11px בתוך עיגול קבוע של 18px ב־71-app-bottomnav.js).
 * - רדיוסים: 8 (קלט/צ׳יפ) / 12 (כרטיס) / 16 (טופס) / 22 (צף) / 999 (pill).
 * - מטרות מגע מינימום 44px לכפתורים.
 * - מספרים: fontVariantNumeric tabular-nums (S.num).
 */
// ── Design tokens ──────────────────────────────────────────────────────────
const C = {
  primary: "#0ea5c6",       // ציאן — אקצנטים, ניווט פעיל, מילוי גדול
  primaryStrong: "#0e7490", // ציאן כהה — כפתורים עם טקסט לבן (4.83:1), קישורים
  primaryInk: "#164e63",    // טקסט על רקע בהיר
  primarySoft: "#ecfeff",   // רקע בהיר
  ink: "#0f172a",           // כותרות
  body: "#334155",          // גוף
  meta: "#62738b",          // טקסט משני (4.83:1 על לבן, 4.53:1 על רקע האפליקציה)
  faint: "#94a3b8",         // דקורטיבי בלבד
  line: "#e2e8f0",          // גבולות
  bg: "#f4f8fb",            // רקע אפליקציה
  card: "#ffffff",
  ok: "#047857", okSoft: "#d1fae5", okInk: "#065f46",
  warn: "#b45309", warnSoft: "#fef3c7", warnInk: "#92400e",
  err: "#b91c1c", errSoft: "#fee2e2", errInk: "#991b1b",
  wa: "#128c4b", waSoft: "#e8f7ee", waInk: "#0d6b38",
  // ── טוקני מצב־כהה (גל מצב כהה): ערכי האור כאן זהים לליטרלים שהוחלפו בהם,
  // כדי שמצב האור יישאר זהה בייטית; הערכים הכהים חיים ב־C_DARK למטה.
  primaryBtn: "#0e7490",    // רקע כפתור ראשי (טקסט לבן) — תפקיד־רקע של primaryStrong
  heroFrom: "#0e7490", heroGradTo: "#0278b8", heroErrFrom: "#991b1b",
  okText: "#047857", errText: "#b91c1c", warnText: "#b45309", // תפקיד־טקסט של ok/err/warn
  emeraldText: "#059669", redText: "#dc2626", orangeText: "#c2410c", emerald: "#10b981",
  fillPanel: "#f8fafc", fillSoft: "#f3f4f6",
  lineSoft: "#e5e7eb", lineFaint: "#f3f4f6", lineDash: "#cbd5e1", dashGray: "#9ca3af",
  inpBg: "#fafafa", inpInk: "#111827", prevBg: "#f9fafb",
  headerGrad: "#f0fafc", headerLine: "#d9eef5", dangerLine: "#ef4444", skel: "#e8eef3",
  navBg: "rgba(255,255,255,0.88)",
  inkSoft: "#475569", grayText: "#6b7280", headText: "#374151", tealInk: "#134e4a",
  warmText: "#57534e", warmFaint: "#a8a29e", stoneText: "#78716c",
  tintOk: "#ecfdf5", tintOk2: "#f0fdf4", tintGreen: "#dcfce7",
  tintOkLine: "#a7f3d0", tintOkLine2: "#6ee7b7", okLine: "#bbf7d0", okDeep: "#166534",
  tintErr: "#fef2f2", errLine: "#fecaca",
  tintWarn: "#fff7ed", warnLine: "#fdba74", warnLineSoft: "#fed7aa", lineWarm: "#ffedd5", warnDeep: "#9a3412",
  tintAmber: "#fffbeb", amberLine: "#fcd34d", amber: "#f59e0b",
  tintSky: "#e0f2fe", skyLine: "#7dd3fc", skyInk: "#0369a1", tintSky2: "#f0f9ff", skyLine2: "#bae6fd",
  tintIndigo: "#eef2ff", indigoLine: "#c7d2fe", indigoInk: "#4338ca",
  tintBlue: "#eff6ff", blueInk: "#1d4ed8", tintPurple: "#faf5ff", purpleInk: "#7e22ce",
  pillNeutral: "#f1f5f9",
  shadowCard: "0 1px 3px rgba(15,23,42,0.07)",
  shadowPop: "0 8px 24px rgba(15,23,42,0.13)",
  // ── טוקנים קבועי־ערכה (גל היגיינת טוקנים): משטחים רוויים וטקסט עליהם.
  // ערכם זהה בשתי הפלטות במכוון — המשטחים צבעוניים ואינם מתהפכים בין
  // ערכות (כמו תפקידי־הרקע של ok/err/warn), וערך־האור הוא הליטרל שהוחלף בדיוק.
  // אסור לנתב אליהם אתרי רקע־כרטיס/טקסט־גוף: onColor הוא לבן קבוע, לא C.card.
  onColor: "#ffffff",       // טקסט/אייקון/ספינר על משטח רווי — לא רקע כרטיס (לזה C.card)
  logoDisc: "#ffffff",      // דיסק לוגו יצרן־רכב — לבן תמיד (לוגואים נאמנים לרקע בהיר)
  tealBtn: "#0f766e",       // כפתור פעולה טיל (העתק־קישור / PIN / ייבוא / סנכרון)
  emeraldBtn: "#059669",    // כפתור פעולה ירוק רווי (השלם טעינה / חמש שומר)
  emeraldFill: "#10b981",   // מילוי פס־גבייה + כפתור הורדת גיבוי
  skyBtn: "#0369a1",        // כפתור בחירת קובץ בייבוא
  skyFill: "#0ea5e9",       // כפתור שחזור מארכיון
  orangeBtn: "#ea580c",     // כפתורי פרימיום + accentColor של צ'קבוקס "כולל פרימיום"
  amberBtn: "#f59e0b",      // כפתור שיוך + accentColor של "המשך בפרימיום"
  busyBlue: "#93c5fd",      // רקע כפתור במצב busy (ספינר לבן עליו)
  busyGray: "#cbd5e1",      // רקע כפתור busy משני
  statusAccent: "#1d4ed8",  // פס־הדגשה של כרטיס סטטוס בהגדרות
  heroErrTo: "#dc2626"      // קצה גרדיאנט heroErr (ההתחלה: heroErrFrom)
};

// תמונת מצב של פלטת האור (לפני כל החלפת ערכה) — applyTheme חוזר אליה במצב בהיר.
const C_LIGHT = Object.assign({}, C);

// פלטת מצב כהה: אותם מפתחות בדיוק כמו C. יחסי ניגודיות אומתו חישובית מול
// המשטחים בפועל (טקסט גוף ≥4.5:1, טקסט גדול ≥3:1) — ראה tests/unit/theme.test.mjs.
// תפקידי־הרקע של ok/warn/err/primaryBtn נשארים כהים גם בכהה (טקסט לבן עליהם),
// ותפקידי־הטקסט עברו לטוקנים נפרדים (okText/errText/warnText/primaryStrong).
const C_DARK = {
  primary: "#0ea5c6",
  primaryStrong: "#38bdf8",
  primaryInk: "#67e8f9",
  primarySoft: "#082f3d",
  ink: "#f1f5f9",
  body: "#cbd5e1",
  meta: "#94a3b8",
  faint: "#64748b",
  line: "#334155",
  bg: "#0f172a",
  card: "#1e293b",
  ok: "#047857", okSoft: "#052e22", okInk: "#6ee7b7",
  warn: "#b45309", warnSoft: "#2e230a", warnInk: "#fcd34d",
  err: "#b91c1c", errSoft: "#331417", errInk: "#fca5a5",
  wa: "#128c4b", waSoft: "#0a2e1f", waInk: "#4ade80",
  primaryBtn: "#0e7490",
  heroFrom: "#0e7490", heroGradTo: "#075985", heroErrFrom: "#b91c1c",
  okText: "#34d399", errText: "#f87171", warnText: "#fbbf24",
  emeraldText: "#4ade80", redText: "#f87171", orangeText: "#fb923c", emerald: "#34d399",
  fillPanel: "#1b2740", fillSoft: "#2b3a55",
  lineSoft: "#334155", lineFaint: "#2a3a56", lineDash: "#475569", dashGray: "#64748b",
  inpBg: "#0f172a", inpInk: "#f1f5f9", prevBg: "#141f36",
  headerGrad: "#1e293b", headerLine: "#263650", dangerLine: "#ef4444", skel: "#263449",
  navBg: "rgba(15,23,42,0.88)",
  inkSoft: "#a3b3c9", grayText: "#9aa9bd", headText: "#dbe4f0", tealInk: "#5eead4",
  warmText: "#d6d3d1", warmFaint: "#a8a29e", stoneText: "#b3aa9f",
  tintOk: "#0a2e23", tintOk2: "#0a2e23", tintGreen: "#0a2e23",
  tintOkLine: "#14532d", tintOkLine2: "#15803d", okLine: "#14532d", okDeep: "#4ade80",
  tintErr: "#331417", errLine: "#7f1d1d",
  tintWarn: "#2e1c0c", warnLine: "#9a3412", warnLineSoft: "#7c2d12", lineWarm: "#4a3220", warnDeep: "#fdba74",
  tintAmber: "#2e230a", amberLine: "#b45309", amber: "#fbbf24",
  tintSky: "#0a2436", skyLine: "#0369a1", skyInk: "#38bdf8", tintSky2: "#0a2436", skyLine2: "#075985",
  tintIndigo: "#1c1b3a", indigoLine: "#4338ca", indigoInk: "#a5b4fc",
  tintBlue: "#12263f", blueInk: "#60a5fa", tintPurple: "#271233", purpleInk: "#d8b4fe",
  pillNeutral: "#24334f",
  shadowCard: "0 1px 3px rgba(0,0,0,0.4)",
  shadowPop: "0 8px 24px rgba(0,0,0,0.55)",
  // טוקנים קבועי־ערכה (גל היגיינת טוקנים) — זהים לפלטת האור במכוון, ראה C.
  onColor: "#ffffff",
  logoDisc: "#ffffff",
  tealBtn: "#0f766e",
  emeraldBtn: "#059669",
  emeraldFill: "#10b981",
  skyBtn: "#0369a1",
  skyFill: "#0ea5e9",
  orangeBtn: "#ea580c",
  amberBtn: "#f59e0b",
  busyBlue: "#93c5fd",
  busyGray: "#cbd5e1",
  statusAccent: "#1d4ed8",
  heroErrTo: "#dc2626"
};

// CSS גלובלי זעיר: חיווי פוקוס למקלדת + אנימציית פעימה לנקודת "חי".
// מוזרק בזמן ריצה כדי לשרוד את תהליך ה־inject. נקרא שוב בכל החלפת ערכה
// (צבע השלד תלוי־ערכה), לכן זו פונקציה ולא IIFE חד־פעמי.
function renderDsCss() {
  if (typeof document === "undefined") return;
  let el = document.getElementById("ev-ds-css");
  if (!el) {
    el = document.createElement("style");
    el.id = "ev-ds-css";
    document.head.appendChild(el);
  }
  el.textContent =
    "button:focus-visible,a:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{" +
    "outline:2px solid " + C.primary + ";outline-offset:2px;border-radius:8px}" +
    "@keyframes evPulse{0%{transform:scale(1);opacity:1}50%{transform:scale(1.35);opacity:.55}100%{transform:scale(1);opacity:1}}" +
    ".ev-live-dot{animation:evPulse 1.6s ease-in-out infinite}" +
    "@keyframes evSpin{to{transform:rotate(360deg)}}" +
    ".ev-spinner{animation:evSpin .9s linear infinite;display:block;flex-shrink:0}" +
    "@keyframes evFadeUp{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}" +
    ".ev-view{animation:evFadeUp .18s ease-out}" +
    ".ev-stagger{animation:evFadeUp .24s ease-out backwards}" +
    "@keyframes evSkel{0%,100%{opacity:.5}50%{opacity:1}}" +
    ".ev-skel{animation:evSkel 1.4s ease-in-out infinite;background:" + C.skel + ";border-radius:8px}" +
    ".ev-press{transition:transform .08s ease}" +
    ".ev-press:active{transform:scale(.97)}" +
    "@keyframes evToastIn{from{opacity:0;transform:translate(-50%,-10px)}to{opacity:1;transform:translate(-50%,0)}}" +
    ".ev-toast-in{animation:evToastIn .18s ease-out}" +
    "@keyframes evBadgePop{0%{transform:scale(1)}40%{transform:scale(1.45)}100%{transform:scale(1)}}" +
    ".ev-badge-pop{animation:evBadgePop .45s ease-out}";
}
renderDsCss();

// משכי טוסט אחידים (ms)
const TOAST_MS = {
  info: 3200,
  ok: 3200,
  err: 5000
};

// ── Styles ─────────────────────────────────────────────────────────────────
// S נבנה מפונקציה (S_FACTORY) כדי שהחלפת ערכה תוכל לבנות אותו מחדש מול C
// המעודכן; S עצמו הוא תוצאת הבנייה הנוכחית ומתחלף בשלמותו ב־applyTheme.
// גל 6 פריט 6 (סקירת 31.12.2026): ששת ליטרלי הלבן הקצר שהיו בתוך S (actBtn/
// ava/btnP/toast/hero/heroErr — טקסט על משטח רווי) נותבו ל־C.onColor. הקיצור
// הוא זהה־ערך לצורה המלאה של onColor, ולכן אפס שינוי מראה בשתי הערכות (נעול ב־
// token-hygiene.test.mjs). חריגים מנומקים שנשארו ליטרליים בקובץ: שלושה ערכי
// rgba עם אלפא שאין להם טוקן מתאים — צל הכותרת rgba(14,165,198,0.08), צל
// הטוסט rgba(15,23,42,0.28) ומסלול הספינר rgba(14,165,198,0.25); ניתוב לטוקן
// אטום (C.primary / C.shadowPop) היה משנה את הערך המחושב, ולכן הם נעולים
// כחריגים באותו טסט במקום להיות מנותבים.
const S_FACTORY = () => ({
  app: {
    minHeight: "100vh",
    background: C.bg,
    fontSize: 16,
    lineHeight: 1.7,
    fontFamily: "'Heebo', 'Noto Sans Hebrew', Arial, sans-serif",
    direction: "rtl",
    maxWidth: 500,
    margin: "0 auto"
  },
  header: {
    background: `linear-gradient(180deg, ${C.card} 0%, ${C.headerGrad} 100%)`,
    borderBottom: "1px solid " + C.headerLine,
    position: "sticky",
    top: 0,
    zIndex: 100,
    boxShadow: "0 2px 12px rgba(14,165,198,0.08)"
  },
  hInner: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "12px 16px",
    gap: 10
  },
  hTitle: {
    fontSize: 18,
    fontWeight: 800,
    color: C.ink
  },
  backBtn: {
    background: "none",
    border: "none",
    color: C.primaryStrong,
    fontWeight: 700,
    fontSize: 14,
    cursor: "pointer",
    padding: "10px 14px",
    minHeight: 44,
    borderRadius: 8,
    fontFamily: "inherit"
  },
  main: {
    padding: "16px 16px 48px"
  },
  // מספרים טבולריים — סכומים לא "רוקדים" כשהם מתעדכנים
  num: {
    fontVariantNumeric: "tabular-nums"
  },
  sumRow: {
    display: "flex",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 16
  },
  sumCard: {
    flex: 1,
    background: C.card,
    borderRadius: 12,
    padding: "12px 8px",
    display: "flex",
    alignItems: "center",
    gap: 7,
    boxShadow: C.shadowCard
  },
  sumIcon: {
    fontSize: 18
  },
  sumVal: {
    fontSize: 16,
    fontWeight: 800,
    letterSpacing: -0.5
  },
  sumLbl: {
    fontSize: 13,
    color: C.meta,
    marginTop: 2
  },
  actRow: {
    display: "flex",
    gap: 8,
    marginBottom: 16,
    flexWrap: "wrap"
  },
  actBtn: {
    flex: 1,
    minWidth: 60,
    minHeight: 44,
    border: "none",
    borderRadius: 12,
    color: C.onColor,
    fontWeight: 700,
    fontSize: 14,
    padding: "11px 4px",
    cursor: "pointer"
  },
  quietBtn: {
    flex: "1 1 108px",
    minHeight: 44,
    background: C.card,
    border: "1px solid " + C.line,
    borderRadius: 12,
    color: C.body,
    fontWeight: 600,
    fontSize: 14,
    padding: "10px 8px",
    cursor: "pointer",
    fontFamily: "inherit"
  },
  // כפתור קטן לפעולות שורה (ערוך/ארכיון/מחק) — 44px גובה
  btnXS(bg, color) {
    return {
      background: bg,
      color: color,
      border: "1px solid transparent",
      borderRadius: 10,
      fontWeight: 700,
      fontSize: 13,
      padding: "0 14px",
      minHeight: 44,
      cursor: "pointer",
      fontFamily: "inherit",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      gap: 6
    };
  },
  secTitle: {
    fontSize: 16,
    fontWeight: 700,
    color: C.body,
    marginBottom: 10
  },
  cGrid: {
    display: "flex",
    flexDirection: "column",
    gap: 10
  },
  cCard: {
    background: C.card,
    borderRadius: 12,
    padding: 14,
    boxShadow: C.shadowCard,
    cursor: "pointer"
  },
  cTop: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    marginBottom: 8
  },
  ava(sz = 38, fs = 16) {
    return {
      width: sz,
      height: sz,
      borderRadius: "50%",
      background: `linear-gradient(135deg,${C.primary},${C.primaryBtn})`,
      color: C.onColor,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      fontWeight: 800,
      fontSize: fs,
      flexShrink: 0
    };
  },
  cName: {
    fontWeight: 700,
    fontSize: 15
  },
  cMeta: {
    fontSize: 13,
    color: C.meta
  },
  balBadge(d) {
    return {
      fontSize: 13,
      fontWeight: 700,
      borderRadius: 8,
      padding: "4px 10px",
      background: d ? C.warnSoft : C.okSoft,
      color: d ? C.warnInk : C.okInk
    };
  },
  miniStats: {
    display: "flex",
    flexWrap: "wrap"
  },
  mStat: {
    flex: "0 0 33.33%",
    textAlign: "center",
    padding: "3px 0"
  },
  mLbl: {
    display: "block",
    fontSize: 13,
    color: C.meta,
    marginBottom: 1
  },
  mVal: {
    fontSize: 13,
    fontWeight: 700,
    color: C.body
  },
  cHeader: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    marginBottom: 16
  },
  cNameLg: {
    fontSize: 20,
    fontWeight: 800,
    margin: 0
  },
  cPhone: {
    fontSize: 13,
    color: C.meta
  },
  tabs: {
    display: "flex",
    marginBottom: 12,
    borderBottom: "2px solid " + C.lineSoft
  },
  tab(a) {
    return {
      flex: 1,
      background: "none",
      border: "none",
      padding: "12px 0",
      minHeight: 44,
      fontSize: 14,
      color: a ? C.primaryStrong : C.meta,
      cursor: "pointer",
      fontWeight: a ? 700 : 500,
      borderBottom: a ? "2px solid " + C.primary : "none",
      marginBottom: a ? -2 : 0,
      fontFamily: "inherit"
    };
  },
  row: {
    background: C.card,
    borderRadius: 12,
    padding: "14px 14px",
    marginBottom: 10,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    boxShadow: C.shadowCard,
    position: "relative",
    overflow: "hidden"
  },
  rDate: {
    fontSize: 13,
    fontWeight: 600,
    color: C.body
  },
  rMeta: {
    fontSize: 13,
    color: C.meta
  },
  rCost: {
    fontSize: 13,
    color: C.meta,
    marginTop: 2
  },
  rAmt: {
    fontSize: 16,
    fontWeight: 800
  },
  rPft: {
    fontSize: 13,
    fontWeight: 600,
    color: C.okText
  },
  rbadge(c) {
    return {
      fontSize: 13,
      fontWeight: 700,
      padding: "3px 8px",
      borderRadius: 8,
      background: c + "22",
      color: c
    };
  },
  mBadge: {
    fontSize: 13,
    background: C.fillSoft,
    color: C.inkSoft,
    padding: "3px 8px",
    borderRadius: 8,
    marginTop: 3,
    display: "inline-block"
  },
  empty: {
    textAlign: "center",
    color: C.meta,
    background: C.card,
    border: "1px solid " + C.line,
    borderRadius: 12,
    padding: "24px 16px",
    fontSize: 14,
    lineHeight: 1.5
  },
  form: {
    background: C.card,
    borderRadius: 16,
    padding: 16,
    boxShadow: C.shadowCard,
    marginBottom: 16
  },
  fg: {
    marginBottom: 14
  },
  lbl: {
    display: "block",
    fontSize: 13,
    fontWeight: 600,
    color: C.body,
    marginBottom: 5
  },
  inp: {
    width: "100%",
    boxSizing: "border-box",
    border: "1.5px solid " + C.lineSoft,
    borderRadius: 8,
    padding: "10px 12px",
    fontSize: 16,
    color: C.inpInk,
    background: C.inpBg,
    outline: "none",
    fontFamily: "inherit"
  },
  rg: {
    display: "flex",
    gap: 14,
    flexWrap: "wrap"
  },
  rlbl: {
    fontSize: 14,
    display: "flex",
    alignItems: "center",
    gap: 4,
    cursor: "pointer"
  },
  errMsg: {
    color: C.errText,
    fontSize: 13,
    marginTop: 6
  },
  prev: {
    background: C.prevBg,
    border: "1.5px solid " + C.lineSoft,
    borderRadius: 12,
    padding: "12px 14px",
    marginBottom: 14
  },
  prevTitle: {
    fontWeight: 700,
    fontSize: 14,
    color: C.body,
    marginBottom: 8
  },
  pRow: {
    display: "flex",
    justifyContent: "space-between",
    padding: "4px 0",
    borderBottom: "1px solid " + C.lineFaint
  },
  acts: {
    display: "flex",
    gap: 10,
    marginTop: 4
  },
  btnP: {
    flex: 1,
    minHeight: 48,
    background: C.primaryBtn,
    color: C.onColor,
    border: "none",
    borderRadius: 12,
    padding: "13px",
    fontWeight: 700,
    fontSize: 16,
    cursor: "pointer",
    fontFamily: "inherit"
  },
  btnS: {
    flex: 1,
    minHeight: 48,
    background: C.fillSoft,
    color: C.body,
    border: "none",
    borderRadius: 12,
    padding: "13px",
    fontWeight: 600,
    fontSize: 16,
    cursor: "pointer",
    fontFamily: "inherit"
  },
  toast(t) {
    return {
      position: "fixed",
      top: 14,
      left: "50%",
      transform: "translateX(-50%)",
      color: C.onColor,
      fontWeight: 700,
      fontSize: 14,
      padding: "13px 22px",
      borderRadius: 14,
      background: t === "ok" ? C.ok : t === "info" ? C.warn : C.err,
      boxShadow: "0 8px 28px rgba(15,23,42,0.28)",
      zIndex: 9999,
      whiteSpace: "normal",
      maxWidth: "92vw",
      textAlign: "center",
      lineHeight: 1.4
    };
  },
  rep: {
    background: C.card,
    borderRadius: 12,
    padding: 16,
    boxShadow: C.shadowCard,
    marginBottom: 16
  },
  repH: {
    display: "flex",
    justifyContent: "space-between",
    fontWeight: 700,
    fontSize: 14,
    color: C.body,
    borderBottom: "1px solid " + C.lineSoft,
    paddingBottom: 10,
    marginBottom: 10
  },
  repRow: {
    display: "flex",
    justifyContent: "space-between",
    fontSize: 13,
    padding: "6px 0",
    borderBottom: "1px solid " + C.lineFaint
  },
  confirmBar: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    background: C.errSoft,
    border: "1.5px solid " + C.dangerLine,
    borderRadius: 12,
    padding: "8px 12px"
  },
  confirmOverlay: {
    position: "absolute",
    inset: 0,
    background: C.card,
    borderRadius: 12,
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "0 12px",
    border: "1.5px solid " + C.dangerLine,
    zIndex: 10
  },
  statBox: {
    background: C.card,
    borderRadius: 12,
    padding: 16,
    boxShadow: C.shadowCard,
    marginBottom: 14
  },
  statTitle: {
    fontSize: 14,
    fontWeight: 700,
    color: C.body,
    marginBottom: 10
  },
  // ── סבב 2: תג pill אחיד (999), כרטיס סטטוס, hero ─────────────────────────
  pill(bg, ink) {
    return {
      display: "inline-flex",
      alignItems: "center",
      gap: 5,
      fontSize: 13,
      fontWeight: 700,
      padding: "5px 11px",
      borderRadius: 999,
      background: bg,
      color: ink,
      whiteSpace: "nowrap",
      lineHeight: 1.3
    };
  },
  // כרטיס סטטוס בסגנון ActiveChargeCards: לבן + פס צבעוני בצד
  statusCard(accent) {
    return {
      background: C.card,
      borderRadius: 12,
      padding: "12px 14px",
      boxShadow: C.shadowCard,
      borderInlineStart: `4px solid ${accent}`,
      display: "flex",
      alignItems: "center",
      gap: 10,
      marginBottom: 12
    };
  },
  hero: {
    borderRadius: 16,
    padding: "18px 18px",
    background: `linear-gradient(135deg,${C.heroFrom},${C.heroGradTo})`,
    color: C.onColor,
    boxShadow: C.shadowPop,
    marginBottom: 16,
    position: "relative",
    overflow: "hidden"
  },
  heroErr: {
    borderRadius: 16,
    padding: "18px 18px",
    background: `linear-gradient(135deg,${C.heroErrFrom},${C.heroErrTo})`,
    color: C.onColor,
    boxShadow: C.shadowPop,
    marginBottom: 16,
    position: "relative",
    overflow: "hidden"
  },
  heroNum: {
    fontSize: 26,
    fontWeight: 800,
    letterSpacing: -0.5,
    fontVariantNumeric: "tabular-nums",
    lineHeight: 1.15
  },
  heroLabel: {
    fontSize: 13,
    opacity: 1,
    marginTop: 2
  },
  // צ׳יפ תובנה בסגנון InsightsStrip
  chip(bg, ink, onClick) {
    return {
      background: bg,
      color: ink,
      border: "none",
      borderRadius: 999,
      padding: "8px 12px",
      fontSize: 13,
      fontWeight: 700,
      display: "inline-flex",
      alignItems: "center",
      gap: 6,
      whiteSpace: "nowrap",
      cursor: onClick ? "pointer" : "default",
      fontFamily: "inherit",
      minHeight: 44,
      lineHeight: 1.3
    };
  }
});
let S = S_FACTORY();

// ── ערכת נושא (גל מצב כהה) ─────────────────────────────────────────────────
// ההעדפה נשמרת מקומית במכשיר בלבד (THEME_KEY) — לא חלק מבלוב הענן:
// config מסונכרן לענן, והערכה היא העדפת מכשיר. ברירת מחדל בריצה ראשונה:
// "auto" — לפי מערכת ההפעלה (prefers-color-scheme).
const THEME_PREFS = ["light", "dark", "auto"];
function normalizeThemePref(v) {
  return THEME_PREFS.indexOf(v) >= 0 ? v : "auto";
}
function resolveTheme(pref, systemDark) {
  const p = normalizeThemePref(pref);
  return p === "auto" ? (systemDark ? "dark" : "light") : p;
}
function systemPrefersDark() {
  try {
    return typeof window !== "undefined" && !!window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch { return false; }
}
function getThemePref() {
  try { return normalizeThemePref(localStorage.getItem(THEME_KEY)); } catch { return "auto"; }
}
function currentTheme() {
  return resolveTheme(getThemePref(), systemPrefersDark());
}
const themeListeners = [];
// מחיל את הערכה הנוכחית: מחליף את ערכי C, בונה את S מחדש, ומעדכן את
// מסגרת הדפדפן (color-scheme + רקע המסמך). רינדור מחדש נעשה ע״י המאזינים
// (App נרשם ב־themeListeners) — בלי reload.
function applyTheme() {
  const resolved = currentTheme();
  Object.assign(C, resolved === "dark" ? C_DARK : C_LIGHT);
  S = S_FACTORY();
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.colorScheme = resolved;
    document.documentElement.style.background = C.bg;
    if (document.body) document.body.style.background = C.bg;
    // כתיבה מחדש של כלל ה־prepaint של המעטפת (body !important) — אחרת הוא נועל את רקע הגוף לערכת הטעינה הראשונה
    const pre = document.getElementById("ev-theme-prepaint");
    if (pre) pre.textContent = "body{background:" + C.bg + "!important;color:" + C.ink + "}";
    renderDsCss();
  }
  for (const fn of themeListeners) { try { fn(resolved); } catch {} }
  return resolved;
}
function setThemePref(pref) {
  try { localStorage.setItem(THEME_KEY, normalizeThemePref(pref)); } catch {}
  return applyTheme();
}
applyTheme();
if (typeof window !== "undefined" && window.matchMedia) {
  const themeMq = window.matchMedia("(prefers-color-scheme: dark)");
  const onThemeMq = () => { if (getThemePref() === "auto") applyTheme(); };
  if (themeMq.addEventListener) themeMq.addEventListener("change", onThemeMq);
  else if (themeMq.addListener) themeMq.addListener(onThemeMq);
}

// ── רכיבי עיצוב משותפים (סבב 2) ──────────────────────────────────────────
// ספינר SVG ציאני
function Spinner(props) {
  const s = (props && props.s) || 18;
  const st = (props && props.style) || {};
  return React.createElement("span", {
    className: "ev-spinner",
    "aria-hidden": "true",
    style: {
      width: s,
      height: s,
      borderRadius: "50%",
      border: "2.5px solid rgba(14,165,198,0.25)",
      borderTopColor: C.primary,
      ...st
    }
  });
}

// מצב ריק מעוצב: אייקון בעיגול + כותרת + הסבר + כפתור פעולה
function EmptyState(props) {
  const tone = props.tone || "primary";
  const bg = tone === "ok" ? C.okSoft : tone === "err" ? C.errSoft : C.primarySoft;
  const ink = tone === "ok" ? C.okInk : tone === "err" ? C.errInk : C.primaryStrong;
  return React.createElement("div", {
    style: { ...S.empty, padding: "28px 18px" },
    "data-testid": props.testid || "empty-state"
  },
    React.createElement("div", {
      style: {
        width: 64, height: 64, borderRadius: "50%", background: bg,
        display: "flex", alignItems: "center", justifyContent: "center",
        margin: "0 auto 12px", color: ink
      }
    }, React.createElement(Icon, { n: props.icon || "inbox", s: 30 })),
    React.createElement("div", {
      style: { fontWeight: 800, fontSize: 15, color: C.ink, marginBottom: 4 }
    }, props.title),
    props.sub && React.createElement("div", {
      style: { fontSize: 13, color: C.meta, marginBottom: props.actionLabel ? 14 : 0, lineHeight: 1.55 }
    }, props.sub),
    props.actionLabel && React.createElement("button", {
      type: "button",
      onClick: props.onAction,
      className: "ev-press",
      style: { ...S.btnP, flex: "0 0 auto", display: "inline-block", minHeight: 44, fontSize: 14, padding: "10px 24px" }
    }, props.actionLabel)
  );
}
