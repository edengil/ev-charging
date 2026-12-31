/**
 * src/views/complete-session-helpers.js — עוזרים טהורים של מסך השלמת הטעינה.
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json).
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 * פיצול מכני (גל 6, פריט 5 בסקירת 31.12.2026): שלושת הבלוקים הועברו מילה במילה
 * מתוך גוף הרכיב CompleteSession שב־complete-session.js; לוגיקת החיוב לא שונתה.
 * אפיון: tests/unit/complete-session-split.test.mjs.
 */
// ── חלונות החיוב של מסך ההשלמה ────────────────────────────────────────────
// ארבעת חלונות החיוב (כלל עדן): חיבור/התחלת־זרם × סיום־זרם/הוצאה — תמיד
// מוצגים עם סכום, הגבוה מובחר ברירת מחדל (הבחירה עצמה נשארה ברכיב).
function computeBillAlternatives({ kwh, timelineRelevant, isSelf, fr, customRate, sessionTimeline, c, adjVal }) {
    const kwhN = parseFloat(kwh);
    if (!timelineRelevant || !(kwhN > 0) || isSelf) return [];
    const cr = fr === "custom" ? parseFloat(customRate) || null : null;
    const labels = { plugIn: "חיבור כבל", chargeStart: "התחלת טעינה", chargeEnd: "סיום טעינה", plugOut: "הוצאת כבל" };
    const out = [];
    for (const sk of ["plugIn", "chargeStart"]) {
      const sAt = pointAt(sessionTimeline, sk);
      if (!sAt) continue;
      for (const ek of ["chargeEnd", "plugOut"]) {
        const eAt = pointAt(sessionTimeline, ek);
        if (!eAt) continue;
        const sm = toMs(sAt);
        const em = toMs(eAt);
        if (sm == null || em == null || em <= sm) continue;
        const raw = calcSession(kwhN, new Date(sm), new Date(em), fr === "regular", fr === "premium", cr);
        const billed = billingForClient(raw, c, { adjust: adjVal, actualCost: raw.costToOwner });
        if (!billed) continue;
        out.push({
          sk,
          ek,
          label: `${labels[sk]} ← ${labels[ek]}`,
          range: `${formatTimelineClock(sAt)} ← ${formatTimelineClock(eAt)}`,
          mins: Math.round((em - sm) / 60000),
          amount: billed.amountBilled
        });
      }
    }
    return out;
}
// ── שורות התצוגה המקדימה ──────────────────────────────────────────────────
// מערך [תווית, ערך, צבע] כפי שנבנה בתוך שרשרת הרינדור של הרכיב.
function completePreviewRows(prev, adjVal, isSelf) {
  return (isSelf ? [[`קוט״ש`, String(prev.kwhRaw), null], ["חיוב אשראי (עלות בפועל)", ilsFull(prev.amountBilled), C.primary], ["סטטוס", /*#__PURE__*/React.createElement("span", {
    style: S.pill(C.primarySoft, C.primaryInk)
  }, /*#__PURE__*/React.createElement(Icon, {
    n: "check",
    s: 12
  }), " אשראי · ללא חוב"), C.primary]] : [[`קוט״ש מנופח`, `${prev.kwhRaw} → ${prev.kwhInflated}`, null], ["תעריף", `${ilsFull(prev.rate)} | ${prev.rateLabel}`, null], ["לחיוב (לפני תוספת)", ils(prev.amountBilled - adjVal), null], ...(adjVal !== 0 ? [["תוספת/הנחה", `${adjVal > 0 ? "+" : ""}${ilsFull(adjVal)}`, adjVal > 0 ? C.warn : C.ok]] : []), ["סה״כ לחיוב", ils(prev.amountBilled), C.primaryStrong], ["עלות בפועל 🔒", prev.costToOwner != null ? ilsFull(prev.costToOwner) : "", C.meta], ["רווח", ilsFull(prev.profit), C.okInk]]);
}
// ── בניית רשומת הטעינה הנשמרת ─────────────────────────────────────────────
// ליטרל האובייקט שנמסר ל־onSave בלחיצת השמירה, כפונקציה טהורה.
function buildCompletedSessionData({ openSession, saveTl, effectiveStart, edt, billStartKey, billEndKey, preferMaxBill, prev, isWevoLinked, durMins }) {
  return {
      id: uid(),
      clientId: openSession.clientId,
      date: effectiveStart,
      endDate: edt || null,
      plugInAt: saveTl.plugInAt || openSession.plugInAt || effectiveStart,
      chargeStartedAt: saveTl.chargeStartAt || openSession.chargeStartedAt || null,
      chargeEndedAt: saveTl.chargeEndAt || openSession.chargeEndedAt || edt || null,
      plugOutAt: saveTl.plugOutAt || openSession.plugOutAt || null,
      billStartKey,
      billEndKey,
      preferMaxBill,
      ...prev,
      source: isWevoLinked ? "wevo-live" : "manual",
      wevoTxnId: openSession.wevoTxnId != null ? String(openSession.wevoTxnId) : null,
      notes: (() => {
        const base = String(openSession.notes || "");
        const tid = openSession.wevoTxnId != null ? String(openSession.wevoTxnId) : "";
        if (!tid || base.includes("txn#" + tid)) return base;
        return base ? base + " | txn#" + tid : "txn#" + tid;
      })(),
      durMin: durMins > 0 ? durMins : prev.durMin,
      electricityCost: openSession.liveElecCost != null ? Number(openSession.liveElecCost) : prev.electricityCost,
      avgRateKW: openSession.avgRateKW != null ? Number(openSession.avgRateKW) : null,
      maxRateKW: openSession.maxRateKW != null ? Number(openSession.maxRateKW) : null,
      stopReason: openSession.stopReason || null,
      wevoOrigin: openSession.wevoOrigin || null,
      didCompleteFull: !!openSession.didCompleteFull,
      isBoost: !!(openSession.wevoFlags && openSession.wevoFlags.isBoost)
    };
}
