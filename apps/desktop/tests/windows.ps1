# Installs, starts, updates, upgrades and removes the real installers on this Windows computer and checks every step.
#   pwsh windows.ps1 -Old <setup.exe> -OldVersion 1.0.0-beta.1 -OldTitle '...' -New <setup.exe> -NewVersion 1.0.1 -NewTitle '...' -Shots <folder>
# The installers must be test builds (feature "selftest", release service http://127.0.0.1:8765).
param([Parameter(Mandatory)] $Old, [Parameter(Mandatory)] $OldVersion, [Parameter(Mandatory)] $OldTitle, [Parameter(Mandatory)] $New, [Parameter(Mandatory)] $NewVersion, [Parameter(Mandatory)] $NewTitle, [Parameter(Mandatory)] $Shots)
$ErrorActionPreference = 'Stop'
$name = 'RADX Acadamix'
$key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$name"
$result = Join-Path $env:TEMP 'radx-selftest.txt'
function Ok($condition, $text) { if ($condition) { Write-Host "ok $text" } else { throw "FAIL $text" } }
function Wait-For($seconds, [scriptblock] $test) { $end = (Get-Date).AddSeconds($seconds); while ((Get-Date) -lt $end) { if (& $test) { return $true }; Start-Sleep -Milliseconds 500 }; return $false }
function Setup($file, $extra) { $p = Start-Process $file -ArgumentList (@('/S') + $extra) -PassThru -Wait; Ok ($p.ExitCode -eq 0) "$(Split-Path $file -Leaf) finished without an error" }
function Entry { Get-ItemProperty $key -ErrorAction SilentlyContinue }
function App { Join-Path (Entry).InstallLocation.Trim('"') 'radx-acadamix.exe' }
function Shortcuts { @((Join-Path ([Environment]::GetFolderPath('Programs')) "RADX\$name.lnk"), (Join-Path ([Environment]::GetFolderPath('Desktop')) "$name.lnk")) }
function Stop-App { Get-Process radx-acadamix -ErrorAction SilentlyContinue | Stop-Process -Force; [void](Wait-For 20 { -not (Get-Process radx-acadamix -ErrorAction SilentlyContinue) }) }
function Shot($file) {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height
  $g = [Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Location, [Drawing.Point]::Empty, $b.Size); $i.Save((Join-Path $Shots $file)); $g.Dispose(); $i.Dispose()
}
function Try-Update($mode) {
  Invoke-RestMethod "http://127.0.0.1:8765/mode/$mode" | Out-Null
  Remove-Item $result -ErrorAction SilentlyContinue
  $env:RADX_SELFTEST = 'update'; Start-Process (App); $env:RADX_SELFTEST = $null
}

New-Item -ItemType Directory -Force $Shots | Out-Null
Write-Host (Get-CimInstance Win32_OperatingSystem | ForEach-Object { "$($_.Caption) $($_.Version)" })
$v = (Get-Item $Old).VersionInfo
Ok ($v.ProductName -eq $name -and $v.ProductVersion -eq $OldVersion) "installer details show $($v.ProductName) $($v.ProductVersion)"
Ok ((Get-AuthenticodeSignature $Old).Status -eq 'NotSigned') 'this test installer is unsigned, as expected'

# Installation, into a folder chosen by the person
$folder = Join-Path $env:LOCALAPPDATA 'Programs\RADX Test Folder'
Setup $Old @("/D=$folder")
$e = Entry
Ok ($e.DisplayVersion -eq $OldVersion -and $e.Publisher -eq 'RADX') "Windows lists $name $($e.DisplayVersion) by $($e.Publisher)"
Ok ((App) -eq (Join-Path $folder 'radx-acadamix.exe') -and (Test-Path (App))) 'it is in the chosen folder'
Ok ((Get-Item (App)).VersionInfo.ProductVersion -like "$OldVersion*") 'the program carries its version'
foreach ($s in Shortcuts) { Ok (Test-Path $s) "shortcut $s" }

