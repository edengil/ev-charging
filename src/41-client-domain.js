/**
 * src/41-client-domain.js — תחום־הלקוח: חיוב, יתרות, ארכיון ורכבים ידועים (הופרד מ־40-wevo-sync, תוכנית 24.12 חילוץ 2).
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json) — מיד אחרי src/40-wevo-sync.js.
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 * קובץ src ולא מודול lib: הבלוק קורא גלובלים שחיים ב־src (ils, formatDurMins,
 * minsBetweenLocal מ־30-utils; S.balBadge מ־60-styles, נקרא רק בזמן רינדור).
 * גשר ה־window.__EV_WA__ נשאר ב־40-wevo-sync.js בין שני המקטעים שעברו לכאן.
 */
function selfClientIds(clients) {
  return new Set((clients || []).filter(isSelfClient).map(c => c.id));
}

/**
 * סט החרגה לאגרגציות "לקוחות בלבד": עצמי + "לא משויך". שורות־המראה של
 * הדמה אינן הכנסה/הוצאה/רווח/חיסכון של לקוח — כל קריאת אגרגציה עסקית
 * (stats, dashboard, report, profitMonthToDay) עוברת דרך הסט הזה.
 */
function businessExcludedIds(clients) {
  const ids = selfClientIds(clients);
  unassignedClientIds(clients).forEach(id => ids.add(id));
  return ids;
}

/** טעינות לקוחות בלבד — בלי עדן/עצמי ובלי "לא משויך" (לממוצעים והשוואת רווח עסקי) */
function isNeighborSession(s, selfIds) {
  if (!s) return false;
  if (s.selfPaid) return false;
  // שורת־מראה של הדמה אינה טעינת לקוח — מוחרגת גם אם הקורא העביר selfIds בלבד
  if (s.clientId === UNASSIGNED_CLIENT_ID) return false;
  if (selfIds && selfIds.has(s.clientId)) return false;
  return true;
}

/** רווח מצטבר מתחילת החודש עד יום D (כולל), ללא טעינות עצמי/לא־משויך */
function profitMonthToDay(sessions, clients, y, m, day) {
  const selfIds = businessExcludedIds(clients);
  return (sessions || []).reduce((a, s) => {
    if (!isNeighborSession(s, selfIds)) return a;
    const d = new Date(s.date);
    if (isNaN(d) || d.getFullYear() !== y || d.getMonth() !== m || d.getDate() > day) return a;
    return a + (Number(s.profit) || 0);
  }, 0);
}

/** עדן (עצמי): רק עלות בפועל, בלי ניפוח / פרימיום / תוספות — יורד באשראי */
function billingForClient(calc, client, {
  adjust = 0,
  actualCost
} = {}) {
  if (!calc) return null;
  if (isSelfClient(client)) {
    const cost = Math.round(Number(actualCost != null ? actualCost : calc.costToOwner) * 100) / 100;
    const kwhRaw = Number(calc.kwhRaw) || 0;
    return {
      ...calc,
      costToOwner: cost,
      kwhInflated: kwhRaw,
      amountBilled: cost,
      profit: 0,
      rate: kwhRaw > 0 ? Math.round(cost / kwhRaw * 1000) / 1000 : 0,
      rateLabel: "אשראי (עלות בפועל)",
      premiumRatio: 0,
      isMixed: false,
      selfPaid: true
    };
  }
  if (isUnassignedClient(client)) {
    // "לא משויך": הקפאת סכומים כמו עצמי — עלות בפועל בלבד, בלי חישוב מחדש
    // בתעריף לקוח/פרימיום ובלי תוספות; אבל לא selfPaid ולא תווית אשראי —
    // זו לא טעינה של עדן, ואסור שתיספר ככזו בשום סיכום.
    const cost = Math.round(Number(actualCost != null ? actualCost : calc.costToOwner) * 100) / 100;
    const kwhRaw = Number(calc.kwhRaw) || 0;
    return {
      ...calc,
      costToOwner: cost,
      kwhInflated: kwhRaw,
      amountBilled: cost,
      profit: 0,
      rate: kwhRaw > 0 ? Math.round(cost / kwhRaw * 1000) / 1000 : 0,
      premiumRatio: 0,
      isMixed: false,
      selfPaid: false
    };
  }
  const adj = Number(adjust) || 0;
  const cost = actualCost != null && !isNaN(Number(actualCost))
    ? Math.round(Number(actualCost) * 100) / 100
    : calc.costToOwner;
  const billed = calc.amountBilled + adj;
  return {
    ...calc,
    costToOwner: cost,
    amountBilled: billed,
    profit: Math.round((billed - cost) * 100) / 100
  };
}

