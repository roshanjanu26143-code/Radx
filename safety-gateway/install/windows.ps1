# Installs the RADX safety gateway on 64-bit Windows 10, 11 or Server. It starts with the computer, also when nobody signs in.
# Open PowerShell as administrator and run:
#   powershell -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/roshanjanu26143-code/Radx/main/safety-gateway/install/windows.ps1 | iex"
# RADX_CODE = pairing code, otherwise it asks; RADX_SOURCE = folder to use instead of downloading; RADX_REMOVE = 1 uninstalls
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
$pythonUrl = 'https://api.nuget.org/v3-flatcontainer/python/3.12.10/python.3.12.10.nupkg'
$pythonSha = '0eb85c2dfccccf1b17352de4c397f69194035b7d37149eacc16f1147d93de3b8'
$app = Join-Path $env:ProgramFiles 'RADX Safety'; $state = Join-Path $env:ProgramData 'RADX Safety'; $task = 'RADX Safety Gateway'
$python = Join-Path $app 'python\tools\python.exe'
function Say($text) { Write-Host "`n$text" -ForegroundColor Cyan }
function Run { & $args[0] $args[1..($args.Count - 1)]; if ($LASTEXITCODE) { throw "This step did not work: $(Split-Path $args[0] -Leaf) ended with code $LASTEXITCODE" } }
$me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Open PowerShell with "Run as administrator" and try again.' }
if (-not [Environment]::Is64BitOperatingSystem) { throw 'This program needs 64-bit Windows.' }

function StopGateway {
  if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $task; Start-Sleep 2 }
  Get-Process python -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $python } | Stop-Process -Force
}
if ($env:RADX_REMOVE) {
  StopGateway; Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  Start-Sleep 1; if (Test-Path $app) { Remove-Item $app -Recurse -Force }
  Say "The program is removed. Its key and sign-in are still in $state. Also remove the gateway in Acadamix."; return
}

$temp = Join-Path ([IO.Path]::GetTempPath()) ('radx-' + [guid]::NewGuid()); New-Item -ItemType Directory $temp | Out-Null
try {
  Say '1 of 4  Getting the program'
  [Net.ServicePointManager]::SecurityProtocol = 'Tls12'
  $zip = Join-Path $temp 'python.zip'; Invoke-WebRequest $pythonUrl -OutFile $zip -UseBasicParsing
  if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $pythonSha) { throw 'The downloaded Python is not the expected file.' }
  $source = $env:RADX_SOURCE
  if (-not $source) {
    $code = Join-Path $temp 'code.zip'; Invoke-WebRequest 'https://codeload.github.com/roshanjanu26143-code/Radx/zip/refs/heads/main' -OutFile $code -UseBasicParsing
    Expand-Archive $code $temp; $source = Join-Path $temp 'Radx-main\safety-gateway'
  }

  Say '2 of 4  Installing the program'
  StopGateway; if (Test-Path $app) { Remove-Item $app -Recurse -Force }
  New-Item -ItemType Directory $app | Out-Null; Expand-Archive $zip (Join-Path $app 'python')
  if (-not (Test-Path (Join-Path $app 'python\tools\Lib\site-packages\pip'))) { Run $python -m ensurepip }
  Run $python -m pip install -q --disable-pip-version-check --no-warn-script-location -r (Join-Path $source 'install\windows-versions.txt') msvc-runtime
  Run $python -m pip install -q --disable-pip-version-check --no-warn-script-location --upgrade setuptools
  Run $python -m pip install -q --disable-pip-version-check --no-warn-script-location --no-build-isolation $source
  # only Windows itself, administrators and the account the program runs under may open the key and the sign-in
  New-Item -ItemType Directory -Force $state | Out-Null
  Run icacls $state /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-19:(OI)(CI)M' /q

  Say '3 of 4  Preparing the AI (downloads about 600 MB once) and testing this computer'
  Run $python -m radx_safety check
  if (-not (Test-Path (Join-Path $state 'account.json'))) {
    $pair = $env:RADX_CODE
    if (-not $pair) { Say 'In Acadamix open Campus Safety > Camera Management > Add gateway and create a pairing code.'; $pair = Read-Host 'Pairing code' }
    Run $python -m radx_safety pair $pair
  }

  Say '4 of 4  Starting'
  $action = New-ScheduledTaskAction -Execute $python -Argument '-m radx_safety run' -WorkingDirectory $app
  $who = New-ScheduledTaskPrincipal -UserId 'S-1-5-19' -LogonType ServiceAccount
  $how = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $task -Action $action -Trigger (New-ScheduledTaskTrigger -AtStartup) -Principal $who -Settings $how -Force | Out-Null
  Start-ScheduledTask -TaskName $task; Start-Sleep 8
  if ((Get-ScheduledTask -TaskName $task).State -ne 'Running') { Get-Content (Join-Path $state 'gateway.log') -Tail 20 -ErrorAction SilentlyContinue; throw 'The program did not keep running.' }
  powercfg /change standby-timeout-ac 0
  Say 'Done. The gateway shows as online in Acadamix within a minute. Add the cameras there. This computer no longer goes to sleep while it is plugged in.'
} finally { Remove-Item $temp -Recurse -Force -ErrorAction SilentlyContinue }
