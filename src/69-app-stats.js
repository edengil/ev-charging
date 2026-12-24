/**
 * src/69-app-stats.js — בונה ה־stats של App כפונקציה טהורה (הופרד מ־70-app, תוכנית 24.12 חילוץ 1).
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json).
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 */
// ── deriveClientStats: העשרת כל לקוח בסכומים/סטטוסים לדשבורד ולמסכים ──────
// פונקציה טהורה: הקורא (App) לוכד new Date() פעם אחת לרינדור ומעביר now;
// אין קריאות שעון פנימיות. ב־App נשאר רק מעטף ה־useMemo עם אותו מערך
// תלויות, והצרכנים של stats לא השתנו.
//
// ⚠️ אסימטריה מכוונת, מאופיינת בטסטים (tests/unit/app-stats-derivation):
// ה־balance מחושב על **כל** ה־sessions של הלקוח (clientBalance בלי סינון),
// בעוד count/profit/cost/last מחושבים על ss המסונן source !== "wevo-sync".
// גם lastActivityMs נגזר מכל הטעינות ומהפתוחות. לא "לתקן" בלי החלטה.
function deriveClientStats(clients, sessions, payments, openSess, now) {
  const mo = now.getMonth(),
    yr = now.getFullYear();
  return clients.map(c => {
    const ss = sessions.filter(s => s.clientId === c.id && s.source !== "wevo-sync");
    const balance = clientBalance(c, sessions, payments);
    const monthSs = ss.filter(s => {
      const d = new Date(s.date);
      return d.getMonth() === mo && d.getFullYear() === yr;
    });
    const monthP = monthSs.reduce((a, s) => a + (Number(s.profit) || 0), 0);
    const monthCost = monthSs.reduce((a, s) => a + (Number(s.costToOwner) || 0), 0);
    const totalP = ss.reduce((a, s) => a + (Number(s.profit) || 0), 0);
    const totalCost = ss.reduce((a, s) => a + (Number(s.costToOwner) || 0), 0);
    const last = [...ss].sort((a, b) => new Date(b.date) - new Date(a.date))[0];
    const lastActivityMs = clientLastActivityMs(c.id, sessions, openSess);
    const archived = isClientArchived(c);
    const inactive = isClientInactive(c, lastActivityMs);
    return {
      ...c,
      balance,
      monthP,
      monthCost,
      totalP,
      totalCost,
      count: ss.length,
      last,
      lastActivityMs,
      archived,
      inactive,
      hidden: hideClientFromDashboard(c, lastActivityMs, balance),
      isSelf: isSelfClient(c)
    };
  });
}
