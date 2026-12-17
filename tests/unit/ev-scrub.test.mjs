import { test } from "node:test";
import assert from "node:assert/strict";
import { scrubEvent, containsSensitive } from "../../lib/ev-scrub.mjs";

test("מפתחות רגישים מוסתרים בכל עומק", () => {
  const ev = {
    message: "sync failed",
    extra: {
      wevo: { username: "edengil94@gmail.com", password: "hunter2" },
      env: { EV_WATCH_TICK_SECRET: "abc123", EV_WATCH_KEY: "k" },
      nested: [{ token: "t", ok: 1 }],
    },
  };
  const out = scrubEvent(ev);
  assert.equal(out.extra.wevo.password, "[REDACTED]");
  assert.equal(out.extra.wevo.username, "[REDACTED]");
  assert.equal(out.extra.env.EV_WATCH_TICK_SECRET, "[REDACTED]");
  assert.equal(out.extra.nested[0].token, "[REDACTED]");
  assert.equal(out.extra.nested[0].ok, 1);
  assert.equal(containsSensitive(out), false);
  assert.equal(ev.extra.wevo.password, "hunter2");
});

test("ערכים רגישים בתוך מחרוזות חופשיות מנוקים", () => {
  const ev = {
    exception: {
      values: [
        {
          value:
            'POST failed for edengil94@gmail.com with Authorization: Bearer abcdefgh12345678 and {"password":"p4ss"} tel 053-5217589',
        },
      ],
    },
  };
  const out = scrubEvent(ev);
  const v = out.exception.values[0].value;
  assert.ok(!v.includes("edengil94@gmail.com"));
  assert.ok(!v.includes("abcdefgh12345678"));
  assert.ok(!v.includes("p4ss"));
  assert.ok(!v.includes("053-5217589"));
  assert.equal(containsSensitive(out), false);
});

test("מבנים תמימים עוברים בלי שינוי", () => {
  const ev = { level: "error", tags: { action: "tick" }, count: 3, ok: true };
  assert.deepEqual(scrubEvent(ev), ev);
});

test("מחזוריות/עומק קיצוני לא קורסים", () => {
  let deep = { a: 1 };
  let cur = deep;
  for (let i = 0; i < 20; i++) {
    cur.next = { a: i };
    cur = cur.next;
  }
  const out = scrubEvent(deep);
  assert.ok(out);
});

// --- תיקוני ביקורת הג׳וניור (11.12): שדות אמיתיים של הפרויקט ---

test("PIN הגיבוי ו־pinHash מוסתרים (data-sync)", () => {
  const out = scrubEvent({ body: { pin: "482916" }, meta: { pinHash: "deadbeef" } });
  assert.equal(out.body.pin, "[REDACTED]");
  assert.equal(out.meta.pinHash, "[REDACTED]");
});

test("username שאינו אימייל מוסתר לפי מפתח", () => {
  const out = scrubEvent({ username: "eden_gil_94" });
  assert.equal(out.username, "[REDACTED]");
});

test("מנוי push: p256dh ו־endpoint מוסתרים, auth כבר מכוסה", () => {
  const out = scrubEvent({
    sub: { endpoint: "https://fcm.googleapis.com/fcm/send/abc123", keys: { p256dh: "BPubKey...", auth: "authSecret" } },
  });
  assert.equal(out.sub.endpoint, "[REDACTED]");
  assert.equal(out.sub.keys.p256dh, "[REDACTED]");
  assert.equal(out.sub.keys.auth, "[REDACTED]");
});

test("רכיב d של JWK מוסתר (צורת JWK והקשר jwk)", () => {
  const jwk = { kty: "EC", crv: "P-256", x: "pubX", y: "pubY", d: "PRIVATE_D_VALUE" };
  // תחת מפתח רגיש (vapid) כל האובייקט מוסתר — התנהגות בטוחה ומכוונת
  const out = scrubEvent({ vapid: jwk });
  assert.equal(out.vapid, "[REDACTED]");
  // תחת מפתח jwk: כל האובייקט מוסתר (חומר מפתח)
  const out2 = scrubEvent({ jwk: { d: "PRIVATE_D_VALUE", kid: "1" } });
  assert.equal(out2.jwk, "[REDACTED]");
  // צורת JWK (kty+crv) תחת מפתח ניטרלי: d מוסתר לפי הצורה
  const out3 = scrubEvent({ cfg: { kty: "EC", crv: "P-256", d: "PRIVATE_D_VALUE" } });
  assert.equal(out3.cfg.d, "[REDACTED]");
});

