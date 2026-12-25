import { test, expect, openApp, CLIENT_A, CLIENT_SELF, normTxt } from "../helpers/app.mjs";

function textFromWaUrl(url) {
  const u = new URL(url);
  return u.searchParams.get("text") || "";
}

test.describe("whatsapp-messages", () => {
  test("תבניות הודעה לפי חוב / זכות / מסולק", async ({ page }) => {
    await openApp(page);
    const msgs = await page.evaluate(() => {
      const { waChargeMessage, waLink } = window.__EV_WA__;
      return {
        settled: waChargeMessage(42, 0),
        debt: waChargeMessage(40, 120),
        credit: waChargeMessage(35, -80),
        self: waChargeMessage(20, 0, { isSelf: true }),
        firstCharge: waChargeMessage(55, 55),
        link: waLink("0501234567", "היי מה קורה?\nיצא לך 42")
      };
    });
    // פורמט תקני (גל UI יחידה 3): סכומים עם ₪ אחרי הסכום — מנרמלים להשוואה
    expect(normTxt(msgs.settled)).toBe("היי מה קורה?\nיצא לך 42 ₪");
    expect(normTxt(msgs.debt)).toBe("היי מה קורה?\nיצא בטעינה 40 ₪\nאנחנו על 120 ₪");
    expect(normTxt(msgs.credit)).toBe("היי מה קורה?\nיצא לך 35 ₪\nיש לך אצלי 80 ₪");
    expect(normTxt(msgs.self)).toBe("היי מה קורה?\nיצא לך 20 ₪");
    // טעינה ראשונה: היתרה כולה היא הטעינה — אין כפילות סכום
    expect(normTxt(msgs.firstCharge)).toBe("היי מה קורה?\nיצא לך 55 ₪");
    expect(msgs.link).toContain("api.whatsapp.com/send");
    expect(msgs.link).toContain("phone=972501234567");
    expect(textFromWaUrl(msgs.link)).toContain("יצא לך 42");
  });

  test("לחיצה פותחת טיוטה, וואטסאפ נפתח רק בלחיצה שנייה", async ({ page }) => {
    const sessions = [
      {
        id: "s-wa-1",
        clientId: CLIENT_A.id,
        date: new Date().toISOString(),
        kwhRaw: 10,
        kwhInflated: 12.1,
        amountBilled: 55,
        costToOwner: 20,
        profit: 35,
        rateUsed: 1.2,
        source: "manual",
        notes: ""
      }
    ];
    await openApp(page, {
      clients: [CLIENT_A, CLIENT_SELF],
      sessions,
      payments: []
    });
    await page.getByTestId(`client-card-${CLIENT_A.id}`).click();

    let opened = null;
    await page.exposeFunction("__evCaptureWa", url => {
      opened = url;
    });
    await page.evaluate(() => {
      const orig = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (this.href && /whatsapp|wa\.me/i.test(this.href)) {
          window.__evCaptureWa(this.href);
          return;
        }
        return orig.call(this);
      };
    });

    await page.getByTestId("wa-session-s-wa-1").click();
    await expect(page.getByTestId("wa-draft")).toBeVisible();
    const draft = await page.getByTestId("wa-draft-text").inputValue();
    // טעינה ראשונה — אין חוב קודם: הסכום מופיע פעם אחת, בלי שורת "אנחנו על"
    // (פורמט תקני: מנרמלים — סימן הכיוון של Intl יושב בין "לך" ל־"55")
    expect(normTxt(draft)).toContain("יצא לך 55 ₪");
    expect(draft).not.toContain("אנחנו על");
    expect(opened).toBeNull();

    await page.getByTestId("wa-draft-open").click();
    await expect.poll(() => opened).toBeTruthy();
    const text = textFromWaUrl(opened);
    expect(normTxt(text)).toContain("יצא לך 55 ₪");
    expect(text).not.toContain("אנחנו על");
  });

  test("סיכום חודשי: חישוב וטקסט דרך __EV_WA__", async ({ page }) => {
    await openApp(page);
    const out = await page.evaluate(() => {
      const { clientMonthlySummary, waMonthlySummary } = window.__EV_WA__;
      const now = new Date();
      const y = now.getFullYear(), m = now.getMonth();
      const at = day => new Date(y, m, day, 12, 0).toISOString();
      const client = { id: "x", name: "בדיקה חודשית" };
      const sessions = [
        { clientId: "x", date: at(5), kwhInflated: 10, amountBilled: 50 },
        { clientId: "x", date: at(6), kwhInflated: 5, amountBilled: 25 }
      ];
      const payments = [{ clientId: "x", date: at(7), amount: 30, method: "cash" }];
      const s = clientMonthlySummary(client, sessions, payments, y, m);
      return { s, text: waMonthlySummary(s, { name: client.name, monthLabel: "החודש" }) };
    });
    expect(out.s.sessionsCount).toBe(2);
    expect(out.s.totalKwh).toBe(15);
    expect(out.s.billed).toBe(75);
    expect(out.s.paid).toBe(30);
    expect(out.s.balance).toBe(45);
    expect(out.text).toContain("מספר טעינות: 2");
    expect(normTxt(out.text)).toContain("סה\"כ חיוב: 75 ₪");
    expect(normTxt(out.text)).toContain("שולם החודש: 30 ₪");
    expect(normTxt(out.text)).toContain("יתרה נוכחית: 45 ₪");
  });

  test("מסך דוח: בלוק סיכום חודשי פותח טיוטת סיכום", async ({ page }) => {
    const sessions = [
      {
        id: "s-sum-1",
        clientId: CLIENT_A.id,
        date: new Date().toISOString(),
        kwhRaw: 10,
        kwhInflated: 12.1,
        amountBilled: 55,
        costToOwner: 20,
        profit: 35,
        rateUsed: 1.2,
        source: "manual",
        notes: ""
      }
    ];
    await openApp(page, {
      clients: [CLIENT_A, CLIENT_SELF],
      sessions,
      payments: []
    });
    await page.getByTestId(`client-card-${CLIENT_A.id}`).click();
    await page.getByTestId("client-report").click();
    await expect(page.getByTestId("report-summary")).toBeVisible();
    await page.getByTestId("report-summary-draft").click();
    await expect(page.getByTestId("wa-draft")).toBeVisible();
    const draft = await page.getByTestId("wa-draft-text").inputValue();
    expect(draft).toContain("סיכום טעינות");
    expect(draft).toContain("מספר טעינות: 1");
    expect(normTxt(draft)).toContain("יתרה נוכחית: 55 ₪");
  });
});
