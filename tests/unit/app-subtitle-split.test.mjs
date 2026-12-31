import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const readSrc = rel => readFileSync(join(root, rel), "utf8");

// ── אפיון פיצול 70-app (גל 6, פריט 5 בסקירת 31.12.2026) ───────────────────
// הטסט נכתב כשהגזירה עוד הייתה מוטבעת כ־IIFE בתוך App ב־src/70-app.js, כדי
// לנעול את ההתנהגות לפני החילוץ המכני; נתיב החיתוך מצביע כעת על
// src/70-app-helpers.js, הציפיות לא השתנו.

const HELPERS = "src/70-app-helpers.js";

// חיתוך פונקציה מקובץ מקור לפי שם, עם ספירת סוגריים מסולסלים (אותו דפוס כמו
// שאר טסטי החיתוך במאגר).
function cutFunction(rel, name, deps, returnName) {
  const src = readSrc(rel);
  const start = src.indexOf(`function ${name}`);
  assert.notEqual(start, -1, `${name} לא נמצאה ב־${rel}`);
  let paren = 0, bodyOpen = -1;
  for (let i = start; i < src.length; i++) {
    if (src[i] === "(") paren++;
    else if (src[i] === ")") paren--;
    else if (src[i] === "{" && paren === 0) { bodyOpen = i; break; }
  }
  assert.notEqual(bodyOpen, -1, `לא נמצא גוף הפונקציה ${name}`);
  let depth = 0, end = -1;
  for (let i = bodyOpen; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  assert.notEqual(end, -1, `לא נמצא סוף הפונקציה ${name}`);
  const names = Object.keys(deps);
  return new Function(...names, `${src.slice(start, end)}\nreturn ${returnName};`)(...names.map(n => deps[n]));
}

const appPageSubtitle = cutFunction(HELPERS, "appPageSubtitle", {}, "appPageSubtitle");
const cutSubtitleIife = (view, subtitleClient) => appPageSubtitle(view, subtitleClient);

describe("אפיון פיצול 70-app — כותרת המשנה (pageSubtitle)", () => {
  it("תצוגות קבועות: מיפוי מלא", () => {
    const cases = {
      dash: "EV Charge",
      stats: "דוח חודשי",
      debts: "חובות",
      archive: "ארכיון",
      uncatalogued: "טעינות יתומות",
      settings: "הגדרות",
      "add-s": "טעינה חדשה",
      "add-open": "פתיחת טעינה",
      "add-p": "רישום תשלום",
      "add-debt": "חוב ידני",
      "add-c": "לקוח חדש",
      complete: "השלמת טעינה",
      "edit-s": "עריכת טעינה",
      "edit-p": "עריכת תשלום",
      "edit-c": "עריכת לקוח",
      import: "גיבוי ושחזור",
      "wevo-sync": "סנכרון Wevo",
      wevo: "היסטוריית Wevo"
    };
    for (const [view, expected] of Object.entries(cases)) {
      assert.equal(cutSubtitleIife(view, null), expected, `view=${view}`);
    }
  });

  it("לקוח ודוח: שם הלקוח כשקיים, ברירת מחדל כשחסר", () => {
    assert.equal(cutSubtitleIife("client", "דני"), "דני");
    assert.equal(cutSubtitleIife("client", null), "לקוח");
    assert.equal(cutSubtitleIife("client", undefined), "לקוח");
    assert.equal(cutSubtitleIife("report", "דני"), "דוח · דני");
    assert.equal(cutSubtitleIife("report", null), "דוח חודשי");
  });

  it("תצוגות בלי כותרת: wevo-bill וערך לא מוכר מחזירים null", () => {
    assert.equal(cutSubtitleIife("wevo-bill", null), null);
    assert.equal(cutSubtitleIife("no-such-view", null), null);
    assert.equal(cutSubtitleIife("", null), null);
  });
});