test("שם לקוח ומספר רכב מוסתרים", () => {
  const out = scrubEvent({ client: { name: "ישראל ישראלי", carPlate: "12-345-67", id: "c_123" } });
  assert.equal(out.client.name, "[REDACTED]");
  assert.equal(out.client.carPlate, "[REDACTED]");
  assert.equal(out.client.id, "c_123");
});

test("JWT גולמי, Basic auth וטוקני Cognito במחרוזת מנוקים", () => {
  const jwt = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturePart123";
  const s = `h: Basic dXNlcjpwYXNz vapid t=${jwt}, k=pub; body={"AccessToken":"${jwt}","IdToken":"x","pin":"482916"}`;
  const out = scrubEvent({ log: s });
  assert.ok(!out.log.includes(jwt));
  assert.ok(!out.log.includes("dXNlcjpwYXNz"));
  assert.ok(!out.log.includes("482916"));
  assert.equal(containsSensitive(out), false);
});

test("טלפון בינלאומי ומרווח מנוקה", () => {
  const out = scrubEvent({ a: "+972-53-521-7589", b: "053 521 7589", c: "call 0535217589 now" });
  assert.ok(!out.a.includes("521"));
  assert.ok(!out.b.includes("521"));
  assert.ok(!out.c.includes("0535217589"));
  assert.equal(containsSensitive(out), false);
});

test("סוד בפרמטר URL מנוקה", () => {
  const out = scrubEvent({ url: "https://hb.example/hook?token=supersecretvalue&x=1" });
  assert.ok(!out.url.includes("supersecretvalue"));
  assert.equal(containsSensitive(out), false);
});

test("Error שומר message מנוקה ולא מתעוות", () => {
  const err = new Error("wevo login failed for edengil94@gmail.com");
  const out = scrubEvent({ err });
  assert.equal(out.err.name, "Error");
  assert.ok(out.err.message.includes("[REDACTED]"));
  assert.ok(!out.err.message.includes("edengil94@gmail.com"));
});

test("containsSensitive לא קורס על מבנה מעגלי", () => {
  const circ = { a: 1 };
  circ.self = circ;
  assert.equal(typeof containsSensitive(circ), "boolean");
  const out = scrubEvent(circ);
  assert.ok(out);
});

test("מפתחות תמימים דמויי־רגיש לא מוסתרים (author, keyboard)", () => {
  const out = scrubEvent({ author: "eden", keyboard: "il", monkey: "see" });
  assert.equal(out.author, "eden");
  assert.equal(out.keyboard, "il");
  assert.equal(out.monkey, "see");
});

// --- תיקוני פסק QA (11.12): מחלקות הדליפה מטסטי התקיפה ---

test("מפתחות camelCase של Key ו־pwd/session מוסתרים", () => {
  const out = scrubEvent({
    watchKey: "WK1", encryptionKey: "EK1", signingKey: "SK1",
    pwd: 987654321, session: "sess-value", clientSecret: "CS1",
  });
  for (const k of Object.keys(out)) assert.equal(out[k], "[REDACTED]", k);
});

test("פורמטי תווית במחרוזת: KEY=value, כותרות, Cookie", () => {
  const s = [
    "EV_WATCH_KEY=CANARY_KV_WATCH_123",
    "VAPID_PRIVATE_JWK=CANARY_KV_VAPID_123",
    "password: CANARY_COLON_PW_123",
    "X-Api-Key: CANARY_HDR_KEY_123",
    "Cookie: sessionid=CANARY_COOKIE_123",
    "status: ok count: 3",
  ].join("\n");
  const out = scrubEvent({ log: s });
  for (const c of ["CANARY_KV_WATCH_123", "CANARY_KV_VAPID_123", "CANARY_COLON_PW_123", "CANARY_HDR_KEY_123", "CANARY_COOKIE_123"]) {
    assert.ok(!out.log.includes(c), c);
  }
  assert.ok(out.log.includes("status: ok"));
  assert.equal(containsSensitive(out), false);
});

