import { test, expect, openApp } from "../helpers/app.mjs";

// גל מצב כהה — קצה־לקצה: מתג ההגדרות, שמירת ההעדפה, טעינה ראשונה כהה בלי הבזק.
const darkBg = "rgb(15, 23, 42)"; // #0f172a

test.describe("theme (dark mode)", () => {
  test("המתג בהגדרות מחליף ערכה מיד, בלי שמירת תעריפים", async ({ page }) => {
    await openApp(page);
    await page.getByTestId("bottomnav-settings").click();
    await page.getByTestId("theme-opt-dark").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).toBe(darkBg);
    const stored = await page.evaluate(() => localStorage.getItem("ev_theme"));
    expect(stored).toBe("dark");
    const scheme = await page.evaluate(() => document.documentElement.style.colorScheme);
    expect(scheme).toBe("dark");
    // חזרה לבהיר מיד במגע
    await page.getByTestId("theme-opt-light").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });

  test("העדפה כהה שורדת reload", async ({ page }) => {
    await openApp(page, { extra: { ev_theme: "dark" } });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.reload();
    await expect(page.getByTestId("bottomnav-client")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).toBe(darkBg);
  });

  test("טעינה ראשונה עם ev_theme=dark: המסמך כהה כבר בציור ראשון (בלי הבזק)", async ({ page }) => {
    await openApp(page, { extra: { ev_theme: "dark" } });
    // סקריפט המעטפת רץ ב־head, לפני הבאנדל: data-theme ורקע המסמך כהים מהרגע הראשון
    const probe = await page.evaluate(() => ({
      theme: document.documentElement.getAttribute("data-theme"),
      docBg: document.documentElement.style.background,
      scheme: document.documentElement.style.colorScheme
    }));
    expect(probe.theme).toBe("dark");
    expect(probe.docBg).toBe(darkBg);
    expect(probe.scheme).toBe("dark");
  });

  test("auto עם מערכת כהה נטען כהה; עם מערכת בהירה נטען בהיר", async ({ browser }) => {
    const darkCtx = await browser.newContext({ colorScheme: "dark" });
    const darkPage = await darkCtx.newPage();
    await openApp(darkPage);
    await expect(darkPage.locator("html")).toHaveAttribute("data-theme", "dark");
    await darkCtx.close();

    const lightCtx = await browser.newContext({ colorScheme: "light" });
    const lightPage = await lightCtx.newPage();
    await openApp(lightPage);
    await expect(lightPage.locator("html")).toHaveAttribute("data-theme", "light");
    await lightCtx.close();
  });
});
