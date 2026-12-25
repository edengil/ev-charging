import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const readSrc = rel => readFileSync(join(root, rel), "utf8");

// חיתוך פונקציה מקובץ src לפי שם, עם ספירת סוגריים מסולסלים (אותו דפוס כמו
// שאר טסטי החיתוך במאגר).
function cutFunction(rel, name, deps, returnName) {
  const src = readSrc(rel);
  const start = src.indexOf(`function ${name}`);
  assert.notEqual(start, -1, `${name} לא נמצאה ב־${rel}`);
  let depth = 0, end = -1;
  for (let i = src.indexOf("{", start); i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  assert.notEqual(end, -1, `לא נמצא סוף הפונקציה ${name}`);
  const names = Object.keys(deps);
  return new Function(...names, `${src.slice(start, end)}\nreturn ${returnName};`)(...names.map(n => deps[n]));
}

// תלויות אמיתיות מ־30-utils (המוסכמות שהאי של Wevo מאוחד אליהן ביחידה 4)
function cutArrowConst(rel, name) {
  const src = readSrc(rel);
  const start = src.indexOf(`const ${name} = `);
  assert.notEqual(start, -1, `${name} לא נמצאה ב־${rel}`);
  const end = src.indexOf(";", start) + 1;
  return new Function(`${src.slice(start, end)}\nreturn ${name};`)();
}

const ftimeReal = cutArrowConst("src/30-utils.js", "ftime");
const fdateReal = cutArrowConst("src/30-utils.js", "fdate");
const formatDurMinsReal = cutFunction("src/30-utils.js", "formatDurMins", {}, "formatDurMins");

const fmtWevoTime = cutFunction("src/views/wevo-history-view.js", "fmtWevoTime", { ftime: ftimeReal }, "fmtWevoTime");
const fmtWevoDate = cutFunction("src/views/wevo-history-view.js", "fmtWevoDate", { fmtWevoTime, fdate: fdateReal, ftime: ftimeReal }, "fmtWevoDate");
const fmtDuration = cutFunction("src/views/wevo-history-view.js", "fmtDuration", { formatDurMins: formatDurMinsReal }, "fmtDuration");

// אפיון פורמטי אי־Wevo (היסטוריה). נכתב בגל UI יחידה 4 (25.12.2026):
// קודם ננעל הפלט הנוכחי (12 שעות עם לפנה״צ/אחה״צ, תאריך מילולי, "3h 24m"),
// ואז אוחדו הפורמטים למוסכמות האפליקציה (ftime/fdate/formatDurMins) והציפיות
// עודכנו לפלט המאוחד. הפלט הישן מתועד בהערות ליד כל קבוצה.
describe("אפיון פורמטי היסטוריית Wevo", () => {
  it("fmtWevoTime — 24 שעות (היה: 12 שעות עם לפנה״צ/אחה״צ)", () => {
    // ישן: "2:30 אחה״צ" / "9:05 לפנה״צ" / "12:15 לפנה״צ" / "12:00 אחה״צ"
    assert.equal(fmtWevoTime(new Date(2026, 11, 24, 14, 30)), "14:30");
    assert.equal(fmtWevoTime(new Date(2026, 11, 24, 9, 5)), "09:05");
    assert.equal(fmtWevoTime(new Date(2026, 11, 24, 0, 15)), "00:15");
    assert.equal(fmtWevoTime(new Date(2026, 11, 24, 12, 0)), "12:00");
    assert.equal(fmtWevoTime("not-a-date"), "");
  });

  it("fmtWevoDate — תאריך ושעה במוסכמת fdate/ftime (היה: מילולי עם שם חודש)", () => {
    // ישן: "היום 14:30" / "אתמול 09:05" / "יום א' 20 דצמ', 10:00"
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 14, 30);
    assert.equal(fmtWevoDate(today), `${fdateReal(today)} ${ftimeReal(today)}`);
    const older = new Date(2026, 11, 20, 10, 0);
    assert.equal(fmtWevoDate(older), `${fdateReal(older)} ${ftimeReal(older)}`);
    assert.equal(fmtWevoDate("not-a-date"), "");
  });

  it("fmtDuration — שעון H:MM במוסכמת formatDurMins (היה: '3h 24m')", () => {
    // ישן: "3h 24m" / "2h 05m" / "2h 5m" / "" (נמדד בפועל לפני השינוי)
    assert.equal(fmtDuration({ notes: "3h 24m" }), "3:24");
    assert.equal(fmtDuration({ notes: "2:05 h" }), "2:05");
    assert.equal(fmtDuration({ notes: "", durMin: 125 }), "2:05");
    assert.equal(fmtDuration({ notes: "", durMin: 0 }), "");
    assert.equal(fmtDuration({}), "");
  });
});
