import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// ═══════════════════════════════════════════════════════════════════════════
// גל 7 יחידה 4 (פיצול הפאנל החי) — כיסוי לגזירה הטהורה שמזינה את בלוק
// בחירת־הלקוח: clientsByMonthlyFrequency (src/30-utils.js) בונה את רשימת
// האפשרויות של <select data-testid="wevo-client-select"> — סדר הלקוחות
// וה־monthChargeCount שמודפס בתווית האפשרות ("· N החודש"). עד כה לא היה
// לה שום טסט יחידה; ה־e2e (wevo-mock) רק משתמש בבחירה, לא מאמת סדר/ספירה.
//
// החילוץ באותו דפוס כמו debt-visibility/watch-deregister-regression:
// קוראים את קובץ המקור, חותכים את גוף הפונקציה בהתאמת סוגריים, ומריצים
// דרך new Function. הפונקציה טהורה (תלויה רק ב־Date) — אין תלויות נוספות.
// ═══════════════════════════════════════════════════════════════════════════

const root = join(fileURLToPath(new URL(".", import.meta.url)), "../..");

function loadClientsByMonthlyFrequency() {
  const src = readFileSync(join(root, "src/30-utils.js"), "utf8");
  const start = src.indexOf("function clientsByMonthlyFrequency");
  assert.notEqual(start, -1, "clientsByMonthlyFrequency לא נמצאה ב־src/30-utils.js");
  let depth = 0;
  let end = -1;
  for (let i = src.indexOf("{", start); i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  assert.notEqual(end, -1, "לא נמצא סוף הפונקציה");
  return new Function(`${src.slice(start, end)}\nreturn clientsByMonthlyFrequency;`)();
}

const clientsByMonthlyFrequency = loadClientsByMonthlyFrequency();

// תאריכים בצהרי היום המקומי — חסינים להזזות TZ סביב גבולות חודש.
const now = new Date();
const Y = now.getFullYear();
const M = now.getMonth();
const thisMonth = (day, hour = 12) => new Date(Y, M, day, hour).toISOString();
const prevMonthLastDay = new Date(Y, M, 0, 12).toISOString();
const sameMonthLastYear = new Date(Y - 1, M, 15, 12).toISOString();

const CLIENTS = [
  { id: "c-beni", name: "בני" },
  { id: "c-avi", name: "אבי" },
  { id: "c-gadi", name: "גדי" },
  { id: "c-dana", name: "דנה" }
];
const sess = (clientId, date) => ({ clientId, date });

describe("clientsByMonthlyFrequency — רשימת האפשרויות של בחירת הלקוח בפאנל", () => {
  it("סופר רק טעינות מהחודש והשנה הנוכחיים ומצמיד monthChargeCount", () => {
    const out = clientsByMonthlyFrequency(CLIENTS, [
      sess("c-avi", thisMonth(1)),          // היום הראשון של החודש — נספר
      sess("c-avi", thisMonth(15)),
      sess("c-avi", prevMonthLastDay),       // חודש קודם — לא נספר
      sess("c-avi", sameMonthLastYear),      // אותו חודש, שנה שעברה — לא נספר
      sess("c-beni", thisMonth(10))
    ]);
    const byId = Object.fromEntries(out.map(c => [c.id, c.monthChargeCount]));
    assert.equal(byId["c-avi"], 2);
    assert.equal(byId["c-beni"], 1);
    assert.equal(byId["c-gadi"], 0);
    assert.equal(byId["c-dana"], 0);
  });

  it("ממיין לפי ספירה יורדת; בשוויון — לפי שם בעברית עולה", () => {
    const out = clientsByMonthlyFrequency(CLIENTS, [
      sess("c-gadi", thisMonth(3)),
      sess("c-gadi", thisMonth(4)),
      sess("c-gadi", thisMonth(5)),
      sess("c-beni", thisMonth(6)),
      sess("c-avi", thisMonth(7))
      // דנה בלי טעינות החודש — אחרונה
    ]);
    assert.deepEqual(out.map(c => c.id), ["c-gadi", "c-avi", "c-beni", "c-dana"]);
  });

  it("מתעלם מטעינות פגומות ומלקוחות לא קיימים בלי לקרוס", () => {
    const out = clientsByMonthlyFrequency(CLIENTS, [
      sess("c-avi", thisMonth(2)),
      { date: thisMonth(2) },                 // בלי clientId
      { clientId: "c-avi" },                  // בלי תאריך
      sess("c-avi", "not-a-date"),            // תאריך לא תקין
      sess("c-ghost", thisMonth(2)),          // לקוח שלא ברשימה
      null,
      undefined
    ]);
    assert.equal(out.length, CLIENTS.length);
    assert.equal(out.find(c => c.id === "c-avi").monthChargeCount, 1);
    assert.ok(out.every(c => c.id !== "c-ghost"));
  });

  it("קלט חסר: בלי לקוחות מחזיר []; בלי טעינות כולם 0 וממוינים לפי שם", () => {
    assert.deepEqual(clientsByMonthlyFrequency(null, []), []);
    assert.deepEqual(clientsByMonthlyFrequency(undefined, undefined), []);
    const out = clientsByMonthlyFrequency(CLIENTS, undefined);
    assert.deepEqual(out.map(c => c.id), ["c-avi", "c-beni", "c-gadi", "c-dana"]);
    assert.ok(out.every(c => c.monthChargeCount === 0));
  });

  it("לא משנה את קלט הלקוחות (סדר מקורי ואובייקטים נקיים)", () => {
    const clients = CLIENTS.map(c => ({ ...c }));
    const before = clients.map(c => c.id);
    const out = clientsByMonthlyFrequency(clients, [sess("c-dana", thisMonth(9))]);
    assert.deepEqual(clients.map(c => c.id), before);
    assert.ok(clients.every(c => !("monthChargeCount" in c)));
    assert.equal(out[0].id, "c-dana");
    assert.notEqual(out[0], clients.find(c => c.id === "c-dana"));
  });
});
