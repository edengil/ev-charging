import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { clientBalance, isSelfClient, isUnassignedClient, hasDebt } from "../../lib/ev-money.mjs";

// ═══════════════════════════════════════════════════════════════════════════
// תוכנית 24.12, חילוץ 1 — טסטי אפיון (characterization) לבונה ה־stats של
// App (src/70-app.js, בלוק ה־useMemo) לפני החילוץ לפונקציה הטהורה
// deriveClientStats(clients, sessions, payments, openSess, now) בקובץ
// src/69-app-stats.js. הטסטים נועלים את ההתנהגות הקיימת כפי שהיא היום;
// אחרי החילוץ אותו קובץ טסטים מופנה לפונקציה החדשה (הטוען למטה מזהה
// איפה הפונקציה חיה) ונשאר ירוק בלי שינוי בגופי הטסטים.
//
// ⚠️ האסימטריה המכוונת שננעלת כאן (מיפוי QA, מלכודת 1): ה־balance מחושב
// על **כל** ה־sessions של הלקוח (clientBalance בלי סינון), בעוד
// count/profit/cost/last מחושבים על התת־קבוצה המסוננת
// source !== "wevo-sync". לא "לתקן" — זו ההתנהגות המאופיינת.
//
// איך הטוען עובד:
//   • לפני החילוץ: הבלוק נחתך מילה־במילה מ־src/70-app.js (מ־"const stats
//     = useMemo" עד מערך התלויות) ומורץ עם useMemo מדומה (זהות). הבלוק
//     קורא new Date() בעצמו, לכן הטסטים בונים תאריכים יחסית לשעון האמיתי
//     ומעבירים now זהה — שתי הדרכים מסכימות.
//   • אחרי החילוץ: deriveClientStats נחתכת מ־src/69-app-stats.js ומקבלת
//     את ה־now המועבר.
//   • העזרים (clientLastActivityMs, isClientArchived, isClientInactive,
//     hideClientFromDashboard) נחתכים מהמקור שבו הם חיים — 40-wevo-sync.js
//     או 41-client-domain.js (חילוץ 2 של אותה תוכנית) — עם התלויות
//     האמיתיות מה־lib, אותו דפוס כמו wevo-panel-derivations.test.mjs.
//   • סינון החודש תלוי־אזור־זמן (getMonth/getFullYear מקומיים): הטסטים
//     מניחים TZ=Asia/Jerusalem כמו test:unit של הפרויקט; טסט שפיות
//     ראשון נכשל בקול אם הסביבה אחרת.
// ═══════════════════════════════════════════════════════════════════════════

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const readSrc = (file) => readFileSync(join(root, file), "utf8");

