import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// ═══════════════════════════════════════════════════════════════════════════
// גל היגיינת טוקנים (26.12.2026): נעילת הטוקנים קבועי־הערכה וסריקת שאריות.
//
// הרקע: מחוץ לקובץ הטוקנים (src/60-styles.js) נשארו 104 ליטרלי hex — מהם
// 46 נותבו לטוקנים חדשים שערכם זהה בשתי הפלטות במכוון (משטחים רוויים
// וטקסט־על־צבעוני שאינם מתהפכים בין ערכות), ו־58 נשארו כחריגים מתועדים:
// 26 נתוני מותג (CAR_BRANDS + לוגו המותג) ו־32 בתצוגת Wevo-history
// (החלטת עדן 26.12 — שיבוט בהיר גם בכהה). המלאי המלא:
// hidden_files/token-hygiene/inventory.md.
// ═══════════════════════════════════════════════════════════════════════════

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const stylesSrc = readFileSync(join(root, "src/60-styles.js"), "utf8");

// חיתוך ליטרל אובייקט לפי marker — אותו דפוס כמו theme.test.mjs.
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

const C = new Function(`return (${cutLiteral(stylesSrc, "const C =")});`)();
const C_DARK = new Function(`return (${cutLiteral(stylesSrc, "const C_DARK =")});`)();

// הטוקנים החדשים של הגל: [שם, ערך] — הערך זהה בשתי הפלטות במכוון,
// וערך־האור הוא בדיוק הליטרל שהוחלף בניתוב (מלאי הג'וניור, קבוצות א+ד).
const FIXED_TOKENS = {
  onColor: "#ffffff",     // 26 מופעי #fff בתפקיד טקסט/אייקון/ספינר על משטח רווי
  logoDisc: "#ffffff",    // דיסק לוגו יצרן־רכב (30-utils) — לבן תמיד
  tealBtn: "#0f766e",     // כפתורי פעולה טיל ×4
  emeraldBtn: "#059669",  // כפתורי פעולה ירוקים ×2
  emeraldFill: "#10b981", // מילוי פס־גבייה + כפתור הורדת גיבוי ×2
  skyBtn: "#0369a1",      // כפתור בחירת קובץ בייבוא
  skyFill: "#0ea5e9",     // כפתור שחזור מארכיון
  orangeBtn: "#ea580c",   // כפתורי פרימיום + accentColor ×3
  amberBtn: "#f59e0b",    // כפתור שיוך + accentColor ×2
  busyBlue: "#93c5fd",    // רקע כפתור busy ×2
  busyGray: "#cbd5e1",    // רקע כפתור busy משני
  statusAccent: "#1d4ed8", // פס־הדגשה של כרטיס סטטוס בהגדרות
  heroErrTo: "#dc2626"    // קצה גרדיאנט heroErr (בתוך 60-styles עצמו)
};

describe("גל היגיינת טוקנים — נעילת ערכים", () => {
  it("כל טוקן חדש קיים בשתי הפלטות עם ערך זהה בדיוק לליטרל שהוחלף", () => {
    for (const [k, v] of Object.entries(FIXED_TOKENS)) {
      assert.equal(C[k], v, `C.${k} חייב להיות ${v}`);
      assert.equal(C_DARK[k], v, `C_DARK.${k} חייב להיות ${v} (קבוע־ערכה במכוון)`);
    }
  });

  it("שוויון המפתחות נשמר וכולל את 13 הטוקנים החדשים (100 מפתחות)", () => {
    assert.deepEqual(Object.keys(C_DARK).sort(), Object.keys(C).sort());
    assert.equal(Object.keys(C).length, 100);
  });

  it("onColor אינו C.card: רקע־הכרטיס מתהפך בכהה, הלבן־על־צבעוני לא", () => {
    assert.notEqual(C_DARK.onColor, C_DARK.card);
    assert.equal(C_DARK.onColor, "#ffffff");
  });

  it("S.heroErr נבנה מ־heroErrTo ולא מליטרל", () => {
    assert.match(stylesSrc, /heroErrFrom\},\$\{C\.heroErrTo\}\)/);
    assert.ok(!stylesSrc.includes("heroErrFrom},#dc2626"), "נשאר ליטרל בגרדיאנט heroErr");
  });
});

