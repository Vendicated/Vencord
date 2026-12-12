# SPDX-License-Identifier: GPL-3.0-or-later
param(
    [string]$PhoenixHome = (Join-Path $env:APPDATA 'Vencord\phoenix'),
    [string]$OutputPath = (Join-Path $env:TEMP 'phoenix-diagnostics.txt'),
    [string]$CheckoutPath = (Get-Location).Path
)
$ErrorActionPreference = 'Stop'
$report = New-Object 'System.Collections.Generic.List[string]'
function Add-Line([string]$Text) {
    foreach ($prefix in @($env:USERPROFILE, $env:APPDATA, $env:LOCALAPPDATA)) {
        if ($prefix) { $Text = $Text.Replace($prefix, '<profile>') }
    }
    $report.Add($Text)
}
function Read-Json([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
    try { return Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json }
    catch { Add-Line "Invalid JSON: $Path"; return $null }
}
function Read-Selection([string]$Path, [string]$Key) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return '<missing>' }
    $line = Get-Content -LiteralPath $Path | Where-Object { $_ -match ('^\s*' + [regex]::Escape($Key) + '\s*=') } | Select-Object -First 1
    if (-not $line) { return '<unset>' }
    return (($line -split '=', 2)[1].Trim().Trim('"'))
}
Add-Line ('Phoenix diagnostic report, UTC ' + [DateTime]::UtcNow.ToString('o'))
Add-Line ('Windows=' + [Environment]::OSVersion.Version + ' x64=' + [Environment]::Is64BitOperatingSystem)
$bootstrap = Join-Path $PhoenixHome 'bootstrap'
$config = Read-Json (Join-Path $bootstrap 'launch.json')
$build = Read-Json (Join-Path $bootstrap 'build.json')
Add-Line ('Managed launch configuration present=' + [bool]$config)
if ($config) {
    Add-Line ("Installed version=$($config.version) revision=$($config.revision)")
    Add-Line ('Installed manifest present=' + [bool]$build)
    if ($config.discordRoot) {
        $root = [string]$config.discordRoot
        Add-Line ('Discord root=' + $root)
        Add-Line ('Selected distribution=' + (Read-Selection (Join-Path $root 'launcher_settings.toml') 'distribution'))
        $active = Read-Selection (Join-Path $root 'install-state\phoenix.toml') 'next'
        Add-Line ('Selected Phoenix version=' + $active)
        foreach ($version in @([string]$config.version, $active) | Select-Object -Unique) {
            if ($version -notmatch '^\d+\.\d+\.\d+$') { continue }
            $exe = Join-Path $root "phoenix-$version\Discord.exe"
            if (Test-Path -LiteralPath $exe -PathType Leaf) {
                $hash = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant()
                Add-Line ("Client $version SHA256=$hash matches installed supported hash=" + ($hash -eq $config.exeSha256))
            } else { Add-Line ("Client $version executable missing") }
        }
    }
}
foreach ($name in @('phoenix_mod_loader.exe', 'phoenix_mod_host.dll', 'phoenix_switcher_test.dll', 'plugin.json')) {
    $file = Join-Path $bootstrap $name
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { Add-Line ("Installed $name MISSING"); continue }
    $hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
    $expected = if ($config -and $config.files) { $config.files.$name } else { $null }
    Add-Line ("Installed $name SHA256=$hash matches manifest=" + ($expected -and $hash -eq $expected))
}
$plugin = Read-Json (Join-Path $bootstrap 'plugin.json')
if ($plugin) { Add-Line ("Plugin name=$($plugin.name) schema=$($plugin.schemaVersion) phoenix=$($plugin.phoenix)") }
$settingsPath = Join-Path $PhoenixHome 'native-settings.json'
$settings = Read-Json $settingsPath
if ($settings) {
    $enabled = $settings.plugins.PhoenixSwitcher.enabled
    Add-Line ("Saved native PhoenixSwitcher enabled=$enabled")
} elseif (Test-Path -LiteralPath $settingsPath) { Add-Line 'Native settings invalid' }
else { Add-Line 'No saved native settings; default is enabled' }
$sourceRoot = $CheckoutPath
if (-not (Test-Path -LiteralPath (Join-Path $sourceRoot 'package.json'))) {
    $sourceRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
}
if (Test-Path -LiteralPath (Join-Path $sourceRoot '.git')) {
    try {
        $sourceRevision = & git -C $sourceRoot rev-parse HEAD 2>$null
        if ($LASTEXITCODE -eq 0) { Add-Line ('Source checkout commit=' + $sourceRevision) }
    } catch { Add-Line 'Source checkout revision unavailable' }
}
$sourceBuild = Read-Json (Join-Path $sourceRoot 'dist\phoenix\build.json')
if ($sourceBuild) {
    Add-Line ("Local source bundle revision=$($sourceBuild.revision) version=$($sourceBuild.version)")
    foreach ($name in @('phoenix_mod_loader.exe', 'phoenix_mod_host.dll', 'phoenix_switcher_test.dll')) {
        Add-Line ("Installed $name matches locally built manifest=" + ($config -and $config.files.$name -eq $sourceBuild.files.$name))
    }
}
Add-Line 'Running Discord processes (no command lines collected):'
foreach ($process in @(Get-Process -Name Discord -ErrorAction SilentlyContinue)) {
    try {
        Add-Line ("PID=$($process.Id) started=$($process.StartTime.ToUniversalTime().ToString('o')) path=$($process.Path)")
        $names = @($process.Modules | ForEach-Object ModuleName)
        Add-Line ("PID=$($process.Id) host loaded=" + ($names -contains 'phoenix_mod_host.dll') + ' plugin loaded=' + ($names -contains 'phoenix_switcher_test.dll'))
    } catch { Add-Line ("PID=$($process.Id) process details unavailable: " + $_.Exception.GetType().Name) }
}
$logs = @(
    @{ Path = (Join-Path $bootstrap 'bootstrap.log'); Pattern = 'managed launch requested|native mod inactive|supported Phoenix build selected|client_pid=|launch result:' },
    @{ Path = (Join-Path $PhoenixHome 'runtime.log'); Pattern = 'native host entered|startup barrier|startup plugin|PhoenixSwitcher:|Updater:|plugin control ready|test plugin|plugin stop export missing|plugin controller not ready|native Vencord settings category prepared|access gate:|access screen preparation|startup rejected|failed to resolve host DLL path|native settings preparation panicked' }
)
foreach ($log in $logs) {
    Add-Line ('Startup log: ' + $log.Path)
    if (Test-Path -LiteralPath $log.Path -PathType Leaf) {
        Add-Line ('Modified UTC=' + (Get-Item -LiteralPath $log.Path).LastWriteTimeUtc.ToString('o'))
        foreach ($line in @(Get-Content -LiteralPath $log.Path -Tail 3000 | Where-Object { $_ -match $log.Pattern } | Select-Object -Last 60)) { Add-Line $line }
    } else { Add-Line '<missing>' }
}
$report | Set-Content -LiteralPath $OutputPath -Encoding UTF8
Write-Output ($report -join [Environment]::NewLine)
Write-Output ("`nSaved report: $OutputPath")
