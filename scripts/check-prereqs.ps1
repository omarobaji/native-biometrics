# Checks the Windows development prerequisites for native-biometrics.
# Read-only: it installs nothing. For each missing item it prints the command to fix it.
#
# Run from the repository root (Windows PowerShell 5.1 or PowerShell 7):
#   powershell -ExecutionPolicy Bypass -File scripts\check-prereqs.ps1
#
# Exit code: 0 when everything required is present, 1 otherwise.

$ErrorActionPreference = 'Continue'
$script:missing = 0

function Write-Ok([string]$name, [string]$detail) {
    Write-Host ('[ OK ] {0,-34} {1}' -f $name, $detail) -ForegroundColor Green
}

function Write-Missing([string]$name, [string]$detail, [string[]]$fix) {
    $script:missing++
    Write-Host ('[MISS] {0,-34} {1}' -f $name, $detail) -ForegroundColor Red
    foreach ($line in $fix) { Write-Host ('         fix: {0}' -f $line) -ForegroundColor Yellow }
}

function Write-Info([string]$name, [string]$detail) {
    Write-Host ('[INFO] {0,-34} {1}' -f $name, $detail) -ForegroundColor Cyan
}

function Get-CommandOutput([string]$exe, [string[]]$arguments) {
    if (-not (Get-Command $exe -ErrorAction SilentlyContinue)) { return $null }
    try { return (& $exe @arguments 2>$null | Out-String).Trim() } catch { return $null }
}

Write-Host ''
Write-Host 'native-biometrics: Windows development prerequisites' -ForegroundColor White
Write-Host ''

# --- Windows -----------------------------------------------------------------
$os = Get-CimInstance Win32_OperatingSystem
Write-Info 'Windows' ('{0} (build {1}, {2})' -f $os.Caption, $os.BuildNumber, $env:PROCESSOR_ARCHITECTURE)

# --- Node.js: ^22.18.0 || ^24.11.0 || >=26 (root package.json "engines") ------
# With nvm-windows, Node and its bundled npm are switched together: suggest nvm, not winget.
$hasNvm = [bool](Get-Command 'nvm' -ErrorAction SilentlyContinue)
$nodeFix = if ($hasNvm) { 'nvm install 26.14.0; nvm use 26.14.0   (Administrator PowerShell; Node 26 bundles npm 11)' } else { 'winget install --id OpenJS.NodeJS.LTS --source winget' }
$nodeVersion = Get-CommandOutput 'node' @('--version')
if (-not $nodeVersion) {
    Write-Missing 'Node.js' 'not found' @($nodeFix, 'then open a new terminal')
} else {
    $v = [version]($nodeVersion.TrimStart('v'))
    $okNode = ($v.Major -eq 22 -and $v.Minor -ge 18) -or ($v.Major -eq 24 -and $v.Minor -ge 11) -or ($v.Major -ge 26)
    if ($okNode) {
        Write-Ok 'Node.js' $nodeVersion
        if ($v.Major -lt 26) { Write-Info 'Node.js LTS' ('{0} works; the Active LTS is 26 (.nvmrc): {1}' -f $nodeVersion, $nodeFix) }
    }
    else { Write-Missing 'Node.js' ('{0} (need ^22.18, ^24.11 or >=26)' -f $nodeVersion) @($nodeFix) }
}

# --- npm >= 11 (npm 10 crashes when it regenerates this lockfile) -------------
$npmVersion = Get-CommandOutput 'npm.cmd' @('--version')
if (-not $npmVersion) {
    Write-Missing 'npm' 'not found' @('comes with Node.js; reinstall Node.js')
} elseif (([version]$npmVersion).Major -ge 11) {
    Write-Ok 'npm' $npmVersion
} else {
    # npm comes with Node: Node 24 and 26 bundle npm 11, Node 22 bundles npm 10.
    Write-Missing 'npm' ('{0} (need >= 11; it comes with Node 24/26)' -f $npmVersion) @(('switch Node: ' + $nodeFix), 'or keep Node 22 and run: npm install --global npm@11')
}

# --- git -----------------------------------------------------------------------
$gitVersion = Get-CommandOutput 'git' @('--version')
if ($gitVersion) { Write-Ok 'git' $gitVersion }
else { Write-Missing 'git' 'not found' @('winget install --id Git.Git --source winget') }

