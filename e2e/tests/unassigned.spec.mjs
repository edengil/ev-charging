import { test, expect, openApp, CLIENT_A, CLIENT_SELF, normTxt } from "../helpers/app.mjs";

// לקוח־הדמה "לא משויך" — נוצר אוטומטית בסנכרון Wevo לשורות־מראה לא־מזוהות.
// אינו לקוח אמיתי: בלי חוב, בלי כפתורי מחיקה/ארכיון/עריכה, לא בבוחר הפאנל,
// לא ברשימת החייבים ולא בסטטיסטיקות הלקוחות.
export const CLIENT_UNASSIGNED = {
  id: "unassigned-wevo",
  name: "לא משויך",
  phone: "",
  notes: "טעינות Wevo שלא שויכו ללקוח",
  unassigned: true,
  archived: false
};

const WEVO_CREDS = {
  email: "e2e@example.com",
  password: "e2e-password"
};

const MIRROR_SESSION = {
  id: "s-mirror-1",
  clientId: "unassigned-wevo",
  date: new Date().toISOString(),
  kwhRaw: 12.5,
  kwhInflated: 15,
  amountBilled: 120,
  costToOwner: 120,
  profit: 0,
  source: "wevo-sync",
  notes: "txn#999001"
};

async function resetWevoMock(page, scenario = "charging") {
  await page.request.post("/__e2e/wevo-mock", {
    data: { scenario, resetAuthorize: true }
  });
}

