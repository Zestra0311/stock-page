param([Parameter(Mandatory=$true)][string]$NodePath,[string]$Time='18:00',[switch]$Disable)
$ErrorActionPreference='Stop'
if ($Time -notmatch '^([01]\d|2[0-3]):[0-5]\d$') { throw 'Invalid schedule time' }
$projectPath = Split-Path -Parent $PSScriptRoot
$taskName = 'StockPage-DailyUpdate'
$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($task -and $task.Actions.Arguments -notlike ('*'+$projectPath+'*')) { throw 'Task name belongs to another project; refusing to overwrite.' }
if ($Disable) { if ($task) { Disable-ScheduledTask -TaskName $taskName | Out-Null }; Write-Output 'Scheduled task disabled.'; exit 0 }
$nodeResolved = (Resolve-Path -LiteralPath $NodePath).Path
$scriptPath = Join-Path $PSScriptRoot 'update.mjs'
$action = New-ScheduledTaskAction -Execute $nodeResolved -Argument ('"'+$scriptPath+'" --scheduled') -WorkingDirectory $projectPath
$trigger = New-ScheduledTaskTrigger -Daily -At $Time
$trigger.StartBoundary = ((Get-Date).ToString('yyyy-MM-dd')+'T'+$Time+':00+08:00')
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 40) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Hidden
$principal = New-ScheduledTaskPrincipal -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'Local stock-page after-close update. Requires user logged in.' -Force | Out-Null
Get-ScheduledTask -TaskName $taskName | Select-Object TaskName,State
