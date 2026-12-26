/**
 * src/views/report.js — דוח חודשי ללקוח + וואטסאפ.
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json).
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 */
// ── Report (חודשי ללקוח + וואטסאפ) ─────────────────────────────────────────
function Report({
  cid,
  clients,
  sessions,
  payments,
  go
}) {
  const c = clients.find(x => x.id === cid);
  const now = new Date();
  const [mo, setMo] = useState(now.getMonth());
  const [yr, setYr] = useState(now.getFullYear());
  const ss = sessions.filter(s => {
    const d = new Date(s.date);
    return s.clientId === cid && d.getMonth() === mo && d.getFullYear() === yr;
  }).sort((a, b) => new Date(a.date) - new Date(b.date));
  const total = ss.reduce((a, s) => a + s.amountBilled, 0);
  const bal = clientBalance(c, sessions, payments);
  const shiftEntry = monthlyShiftSavings(getConfig(), sessions, businessExcludedIds(clients), yr, mo).byClient.find(v => v.clientId === cid);
  const summary = clientMonthlySummary(c, sessions, payments, yr, mo, {
    shiftSaving: shiftEntry ? shiftEntry.saving : 0
  });
  const summaryText = () => waMonthlySummary(summary, {
    name: c === null || c === void 0 ? void 0 : c.name,
    monthLabel: `${MONTHS[mo]} ${yr}`
  });
  const minYr = Math.min(now.getFullYear(), ...sessions.map(s => new Date(s.date).getFullYear()).filter(y => !isNaN(y)));
  const yrs = [];
  for (let y = minYr; y <= now.getFullYear(); y++) yrs.push(y);
  const reportText = () => [`דוח טעינות – ${c === null || c === void 0 ? void 0 : c.name}`, `חודש: ${MONTHS[mo]} ${yr}`, "─────────────────", ...ss.map(s => `${fdateDay(s.date)} ${ftime(s.date)} | ${s.kwhInflated} קוט"ש | ${ils(s.amountBilled)}`), "─────────────────", `סה"כ לתשלום: ${ils(total)}`, `יתרה נוכחית: ${ils(bal)}`].join("\n");
  return /*#__PURE__*/React.createElement("main", {
    style: S.main
  }, /*#__PURE__*/React.createElement("div", {
    style: {
      display: "flex",
      gap: 8,
      marginBottom: 16
    }
  }, /*#__PURE__*/React.createElement("select", {
    style: S.inp,
    value: mo,
    onChange: e => setMo(+e.target.value)
  }, MONTHS.map((m, i) => /*#__PURE__*/React.createElement("option", {
    key: i,
    value: i
  }, m))), /*#__PURE__*/React.createElement("select", {
    style: S.inp,
    value: yr,
    onChange: e => setYr(+e.target.value)
  }, yrs.map(y => /*#__PURE__*/React.createElement("option", {
    key: y,
    value: y
  }, y)))), /*#__PURE__*/React.createElement("div", {
    style: S.rep
  }, /*#__PURE__*/React.createElement("div", {
    style: { ...S.repH, alignItems: "center" }
  }, /*#__PURE__*/React.createElement("span", {
    style: { display: "inline-flex", alignItems: "center", gap: 8, color: C.primaryStrong }
  }, /*#__PURE__*/React.createElement(Icon, { n: "chart", s: 20 }), /*#__PURE__*/React.createElement("span", { style: { color: C.ink } }, c === null || c === void 0 ? void 0 : c.name)), /*#__PURE__*/React.createElement("span", {
    style: S.pill(C.primarySoft, C.primaryInk)
  }, MONTHS[mo], " ", yr)), ss.length === 0 && /*#__PURE__*/React.createElement(EmptyState, {
    icon: "chart",
    title: "בחודש הזה עוד לא נרשמו טעינות",
    sub: "אפשר להוסיף טעינה ידנית או לחכות לסנכרון מ-Wevo.",
    actionLabel: "הוסף טעינה",
    onAction: () => go && go("add-s")
  }), ss.map(s => /*#__PURE__*/React.createElement("div", {
    key: s.id,
    style: S.repRow
  }, /*#__PURE__*/React.createElement("span", null, fdateDay(s.date), " ", ftime(s.date)), /*#__PURE__*/React.createElement("span", null, s.kwhInflated, " קוט״ש"), /*#__PURE__*/React.createElement("span", {
    style: {
      fontWeight: 700
    }
  }, ils(s.amountBilled)))), ss.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: { ...S.hero, marginTop: 12, marginBottom: 12 }
  }, /*#__PURE__*/React.createElement("div", { style: S.heroLabel }, "סה״כ לתשלום"), /*#__PURE__*/React.createElement("div", { style: S.heroNum }, ils(total)), /*#__PURE__*/React.createElement("div", { style: { ...S.heroLabel, marginTop: 6 } }, ss.length, " טעינות · ", MONTHS[mo], " ", yr))), /*#__PURE__*/React.createElement("div", {
    style: S.statusCard(bal > 0 ? C.err : C.ok)
  }, /*#__PURE__*/React.createElement("span", { style: { fontWeight: 700, fontSize: 14, color: C.body } }, "יתרה נוכחית"), /*#__PURE__*/React.createElement("span", {
    style: {
      ...S.num,
      marginInlineStart: "auto",
      fontWeight: 800,
      fontSize: 20,
      color: bal > 0 ? C.errText : C.okText
    }
  }, ils(bal))), summary.hasActivity && /*#__PURE__*/React.createElement("div", {
    "data-testid": "report-summary",
    style: {
      background: C.card,
      borderRadius: 12,
      padding: 14,
      marginTop: 12,
      boxShadow: C.shadowCard
    }
  }, /*#__PURE__*/React.createElement("div", {
    style: { fontWeight: 800, fontSize: 15, color: C.ink, marginBottom: 6 }
  }, "סיכום חודשי"), /*#__PURE__*/React.createElement("div", {
    style: { fontSize: 14, color: C.body, lineHeight: 1.7 }
  }, summary.sessionsCount > 0 ? `מספר טעינות: ${summary.sessionsCount} · סה"כ ${summary.totalKwh} קוט"ש` : "לא היו טעינות החודש", /*#__PURE__*/React.createElement("br", null), summary.sessionsCount > 0 ? `סה"כ חיוב: ${ils(summary.billed)} · שולם החודש: ${ils(summary.paid)}` : `שולם החודש: ${ils(summary.paid)}`), summary.shiftSaving > 0 && /*#__PURE__*/React.createElement("div", {
    "data-testid": "report-summary-shift",
    style: { fontSize: 13, color: C.meta, marginTop: 6, lineHeight: 1.5 }
  }, `חיסכון אפשרי בטעינה בשעות זולות: ${ils(summary.shiftSaving)}`), /*#__PURE__*/React.createElement("div", {
    style: S.acts
  }, /*#__PURE__*/React.createElement("button", {
    style: {
      ...S.btnP,
      background: C.wa,
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      gap: 6
    },
    "data-testid": "report-summary-draft",
    onClick: () => openWaDraft({
      phone: c === null || c === void 0 ? void 0 : c.phone,
      name: c === null || c === void 0 ? void 0 : c.name,
      text: summaryText()
    })
  }, /*#__PURE__*/React.createElement(Icon, { n: "send", s: 16 }), "טיוטת סיכום"), /*#__PURE__*/React.createElement("button", {
    style: { ...S.btnS, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 },
    "data-testid": "report-summary-copy",
    onClick: () => navigator.clipboard.writeText(summaryText())
  }, /*#__PURE__*/React.createElement(Icon, { n: "edit", s: 16 }), "העתק סיכום"))), ss.length > 0 && /*#__PURE__*/React.createElement("div", {
    style: S.acts
  }, /*#__PURE__*/React.createElement("button", {
    style: {
      ...S.btnP,
      background: C.wa,
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      gap: 6
    },
    onClick: () => openWaDraft({
      phone: c === null || c === void 0 ? void 0 : c.phone,
      name: c === null || c === void 0 ? void 0 : c.name,
      text: reportText()
    })
  }, /*#__PURE__*/React.createElement(Icon, { n: "send", s: 16 }), "טיוטה"), /*#__PURE__*/React.createElement("button", {
    style: { ...S.btnS, display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6 },
    onClick: () => navigator.clipboard.writeText(reportText())
  }, /*#__PURE__*/React.createElement(Icon, { n: "edit", s: 16 }), "העתק")));
}