test.describe("unassigned — לקוח־הדמה «לא משויך»", () => {
  test("סנכרון עם עסקה לא־מזוהה יוצר שורת מראה תחת «לא משויך» — לא תחת עדן", async ({ page }) => {
    await openApp(page, { clients: [CLIENT_A, CLIENT_SELF] });
    await page.getByTestId("wevo-connect").click();
    await page.locator('input[type="email"]').fill(WEVO_CREDS.email);
    await page.locator('input[type="password"]').fill(WEVO_CREDS.password);
    await page.getByRole("button", { name: /התחבר וסנכרן/ }).click();

    await expect
      .poll(async () => {
        const raw = await page.evaluate(() => localStorage.getItem("ev_clients") || "");
        return raw.includes("unassigned-wevo");
      }, { timeout: 15000 })
      .toBe(true);

    const stored = await page.evaluate(() => ({
      clients: JSON.parse(localStorage.getItem("ev_clients") || "[]"),
      sessions: JSON.parse(localStorage.getItem("ev_sessions") || "[]")
    }));
    const dummy = stored.clients.find(c => c.id === "unassigned-wevo");
    expect(dummy).toBeTruthy();
    expect(dummy.name).toBe("לא משויך");
    expect(dummy.unassigned).toBe(true);
    const mirror = stored.sessions.find(s => s.source === "wevo-sync");
    expect(mirror).toBeTruthy();
    expect(mirror.clientId).toBe("unassigned-wevo");
    expect(stored.sessions.some(s => s.clientId === CLIENT_SELF.id)).toBe(false);
  });

  test("כרטיס הדמה: בלי חוב, בלי כפתורי מחיקה/ארכיון/עריכה", async ({ page }) => {
    await openApp(page, {
      clients: [CLIENT_A, CLIENT_SELF, CLIENT_UNASSIGNED],
      sessions: [MIRROR_SESSION]
    });
    await page.getByTestId("client-card-unassigned-wevo").click();
    // יתרה 0 — גלולת "מסולק", לא "חוב"
    await expect(page.getByText("מסולק", { exact: true }).first()).toBeVisible();
    await expect(page.getByTestId("client-delete")).toHaveCount(0);
    await expect(page.getByTestId("client-archive-toggle")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "ערוך", exact: true })).toHaveCount(0);
  });

  test("הדמה לא מופיע ברשימת החייבים גם עם שורות־מראה חייבות", async ({ page }) => {
    await openApp(page, {
      clients: [CLIENT_A, CLIENT_SELF, CLIENT_UNASSIGNED],
      sessions: [MIRROR_SESSION]
    });
    await page.getByTestId("bottomnav-debts").click();
    await expect(page.getByText("כל החובות שולמו")).toBeVisible();
    await expect(page.getByTestId("debt-row-unassigned-wevo")).toHaveCount(0);
  });

  test("הדמה לא מופיע בבוחר הלקוח של הפאנל החי", async ({ page }) => {
    await resetWevoMock(page, "charging");
    await openApp(page, {
      clients: [CLIENT_A, CLIENT_SELF, CLIENT_UNASSIGNED],
      extra: { ev_wevo_creds: JSON.stringify(WEVO_CREDS) }
    });
    await expect(page.getByTestId("wevo-panel")).toBeVisible();
    const select = page.getByTestId("wevo-client-select");
    await expect(select.locator('option[value="unassigned-wevo"]')).toHaveCount(0);
    await expect(select.locator(`option[value="${CLIENT_A.id}"]`)).toHaveCount(1);
  });

  test("כוונה שמורה שמצביעה על הדמה מטוהרת בשחזור ולא מופעלת", async ({ page }) => {
    await resetWevoMock(page, "charging");
    await openApp(page, {
      clients: [CLIENT_A, CLIENT_SELF, CLIENT_UNASSIGNED],
      extra: {
        ev_wevo_creds: JSON.stringify(WEVO_CREDS),
        ev_wevo_preauth: JSON.stringify({
          clientId: "unassigned-wevo",
          mode: "first-auth",
          armedAt: Date.now(),
          attempts: 0
        })
      }
    });
    await expect(page.getByTestId("wevo-panel")).toBeVisible();
    await expect
      .poll(async () => page.evaluate(() => localStorage.getItem("ev_wevo_preauth")), { timeout: 15000 })
      .toBeNull();
  });

  test("סטטיסטיקות לקוחות: שורת־המראה לא נספרת בהכנסות/טעינות, ומסומנת בנפרד", async ({ page }) => {
    const nowIso = new Date().toISOString();
    await openApp(page, {
      clients: [CLIENT_A, CLIENT_SELF, CLIENT_UNASSIGNED],
      sessions: [
        {
          id: "s-neighbor",
          clientId: CLIENT_A.id,
          date: nowIso,
          kwhRaw: 83,
          kwhInflated: 100,
          amountBilled: 140,
          costToOwner: 60,
          profit: 80,
          rateLabel: "רגיל",
          source: "manual",
          notes: ""
        },
        { ...MIRROR_SESSION, date: nowIso, amountBilled: 999, costToOwner: 999, kwhInflated: 500 },
        {
          id: "s-self",
          clientId: CLIENT_SELF.id,
          date: nowIso,
          kwhRaw: 40,
          kwhInflated: 40,
          amountBilled: 50,
          costToOwner: 50,
          profit: 0,
          selfPaid: true,
          source: "manual",
          notes: ""
        }
      ]
    });
    await page.getByTestId("bottomnav-report").click();
    // הכנסות החודש = רק טעינת השכן (140 ₪ בפורמט התקני), לא 999 של המראה.
    // בפורמט הישן "₪999" לא היה מופיע כטקסט תקין בכלל; בפורמט החדש הסכום
    // המנופח היה מופיע כ־"999.00 ₪"/"999 ₪" — מוודאים שאין זכר ל־999 עם ₪.
    await expect.poll(async () => normTxt(await page.locator("body").innerText())).toContain("140 ₪");
    const bodyTxt = normTxt(await page.locator("body").innerText());
    expect(bodyTxt).not.toMatch(/999(\.00)? ₪/);
    // שורת הספירה: 1 לקוחות + 1 עצמי + 1 לא משויך
    await expect(page.getByText("+ 1 לא משויך")).toBeVisible();
    // בפירוט לפי לקוח אין שורת "לא משויך" (השם מופיע רק בצ׳יפ הספירה)
    await expect(page.getByText("לא משויך", { exact: true })).toHaveCount(0);
  });
});
