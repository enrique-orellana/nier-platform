param(
    [string]$FfmpegPath = "",
    [string]$OutputDir = "D:\openshorts-docker-data\workdir",
    [int]$Port = 13101,
    [string]$HardwareVideoBitrate = "40M",
    [int]$MediaCacheSizeMb = 1024,
    [string]$MetricsUrl = "http://localhost:18000/api/render-metrics",
    [int]$RenderConcurrency = 2,
    [int]$RenderMaxConcurrency = 1,
    [ValidateSet("if-possible", "disabled")]
    [string]$HardwareAcceleration = "if-possible"
)

$ErrorActionPreference = "Stop"

if (-not $env:RENDER_SOURCE_PROXY_STORAGE_BASE_URL) {
    $env:RENDER_SOURCE_PROXY_STORAGE_BASE_URL = "http://127.0.0.1:18000"
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\")).Path
$renderServiceRoot = Join-Path $repoRoot "render-service"
$rootEnvFile = Join-Path $repoRoot ".env"
$bundlePath = Join-Path $repoRoot "remotion"
$nativeBinaryRoot = Join-Path $renderServiceRoot ".native-renderer\binaries"
$wrapperSource = Join-Path $renderServiceRoot "tools\ffmpeg-amd-wrapper\main.go"
$wrapperPath = Join-Path $nativeBinaryRoot "ffmpeg.exe"
$bundledFfmpegPath = Join-Path $renderServiceRoot "node_modules\@remotion\compositor-win32-x64-msvc\ffmpeg.exe"
$bundledRemotionPath = Join-Path $renderServiceRoot "node_modules\@remotion\compositor-win32-x64-msvc\remotion.exe"

function Read-StorageEnvValue {
    param([string]$Name)

    $processValue = [System.Environment]::GetEnvironmentVariable($Name)
    if (-not [string]::IsNullOrWhiteSpace($processValue)) {
        return $processValue.Trim()
    }
    if (-not (Test-Path -LiteralPath $rootEnvFile -PathType Leaf)) {
        return ""
    }

    foreach ($line in Get-Content -LiteralPath $rootEnvFile) {
        if ($line -match "^\s*$([regex]::Escape($Name))\s*=\s*(.*?)\s*$") {
            return $Matches[1].Trim().Trim('"').Trim("'")
        }
    }
    return ""
}

$storageOrigins = @()
foreach ($name in @("AWS_S3_PUBLIC_ENDPOINT_URL", "AWS_S3_PUBLIC_URL_BASE", "AWS_S3_ENDPOINT_URL")) {
    $value = Read-StorageEnvValue -Name $name
    if (-not $value) { continue }
    Set-Item -Path "Env:$name" -Value $value
    $endpoint = $null
    if ([System.Uri]::TryCreate($value, [System.UriKind]::Absolute, [ref]$endpoint) -and $endpoint.Scheme -in @("http", "https")) {
        $storageOrigins += $endpoint.GetLeftPart([System.UriPartial]::Authority)
    }
}
if (-not $env:RENDER_SOURCE_PROXY_ALLOWED_ORIGINS -and $storageOrigins.Count -gt 0) {
    $env:RENDER_SOURCE_PROXY_ALLOWED_ORIGINS = ($storageOrigins | Select-Object -Unique) -join ","
}

function Require-File {
    param([string]$Path, [string]$Description)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "$Description was not found: $Path"
    }
}