/** תצוגה מקדימה מעריכת טעינה — הערכים השמורים, בלי חישוב מחדש */
function previewFromSession(s) {
  if (!s) return null;
  return {
    kwhRaw: Number(s.kwhRaw) || 0,
    kwhInflated: Number(s.kwhInflated) || 0,
    premiumRatio: Number(s.premiumRatio) || 0,
    isMixed: !!s.isMixed,
    rate: Number(s.rate) || 0,
    amountBilled: Number(s.amountBilled) || 0,
    costToOwner: Number(s.costToOwner) || 0,
    profit: Number(s.profit) || 0,
    rateLabel: s.rateLabel || "",
    ownerRate: s.ownerRate,
    selfPaid: !!s.selfPaid
  };
}

function initialEditDuration(session) {
  if (!session) return "";
  if (Number(session.durMin) > 0) return formatDurMins(session.durMin);
  if (session.endDate && session.date) {
    const m = minsBetweenLocal(session.date, session.endDate);
    if (m > 0) return formatDurMins(m);
  }
  return "";
}

function repairSelfSessions(clients, sessions) {
  let changed = false;
  const out = (sessions || []).map(s => {
    const c = (clients || []).find(x => x.id === s.clientId);
    if (!isSelfClient(c)) return s;
    const cost = Math.round(Number(s.costToOwner) * 100) / 100;
    const billed = Math.round(Number(s.amountBilled) * 100) / 100;
    const kwhRaw = Number(s.kwhRaw) || 0;
    if (billed === cost && Number(s.profit) === 0 && s.selfPaid) return s;
    changed = true;
    return {
      ...s,
      kwhInflated: kwhRaw || s.kwhInflated,
      amountBilled: cost,
      profit: 0,
      rate: kwhRaw > 0 ? Math.round(cost / kwhRaw * 1000) / 1000 : s.rate,
      rateLabel: "אשראי (עלות בפועל)",
      premiumRatio: 0,
      isMixed: false,
      selfPaid: true
    };
  });
  return {
    sessions: out,
    changed
  };
}

function findEdenClient(clients) {
  return clients.find(c => isSelfClient(c)) || clients.find(c => /עדן/.test(c.name) && (/עצמי/.test(c.name) || /🔒/.test(c.name))) || clients.find(c => /עדן/.test(c.name));
}

/** פרטי רכב ידועים לשכנים — נמרחים בטעינת נתונים */
function applyKnownClientCars(clients) {
  let changed = false;
  const out = (clients || []).map(c => {
    if (!c || !c.name) return c;
    const patch = knownCarPatchForName(c.name, isSelfClient(c));
    if (!patch) return c;
    const next = {
      carBrand: patch.carBrand || c.carBrand || "",
      carModel: patch.carModel ? patch.carModel : c.carModel || "",
      carPlate: patch.carPlate ? patch.carPlate : c.carPlate || ""
    };
    if (c.carBrand === next.carBrand && (c.carPlate || "") === next.carPlate && (c.carModel || "") === next.carModel) {
      return c;
    }
    changed = true;
    return {
      ...c,
      ...next
    };
  });
  return {
    clients: out,
    changed
  };
}