describe("גל 6 פריט 6 (סקירת 31.12.2026) — ליטרלים בתוך קובץ הטוקנים עצמו", () => {
  it("ששת אתרי הלבן־על־צבעוני בתוך S מנותבים ל־C.onColor, ולא נשאר אף ליטרל קצר", () => {
    assert.equal((stylesSrc.match(/color: "#fff"/g) || []).length, 0,
      "נשאר ליטרל לבן קצר בתוך S — חייב להיות מנותב ל־C.onColor");
    assert.equal((stylesSrc.match(/color: C\.onColor/g) || []).length, 6,
      "actBtn/ava/btnP/toast/hero/heroErr — בדיוק 6 אתרי color: C.onColor בתוך 60-styles");
  });

  it("מחוץ להגדרות הפלטות אין אף hex בקוד — רק אזכור המותג בהערת הכותרת", () => {
    const rest = stylesSrc
      .replace(cutLiteral(stylesSrc, "const C ="), "")
      .replace(cutLiteral(stylesSrc, "const C_DARK ="), "");
    assert.deepEqual(rest.match(/#[0-9a-fA-F]{3,8}\b/g) || [], ["#0ea5c6"],
      "ה־hex היחיד מחוץ לפלטות הוא אזכור משפחת המותג בהערת הכותרת של הקובץ");
  });

  it("שלושת חריגי ה־rgba נעולים כמות שהם (אלפא שאין לה טוקן מתאים)", () => {
    // צל כותרת / צל טוסט / מסלול ספינר: ערכי rgba עם אלפא ייחודית; ניתוב
    // לטוקן אטום (C.primary / C.shadowPop) היה משנה את הערך המחושב.
    for (const lit of [
      'boxShadow: "0 2px 12px rgba(14,165,198,0.08)"',
      'boxShadow: "0 8px 28px rgba(15,23,42,0.28)"',
      'border: "2.5px solid rgba(14,165,198,0.25)"'
    ]) {
      assert.equal(stylesSrc.split(lit).length - 1, 1, `החריג חייב להופיע בדיוק פעם אחת: ${lit}`);
    }
  });
});

// ── סריקת שאריות ──────────────────────────────────────────────────────────
const HEX_RE = /#[0-9a-fA-F]{3,8}\b/g;
const hexCount = (s) => (s.match(HEX_RE) || []).length;

function listJs(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...listJs(p));
    else if (e.name.endsWith(".js")) out.push(p);
  }
  return out;
}

// קבצים שהם חריג מתועד במלואם, עם ספירת ה־hex המתועדת שלהם.
const DOCUMENTED_FILES = new Map([
  ["src/00-brand.js", 5],               // לוגו המותג — נכס עצמאי
  // חריג שיבוט Wevo — החלטת עדן 26.12; הסך נשאר 32, ומאז פיצול גל 6
  // (31.12.2026) הוא מחולק בין הרכיב הראשי, קובץ הנתונים וקובץ האייקונים.
  ["src/views/wevo-history-view.js", 17],
  ["src/views/wevo-history-data.js", 13],
  ["src/views/wevo-history-icons.js", 2]
]);

describe("גל היגיינת טוקנים — סריקת שאריות", () => {
  it("מחוץ ל־60-styles נשארו רק החריגים המתועדים, בספירות המתועדות", () => {
    const files = listJs(join(root, "src"));
    for (const p of files) {
      const rel = p.slice(root.length + 1).split("\\").join("/");
      if (rel === "src/60-styles.js") continue; // קובץ הטוקנים עצמו
      const src = readFileSync(p, "utf8");
      if (DOCUMENTED_FILES.has(rel)) {
        assert.equal(hexCount(src), DOCUMENTED_FILES.get(rel), `${rel}: ספירת החריג המתועד השתנתה`);
        continue;
      }
      if (rel === "src/30-utils.js") {
        // CAR_BRANDS הוא נתון־מותג (21 מופעים בתוך הבלוק) — שאר הקובץ חייב להיות נקי.
        const start = src.indexOf("const CAR_BRANDS");
        assert.notEqual(start, -1, "בלוק CAR_BRANDS לא נמצא");
        const end = src.indexOf("];", start) + 2;
        assert.equal(hexCount(src.slice(start, end)), 21, "CAR_BRANDS: ספירת נתוני־המותג השתנתה");
        assert.equal(hexCount(src.slice(0, start) + src.slice(end)), 0, "30-utils מחוץ ל־CAR_BRANDS חייב להיות נקי מ־hex");
        continue;
      }
      assert.equal(hexCount(src), 0, `${rel}: נמצאו ליטרלי hex לא־מתועדים`);
    }
  });

  it("מפרסר ה־OCR נקי מ־hex (חריג מתועד בלי חוב — לא נוגעים בו)", () => {
    const ocr = readFileSync(join(root, "src/50-ocr.js"), "utf8");
    assert.equal(hexCount(ocr), 0);
  });

  it("מעטפת index.html: 11 ליטרלי bootstrap ב־head — חריג מתועד (רצים לפני הבאנדל)", () => {
    const shell = readFileSync(join(root, "index.html"), "utf8");
    const head = shell.slice(0, shell.indexOf("</head>"));
    assert.equal(hexCount(head), 11, "ליטרלי המעטפת ב־head חייבים להישאר 11 (סגנון בסיס + prepaint)");
  });
});