function Resolve-ExecutablePath {
    param([string]$Path, [string]$CommandName)

    Require-File $Path "$CommandName executable"
    $resolvedPath = (Resolve-Path -LiteralPath $Path).Path
    if ($resolvedPath -notmatch '(?i)[\\/]+scoop[\\/]+shims[\\/]') {
        return $resolvedPath
    }

    if (-not (Get-Command scoop -ErrorAction SilentlyContinue)) {
        throw "$CommandName resolved to a Scoop shim. Install Scoop or pass the real executable path with -FfmpegPath."
    }

    $targetOutput = & scoop which $CommandName 2>$null
    if ($LASTEXITCODE -ne 0) {
        throw "Could not resolve the Scoop shim target for $CommandName."
    }

    $targetPath = ($targetOutput | Where-Object { $_ } | Select-Object -Last 1).Trim()
    if ($targetPath.StartsWith('~')) {
        $relativeTargetPath = $targetPath.Substring(1).TrimStart([char[]]@('\', '/'))
        $targetPath = Join-Path $env:USERPROFILE $relativeTargetPath
    }

    Require-File $targetPath "$CommandName target"
    return (Resolve-Path -LiteralPath $targetPath).Path
}

if (-not $FfmpegPath) {
    $ffmpegCommand = Get-Command ffmpeg.exe -ErrorAction SilentlyContinue
    if (-not $ffmpegCommand) {
        throw "FFmpeg was not found. Pass -FfmpegPath with the AMD-capable ffmpeg.exe path."
    }
    $FfmpegPath = $ffmpegCommand.Source
}

$FfmpegPath = Resolve-ExecutablePath -Path $FfmpegPath -CommandName "ffmpeg"
$ffprobePath = Join-Path (Split-Path -Parent $FfmpegPath) "ffprobe.exe"
if (-not (Test-Path -LiteralPath $ffprobePath -PathType Leaf)) {
    $ffprobeCommand = Get-Command ffprobe.exe -ErrorAction SilentlyContinue
    if (-not $ffprobeCommand) {
        throw "FFprobe was not found next to FFmpeg or in PATH."
    }
    $ffprobePath = $ffprobeCommand.Source
}
$ffprobePath = Resolve-ExecutablePath -Path $ffprobePath -CommandName "ffprobe"
$goCommand = Get-Command go.exe -ErrorAction SilentlyContinue
if (-not $goCommand) {
    throw "Go was not found. It is required once to build the FFmpeg dispatch wrapper."
}

Require-File $bundledFfmpegPath "Remotion's bundled FFmpeg"
Require-File $bundledRemotionPath "Remotion's native executable"
Require-File $ffprobePath "The host ffprobe executable"
New-Item -ItemType Directory -Force -Path $nativeBinaryRoot | Out-Null
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null

Push-Location $renderServiceRoot
try {
    npm run build
    if ($LASTEXITCODE -ne 0) {
        throw "Could not build the render service."
    }
} finally {
    Pop-Location
}

& $goCommand.Source build -o $wrapperPath $wrapperSource
if ($LASTEXITCODE -ne 0) {
    throw "Could not build the AMD FFmpeg dispatch wrapper."
}
Copy-Item -LiteralPath $ffprobePath -Destination (Join-Path $nativeBinaryRoot "ffprobe.exe") -Force
Copy-Item -LiteralPath $bundledRemotionPath -Destination (Join-Path $nativeBinaryRoot "remotion.exe") -Force

$env:PORT = [string]$Port
$env:OUTPUT_DIR = (Resolve-Path -LiteralPath $OutputDir).Path
$env:PATH = "$(Split-Path -Parent $FfmpegPath);$env:PATH"
$env:REMOTION_BUNDLE_PATH = $bundlePath
$env:RENDER_HARDWARE_ACCELERATION = $HardwareAcceleration
$env:RENDER_FFMPEG_PATH = $FfmpegPath
$env:RENDER_FFMPEG_DIRECTORY = $nativeBinaryRoot
$env:RENDER_HARDWARE_VIDEO_BITRATE = $HardwareVideoBitrate
$env:RENDER_MEDIA_CACHE_SIZE_MB = [string]$MediaCacheSizeMb
$env:RENDER_CONCURRENCY = [string]$RenderConcurrency
$env:RENDER_MAX_CONCURRENCY = [string]$RenderMaxConcurrency
$env:OPENSHORTS_HOST_FFMPEG_PATH = $FfmpegPath
$env:OPENSHORTS_BUNDLED_FFMPEG_PATH = $bundledFfmpegPath
$env:RENDER_METRICS_URL = $MetricsUrl

Write-Host "Starting native renderer on http://127.0.0.1:$Port"
Write-Host "Output directory: $($env:OUTPUT_DIR)"
Write-Host "Hardware acceleration mode: $HardwareAcceleration"
Write-Host "Media frame cache: $MediaCacheSizeMb MB"
Write-Host "Render metrics endpoint: $MetricsUrl"
Write-Host "Render concurrency: $RenderConcurrency (max jobs: $RenderMaxConcurrency)"
& node (Join-Path $renderServiceRoot "dist\server.js")