function formatBalanceText(balance, {
  isSelf = false
} = {}) {
  if (isSelf) return "אשראי ✓";
  const bal = Number(balance) || 0;
  if (hasDebt(bal)) return `חוב: ${ils(bal)}`;
  if (hasCredit(bal)) return `יתרת זכות ${ils(Math.abs(bal))}`;
  return "מסולק ✓";
}
function balanceColor(balance, isSelf) {
  if (isSelf) return C.primary;
  if (hasDebt(balance)) return C.amber;
  if (hasCredit(balance)) return C.emeraldText;
  return C.emerald;
}
function balanceBadgeStyle(balance, isSelf) {
  if (isSelf) {
    return {
      fontSize: 13,
      fontWeight: 700,
      borderRadius: 8,
      padding: "3px 8px",
      background: C.tintSky,
      color: C.skyInk
    };
  }
  if (hasCredit(balance)) {
    return {
      fontSize: 13,
      fontWeight: 700,
      borderRadius: 8,
      padding: "3px 8px",
      background: C.okSoft,
      color: C.okText,
      border: "1px solid " + C.tintOkLine2
    };
  }
  return S.balBadge(hasDebt(balance));
}
function balanceSumLabel(balance, isSelf) {
  if (isSelf) return "סטטוס";
  if (hasCredit(balance)) return "יתרת זכות";
  if (hasDebt(balance)) return "יתרת חוב";
  return "יתרה";
}
function balanceSumVal(balance, isSelf) {
  if (isSelf) return "אשראי ✓";
  if (hasCredit(balance)) return ils(Math.abs(balance));
  return ils(balance);
}

/** ארכיון לקוחות לא פעילים — ברירת מחדל חודש אחד */
const ARCHIVE_INACTIVE_MS = 30 * 24 * 60 * 60 * 1000;

function clientLastActivityMs(clientId, sessions, openSess) {
  let max = 0;
  (sessions || []).forEach(s => {
    if (s.clientId !== clientId) return;
    const t = new Date(s.date).getTime();
    if (t > max) max = t;
  });
  (openSess || []).forEach(o => {
    if (o.clientId !== clientId) return;
    const t = new Date(o.endDate || o.startDate || 0).getTime();
    if (t > max) max = t;
  });
  return max > 0 ? max : null;
}

function isClientArchived(c) {
  return !!(c && c.archived);
}

/** לא פעיל לפי תאריך טעינה אחרונה — עדן אף פעם לא נחשב לא פעיל */
function isClientInactive(c, lastActivityMs, nowMs = Date.now()) {
  if (!c || isSelfClient(c)) return false;
  if (!lastActivityMs) return false; // לקוח חדש בלי טעינות — נשאר ברשימה
  return nowMs - lastActivityMs > ARCHIVE_INACTIVE_MS;
}

/** מוסתר מדשבורד: בארכיון ידני, או לא פעיל אוטומטית — אלא אם שוחזר ידנית (archived: false).
 *  חוב פתוח לעולם לא נכנס לארכיון (החלטת עדן, 15.12.2026): לקוח שחייב כסף תמיד גלוי —
 *  גם בארכיון ידני וגם אחרי 30 ימי חוסר פעילות. ההסתרה נגזרת מהיתרה בכל רינדור,
 *  לא נשמרת על הלקוח: כשהחוב נסגר, התנהגות הארכיון הקודמת חוזרת אוטומטית. */
function hideClientFromDashboard(c, lastActivityMs, balance) {
  // שומר מפורש ל"לא משויך": הדמה לעולם לא מוסתר — לא דרך ארכיון ולא דרך
  // חוסר פעילות (שורות־מראה ישנות הן המקרה השכיח אצלו). לא להסתמך על
  // archived:false בלבד: עותק שיגיע ממיזוג/שחזור בלי השדה עדיין מוגן כאן.
  if (!c || isSelfClient(c) || isUnassignedClient(c)) return false;
  if (hasDebt(balance)) return false; // חוב פתוח — לעולם לא מוסתר
  if (c.archived === true) return true;
  if (c.archived === false) return false; // שוחזר מהארכיון — נשאר גלוי
  return isClientInactive(c, lastActivityMs);
}
