# Builds the ESPER player with Wi-Fi on for every board the website builds for (the ESP32 DevKit
# 38-pin and 30-pin, and the ESP32-C3 Super Mini) from a checkout of the website,
# 0xMeePok/kybernetics, and puts what to install in firmware\esper-1.9-wifi\<board>\.
#
# The website's players have had Wi-Fi off since 1.6.1, so this app can't reach a screen running
# one. These are the same source, built with the same ESP-IDF (v6.1), with Wi-Fi on; README.md
# here says what that changes and how to install them.
#
# Needs ESP-IDF v6.1, with its tools for the ESP32 and the C3:
#   git clone -b v6.1 --recursive https://github.com/espressif/esp-idf.git E:\dev\esp-idf
#   cd E:\dev\esp-idf; .\install.ps1 esp32,esp32c3
# (with IDF_TOOLS_PATH set to E:\dev\.espressif, so its tools don't go to C:). Then, from the repo
# folder, in PowerShell:
#
#   powershell -ExecutionPolicy Bypass -File firmware\build-wifi-players.ps1
#
# -Website    the website checkout to build from (default E:\dev\ref\kybernetics). It isn't
#             changed, apart from ESP-IDF's managed_components\ and dependencies.lock in its
#             firmware folder, which its .gitignore leaves out
# -IdfPath    ESP-IDF (default E:\dev\esp-idf)
# -BuildRoot  where the builds go (default E:\dev\build\esper-wifi)
# -Boards     which boards (default all three)
param(
    [string]$Website = 'E:\dev\ref\kybernetics',
    [string]$IdfPath = 'E:\dev\esp-idf',
    [string]$BuildRoot = 'E:\dev\build\esper-wifi',
    [ValidateSet('devkit-38', 'devkit-30', 'c3-mini')][string[]]$Boards = @('devkit-38', 'devkit-30', 'c3-mini')
)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$out = Join-Path $here 'esper-1.9-wifi'
$fw = Join-Path $Website 'firmware'
function ConvertTo-Slash([string]$path) { $path -replace '\\', '/' }

# ESP-IDF's tools on E:, not in the user folder on C:.
if (-not $env:IDF_TOOLS_PATH) { $env:IDF_TOOLS_PATH = [Environment]::GetEnvironmentVariable('IDF_TOOLS_PATH', 'User') }
if (-not $env:IDF_TOOLS_PATH) { $env:IDF_TOOLS_PATH = 'E:\dev\.espressif' }
if (-not (Test-Path (Join-Path $IdfPath 'export.ps1'))) { throw "No ESP-IDF at $IdfPath (see the top of this script)." }
if (-not (Test-Path (Join-Path $fw 'main\network.h'))) { throw "No website checkout at $Website." }