test("פרמטרי URL מרובים וסיסמת userinfo מנוקים", () => {
  const out = scrubEvent({
    a: "GET https://ev.example/cb?api_key=CANARY_URLKEY_123&token=CANARY_URLTOK_456",
    b: "https://user:CANARYPASS@ev.example/x",
  });
  assert.ok(!out.a.includes("CANARY_URLKEY_123"));
  assert.ok(!out.a.includes("CANARY_URLTOK_456"));
  assert.ok(!out.b.includes("CANARYPASS"));
  assert.equal(containsSensitive(out), false);
});

test("JSON מוטמע: שמות סודות מדויקים, ערך מספרי, מרכאות בודדות", () => {
  const s = `{"EV_WATCH_KEY":"CANARY_J_EVW_123"} {"EV_WATCH_TICK_SECRET":"CANARY_J_TICK_123"} {"refresh_token":"CANARY_J_RT"} {"password":987123} {'client_secret':'CANARY_J_CS'}`;
  const out = scrubEvent({ log: s });
  for (const c of ["CANARY_J_EVW_123", "CANARY_J_TICK_123", "CANARY_J_RT", "987123", "CANARY_J_CS"]) {
    assert.ok(!out.log.includes(c), c);
  }
  assert.equal(containsSensitive(out), false);
});

test("זוגות כותרות במערך: הערך מוסתר לפי המפתח", () => {
  const out = scrubEvent({
    headers: [["X-Api-Key", "CANARY_ARR_HDR_1"], ["Accept", "text/html"]],
    extra: [["password", "CANARY_ARR_PW_1"]],
  });
  assert.equal(out.headers[0][1], "[REDACTED]");
  assert.equal(out.headers[1][1], "text/html");
  assert.equal(out.extra[0][1], "[REDACTED]");
  assert.equal(containsSensitive(out), false);
});

test("Bearer קצר ו־Basic במחרוזת מנוקים", () => {
  const out = scrubEvent({ h: "Authorization: Bearer abc123 Authorization: Basic QURNSU46UEFTUw==" });
  assert.ok(!out.h.includes("abc123"));
  assert.ok(!out.h.includes("QURNSU46UEFTUw=="));
  assert.equal(containsSensitive(out), false);
});

// --- תיקוני פסק QA סבב שני (11.12) ---

test("Authorization בכל צורה מוסתרת (מפתח, תווית, זוג מערך, אובייקט כותרת)", () => {
  const out = scrubEvent({
    headers: { Authorization: "CANARY_AUTH_OBJ" },
    log: "Authorization: CANARY_AUTH_LBL\nAuthorization=CANARY_AUTH_EQ",
    pairs: [["Authorization", "CANARY_AUTH_PAIR"], ["authorization", "CANARY_AUTH_PAIR2", "x"]],
    hdrObj: [{ name: "Authorization", value: "CANARY_AUTH_HDR" }],
  });
  const s = JSON.stringify(out);
  for (const c of ["CANARY_AUTH_OBJ", "CANARY_AUTH_LBL", "CANARY_AUTH_EQ", "CANARY_AUTH_PAIR", "CANARY_AUTH_PAIR2", "CANARY_AUTH_HDR"]) {
    assert.ok(!s.includes(c), c);
  }
  assert.equal(containsSensitive(out), false);
});

test("מפתחות מודבקים בלי מפריד מוסתרים", () => {
  const out = scrubEvent({
    sessionid: "CANARY_G1", phonenumber: "CANARY_G2", passphrase: "CANARY_G3",
    emailaddress: "CANARY_G4", platenumber: "CANARY_G5", apikey: "CANARY_G6",
    accesstoken: "CANARY_G7", secretkey: "CANARY_G8", password1: "CANARY_G9", pin2: "CANARY_G10",
  });
  const s = JSON.stringify(out);
  for (let i = 1; i <= 10; i++) assert.ok(!s.includes("CANARY_G" + i), "G" + i);
  assert.equal(containsSensitive(out), false);
});

