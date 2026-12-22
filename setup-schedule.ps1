# Creates a Windows scheduled task that runs the nightly pull every day at 21:00 (or as soon as the computer is on, if it was off).
# Paths follow the folder this file is in. To remove later: Unregister-ScheduledTask -TaskName "moneyman daily" -Confirm:$false
$root = $PSScriptRoot
New-Item -ItemType Directory -Force "$root\secrets\logs" | Out-Null
$arg = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command `"& '$root\run.ps1' *> '$root\secrets\logs\last-run.log'`""
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arg -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Daily -At '21:00'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName 'moneyman daily' -Description 'Daily pull of card transactions into the personal Google Sheet (moneyman).' -Action $action -Trigger $trigger -Settings $settings -Principal $principal | Select-Object TaskName, State
Write-Host "נוצר. רץ כל יום ב-21:00."