# From here native tools run, and they write progress to stderr, which Windows PowerShell would
# turn into errors under 'Stop'. Their exit codes are checked instead.
$ErrorActionPreference = 'Continue'
. (Join-Path $IdfPath 'export.ps1') | Out-Null
if (-not (Get-Command idf.py -ErrorAction SilentlyContinue)) { throw "ESP-IDF's export.ps1 didn't put idf.py on the PATH." }
$idfVersion = "$(& git -C $IdfPath describe --tags 2>$null)"
$commit = "$(& git -C $Website rev-parse --short HEAD)"
$changed = & git -C $Website status --porcelain --untracked-files=no
$version = [regex]::Match((Get-Content (Join-Path $fw 'main\network.h') -Raw), '#define ESPER_FIRMWARE_VERSION "([^"]+)"').Groups[1].Value
Write-Host "ESPER player $version, from 0xMeePok/kybernetics at $commit, with ESP-IDF $idfVersion"
if ($changed) { Write-Warning "The website checkout has local changes; the builds include them:`n$($changed -join "`n")" }

# Marks each manifest as the Wi-Fi build, and where and how it was built.
$marker = @'
import json, sys
path, commit, idf = sys.argv[1:4]
with open(path) as f:
    manifest = json.load(f)
marked = {}
for key, value in manifest.items():
    marked[key] = "ESPER player with Wi-Fi" if key == "name" else value
    if key == "version":
        marked["wifi"] = True
        marked["source"] = "github.com/0xMeePok/kybernetics at " + commit
        marked["idf"] = idf
with open(path, "w", newline="\n") as f:
    f.write(json.dumps(marked, indent=2) + "\n")
'@

foreach ($board in $Boards) {
    $target = if ($board -eq 'c3-mini') { 'esp32c3' } else { 'esp32' }
    $build = Join-Path $BuildRoot $board
    $sdkconfig = Join-Path $build 'sdkconfig'
    # A board on another chip needs a fresh build folder, not just a new sdkconfig.
    if ((Test-Path $sdkconfig) -and -not (Select-String -Path $sdkconfig -Pattern "^CONFIG_IDF_TARGET=`"$target`"" -Quiet)) {
        Remove-Item -Recurse -Force $build
    }
    New-Item -ItemType Directory -Force $build | Out-Null
    # Made fresh from the defaults every time, as the website's tools/build_web.sh does.
    if (Test-Path $sdkconfig) { Remove-Item $sdkconfig }

    # The website's settings, then its board's, then Wi-Fi on and the layout with room for the
    # player with Wi-Fi (partitions.wifi.csv; the path has to be written out in full); later
    # files win.
    $layout = Join-Path $build 'sdkconfig.layout'
    $csv = ConvertTo-Slash (Join-Path $here 'partitions.wifi.csv')
    [IO.File]::WriteAllText($layout, "CONFIG_PARTITION_TABLE_CUSTOM_FILENAME=`"$csv`"`n")
    $defaults = @("$fw\sdkconfig.defaults", "$fw\sdkconfig.board.$board", "$here\sdkconfig.wifi", $layout)

    Write-Host "`n== $board ($target)" -ForegroundColor Cyan
    & idf.py -C $fw -B $build -D "IDF_TARGET=$target" -D "SDKCONFIG=$(ConvertTo-Slash $sdkconfig)" `
        -D "SDKCONFIG_DEFAULTS=$(($defaults | ForEach-Object { ConvertTo-Slash $_ }) -join ';')" build
    if ($LASTEXITCODE) { throw "The $board build failed." }

    $config = Get-Content $sdkconfig
    if ($config -notcontains 'CONFIG_ESPER_WIFI=y') { throw "${board}: Wi-Fi isn't on in $sdkconfig." }
    if ($config -contains 'CONFIG_ESPER_LINK=y') { throw "${board}: the Link is still on in $sdkconfig." }

    $boardOut = Join-Path $out $board
    & python (Join-Path $fw 'tools\web_firmware.py') $build $boardOut $board
    if ($LASTEXITCODE) { throw "Copying the $board build failed." }
    $markerFile = Join-Path $build 'mark_manifest.py'
    [IO.File]::WriteAllText($markerFile, $marker)
    & python $markerFile (Join-Path $boardOut 'manifest.json') $commit $idfVersion
    if ($LASTEXITCODE) { throw "Marking the $board manifest failed." }
}

# One list of every file's SHA-256, for checking a download (sha256sum -c SHA256SUMS on a Mac or Linux).
$sums = Get-ChildItem $out -Recurse -File -Filter *.bin | Sort-Object FullName | ForEach-Object {
    '{0}  {1}' -f (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower(), (ConvertTo-Slash $_.FullName.Substring($out.Length + 1))
}
[IO.File]::WriteAllText((Join-Path $out 'SHA256SUMS'), (($sums -join "`n") + "`n"))

Write-Host "`nBuilt into $out" -ForegroundColor Green
foreach ($board in $Boards) {
    $player = Get-Item (Join-Path $out "$board\esper_player.bin")
    $slot = 0x1C0000 # partitions.wifi.csv
    '{0,-10} player {1,9:N0} bytes, {2,5:N0} KB to spare in its {3:N0} KB slot' -f $board, $player.Length, (($slot - $player.Length) / 1KB), ($slot / 1KB)
}
Write-Host 'Installing them takes USB, from a computer: firmware\README.md.'