test("JSON מוטמע: ערך מערך/אובייקט, מספר שלילי, pwd/session, escaped כפול", () => {
  const s = `{"token":["CANARY_ARR"]} {"password":{"v":"CANARY_OBV"}} {"pin":-482916} {"pwd":"CANARY_PWD"} {"session":123456}`;
  const out = scrubEvent({ log: s });
  for (const c of ["CANARY_ARR", "CANARY_OBV", "482916", "CANARY_PWD", "123456"]) {
    assert.ok(!out.log.includes(c), c);
  }
  const esc = 'data: {\\\\"token\\\\":\\\\"CANARY_DBL\\\\"}';
  const out2 = scrubEvent({ log: esc });
  assert.ok(!out2.log.includes("CANARY_DBL"));
  assert.equal(containsSensitive(out), false);
});

test("טלפונים בכל הקיבוצים: נקודות, סוגריים, לוכסנים, בינלאומי בלי +", () => {
  const forms = [
    "053.521.7589", "(053) 521-7589", "972535217589", "972-53-521-7589",
    "05-3521-7589", "053-5217-589", "+972  53  521  7589", "053/521/7589",
  ];
  for (const f of forms) {
    const out = scrubEvent({ contact: "x " + f + " y" });
    assert.ok(!out.contact.includes("521"), f);
    assert.equal(containsSensitive(out), false, f);
  }
});

test("bearer/basic בכל אותיות, ערך תווית עם לוכסן, sig ומקטע־נתיב", () => {
  const out = scrubEvent({
    a: "bearer CANARY_LOWBEAR basic CANARY_LOWBASIC",
    b: "token=CANARY_TOK/extraTail",
    c: "https://x.example/f?sig=CANARY_SIG&y=1",
    d: "GET /token/CANARY_PATHSEG/rest",
  });
  const s = JSON.stringify(out);
  for (const c of ["CANARY_LOWBEAR", "CANARY_LOWBASIC", "CANARY_TOK", "extraTail", "CANARY_SIG", "CANARY_PATHSEG"]) {
    assert.ok(!s.includes(c), c);
  }
  assert.equal(containsSensitive(out), false);
});

test("שדה d ארוך בסגנון base64url מוסתר גם בלי הקשר JWK", () => {
  const out = scrubEvent({ misc: { d: "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVpf" } });
  assert.equal(out.misc.d, "[REDACTED]");
});

// --- תיקוני פסק QA סבב שלישי (11.12): שני החוסמים ---

test("JSON מוטמע: שדות PII ו־push מוסתרים כמו סודות", () => {
  const s = `{"email":"CANARY_E1"} {"username":"CANARY_E2"} {"phone":"CANARY_E3"} {"name":"CANARY_E4"} {"plate":"CANARY_E5"} {"endpoint":"CANARY_E6"} {"p256dh":"CANARY_E7"} {"cookie":"CANARY_E8"} {"private":"CANARY_E9"} {"email":1234501} {'username':'CANARY_E10'}`;
  const out = scrubEvent({ log: s });
  for (let i = 1; i <= 10; i++) assert.ok(!out.log.includes("CANARY_E" + i), "E" + i);
  assert.ok(!out.log.includes("1234501"));
  const rec = `{"username":"eden_gil_94","name":"Eden Gil","plate":"1234567"}`;
  const out2 = scrubEvent({ log: rec });
  assert.ok(!out2.log.includes("eden_gil_94"));
  assert.ok(!out2.log.includes("Eden Gil"));
  assert.ok(!out2.log.includes("1234567"));
  assert.equal(containsSensitive(out), false);
  assert.equal(containsSensitive(out2), false);
});

test("Authorization בסכמות אחרות: כל הערך מוסתר, לא רק הטוקן הראשון", () => {
  const out = scrubEvent({
    a: "Authorization: Token CANARY_SCHEME1",
    b: "Authorization: ApiKey CANARY_SCHEME2",
    c: "Authorization: Digest username=x, response=CANARY_SCHEME3",
    d: "Authorization: Token XXX; CANARY_SEMICOLON",
    e: "Authorization: Token XXX; note=CANARY_SEMINOTE",
  });
  const s = JSON.stringify(out);
  for (const c of ["CANARY_SCHEME1", "CANARY_SCHEME2", "CANARY_SCHEME3", "CANARY_SEMICOLON", "CANARY_SEMINOTE"]) {
    assert.ok(!s.includes(c), c);
  }
  assert.equal(containsSensitive(out), false);
});

