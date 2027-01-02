param(
    [Parameter(Mandatory = $true)]
    [string] $VencordSource
)

$ErrorActionPreference = "Stop"
$source = (Resolve-Path -LiteralPath $VencordSource).Path
$package = Get-Content -Raw -LiteralPath (Join-Path $source "package.json") | ConvertFrom-Json
if ($package.name -ne "vencord" -or -not (Test-Path (Join-Path $source "src/utils/constants.ts"))) {
    throw "Vencord 소스 폴더를 지정해 주세요."
}

$pluginSource = Join-Path $PSScriptRoot "src/userplugins/themesVideo.desktop"
$pluginParent = Join-Path $source "src/userplugins"
$pluginTarget = Join-Path $pluginParent "themesVideo.desktop"
$legacyPlugin = Join-Path $pluginParent "aokumoVideo.desktop"
$videoSource = Join-Path $PSScriptRoot "AokumoBackground.mp4"
$themeDir = Join-Path $env:APPDATA "Vencord/themes"
$videoTarget = Join-Path $themeDir "AokumoBackground.mp4"
$economySource = Join-Path $PSScriptRoot "AokumoBackground-1080p.mp4"
$economyTarget = Join-Path $themeDir "AokumoBackground-1080p.mp4"

if (-not (Test-Path -LiteralPath $pluginSource) -or -not (Test-Path -LiteralPath $videoSource)) {
    throw "배포 폴더의 플러그인 또는 영상이 없습니다."
}
if (Test-Path -LiteralPath $pluginTarget) {
    throw "같은 이름의 플러그인이 이미 있습니다. 기존 파일을 먼저 확인해 주세요."
}
if (Test-Path -LiteralPath $legacyPlugin) {
    throw "기존 aokumoVideo.desktop 폴더를 userplugins 밖에 백업한 뒤 다시 실행해 주세요."
}
if ((Test-Path -LiteralPath $videoTarget) -and
    (Get-FileHash -LiteralPath $videoSource).Hash -ne (Get-FileHash -LiteralPath $videoTarget).Hash) {
    throw "다른 AokumoBackground.mp4가 이미 있습니다. 기존 영상을 먼저 확인해 주세요."
}
if (-not (Test-Path -LiteralPath $economySource)) {
    throw "저부하 영상이 없습니다."
}
if ((Test-Path -LiteralPath $economyTarget) -and
    (Get-FileHash -LiteralPath $economySource).Hash -ne (Get-FileHash -LiteralPath $economyTarget).Hash) {
    throw "다른 AokumoBackground-1080p.mp4가 이미 있습니다. 기존 영상을 먼저 확인해 주세요."
}

New-Item -ItemType Directory -Force -Path $pluginParent, $themeDir | Out-Null
Copy-Item -LiteralPath $pluginSource -Destination $pluginTarget -Recurse
if (-not (Test-Path -LiteralPath $videoTarget)) {
    Copy-Item -LiteralPath $videoSource -Destination $videoTarget
}
if (-not (Test-Path -LiteralPath $economyTarget)) {
    Copy-Item -LiteralPath $economySource -Destination $economyTarget
}
Write-Output "준비 완료. Vencord 소스 폴더에서 pnpm install --frozen-lockfile, pnpm build, pnpm inject를 실행하세요."

