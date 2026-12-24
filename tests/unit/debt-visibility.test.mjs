import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { hasDebt, isSelfClient, isUnassignedClient } from "../../lib/ev-money.mjs";

// רגרסיה (15.12.2026): מסך החובות הציג "כל החובות שולמו" בעוד ₪348 היו פתוחים,
// כי שלושת החייבים היו "בארכיון" — hideClientFromDashboard הסתיר לקוחות לפי
// ארכיון ידני / 30 ימי חוסר פעילות, בלי קשר ליתרה. הכלל שאושר על ידי עדן:
// "חוב פתוח לעולם לא נכנס לארכיון" — לקוח שחייב כסף לעולם לא מוסתר.
// ההסתרה נגזרת מהיתרה בכל רינדור (לא נשמרת על רשומת הלקוח), ולכן כשהחוב
// נסגר התנהגות הארכיון הקודמת חוזרת אוטומטית.
//
// hideClientFromDashboard חיה ב־src/41-client-domain.js (סקופ באנדל, לא מודול) —
// נטענת כאן בחילוץ מהמקור, אותו דפוס כמו wevo-watch.test.mjs, עם
// isSelfClient/hasDebt האמיתיים מה־lib (אותם ערכים שה־inject חושף בבאנדל).
const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const syncSrc = readFileSync(join(root, "src/41-client-domain.js"), "utf8");

function loadArchivePolicy() {
  const start = syncSrc.indexOf("const ARCHIVE_INACTIVE_MS");
  const fnStart = syncSrc.indexOf("function hideClientFromDashboard");
  assert.ok(start >= 0 && fnStart > start, "בלוק מדיניות הארכיון נמצא במקור");
  const fnEnd = syncSrc.indexOf("\n}\n", fnStart);
  assert.ok(fnEnd > fnStart, "סוף hideClientFromDashboard נמצא");
  const block = syncSrc.slice(start, fnEnd + 3);
  const factory = new Function(
    "isSelfClient",
    "isUnassignedClient",
    "hasDebt",
    block + "\nreturn { hideClientFromDashboard, isClientInactive, isClientArchived, ARCHIVE_INACTIVE_MS };"
  );
  return factory(isSelfClient, isUnassignedClient, hasDebt);
}

const { hideClientFromDashboard } = loadArchivePolicy();

const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();
const inactiveAgo = now - 40 * DAY; // מעבר לסף 30 הימים
const activeAgo = now - 5 * DAY;
const client = { id: "c1", name: "שכן" };

describe("חוב פתוח לעולם לא נכנס לארכיון — hideClientFromDashboard", () => {
  it("לא פעיל 40 יום בלי חוב — מוסתר (ההתנהגות הקיימת נשמרת)", () => {
    assert.equal(hideClientFromDashboard(client, inactiveAgo, 0), true);
  });

  it("לא פעיל 40 יום עם חוב פתוח — גלוי (הרגרסיה: מתן, ₪338)", () => {
    assert.equal(hideClientFromDashboard(client, inactiveAgo, 338), false);
  });

  it("בארכיון ידני (archived:true) עם חוב פתוח — גלוי", () => {
    assert.equal(hideClientFromDashboard({ ...client, archived: true }, inactiveAgo, 9), false);
  });

  it("בארכיון ידני בלי חוב — מוסתר", () => {
    assert.equal(hideClientFromDashboard({ ...client, archived: true }, activeAgo, 0), true);
  });

  it("שוחזר ידנית (archived:false), לא פעיל, בלי חוב — גלוי", () => {
    assert.equal(hideClientFromDashboard({ ...client, archived: false }, inactiveAgo, 0), false);
  });

  it("לקוח פעיל בלי חוב — גלוי", () => {
    assert.equal(hideClientFromDashboard(client, activeAgo, 0), false);
  });

  it("סף החוב הוא סף hasDebt: יתרה 0.01 אינה חוב (מוסתר כשלא פעיל), 0.02 היא חוב (גלוי)", () => {
    assert.equal(hideClientFromDashboard(client, inactiveAgo, 0.01), true);
    assert.equal(hideClientFromDashboard(client, inactiveAgo, 0.02), false);
  });

  it("יתרת זכות אינה חוב — לקוח בזכות שלא פעיל נשאר מוסתר", () => {
    assert.equal(hideClientFromDashboard(client, inactiveAgo, -65), true);
  });

  it("נגזר ולא נשמר: אותו לקוח — עם חוב גלוי, ומיד כשנסגר החוב חוזר להיות מוסתר", () => {
    assert.equal(hideClientFromDashboard(client, inactiveAgo, 120), false);
    assert.equal(hideClientFromDashboard(client, inactiveAgo, 0), true);
  });

  it("לקוח עצמי לעולם לא מוסתר", () => {
    assert.equal(hideClientFromDashboard({ ...client, self: true }, inactiveAgo, 500), false);
  });

  it("בלי יתרה מועברת (קריאה ישנה) — ההתנהגות הקודמת נשמרת", () => {
    assert.equal(hideClientFromDashboard(client, inactiveAgo), true);
    assert.equal(hideClientFromDashboard(client, activeAgo), false);
  });

  it("חיווט: בונה ה־stats (deriveClientStats ב־69-app-stats) מעביר את היתרה לפונקציית ההסתרה", () => {
    const app = readFileSync(join(root, "src/69-app-stats.js"), "utf8");
    assert.match(app, /hidden:\s*hideClientFromDashboard\(c, lastActivityMs, balance\)/);
  });
});
