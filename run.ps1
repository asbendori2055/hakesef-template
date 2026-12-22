# ההרצה הלילית. כל העבודה נעשית ב-nightly.mjs; הקובץ הזה רק מפעיל אותו, כדי שהמשימה המתוזמנת ב-Windows תישאר כמו שהיא.
# הנתיבים יחסיים למיקום הקובץ. הפלט ב-UTF-8 (בלי זה העברית בהתראות הפכה לג'יבריש בהרצה מהמתזמן, 15-16.12).
$root = $PSScriptRoot
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
$OutputEncoding = [System.Text.Encoding]::UTF8
& "$root\node\node.exe" "$root\nightly.mjs" @args
exit $LASTEXITCODE