test("מקטעי נתיב pwd/credential ואובייקט כותרת ב־Capitalized", () => {
  const out = scrubEvent({
    a: "GET /pwd/CANARY_PSEG1/x /credential/CANARY_PSEG2/y",
    hdrs: [{ Name: "Authorization", Value: "CANARY_CAPV" }],
  });
  const s = JSON.stringify(out);
  for (const c of ["CANARY_PSEG1", "CANARY_PSEG2", "CANARY_CAPV"]) {
    assert.ok(!s.includes(c), c);
  }
  assert.equal(containsSensitive(out), false);
});

// --- סבב הקשחה 11.12.2026: מקרי התקיפה של ה־QA העצמאי ---
// כל מקרה נבנה מפלט אמיתי של הקוד ב־functions/ (inspect של wevo.js,
// ‏VAPID_PRIVATE_JWK של push.js, הודעות שגיאה חופשיות).

test("הקשחה: מזהי רכב/RFID מתוצאת inspect מוסתרים", () => {
  const ev = {
    extra: {
      rfid: { uniques: ["CANARY_RFID_8"] },
      sampleFinished: {
        rfidString: "CANARY_RFID_8",
        vin: "CANARY_VIN_8",
        idTag: "CANARY_IDTAG_8",
        emaid: "CANARY_EMAID_8",
        licensePlate: "CANARY_PLATE_8",
      },
      chargerIdentifier: "CANARY_CHARGER_8",
      credsBlob: "CANARY_BLOB_8",
    },
  };
  const out = scrubEvent(ev);
  const s = JSON.stringify(out);
  for (const canary of ["CANARY_RFID_8", "CANARY_VIN_8", "CANARY_IDTAG_8", "CANARY_EMAID_8", "CANARY_PLATE_8", "CANARY_CHARGER_8", "CANARY_BLOB_8"]) {
    assert.ok(!s.includes(canary), "דלף: " + canary);
  }
  assert.equal(containsSensitive(out), false);
});

test("הקשחה: מזהי רכב בתוך JSON מוטמע במחרוזת (e.detail) מוסתרים", () => {
  const ev = { message: 'upstream detail: {"rfidString":"CANARY_RFID_15","vin":"CANARY_VIN_15"}' };
  const out = scrubEvent(ev);
  assert.ok(!JSON.stringify(out).includes("CANARY_RFID_15"));
  assert.ok(!JSON.stringify(out).includes("CANARY_VIN_15"));
  assert.equal(containsSensitive(out), false);
});

test("הקשחה: VAPID פרטי כ־base64url גולמי בתוך הודעה מוסתר", () => {
  const jwk = JSON.stringify({ kty: "EC", crv: "P-256", x: "AAAA", y: "BBBB", d: "CANARY-PRIVATE-D-VALUE-0123456789" });
  const b64 = Buffer.from(jwk, "utf8").toString("base64url");
  const ev = { message: `bad VAPID_PRIVATE_JWK value ${b64} (len ${b64.length})` };
  const out = scrubEvent(ev);
  assert.ok(!JSON.stringify(out).includes(b64), "ה־base64 של ה־JWK הפרטי דלף");
  assert.equal(containsSensitive(out), false);
  // וגם הבדיקה עצמה מזהה את הצורה הגולמית בלי הניקוי
  assert.equal(containsSensitive(ev), true);
});

test("הקשחה: JWK כ־JSON גולמי במחרוזת — שדה d מוסתר", () => {
  const ev = { message: 'jwk={"kty":"EC","crv":"P-256","x":"AAAA","d":"CANARY-D-STRING-0123456789"}' };
  const out = scrubEvent(ev);
  assert.ok(!JSON.stringify(out).includes("CANARY-D-STRING"));
  assert.equal(containsSensitive(out), false);
});

