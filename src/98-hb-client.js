/**
 * src/98-hb-client.js — חיווט דיווח שגיאות הדפדפן ל־Honeybadger (שלב 5).
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json).
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 *
 * initClientErrorReporting מגיע מצרור lib/ev-hb ש־inject מזריק לפני ה־src
 * (המודול עצמו: lib/ev-hb.mjs; שער הניקוי: lib/ev-scrub.mjs). החיווט רק
 * מתקין את מאזיני ה־error/unhandledrejection; המפתח נשלף ברקע מ־
 * /api/hb-config, ובלי מפתח מוגדר בשרת הכול נשאר no-op שקט.
 */
initClientErrorReporting();
