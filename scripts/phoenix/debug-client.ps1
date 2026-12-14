param(
    [ValidateSet('stable','ptb','canary')][string]$Channel='canary',
    [string]$Commands='lm m Discord*; lm m phoenix*',
    [string]$OutputPath,
    [string]$Debugger='C:\Program Files (x86)\Windows Kits\10\Debuggers\x64\cdb.exe'
)
$ErrorActionPreference='Stop'
$names=@{stable='Discord.exe';ptb='DiscordPTB.exe';canary='DiscordCanary.exe'}
$roots=@{stable='Discord';ptb='DiscordPTB';canary='DiscordCanary'}
$root=Join-Path $env:LOCALAPPDATA $roots[$Channel]
$root=[IO.Path]::GetFullPath($root)+'\'
$client=Get-CimInstance Win32_Process -Filter ("Name='"+$names[$Channel]+"'") | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.Replace('\\?\','').StartsWith($root,[StringComparison]::OrdinalIgnoreCase) -and $_.ExecutablePath -match '[\\/]phoenix-[0-9.]+[\\/]' } | Select-Object -First 1
if (-not $client) {throw 'No running Phoenix process found for the selected channel.'}
if (-not (Test-Path -LiteralPath $Debugger)) {throw 'Install the Windows SDK Debugging Tools or provide -Debugger.'}
# Noninvasive/nonsuspending attach does not create a debug object or modify client memory.
$result=& $Debugger -pvr -p $client.ProcessId -c ($Commands+'; q') 2>&1
if ($OutputPath) { $result | Set-Content -LiteralPath $OutputPath -Encoding UTF8 }
$result
if (-not (Get-Process -Id $client.ProcessId -ErrorAction SilentlyContinue)) {throw 'The inspected process exited during the diagnostic.'}
