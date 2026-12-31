import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const readSrc = rel => readFileSync(join(root, rel), "utf8");

// חיתוך פונקציה מקובץ מקור לפי שם, עם ספירת סוגריים מסולסלים (אותו דפוס כמו
// שאר טסטי החיתוך במאגר).
function cutFunction(rel, name, deps, returnName) {
  const src = readSrc(rel);
  const start = src.indexOf(`function ${name}`);
  assert.notEqual(start, -1, `${name} לא נמצאה ב־${rel}`);
  // סוגר הגוף הוא ה־{ הראשון בעומק סוגריים־עגולים 0 (פרמטרי פירוק־אובייקט
  // מכילים סוגריים מסולסלים משלהם בתוך רשימת הפרמטרים).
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

// חיתוך קבוע־ליטרל (אובייקט או מערך) לפי שם ההכרזה.
function cutLiteralConst(rel, name) {
  const src = readSrc(rel);
  const start = src.indexOf(`const ${name} =`);
  assert.notEqual(start, -1, `${name} לא נמצא ב־${rel}`);
  const eq = src.indexOf("=", start);
  const firstOpen = src.slice(eq).search(/[[{]/);
  const openIdx = eq + firstOpen;
  const openCh = src[openIdx];
  const closeCh = openCh === "{" ? "}" : "]";
  let depth = 0, end = -1;
  for (let i = openIdx; i < src.length; i++) {
    if (src[i] === openCh) depth++;
    else if (src[i] === closeCh) { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  assert.notEqual(end, -1, `לא נמצא סוף הליטרל ${name}`);
  return new Function(`return (${src.slice(openIdx, end)});`)();
}

const DATA = "src/views/wevo-history-data.js";
const ICONS = "src/views/wevo-history-icons.js";

// ── אפיון לפני פיצול (גל 6, פריט 1 בסקירת 31.12.2026) ─────────────────────
// הטסט נכתב כשהכול עוד חי ב־wevo-history-view.js, כדי לנעול את ההתנהגות
// לפני החילוץ המכני; נתיבי החיתוך מצביעים כעת על הקבצים החדשים
// (wevo-history-data.js ו־wevo-history-icons.js), הציפיות לא השתנו.

const WEVO = cutLiteralConst(DATA, "WEVO");
const MONTH_SHORT = cutLiteralConst(DATA, "MONTH_SHORT");

// התלות האמיתית מה־lib (חישוב חפיפת פיק של הבעלים, ימי חול בלבד)
const ownerPeakOverlapMinutes = cutFunction("lib/ev-pricing.mjs", "ownerPeakOverlapMinutes", {}, "ownerPeakOverlapMinutes");
// חלון פיק קבוע לאפיון: 17:00–23:00 (ברירת המחדל המתועדת)
const ownerPeakWindowStub = () => ({ startMin: 17 * 60, endMin: 23 * 60 });
const ownerPremRatio = cutFunction(DATA, "ownerPremRatio", {
  ownerPeakWindow: ownerPeakWindowStub,
  ownerPeakOverlapMinutes
}, "ownerPremRatio");
const sessionTypeLabel = cutFunction(DATA, "sessionTypeLabel", {}, "sessionTypeLabel");

// React מזויף: מחזיר עצי {type, props} לבדיקה מבנית בלי DOM.
const fakeReact = {
  createElement: (type, props, ...children) => ({
    type,
    props: { ...(props || {}), children: children.length <= 1 ? children[0] : children }
  })
};
const WevoBoltIcon = cutFunction(ICONS, "WevoBoltIcon", { React: fakeReact }, "WevoBoltIcon");
const WevoSessionMark = cutFunction(ICONS, "WevoSessionMark", { React: fakeReact, WEVO, WevoBoltIcon }, "WevoSessionMark");
const WevoCalIcon = cutFunction(ICONS, "WevoCalIcon", { React: fakeReact, WEVO }, "WevoCalIcon");
const WevoLogoMark = cutFunction(ICONS, "WevoLogoMark", { React: fakeReact, WEVO }, "WevoLogoMark");
const WevoPill = cutFunction(ICONS, "WevoPill", { React: fakeReact, WEVO }, "WevoPill");

describe("אפיון פיצול היסטוריית Wevo — נתונים ועוזרים", () => {
  it("WEVO — פלטת השיבוט נעולה ערך־ערך", () => {
    assert.deepEqual(WEVO, {
      blue: "#4EC4E8",
      blueDeep: "#3DB8E0",
      blueSoft: "#E8F7FC",
      orange: "#F5A623",
      orangeSoft: "#FFF3E0",
      text: "#1A1A1A",
      muted: "#6E6E73",
      line: "#E8E8EA",
      cardBg: "#FFFFFF",
      bg: "#FFFFFF"
    });
  });

  it("MONTH_SHORT — שמות חודשים מקוצרים, 12 ערכים", () => {
    assert.deepEqual(MONTH_SHORT, ["ינו'", "פבר'", "מרץ", "אפר'", "מאי", "יונ'", "יול'", "אוג'", "ספט'", "אוק'", "נוב'", "דצמ'"]);
  });

  it("ownerPremRatio — תאריך לא תקין מחזיר 0", () => {
    assert.equal(ownerPremRatio({ date: "not-a-date", durMin: 60 }), 0);
  });

  it("ownerPremRatio — טעינת יום־חול מחוץ לחלון הפיק מחזירה 0", () => {
    // יום רביעי 23.12.2026, 10:00–11:00 — החלון 17:00–23:00
    assert.equal(ownerPremRatio({ date: new Date(2026, 11, 23, 10, 0), durMin: 60 }), 0);
  });

  it("ownerPremRatio — טעינה שלמה בתוך החלון מחזירה 1", () => {
    assert.equal(ownerPremRatio({ date: new Date(2026, 11, 23, 18, 0), durMin: 60 }), 1);
  });

  it("ownerPremRatio — חצי בתוך החלון מחזירה 0.5", () => {
    // 16:30–17:30 — 30 מתוך 60 דקות בחלון
    assert.equal(ownerPremRatio({ date: new Date(2026, 11, 23, 16, 30), durMin: 60 }), 0.5);
  });

  it("ownerPremRatio — שישי בערב לא נספר (ימי חול בלבד)", () => {
    // יום שישי 25.12.2026, 18:00–19:00 — בתוך שעות החלון אבל לא יום חול
    assert.equal(ownerPremRatio({ date: new Date(2026, 11, 25, 18, 0), durMin: 60 }), 0);
  });

  it("ownerPremRatio — בלי durMin ברירת המחדל היא 60 דקות", () => {
    assert.equal(ownerPremRatio({ date: new Date(2026, 11, 23, 18, 0) }), 1);
    assert.equal(ownerPremRatio({ date: new Date(2026, 11, 23, 10, 0) }), 0);
  });

  it("sessionTypeLabel — ספי פרימיום/רגילה/משולבת", () => {
    assert.equal(sessionTypeLabel(1), "טעינה פרימיום");
    assert.equal(sessionTypeLabel(0.85), "טעינה פרימיום");
    assert.equal(sessionTypeLabel(0.84), "טעינה משולבת");
    assert.equal(sessionTypeLabel(0.5), "טעינה משולבת");
    assert.equal(sessionTypeLabel(0.16), "טעינה משולבת");
    assert.equal(sessionTypeLabel(0.15), "טעינה רגילה");
    assert.equal(sessionTypeLabel(0), "טעינה רגילה");
  });
});

describe("אפיון פיצול היסטוריית Wevo — רכיבי אייקונים", () => {
  it("WevoBoltIcon — ברירות מחדל: לבן, גודל 18, נתיב הברק המקורי", () => {
    const el = WevoBoltIcon({});
    assert.equal(el.type, "svg");
    assert.equal(el.props.width, 18);
    assert.equal(el.props.height, 18);
    assert.equal(el.props.viewBox, "0 0 24 24");
    assert.equal(el.props.fill, "#fff");
    const path = el.props.children;
    assert.equal(path.type, "path");
    assert.equal(path.props.d, "M13 2L4.5 13.5H11L10 22l9.5-13H13L13 2z");
  });

  it("WevoBoltIcon — צבע וגודל מפורשים עוברים הלאה", () => {
    const el = WevoBoltIcon({ color: "#123456", size: 20 });
    assert.equal(el.props.fill, "#123456");
    assert.equal(el.props.width, 20);
  });

  it("WevoSessionMark — פרימיום בצבע הכתום של הפלטה, רגילה בכחול", () => {
    const prem = WevoSessionMark({ premium: true });
    const boltPrem = prem.props.children[1];
    assert.equal(boltPrem.type, WevoBoltIcon);
    assert.equal(boltPrem.props.color, WEVO.orange);
    const reg = WevoSessionMark({ premium: false });
    assert.equal(reg.props.children[1].props.color, WEVO.blue);
    // שתי נקודות הסימון באותו צבע כמו הברק
    const dots = prem.props.children[0].props.children;
    assert.equal(dots[0].props.style.background, WEVO.orange);
    assert.equal(dots[1].props.style.background, WEVO.orange);
  });

  it("WevoCalIcon — קו מתאר בכחול העמוק של הפלטה", () => {
    const el = WevoCalIcon();
    assert.equal(el.type, "svg");
    assert.equal(el.props.stroke, WEVO.blueDeep);
    assert.equal(el.props.fill, "none");
  });

  it("WevoLogoMark — הכיתובים המדויקים של השיבוט", () => {
    const el = WevoLogoMark();
    const [word, sub] = el.props.children;
    assert.equal(word.props.children, "wevo");
    assert.equal(word.props.style.color, WEVO.blue);
    assert.equal(sub.props.children, "by SolarEdge");
  });

  it("WevoPill — גוון כחול: רקע רך וכיתוב כחול עמוק; גוון כתום: מקביליו", () => {
    const blue = WevoPill({ label: "רגילה", value: 42, tone: "blue" });
    assert.equal(blue.props.style.background, WEVO.blueSoft);
    assert.equal(blue.props.style.color, WEVO.blueDeep);
    assert.equal(blue.props.children[1], "רגילה (42)");
    const orange = WevoPill({ label: "פרימיום", value: 7, tone: "orange" });
    assert.equal(orange.props.style.background, WEVO.orangeSoft);
    assert.equal(orange.props.style.color, WEVO.orange);
    assert.equal(orange.props.children[1], "פרימיום (7)");
  });
});