// חיתוך גוף פונקציה בהתאמת סוגריים — אותו דפוס כמו wevo-panel-derivations.
function cutFunction(file, marker, deps, returnName) {
  const src = readSrc(file);
  const start = src.indexOf(marker);
  assert.notEqual(start, -1, `${marker} לא נמצאה ב־${file}`);
  let depth = 0;
  let end = -1;
  for (let i = src.indexOf("{", start); i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  assert.notEqual(end, -1, `לא נמצא סוף הפונקציה ${marker}`);
  const names = Object.keys(deps);
  return new Function(...names, `${src.slice(start, end)}\nreturn ${returnName};`)(...names.map(n => deps[n]));
}

// חיתוך מהקובץ הראשון ברשימה שמכיל את הסמן (העזרים נודדים בין 40 ל־41).
function cutFromCandidates(files, marker, deps, returnName) {
  for (const file of files) {
    if (existsSync(join(root, file)) && readSrc(file).includes(marker)) {
      return cutFunction(file, marker, deps, returnName);
    }
  }
  assert.fail(`${marker} לא נמצאה באף אחד מהקבצים: ${files.join(", ")}`);
}

const DOMAIN_FILES = ["src/41-client-domain.js", "src/40-wevo-sync.js"];

// ── עזרים אמיתיים מה־src ──────────────────────────────────────────────────
const clientLastActivityMs = cutFromCandidates(DOMAIN_FILES, "function clientLastActivityMs", {}, "clientLastActivityMs");
const isClientArchived = cutFromCandidates(DOMAIN_FILES, "function isClientArchived", {}, "isClientArchived");

const ARCHIVE_INACTIVE_MS = (() => {
  for (const file of DOMAIN_FILES) {
    if (!existsSync(join(root, file))) continue;
    const m = readSrc(file).match(/const ARCHIVE_INACTIVE_MS = ([^;]+);/);
    if (m) return new Function(`return (${m[1]});`)();
  }
  assert.fail("ARCHIVE_INACTIVE_MS לא נמצא");
})();

const isClientInactive = cutFromCandidates(DOMAIN_FILES, "function isClientInactive",
  { isSelfClient, ARCHIVE_INACTIVE_MS }, "isClientInactive");
const hideClientFromDashboard = cutFromCandidates(DOMAIN_FILES, "function hideClientFromDashboard",
  { isSelfClient, isUnassignedClient, hasDebt, isClientInactive }, "hideClientFromDashboard");

const STATS_DEPS = { clientBalance, isSelfClient, clientLastActivityMs, isClientArchived, isClientInactive, hideClientFromDashboard };

// ── הטוען: מחזיר (clients, sessions, payments, openSess, now) => stats ────
function loadDeriveClientStats() {
  const statsFile = "src/69-app-stats.js";
  if (existsSync(join(root, statsFile)) && readSrc(statsFile).includes("function deriveClientStats")) {
    const fn = cutFunction(statsFile, "function deriveClientStats", STATS_DEPS, "deriveClientStats");
    return (clients, sessions, payments, openSess, now) => fn(clients, sessions, payments, openSess, now);
  }
  // לפני החילוץ: חיתוך בלוק ה־useMemo מ־70-app.js כמות שהוא.
  const src = readSrc("src/70-app.js");
  const start = src.indexOf("const stats = useMemo(() => {");
  assert.notEqual(start, -1, "בלוק ה־stats לא נמצא ב־src/70-app.js");
  const endMarker = "}, [clients, sessions, payments, openSess]);";
  const end = src.indexOf(endMarker, start);
  assert.notEqual(end, -1, "סוף בלוק ה־stats לא נמצא ב־src/70-app.js");
  const block = src.slice(start, end + endMarker.length);
  const factory = new Function(
    "useMemo", "clients", "sessions", "payments", "openSess",
    ...Object.keys(STATS_DEPS),
    `${block}\nreturn stats;`
  );
  // הבלוק המקורי קורא new Date() בעצמו — ה־now המועבר מתעלמים ממנו כאן;
  // הטסטים מעבירים את השעון האמיתי כדי ששתי הדרכים יסכימו.
  return (clients, sessions, payments, openSess) =>
    factory((fn) => fn(), clients, sessions, payments, openSess, ...Object.values(STATS_DEPS));
}

const deriveClientStats = loadDeriveClientStats();

// ── תאריכים יחסיים לשעון האמיתי (צוהריים מקומי — בלי קצוות יום/חודש) ─────
const NOW = new Date();
const Y = NOW.getFullYear();
const M = NOW.getMonth();
const DAY = 24 * 60 * 60 * 1000;
const thisMonth = (day) => new Date(Y, M, day, 12).toISOString();
const prevMonthLastDay = new Date(Y, M, 0, 12).toISOString();
const daysAgo = (n) => new Date(NOW.getTime() - n * DAY).toISOString();

const sess = (id, clientId, date, extra = {}) => ({
  id, clientId, date, amountBilled: 0, profit: 0, costToOwner: 0, ...extra
});

describe("אפיון בונה ה־stats — deriveClientStats", () => {
  it("סביבה: אזור הזמן הוא Asia/Jerusalem (סינון החודש מקומי)", () => {
    assert.equal(process.env.TZ, "Asia/Jerusalem");
  });

  it("העשרה בסיסית: ספירה, רווח ועלות של החודש והכולל, יתרה אחרי תשלום, אחרונה לפי תאריך", () => {
    const clients = [{ id: "c1", name: "שכן א" }];
    const s1 = sess("s1", "c1", thisMonth(3), { amountBilled: 100, profit: 30, costToOwner: 60 });
    const s2 = sess("s2", "c1", thisMonth(9), { amountBilled: 50, profit: 10, costToOwner: 20 });
    const out = deriveClientStats(clients, [s1, s2], [{ id: "p1", clientId: "c1", amount: 70 }], [], NOW);
    assert.equal(out.length, 1);
    const st = out[0];
    assert.equal(st.name, "שכן א"); // שדות המקור נשמרים (spread)
    assert.equal(st.count, 2);
    assert.equal(st.totalP, 40);
    assert.equal(st.monthP, 40);
    assert.equal(st.totalCost, 80);
    assert.equal(st.monthCost, 80);
    assert.equal(st.balance, 80); // 150 מחויב − 70 שולם
    assert.equal(st.last.id, "s2");
    assert.equal(st.isSelf, false);
    assert.equal(st.archived, false);
    assert.equal(st.inactive, false);
    assert.equal(st.hidden, false);
  });

  it("האסימטריה: טעינת wevo-sync נספרת ביתרה בלבד — לא בספירה, לא ברווח, לא ב־last", () => {
    const clients = [{ id: "c1", name: "שכן א" }];
    const regular = sess("s1", "c1", thisMonth(3), { amountBilled: 100, profit: 10, costToOwner: 40 });
    const mirror = sess("s2", "c1", thisMonth(20), {
      source: "wevo-sync", amountBilled: 500, profit: 999, costToOwner: 1
    });
    const st = deriveClientStats(clients, [regular, mirror], [], [], NOW)[0];
    assert.equal(st.count, 1);
    assert.equal(st.totalP, 10);
    assert.equal(st.monthP, 10);
    assert.equal(st.totalCost, 40);
    assert.equal(st.monthCost, 40);
    assert.equal(st.last.id, "s1"); // המראה מאוחרת יותר — ועדיין לא ה־last
    assert.equal(st.balance, 600); // היתרה על כל הטעינות: 100 + 500
  });

  it("גבול חודש: טעינת סוף החודש הקודם נספרת בסך הכול אך לא בסכומי החודש", () => {
    const clients = [{ id: "c1", name: "שכן א" }];
    const prev = sess("s1", "c1", prevMonthLastDay, { amountBilled: 20, profit: 7, costToOwner: 3 });
    const cur = sess("s2", "c1", thisMonth(2), { amountBilled: 30, profit: 11, costToOwner: 5 });
    const st = deriveClientStats(clients, [prev, cur], [], [], NOW)[0];
    assert.equal(st.count, 2);
    assert.equal(st.totalP, 18);
    assert.equal(st.totalCost, 8);
    assert.equal(st.monthP, 11);
    assert.equal(st.monthCost, 5);
  });

  it("lastActivityMs נגזר מכל הטעינות (כולל מראה) וגם מטעינות פתוחות — לא מטעינות של לקוח אחר", () => {
    const clients = [{ id: "c1", name: "שכן א" }, { id: "c2", name: "שכן ב" }];
    const closed = sess("s1", "c1", daysAgo(10));
    const mirror = sess("s2", "c1", daysAgo(2), { source: "wevo-sync" });
    const other = sess("s3", "c2", daysAgo(0));
    const open = { id: "o1", clientId: "c1", endDate: daysAgo(1) };
    const out = deriveClientStats(clients, [closed, mirror, other], [], [open], NOW);
    assert.equal(out[0].lastActivityMs, new Date(daysAgo(1)).getTime());
    assert.equal(out[1].lastActivityMs, new Date(daysAgo(0)).getTime());
  });

  it("חוב פתוח לעולם לא מוסתר: לקוח בארכיון עם חוב נשאר גלוי; כששולם — מוסתר", () => {
    const clients = [{ id: "c1", name: "שכן א", archived: true }];
    const old = sess("s1", "c1", daysAgo(40), { amountBilled: 200 });
    const withDebt = deriveClientStats(clients, [old], [], [], NOW)[0];
    assert.equal(withDebt.balance, 200);
    assert.equal(withDebt.archived, true);
    assert.equal(withDebt.hidden, false);
    const paid = deriveClientStats(clients, [old], [{ id: "p1", clientId: "c1", amount: 200 }], [], NOW)[0];
    assert.equal(paid.balance, 0);
    assert.equal(paid.hidden, true);
  });

  it("חוסר פעילות: מעל 30 יום בלי חוב — לא פעיל ומוסתר; archived:false מפורש נשאר גלוי", () => {
    const old = sess("s1", "c1", daysAgo(40), { amountBilled: 10 });
    const pay = [{ id: "p1", clientId: "c1", amount: 10 }];
    const auto = deriveClientStats([{ id: "c1", name: "שכן א" }], [old], pay, [], NOW)[0];
    assert.equal(auto.inactive, true);
    assert.equal(auto.hidden, true);
    const restored = deriveClientStats([{ id: "c1", name: "שכן א", archived: false }], [old], pay, [], NOW)[0];
    assert.equal(restored.inactive, true); // הדגל מחושב בלי קשר להסתרה
    assert.equal(restored.hidden, false);
  });

  it("לקוח עצמי: יתרה תמיד 0, isSelf מסומן, והספירה עדיין על התת־קבוצה המסוננת", () => {
    const clients = [{ id: "me", name: "עדן (עצמי)", self: true }];
    const s1 = sess("s1", "me", thisMonth(4), { amountBilled: 90, profit: 50 });
    const s2 = sess("s2", "me", thisMonth(5), { source: "wevo-sync", amountBilled: 90 });
    const st = deriveClientStats(clients, [s1, s2], [], [], NOW)[0];
    assert.equal(st.isSelf, true);
    assert.equal(st.balance, 0);
    assert.equal(st.count, 1);
    assert.equal(st.hidden, false);
  });

  it("לקוח בלי טעינות: אפסים, last ריק, lastActivityMs null, ותשלום יוצר יתרת זכות", () => {
    const clients = [{ id: "c1", name: "שכן חדש" }];
    const st = deriveClientStats(clients, [], [{ id: "p1", clientId: "c1", amount: 50 }], [], NOW)[0];
    assert.equal(st.count, 0);
    assert.equal(st.totalP, 0);
    assert.equal(st.monthP, 0);
    assert.equal(st.totalCost, 0);
    assert.equal(st.monthCost, 0);
    assert.equal(st.last, undefined);
    assert.equal(st.lastActivityMs, null);
    assert.equal(st.inactive, false);
    assert.equal(st.hidden, false);
    assert.equal(st.balance, -50);
  });

  it("בידוד בין לקוחות: כל לקוח מקבל רק את הסכומים של הטעינות שלו", () => {
    const clients = [{ id: "c1", name: "א" }, { id: "c2", name: "ב" }];
    const sessions = [
      sess("s1", "c1", thisMonth(3), { amountBilled: 10, profit: 1 }),
      sess("s2", "c2", thisMonth(3), { amountBilled: 20, profit: 2 }),
      sess("s3", "c1", thisMonth(4), { amountBilled: 30, profit: 3 })
    ];
    const out = deriveClientStats(clients, sessions, [], [], NOW);
    assert.equal(out[0].count, 2);
    assert.equal(out[0].totalP, 4);
    assert.equal(out[0].balance, 40);
    assert.equal(out[1].count, 1);
    assert.equal(out[1].totalP, 2);
    assert.equal(out[1].balance, 20);
  });
});