# --- Rust: rustup, pinned toolchain, Windows targets --------------------------
$pinned = $null
if (Test-Path 'rust-toolchain.toml') {
    $match = Select-String -Path 'rust-toolchain.toml' -Pattern '^channel\s*=\s*"([^"]+)"'
    if ($match) { $pinned = $match.Matches[0].Groups[1].Value }
} else {
    Write-Info 'Repository' 'rust-toolchain.toml not found; run this script from the repository root'
}

$rustupVersion = Get-CommandOutput 'rustup' @('--version')
if (-not $rustupVersion) {
    Write-Missing 'rustup' 'not found' @('winget install --id Rustlang.Rustup --source winget', 'then open a new terminal in the repo and run: rustup toolchain install')
} else {
    Write-Ok 'rustup' (($rustupVersion -split "`n")[0])
    if ($pinned) {
        $toolchains = Get-CommandOutput 'rustup' @('toolchain', 'list')
        if ($toolchains -match [regex]::Escape($pinned)) {
            Write-Ok ('Rust toolchain {0}' -f $pinned) 'installed'
            $targets = Get-CommandOutput 'rustup' @('target', 'list', '--installed', '--toolchain', $pinned)
            foreach ($t in @('x86_64-pc-windows-msvc', 'aarch64-pc-windows-msvc', 'i686-pc-windows-msvc')) {
                if ($targets -match $t) { Write-Ok ('target {0}' -f $t) 'installed' }
                else { Write-Missing ('target {0}' -f $t) 'not installed' @('rustup toolchain install   (run in the repo root; reads rust-toolchain.toml)') }
            }
        } else {
            Write-Missing ('Rust toolchain {0}' -f $pinned) 'not installed' @('rustup toolchain install   (run in the repo root; reads rust-toolchain.toml)')
        }
    }
}

# --- Visual Studio Build Tools: MSVC x64 + ARM64 compilers, Windows SDK -------
$vsInstall = 'winget install --id Microsoft.VisualStudio.BuildTools --source winget --override "--passive --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended --add Microsoft.VisualStudio.Component.VC.Tools.ARM64"'
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
if (-not (Test-Path $vswhere)) {
    Write-Missing 'Visual Studio Build Tools' 'not found (no vswhere.exe)' @($vsInstall)
} else {
    $x64 = & $vswhere -products * -latest -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property displayName 2>$null
    if ($x64) { Write-Ok 'MSVC x64 build tools' $x64 }
    else { Write-Missing 'MSVC x64 build tools' 'workload "Desktop development with C++" missing' @($vsInstall, 'or add that workload in the Visual Studio Installer') }

    $arm = & $vswhere -products * -latest -requires Microsoft.VisualStudio.Component.VC.Tools.ARM64 -property displayName 2>$null
    if ($arm) { Write-Ok 'MSVC ARM64 build tools' $arm }
    else { Write-Missing 'MSVC ARM64 build tools' 'needed for npm run build:arm64' @('Visual Studio Installer > Modify > Individual components > "MSVC ... ARM64/ARM64EC build tools (Latest)"', ('or: ' + $vsInstall)) }
}

$kitsRoot = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots' -ErrorAction SilentlyContinue).KitsRoot10
$sdkVersions = @()
if ($kitsRoot -and (Test-Path (Join-Path $kitsRoot 'Lib'))) {
    # @() keeps a single result an array (otherwise [-1] would index into a string).
    $sdkVersions = @(Get-ChildItem (Join-Path $kitsRoot 'Lib') -Directory | Where-Object { $_.Name -like '10.*' } | ForEach-Object { $_.Name })
}
if ($sdkVersions.Count -gt 0) { Write-Ok 'Windows SDK' (@($sdkVersions | Sort-Object)[-1]) }
else { Write-Missing 'Windows SDK' 'not found' @('installed by the Build Tools command above (--includeRecommended)') }

# --- Summary -----------------------------------------------------------------
Write-Host ''
if ($script:missing -eq 0) {
    Write-Host 'All prerequisites found. Next: npm install; npm run build; npm test' -ForegroundColor Green
    exit 0
}
Write-Host ('{0} item(s) missing. Run the fix commands above, open a NEW terminal, and run this script again.' -f $script:missing) -ForegroundColor Red
exit 1