test("הקשחה: סודות בטקסט חופשי עם מפריד רווח מוסתרים", () => {
  const cases = [
    "PIN 482916 was rejected",
    "password is CANARY_PW_9",
    "tick secret CANARY_TICK_10B mismatch",
    "access token CANARY_AT_11 expired",
  ];
  for (const msg of cases) {
    const out = scrubEvent({ message: msg });
    const canary = msg.split(" ").find((w) => w.startsWith("CANARY")) || "482916";
    assert.ok(!JSON.stringify(out).includes(canary), "דלף: " + msg);
    assert.equal(containsSensitive(out), false, "הבדיקה נכשלה על: " + msg);
  }
  // משפט תמים לא משובש מהותית
  const innocent = scrubEvent({ message: "PIN was rejected twice" });
  assert.ok(JSON.stringify(innocent).includes("rejected"));
});

test("הקשחה: endpoint של push כ־URL חופשי מוסתר", () => {
  const ev = { message: "push failed 410 for https://fcm.googleapis.com/fcm/send/CANARY_ENDPOINT_6" };
  const out = scrubEvent(ev);
  assert.ok(!JSON.stringify(out).includes("CANARY_ENDPOINT_6"));
  assert.equal(containsSensitive(out), false);
});

test("הקשחה: תווית בולעת־תווית — sessionid בתוך ערך של headers מנוקה", () => {
  const ev = { message: "sent headers: sessionid=CANARY_COOKIE_4B done" };
  const out = scrubEvent(ev);
  assert.ok(!JSON.stringify(out).includes("CANARY_COOKIE_4B"));
  assert.equal(containsSensitive(out), false);
});

// --- תיקון דיוק 17.12.2026: שני חיובי־שווא של שער containsSensitive ---
// (1) <redacted> לא הוכר כסימון־הסתרה — רק [REDACTED] היה פטור, וערך
//     מנוקה לגיטימי נדגל כדליפה. (2) דפוס הנייד תפס תת־מחרוזת בתוך רצף
//     ספרות ארוך יותר — חותמת epoch כ־float נדגלה כ"טלפון", ואירועי
//     Sentry אמיתיים נזרקו בשקט לפי ספרות המילישנייה של רגע היצירה.

test("דיוק: <redacted> מוכר כסימון־הסתרה בכל צורות התווית וה־URL", () => {
  const clean = [
    "password=<redacted>",
    "password: <redacted>",
    "password <redacted>",
    "token=<redacted>",
    "Authorization: <redacted>",
    "https://x.dev/cb?token=<redacted>",
    "https://user:<redacted>@host.dev/x",
    "GET /token/<redacted>/rest",
  ];
  for (const s of clean) assert.equal(containsSensitive({ v: s }), false, s);
  // גם בקלט מחרוזת גולמית (בלי stringify) — כולל צורת JSON גולמית
  assert.equal(containsSensitive("password=<redacted>"), false);
  assert.equal(containsSensitive('{"password": "<redacted>"}'), false);
});

test("דיוק: סימון <redacted> לא מכסה סוד אמיתי שמופיע לצדו", () => {
  assert.equal(containsSensitive({ v: "password=<redacted> token=abc123real" }), true);
  assert.equal(containsSensitive({ v: "password=<redacted> tel 0535217589" }), true);
  assert.equal(containsSensitive({ v: "password=realvalue123" }), true);
});

test("דיוק: חותמת־זמן epoch כ־float אינה טלפון (גבולות־ספרות לדפוס הנייד)", () => {
  assert.equal(containsSensitive({ v: 1797532308.883 }), false);
  assert.equal(containsSensitive({ v: "7532308.883" }), false);
  assert.equal(containsSensitive({ v: 1797532492.012 }), false);
  assert.equal(containsSensitive({ ts: Date.now() / 1000 }), false);
  // וגם הניקוי עצמו לא משחית מחרוזת עם מספר עשרוני כזה
  const out = scrubEvent({ v: "total 1797532308.883 kwh" });
  assert.equal(out.v, "total 1797532308.883 kwh");
});

test("דיוק: טלפונים אמיתיים עדיין נדגלים — גם בתוך משפט וגם בניקוי", () => {
  const forms = ["0535217589", "call 053-5217589 now", "03-7532308", "+972-53-521-7589", "972535217589", "053.521.7589"];
  for (const s of forms) assert.equal(containsSensitive({ v: s }), true, s);
  const out = scrubEvent({ v: "call 053-5217589 now" });
  assert.ok(!out.v.includes("5217589"));
});
