// שער באנדל (ביקורת 30.10, גל 5): כל export של ספריות ה־lib שהקוד ב־src קורא לו
// חשוף או דרך globalThis חייב להופיע גם באובייקט ההחזרה של ה־IIFE ב־inject וגם
// ברשימת ה־var הגלובלית — אחרת הקריאה קורסת ב־ReferenceError רק בזמן ריצה
// (isSelfClient ו־isWaitingForAuthorize נשברו בדיוק כך; בדיקות היחידה של
// הספריות עצמן לא רואות את זה כי הן מייבאות את המודולים ישירות).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const LIB_FILES = [
  "lib/ev-money-core.mjs",
  "lib/ev-payments.mjs",
  "lib/ev-policy.mjs",
  "lib/ev-opens.mjs",
  "lib/ev-timeline.mjs",
  "lib/ev-matching.mjs",
  "lib/ev-misc.mjs",
  "lib/ev-idle.mjs",
  "lib/ev-tariff.mjs"
];

function read(rel) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

function collectSrc(dir, out = []) {
  for (const ent of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, ent.name);
    if (ent.isDirectory()) collectSrc(rel, out);
    else if (ent.name.endsWith(".js")) out.push(read(rel));
  }
  return out;
}

test("כל export של lib שנקרא מ־src חשוף כגלובל בבאנדל", () => {
  const inject = read("scripts/inject-app.mjs");

  const returned = new Set();
  for (const m of inject.matchAll(/return \{([\s\S]*?)\n  \};/g)) {
    for (const line of m[1].split("\n")) {
      const t = line.trim().replace(/,$/, "");
      if (!t || t.startsWith("//")) continue;
      const name = t.split(":")[0].trim();
      if (/^[A-Za-z_$][\w$]*$/.test(name)) returned.add(name);
    }
  }
  const globalized = new Set(
    [...inject.matchAll(/var (\w+) = __\w+__\./g)].map(m => m[1])
  );

  const exports = new Map();
  for (const f of LIB_FILES) {
    for (const m of read(f).matchAll(/export (?:async )?(?:function|const|let|var) (\w+)/g)) {
      exports.set(m[1], f);
    }
  }

  const srcAll = collectSrc("src").join("\n");
  const missing = [];
  for (const [name, file] of exports) {
    const usedGlobal = new RegExp(`globalThis\\.${name}\\b`).test(srcAll);
    const usedBare = new RegExp(`(?<![\\w$.])${name}\\s*\\(`).test(srcAll);
    if (!usedGlobal && !usedBare) continue;
    if (!returned.has(name)) missing.push(`${name} (${file}): חסר באובייקט ההחזרה של inject`);
    else if (!globalized.has(name)) missing.push(`${name} (${file}): חסר ברשימת ה־var הגלובלית של inject`);
  }
  assert.deepEqual(missing, []);
});

test("קבועי ALL_CAPS של ספריות הבאנדל שנקראים כערך מ־src חשופים כגלובלים", () => {
  // M26 (המשך, תקלת ייצור 15.12): SAME_CHARGE_WINDOW_MS נשבר בדיוק בפער שהבדיקה
  // למעלה לא רואה — הוא קבוע־ערך (לא פונקציה), הוגדר ב־lib/ev-money-core בלי
  // export, ולא נכנס לרשימת ההחזרה/ה־var של inject; src קרא לו חשוף בתוך
  // mergeWevoTransactions וכל לחיצה על "התחבר וסנכרן" קרסה ב־ReferenceError.
  // כאן סורקים קריאות־ערך של קבועי ALL_CAPS מכל קבצי ה־lib שהבאנדל מזריק
  // (חלקי ה־money נקראים מ־MONEY_PARTS של inject עצמו + idle + tariff),
  // כולל קבועים בלי export — בתוך ה־IIFE הם קיימים; השאלה היא רק החשיפה החוצה.
  // ההערות מוסרות מהמקור ב־esbuild (אותו כלי של הבנייה) כדי שהזכור בהערה
  // (למשל TIMELINE_LABELS ב־30-utils) לא ייחשב קריאה.
  const inject = read("scripts/inject-app.mjs");

  const returned = new Set();
  for (const m of inject.matchAll(/return \{([\s\S]*?)\n  \};/g)) {
    for (const line of m[1].split("\n")) {
      const t = line.trim().replace(/,$/, "");
      if (!t || t.startsWith("//")) continue;
      const name = t.split(":")[0].trim();
      if (/^[A-Za-z_$][\w$]*$/.test(name)) returned.add(name);
    }
  }
  const globalized = new Set(
    [...inject.matchAll(/var (\w+) = __\w+__\./g)].map(m => m[1])
  );

  const partsBlock = inject.match(/const MONEY_PARTS = \[([\s\S]*?)\];/);
  assert.ok(partsBlock, "MONEY_PARTS לא נמצא ב־scripts/inject-app.mjs");
  const bundleLibs = [...partsBlock[1].matchAll(/"([^"]+)"/g)].map(m => m[1]);
  bundleLibs.push("lib/ev-idle.mjs", "lib/ev-tariff.mjs");

  const declared = new Map();
  for (const f of bundleLibs) {
    for (const m of read(f).matchAll(/^(?:export\s+)?(?:const|let|var)\s+([A-Z][A-Z0-9_]+)\s*=/gm)) {
      declared.set(m[1], f);
    }
  }

  const { transformSync } = createRequire(import.meta.url)("esbuild");
  const srcStripped = collectSrc("src")
    .map(code => transformSync(code, { loader: "js", target: "es2018" }).code)
    .join("\n");
  const srcDefined = new Set(
    [...srcStripped.matchAll(/(?:const|let|var|function)\s+([A-Z][A-Z0-9_]+)/g)].map(m => m[1])
  );

  const missing = [];
  for (const [name, file] of declared) {
    if (srcDefined.has(name)) continue;
    const usedBare = new RegExp(`(?<![\\w$.])${name}(?![\\w$])`).test(srcStripped);
    if (!usedBare) continue;
    if (!returned.has(name)) missing.push(`${name} (${file}): חסר באובייקט ההחזרה של inject`);
    else if (!globalized.has(name)) missing.push(`${name} (${file}): חסר ברשימת ה־var הגלובלית של inject`);
  }
  assert.deepEqual(missing, []);
});

