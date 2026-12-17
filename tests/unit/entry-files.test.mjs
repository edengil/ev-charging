// שער קבצי כניסה (תוכנית שיפורים 17.12, שלב 2): שני קבצי הכניסה המשולחים
// (index.html + ev-charge-manager.html) חייבים להיות תוצר טרי של מקור האמת
// האחד — שלד index.html + הבאנדל שנבנה מ־src/ ו־lib/ ב־scripts/inject-app.mjs.
// הבדיקה מריצה את inject עצמו על עותק מבודד של המקורות ומשווה את הפלט
// לקבצים המשולחים. היא תופסת את כל מצבי הסטייה שהשוואת־הזוגיות הקיימת
// (ב־ev-money.test.mjs) לא רואה: עריכת־יד של הבאנדל בשני הקבצים יחד,
// ועריכת src/lib בלי להריץ inject (באנדל מיושן שנשלח כמות שהוא).
// חתימת הגרסה (__APP_VERSION__) משתנה בכל בנייה (קומיט + זמן בנייה),
// לכן היא מנורמלת להשוואה; כל שאר התוכן חייב להיות זהה לבייט.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ENTRY_FILES = ["index.html", "ev-charge-manager.html"];

function normalizeBanner(html) {
  return html.replace(
    /window\.__APP_VERSION__=\{[^}]*\}/,
    "window.__APP_VERSION__=<banner>"
  );
}

function readShipped(rel) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

let sandbox = null;
let freshRun1 = null;
let freshRun2 = null;

function runInjectInSandbox() {
  const res = spawnSync(
    process.execPath,
    [path.join(sandbox, "scripts", "inject-app.mjs")],
    { cwd: sandbox, encoding: "utf8" }
  );
  assert.equal(
    res.status,
    0,
    `inject נכשל בתוך ארגז הבדיקה:\n${res.stderr || ""}\n${res.stdout || ""}`
  );
  const out = {};
  for (const rel of ENTRY_FILES) {
    out[rel] = fs.readFileSync(path.join(sandbox, rel), "utf8");
  }
  return out;
}

before(() => {
  sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "ev-entry-src-"));
  // מעתיקים רק את קלטי הבנייה: שלד הכניסה, המקורות, והסקריפט עצמו.
  fs.copyFileSync(path.join(root, "index.html"), path.join(sandbox, "index.html"));
  fs.cpSync(path.join(root, "src"), path.join(sandbox, "src"), { recursive: true });
  fs.cpSync(path.join(root, "lib"), path.join(sandbox, "lib"), { recursive: true });
  fs.mkdirSync(path.join(sandbox, "scripts"), { recursive: true });
  fs.copyFileSync(
    path.join(root, "scripts", "inject-app.mjs"),
    path.join(sandbox, "scripts", "inject-app.mjs")
  );
  // esbuild נטען מתוך node_modules של המאגר (הסקריפט מחפש ליד מיקומו).
  fs.symlinkSync(
    path.join(root, "node_modules"),
    path.join(sandbox, "node_modules"),
    "dir"
  );
  freshRun1 = runInjectInSandbox();
  freshRun2 = runInjectInSandbox();
});

after(() => {
  if (sandbox) fs.rmSync(sandbox, { recursive: true, force: true });
});

test("קבצי הכניסה המשולחים זהים לבנייה טרייה ממקור האמת (עד חתימת הגרסה)", () => {
  for (const rel of ENTRY_FILES) {
    assert.equal(
      normalizeBanner(readShipped(rel)),
      normalizeBanner(freshRun1[rel]),
      `${rel} אינו תוצר טרי של המקור — כנראה נערך ידנית או ש־src/lib ` +
        `השתנו בלי להריץ npm run inject`
    );
  }
});

test("בנייה טרייה אחת מניבה שני קבצי כניסה זהים לבייט", () => {
  assert.equal(freshRun1["index.html"], freshRun1["ev-charge-manager.html"]);
});

test("inject אידמפוטנטי — ריצה שנייה משנה רק את חתימת הגרסה", () => {
  for (const rel of ENTRY_FILES) {
    assert.equal(normalizeBanner(freshRun2[rel]), normalizeBanner(freshRun1[rel]));
  }
});
