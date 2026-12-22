# הכסף שלי: תבנית

גרסה 2026.12.22. מערכת אישית לניהול כסף: משיכה לילית של עסקאות הכרטיסים (moneyman), גיליון Google, ודאשבורד שנפתח בטלגרם.
בתבנית אין נתונים של אף אחד. כל מה שאישי נשמר רק במחשב שלך ולא נכנס ל-git: `profile.json`, התיקייה `secrets\`, הלוגים והדף הבנוי.

## מתחילים
ההתקנה כולה מתוארת ב-[מדריך התקנה.md](מדריך%20התקנה.md), ו-Claude שלך עובד לפי [CLAUDE.md](CLAUDE.md).

## מה יש כאן
| מה | איפה |
|---|---|
| ההרצה הלילית והצעדים שלה | `nightly.mjs`, `run.ps1`, `build-tnuot.mjs`, `alerts.mjs`, `learn.mjs` |
| הקמת הגיליון | `setup-sheet.mjs` |
| הפרופיל לדוגמה | `profile.example.json` (מעתיקים ל-`profile.json`) |
| קטגוריות וחוקי סיווג התחלתיים | `config/` |
| הדאשבורד ושרת הנתונים | `dashboard/`, `dashboard-api/` |
| הדף בטלגרם | `web/` (נבנה ב-`node tools\build-web.mjs`) |
| כלים ובדיקות | `tools/`, `tools/safety/` |
| גרסאות נעולות להתקנה | `install/pins.json`, `install/patches/` |
| מסמכים | `מסמכים/` |
| מקום לדף ב-GitHub Pages | `docs/` |

## גרסאות נעולות
- Node 24.24.0 נייד, מ-`https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip`. SHA256: `97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc`.
- moneyman ב-commit `77103fee21693e387e0885f7f2fac65df1497cce`, לתוך `app\`. מחליפים את `app\patches\israeli-bank-scrapers+6.13.0.patch` בקובץ מ-`install\patches\`, ואז:
  `npm ci --ignore-scripts`, `npx --no-install patch-package`, `npm run build`. הפרטים המלאים ב-`install/pins.json`.

## עדכון לגרסה חדשה
רק אחרי אישור שלך. העדכון מחליף קבצי קוד בלבד. `profile.json`, `secrets\` והלוגים לא נמצאים ב-git, ולכן עדכון לא נוגע בהם. הפקודות המדויקות במדריך ההתקנה, בפרק העדכונים.
