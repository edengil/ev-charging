import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const stylesSrc = readFileSync(join(root, "src/60-styles.js"), "utf8");
const storageSrc = readFileSync(join(root, "src/20-storage.js"), "utf8");

// חיתוך ליטרל אובייקט לפי marker — אותו דפוס כמו שאר טסטי החיתוך במאגר.
function cutLiteral(src, marker) {
  const start = src.indexOf(marker);
  assert.notEqual(start, -1, `${marker} לא נמצא`);
  let depth = 0;
  let end = -1;
  for (let i = src.indexOf("{", start); i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  assert.notEqual(end, -1, `לא נמצא סוף הליטרל ${marker}`);
  return src.slice(src.indexOf("{", start), end);
}

// חיתוך גוף פונקציה נקראת לפי שם (איזון סוגריים מסולסלים).
function cutFunction(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} לא נמצא`);
  let depth = 0;
  let end = -1;
  for (let i = src.indexOf("{", start); i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  assert.notEqual(end, -1, `לא נמצא סוף הפונקציה ${name}`);
  return src.slice(start, end);
}

const C = new Function(`return (${cutLiteral(stylesSrc, "const C =")});`)();
const C_DARK = new Function(`return (${cutLiteral(stylesSrc, "const C_DARK =")});`)();
const THEME_PREFS_DECL = stylesSrc.match(/const THEME_PREFS = \[[^\]]*\];/)[0];
const normalizeThemePref = new Function(`${THEME_PREFS_DECL} ${cutFunction(stylesSrc, "normalizeThemePref")}; return normalizeThemePref;`)();
const resolveTheme = new Function(`${THEME_PREFS_DECL} ${cutFunction(stylesSrc, "normalizeThemePref")} ${cutFunction(stylesSrc, "resolveTheme")}; return resolveTheme;`)();

// יחס ניגודיות WCAG 2.x בין שני צבעי hex.
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(hexA, hexB) {
  const [l1, l2] = [luminance(hexA), luminance(hexB)].sort((a, b) => b - a);
  return (l1 + 0.05) / (l2 + 0.05);
}

describe("גל מצב כהה — מנגנון הערכה", () => {
  it("מפתח השמירה הוא ev_theme (פר־מכשיר, לא חלק מה־config המסונכרן)", () => {
    assert.match(storageSrc, /const THEME_KEY = "ev_theme";/);
  });

  it("normalizeThemePref: רק light/dark/auto תקפים, כל השאר auto", () => {
    assert.equal(normalizeThemePref("light"), "light");
    assert.equal(normalizeThemePref("dark"), "dark");
    assert.equal(normalizeThemePref("auto"), "auto");
    assert.equal(normalizeThemePref(""), "auto");
    assert.equal(normalizeThemePref(null), "auto");
    assert.equal(normalizeThemePref(undefined), "auto");
    assert.equal(normalizeThemePref("sepia"), "auto");
  });

  it("resolveTheme: מטריצת פתרון מלאה", () => {
    assert.equal(resolveTheme("light", true), "light");
    assert.equal(resolveTheme("light", false), "light");
    assert.equal(resolveTheme("dark", true), "dark");
    assert.equal(resolveTheme("dark", false), "dark");
    assert.equal(resolveTheme("auto", true), "dark");
    assert.equal(resolveTheme("auto", false), "light");
    assert.equal(resolveTheme("bogus", true), "dark");
    assert.equal(resolveTheme("bogus", false), "light");
  });

  it("לפלטה הכהה אותם מפתחות בדיוק כמו לפלטת האור", () => {
    assert.deepEqual(Object.keys(C_DARK).sort(), Object.keys(C).sort());
  });

  it("פלטת האור נעולה: ערכי הליבה לא השתנו", () => {
    assert.equal(C.primary, "#0ea5c6");
    assert.equal(C.primaryStrong, "#0e7490");
    assert.equal(C.ink, "#0f172a");
    assert.equal(C.body, "#334155");
    assert.equal(C.meta, "#62738b");
    assert.equal(C.bg, "#f4f8fb");
    assert.equal(C.card, "#ffffff");
    assert.equal(C.ok, "#047857");
    assert.equal(C.err, "#b91c1c");
    assert.equal(C.warn, "#b45309");
  });

  it("ערכי־האור של הטוקנים החדשים זהים לליטרלים שהם החליפו בניתוב", () => {
    assert.equal(C.fillPanel, "#f8fafc");
    assert.equal(C.fillSoft, "#f3f4f6");
    assert.equal(C.tintOk, "#ecfdf5");
    assert.equal(C.tintWarn, "#fff7ed");
    assert.equal(C.tintAmber, "#fffbeb");
    assert.equal(C.tintErr, "#fef2f2");
    assert.equal(C.inkSoft, "#475569");
    assert.equal(C.grayText, "#6b7280");
    assert.equal(C.headText, "#374151");
    assert.equal(C.skyInk, "#0369a1");
    assert.equal(C.blueInk, "#1d4ed8");
    assert.equal(C.indigoInk, "#4338ca");
    assert.equal(C.purpleInk, "#7e22ce");
    assert.equal(C.tealInk, "#134e4a");
    assert.equal(C.emerald, "#10b981");
    assert.equal(C.emeraldText, "#059669");
    assert.equal(C.pillNeutral, "#f1f5f9");
    assert.equal(C.navBg, "rgba(255,255,255,0.88)");
  });

  it("המעטפת צובעת לפני הבאנדל: סקריפט ה־head קורא ev_theme וקובע data-theme", () => {
    const shell = readFileSync(join(root, "index.html"), "utf8");
    const headEnd = shell.indexOf("</head>");
    const scriptAt = shell.indexOf('localStorage.getItem("ev_theme")');
    assert.ok(scriptAt !== -1 && scriptAt < headEnd, "סקריפט הערכה חייב להיות ב־head");
    assert.match(shell, /setAttribute\("data-theme"/);
  });
});

// זוגות מפתח שחייבים לעבור 4.5:1 בשתי הפלטות: [טקסט, משטח]
const KEY_PAIRS = [
  ["body", "bg"], ["body", "card"], ["ink", "bg"], ["ink", "card"],
  ["meta", "bg"], ["meta", "card"],
  ["primaryInk", "primarySoft"], ["okInk", "okSoft"],
  ["warnInk", "warnSoft"], ["errInk", "errSoft"],
  ["okText", "card"], ["errText", "card"], ["warnText", "card"],
  ["inkSoft", "card"], ["skyInk", "tintSky"], ["indigoInk", "tintIndigo"]
];

describe("גל מצב כהה — ניגודיות WCAG", () => {
  for (const [name, P] of [["כהה", C_DARK], ["אור", C]]) {
    it(`פלטת ${name}: כל זוגות המפתח ≥4.5:1`, () => {
      for (const [fg, bg] of KEY_PAIRS) {
        const r = contrast(P[fg], P[bg]);
        assert.ok(r >= 4.5, `${fg} על ${bg}: ${r.toFixed(2)} < 4.5`);
      }
    });
    it(`פלטת ${name}: לבן על כפתור ראשי ועל קצה גרדיאנט הירו ≥4.5:1`, () => {
      assert.ok(contrast("#ffffff", P.primaryBtn) >= 4.5, `primaryBtn: ${contrast("#ffffff", P.primaryBtn).toFixed(2)}`);
      assert.ok(contrast("#ffffff", P.heroGradTo) >= 4.5, `heroGradTo: ${contrast("#ffffff", P.heroGradTo).toFixed(2)}`);
    });
  }
});