# Start
Start-Process (App)
Ok (Wait-For 40 { (Get-Process radx-acadamix -ErrorAction SilentlyContinue).MainWindowTitle -eq $OldTitle }) "the window opens with the title $OldTitle"
Ok (Wait-For 40 { Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object CommandLine -like '*in.radx.acadamix*' }) 'the pages are running in WebView2'
Start-Sleep 10
Ok ([bool](Get-Process radx-acadamix -ErrorAction SilentlyContinue)) 'the app is still running after ten seconds'
Shot '1-first-start.png'
Start-Process (App); Start-Sleep 3
Ok (@(Get-Process radx-acadamix).Count -eq 1) 'opening it again does not start a second copy'
Stop-App

# Documents: a download reaches the Downloads folder, and printing a PDF opens the print dialog
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
function Names {
  $ids = @(Get-Process radx-acadamix, msedgewebview2 -ErrorAction SilentlyContinue | ForEach-Object Id)
  $scope = [Windows.Automation.TreeScope]; $all = [Windows.Automation.Condition]::TrueCondition
  foreach ($w in [Windows.Automation.AutomationElement]::RootElement.FindAll($scope::Children, $all)) {
    if ($ids -notcontains $w.Current.ProcessId) { continue }
    $w.Current.Name
    foreach ($e in $w.FindAll($scope::Descendants, $all)) { try { $e.Current.Name } catch { } }
  }
}
$saved = Join-Path $env:USERPROFILE 'Downloads\radx-selftest.pdf'
Remove-Item $saved, $result -ErrorAction SilentlyContinue
$env:RADX_SELFTEST = 'documents'; Start-Process (App); $env:RADX_SELFTEST = $null
Start-Sleep 6; [void](Names); Start-Sleep 1
Ok (-not (@(Names) -match '^(Printer|Destination)\b')) 'no print dialog is open before printing'
Ok (Wait-For 40 { Test-Path $saved }) 'a downloaded document is in the Downloads folder'
$opened = Wait-For 30 { @(Names) -match '^(Printer|Destination)\b' }
Shot '3-print.png'
[void](Wait-For 20 { Test-Path $result }); $said = Get-Content $result -Raw -ErrorAction SilentlyContinue
$seen = (@(Names) | Where-Object { $_ } | Select-Object -Unique -First 60) -join ' | '
Write-Host "page: $said"; Write-Host "on screen: $seen"
Ok $opened "printing a document opens the print dialog (page: $said; on screen: $seen)"
Stop-App; Remove-Item $saved, $result -ErrorAction SilentlyContinue

# Updates: four bad offers first, then a good one
foreach ($case in @(@('none', 'up_to_date'), @('tampered', 'bad_signature'), @('badsum', 'bad_checksum'), @('claims-signed', 'bad_publisher'))) {
  Try-Update $case[0]
  Ok (Wait-For 60 { Test-Path $result }) "update offer '$($case[0])' was answered"
  Start-Sleep 1; $text = Get-Content $result -Raw
  Ok ($text -like "$($case[1])*") "update offer '$($case[0])' ends with: $text"
  Ok ((Entry).DisplayVersion -eq $OldVersion) "version $OldVersion is still installed"
  Stop-App
}
Try-Update 'good'
Ok (Wait-For 120 { (Entry).DisplayVersion -eq $NewVersion }) "the verified update installed version $NewVersion"
Ok (Wait-For 60 { (Get-Process radx-acadamix -ErrorAction SilentlyContinue).MainWindowTitle -eq $NewTitle }) "the app opened again by itself with the title $NewTitle"
Ok ((Get-Item (App)).VersionInfo.ProductVersion -like "$NewVersion*" -and (App) -like "$folder*") 'the new program is in the same folder'
Start-Sleep 8; Shot '2-after-update.png'; Stop-App

# Removal
function Remove-App { $u = (Entry).UninstallString.Trim('"'); Start-Process $u -ArgumentList '/S' -Wait; Ok (Wait-For 40 { -not (Test-Path $key) }) 'uninstalled: no entry in Windows' }
$program = App; $links = Shortcuts
Remove-App
Ok (Wait-For 20 { -not (Test-Path $program) }) 'the program files are gone'
foreach ($s in $links) { Ok (-not (Test-Path $s)) "shortcut removed: $s" }

# Upgrade by running a newer installer over an older version
Setup $Old @(); $before = App
Setup $New @()
Ok ((Entry).DisplayVersion -eq $NewVersion -and (App) -eq $before) "installing $NewVersion over $OldVersion upgrades it in place"
Remove-App
Write-Host 'ALL WINDOWS TESTS PASSED'
