# Send a message to the private Telegram bot. Token and chat id are read from secrets and never printed.
# The nightly run sends from Node (lib/telegram.mjs); this stays for anything that still calls it from PowerShell.
param([Parameter(Mandatory = $true)][string]$Text)
$root = $PSScriptRoot
# the encrypted copy (DPAPI, this Windows user; written by tools/set-secret.mjs) first, else the plain file
if (Test-Path "$root\secrets\telegram-token.txt.dpapi") {
  Add-Type -AssemblyName System.Security
  $enc = [IO.File]::ReadAllBytes("$root\secrets\telegram-token.txt.dpapi")
  $tok = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($enc, $null, 'CurrentUser')).Trim()
} else {
  $tok = (Get-Content "$root\secrets\telegram-token.txt" -Raw).Trim()
}
# the chat id the same way (telegram-chat.txt.dpapi is written by tools/telegram-chat-id.mjs)
if (Test-Path "$root\secrets\telegram-chat.txt.dpapi") {
  Add-Type -AssemblyName System.Security
  $encChat = [IO.File]::ReadAllBytes("$root\secrets\telegram-chat.txt.dpapi")
  $chat = [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($encChat, $null, 'CurrentUser')).Trim()
} else {
  $chat = (Get-Content "$root\secrets\telegram-chat.txt" -Raw).Trim()
}
$body = @{ chat_id = $chat; text = $Text } | ConvertTo-Json -Compress
$bytes = [System.Text.Encoding]::UTF8.GetBytes($body)
try {
  $r = Invoke-RestMethod -Method Post -Uri "https://api.telegram.org/bot$tok/sendMessage" -ContentType 'application/json; charset=utf-8' -Body $bytes
  if ($r.ok) { 'SENT' } else { 'NOT_SENT' }
} catch { 'SEND_ERROR' }
