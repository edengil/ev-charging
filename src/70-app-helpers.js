/**
 * 70-app-helpers.js — עוזרים טהורים של רכיב השורש App.
 * חלק מחבילת הדפדפן של EV Charge Manager.
 * מחובר בסדר קבוע ע״י scripts/inject-app.mjs (ראה src/manifest.json).
 * אין import/export — שמות ברמה העליונה משותפים לכל הבאנדל (ארכיטקטורת סקריפט יחיד).
 * פיצול מכני (גל 6, פריט 5 בסקירת 31.12.2026): גזירת כותרת־המשנה הועברה מילה
 * במילה מתוך גוף App שב־70-app.js. זהו הבלוק העצמאי היחיד שנמצא בקובץ הראשי —
 * כל השאר הם closures על מצב/refs של הרכיב (ניתוח מלא בדוח הגל).
 * אפיון: tests/unit/app-subtitle-split.test.mjs.
 */
// כותרת המשנה של ראש האפליקציה לפי התצוגה הנוכחית ושם הלקוח הנבחר.
function appPageSubtitle(view, subtitleClient) {
    switch (view) {
      case "dash": return "EV Charge";
      case "stats": return "דוח חודשי";
      case "debts": return "חובות";
      case "archive": return "ארכיון";
      case "uncatalogued": return "טעינות יתומות";
      case "settings": return "הגדרות";
      case "client": return subtitleClient || "לקוח";
      case "report": return subtitleClient ? `דוח · ${subtitleClient}` : "דוח חודשי";
      case "add-s": return "טעינה חדשה";
      case "add-open": return "פתיחת טעינה";
      case "add-p": return "רישום תשלום";
      case "add-debt": return "חוב ידני";
      case "add-c": return "לקוח חדש";
      case "complete": return "השלמת טעינה";
      case "edit-s": return "עריכת טעינה";
      case "edit-p": return "עריכת תשלום";
      case "edit-c": return "עריכת לקוח";
      case "import": return "גיבוי ושחזור";
      case "wevo-sync": return "סנכרון Wevo";
      case "wevo": return "היסטוריית Wevo";
      default: return null;
    }
}