test("M3: כותבי המעברים חיים רק ב־wevo-live-sync — הפאנל רק קורא להם", () => {
  const panel = read("src/views/wevo-live-panel.js");
  const sync = read("src/views/wevo-live-sync.js");
  // גופי הכתיבה מוגדרים פעם אחת, במנוע הרקע
  assert.match(sync, /function stampChargeStartedOnOpen/);
  assert.match(sync, /function stampVerifiedEndOnOpen/);
  assert.match(sync, /async function finalizeOpenFromSnap/);
  // הפאנל משתמש בהם ולא מחזיק עותקי כתיבה משלו
  assert.match(panel, /stampChargeStartedOnOpen\(prev, st, openRef\.current/);
  assert.match(panel, /stampVerifiedEndOnOpen\(prev, st, openRef.current/);
  assert.match(panel, /finalizeOpenFromSnap\(existing/);
  assert.doesNotMatch(panel, /fetchWevoFinalForOpen\(/);
  assert.doesNotMatch(panel, /verifiedEndAt: endedAt/);
});

test("M37: כל קובץ במניפסט נפתח בבלוק הערה תקין שהחיתוך מסיר במלואו", () => {
  const manifest = JSON.parse(read("src/manifest.json"));
  const bad = [];
  for (const rel of manifest.order) {
    const txt = read(rel);
    if (!txt.startsWith("/**")) {
      bad.push(`${rel}: לא נפתח בבלוק הערה`);
      continue;
    }
    const stripped = txt.replace(/^\/\*[\s\S]*?\*\/\n?/, "");
    const firstLine = stripped.split("\n").find(l => l.trim() !== "") || "";
    if (firstLine.trim().startsWith("*") || firstLine.includes("*/")) {
      bad.push(`${rel}: שארית הערה אחרי החיתוך`);
    }
  }
  assert.deepEqual(bad, []);
});

// ---- הקשחת רשת הבאנדל (סקירה שבועית 17.12, פריט 1) ----
// שתי הבדיקות הראשונות בקובץ רואות רק חלק מהתמונה: הראשונה בודקת exports
// בלבד, מרשימת קבצים קשיחה (שכבר הספיקה להתיישן — ev-pricing חסר ממנה),
// ורק כשהקריאה היא קריאת־פונקציה או globalThis; השנייה בודקת קבועי ALL_CAPS
// בלבד. שלוש הבדיקות הבאות סוגרות את השאריות:
//  (א) כל שם top-level של כל קובץ lib (גם camelCase, גם בלי export, גם מקובץ
//      שלא נכנס לבאנדל) שנקרא חשוף מ־src חייב להיות חשוף — רשימת קבצי
//      הבאנדל נגזרת מ־inject עצמו, לא מרשימה קשיחה.
//  (ב) שלמות רשימות החשיפה עצמן: שם בהחזרה שלא מוגדר ב־lib יהרוג את כל
//      הבאנדל בזמן ריצה (ה־IIFE זורק בהערכה), ושורת var בלי החזרה תיתן
//      undefined שקט — אף בדיקה קודמת לא בדקה את הכיוון הזה.
//  (ג) הערכת־ריצה של גופי ה־IIFE כפי ש־inject בונה אותם: תופסת שם חסר
//      בהחזרה, כפילות הכרזות בין חלקים, וסכנת סדר־חלקים (אתחול top-level
//      שמתייחס לשם מחלק מאוחר יותר — TDZ) — כולם זורקים כאן בדיוק כפי
//      שהיו זורקים בדפדפן.

function parseInjectBundles() {
  const inject = read("scripts/inject-app.mjs");
  const partsBlock = inject.match(/const MONEY_PARTS = \[([\s\S]*?)\];/);
  assert.ok(partsBlock, "MONEY_PARTS לא נמצא ב־scripts/inject-app.mjs");
  const moneyParts = [...partsBlock[1].matchAll(/"([^"]+)"/g)].map(m => m[1]);
  const filesByTag = {
    __EV_MONEY__: moneyParts,
    __EV_IDLE__: ["lib/ev-idle.mjs"],
    __EV_TARIFF__: ["lib/ev-tariff.mjs"],
    // צרור ה־HB (שלב 5): ev-hb + התלות שלו ev-scrub באותו IIFE
    __EV_HB__: ["lib/ev-scrub.mjs", "lib/ev-hb.mjs"]
  };
  const sections = inject
    .split(/(?=function bundle\w+Lib\(\))/)
    .filter(s => /^function bundle\w+Lib\(\)/.test(s));
  assert.equal(sections.length, 4, "צפויות 4 פונקציות bundle*Lib ב־inject");
  const bundles = sections.map(sec => {
    const tag = sec.match(/var (__\w+__) = \(function \(\) \{/)[1];
    assert.ok(filesByTag[tag], `תג באנדל לא מוכר ב־inject: ${tag}`);
    const retBlock = sec.match(/return \{([\s\S]*?)\n  \};/)[1];
    const returned = [];
    for (const line of retBlock.split("\n")) {
      const t = line.trim().replace(/,$/, "");
      if (!t || t.startsWith("//")) continue;
      const name = t.split(":")[0].trim();
      if (/^[A-Za-z_$][\w$]*$/.test(name)) returned.push(name);
    }
    const vars = new Map();
    for (const m of sec.matchAll(new RegExp(`var (\\w+) = ${tag}\\.(\\w+);`, "g"))) {
      vars.set(m[1], m[2]);
    }
    return { tag, files: filesByTag[tag], returned, vars };
  });
  return { moneyParts, bundles };
}

function topLevelDeclsOf(code) {
  const out = new Map();
  for (const m of code.matchAll(/^(?:export\s+)?(?:async\s+)?(function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm)) {
    out.set(m[2], m[1]);
  }
  return out;
}

test("כל שם top-level של lib שנקרא חשוף מ־src חשוף כגלובל בבאנדל (כל סוגי השמות)", () => {
  const { bundles } = parseInjectBundles();
  const exposed = new Set();
  for (const b of bundles) for (const n of b.vars.keys()) exposed.add(n);

  // כל קבצי lib על הדיסק — כולל כאלה שלא בבאנדל (ev-scrub, ev-sentry, ה־barrel):
  // שם שמוגדר רק בקובץ לא־מבונדל ונקרא חשוף מ־src הוא בדיוק מחלקת הקריסה של 15.12.
  const libFiles = fs
    .readdirSync(path.join(root, "lib"))
    .filter(f => f.endsWith(".mjs"))
    .map(f => "lib/" + f);
  const declared = new Map();
  for (const f of libFiles) {
    for (const name of topLevelDeclsOf(read(f)).keys()) {
      if (!declared.has(name)) declared.set(name, f);
    }
  }

  const { transformSync } = createRequire(import.meta.url)("esbuild");
  const srcFiles = [];
  (function walk(dir) {
    for (const ent of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(rel);
      else if (ent.name.endsWith(".js")) srcFiles.push(rel);
    }
  })("src");
  // שם שמוגדר ב־top-level של src עצמו חוסם את הגלובל באותו שם — לא קריאת באנדל.
  const srcTopDefined = new Set();
  const strippedParts = [];
  for (const rel of srcFiles) {
    const code = transformSync(read(rel), { loader: "js", target: "es2018" }).code;
    strippedParts.push(code);
    for (const m of code.matchAll(/^(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/gm)) {
      srcTopDefined.add(m[1]);
    }
  }
  const srcStripped = strippedParts.join("\n");

  const missing = [];
  for (const [name, file] of declared) {
    if (srcTopDefined.has(name) || exposed.has(name)) continue;
    const usedBare = new RegExp(`(?<![\\w$.])${name}(?![\\w$])`).test(srcStripped);
    if (usedBare) missing.push(`${name} (${file}): נקרא חשוף מ־src אבל לא חשוף כגלובל בבאנדל`);
  }
  assert.deepEqual(missing, []);
});

test("רשימות החשיפה של inject שלמות: כל שם מוחזר מוגדר ב־lib ויש לו שורת var תואמת", () => {
  const { bundles } = parseInjectBundles();
  const problems = [];
  for (const b of bundles) {
    const defined = new Set();
    for (const f of b.files) {
      for (const name of topLevelDeclsOf(read(f)).keys()) defined.add(name);
    }
    for (const name of b.returned) {
      if (!defined.has(name)) {
        problems.push(`${name} (${b.tag}): באובייקט ההחזרה אבל לא מוגדר ב־${b.files.join(", ")} — ה־IIFE יזרוק בזמן ריצה`);
      }
      if (!b.vars.has(name)) {
        problems.push(`${name} (${b.tag}): באובייקט ההחזרה אבל אין שורת var גלובלית`);
      } else if (b.vars.get(name) !== name) {
        problems.push(`${name} (${b.tag}): שורת ה־var קוראת מאפיין אחר (${b.vars.get(name)})`);
      }
    }
    for (const name of b.vars.keys()) {
      if (!b.returned.includes(name)) {
        problems.push(`${name} (${b.tag}): שורת var בלי שם תואם באובייקט ההחזרה — ייתן undefined שקט`);
      }
    }
  }
  assert.deepEqual(problems, []);
});

test("גופי ה־IIFE של הבאנדל רצים נקי וכל החשיפות מוגדרות (הערכת־ריצה)", () => {
  const { bundles } = parseInjectBundles();
  // בניית הגוף בדיוק כמו inject: הסרת import בין־חלקים (עם אימות מול רשימת
  // החלקים — ב־money וב־hb, שמייבא את ev-scrub; idle/tariff בלי import),
  // הסרת export, הסרת בלוק export סוגר.
  const buildBody = (files, validateImports) => {
    const partNames = new Set(files.map(f => path.basename(f)));
    return files
      .map(rel => {
        let raw = read(rel);
        if (validateImports) {
          raw = raw.replace(/^import\s+[^\n]*$/gm, line => {
            const m = line.match(/from\s+["']([^"']+)["']/);
            if (!m || !partNames.has(path.basename(m[1]))) {
              throw new Error(`import לא מוכר ב־${rel}: ${line.trim()}`);
            }
            return "";
          });
        }
        return raw
          .replace(/^export\s+/gm, "")
          .replace(/\nexport\s*\{[\s\S]*?\};?\s*$/m, "\n");
      })
      .join("\n");
  };
  for (const b of bundles) {
    const body = buildBody(b.files, b.tag === "__EV_MONEY__" || b.tag === "__EV_HB__");
    const ret = `{ ${b.returned.map(n => `${n}: ${n}`).join(", ")} }`;
    let out;
    try {
      out = new Function(`${body}\nreturn ${ret};`)();
    } catch (e) {
      assert.fail(`${b.tag}: גוף הבאנדל זרק בהערכה (${e.constructor.name}: ${e.message}) — כך בדיוק יקרוס בדפדפן`);
    }
    const undef = b.returned.filter(n => out[n] === undefined);
    assert.deepEqual(undef, [], `${b.tag}: חשיפות שהערכן undefined`);
  }
});

test("אין קריאות לפונקציית־רפאים setPreAuthIntent ב־src (רגרסיית Honeybadger מ־19.12)", () => {
  // הדשבורד האזין פעם לאירוע WEVO_AUTH_INTENT_EVENT וקרא ל־setPreAuthIntent —
  // setter שלא הוגדר מעולם בשום מקום בבאנדל, אז כל שיגור של האירוע כשהדשבורד
  // מורכב זרק ReferenceError בדפדפן (אובחן סופית מדייג'סט Honeybadger, 25.12).
  // בעלי המצב האמיתיים: פאנל Wevo החי (setAuthIntentUi מקומי) והאחסון
  // ב־40-wevo-sync (setWevoAuthIntent). המאזין המת הוסר מהדשבורד.
  const hits = collectSrc("src").filter(s => s.includes("setPreAuthIntent"));
  assert.deepEqual(hits, [], "נמצאה קריאה ל־setPreAuthIntent — פונקציה שלא קיימת בבאנדל");
});
