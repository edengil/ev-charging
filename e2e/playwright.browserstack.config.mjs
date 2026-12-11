// Playwright מול BrowserStack — בדיקות על מכשיר iPhone אמיתי (גל 2, כלי סטודנט).
// הקונפיג הרגיל (playwright.config.mjs) לא משתנה; זהו קונפיג נפרד לריצה מרוחקת.
//
// דרישות לפני ריצה:
//   1. משתני סביבה: BROWSERSTACK_USERNAME + BROWSERSTACK_ACCESS_KEY
//      (מהדשבורד של BrowserStack — בלי הם הריצה נעצרת בהודעה ברורה).
//   2. מנהרת BrowserStack Local פעילה על המכונה שמריצה את שרת ה־e2e המקומי
//      (המכשיר המרוחק מגיע ל־127.0.0.1 רק דרך המנהרה; ב־CI — האקשן הרשמי שלהם).
// הריצה החיה הראשונה עם המפתחות היא צעד האימות של פריט זה.
import { defineConfig, devices } from "@playwright/test";

const user = process.env.BROWSERSTACK_USERNAME;
const key = process.env.BROWSERSTACK_ACCESS_KEY;
if (!user || !key) {
  throw new Error(
    "BrowserStack: חסרים BROWSERSTACK_USERNAME / BROWSERSTACK_ACCESS_KEY בסביבה — הריצה המרוחקת לא תתחיל."
  );
}

const PORT = Number(process.env.E2E_PORT || 8787);
const BASE = `http://127.0.0.1:${PORT}`;

const caps = {
  browser: "safari",
  device: "iPhone 15",
  os_version: "17",
  real_mobile: "true",
  "browserstack.local": "true",
  "browserstack.username": user,
  "browserstack.accessKey": key,
  name: "ev-charging e2e — iPhone 15",
  build: "ev-charging-student-wave2",
};
const wsEndpoint = `wss://cdp.browserstack.com/playwright?caps=${encodeURIComponent(
  JSON.stringify(caps)
)}`;

export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 1,
  workers: 1,
  reporter: "list",
  timeout: 60000,
  expect: { timeout: 15000 },
  use: {
    baseURL: BASE,
    locale: "he-IL",
    viewport: { width: 420, height: 900 },
  },
  projects: [
    {
      name: "browserstack-iphone",
      use: { ...devices["iPhone 15"], connectOptions: { wsEndpoint } },
    },
  ],
  webServer: {
    command: "node scripts/e2e-server.mjs",
    cwd: "..",
    url: BASE,
    reuseExistingServer: !process.env.CI,
    env: { ...process.env, E2E_MOCK: "1", E2E_PORT: String(PORT) },
    timeout: 30000,
  },
});
