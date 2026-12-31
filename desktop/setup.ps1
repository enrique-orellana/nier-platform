# Windows x64 checkout installer. Running OpenShorts does not run this build script.
$ErrorActionPreference = 'Stop'
Set-Location (Resolve-Path "$PSScriptRoot\..")
$tools = Join-Path $PWD '.local-data\desktop'
$homeDir = Join-Path $env:LOCALAPPDATA 'OpenShorts'
$exe = Join-Path $tools 'OpenShorts.exe'
if (Get-Process -Name OpenShorts -ErrorAction SilentlyContinue | Where-Object Path -eq $exe) {
    throw 'Close OpenShorts Desktop before rebuilding.'
}
if (!(Test-Path .env)) { throw 'Set up the storage provider in the root .env first.' }
New-Item -ItemType Directory -Force -Path $tools,$homeDir | Out-Null
function Invoke-DesktopBuildStep {
    param([string]$Tool, [string[]]$Arguments)
    & $Tool @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Tool failed with code $LASTEXITCODE" }
}

foreach ($tool in 'node','npm.cmd','go','uv','python','ffmpeg','ffprobe','ollama') {
    Get-Command $tool -ErrorAction Stop | Out-Null
}
if ([version](node -p 'process.versions.node') -lt [version]'22.19.0') {
    throw 'HyperFrames Studio needs Node.js 22.19.0 or newer.'
}
if (Test-Path "$tools\cargo\bin\cargo.exe") {
    $env:CARGO_HOME = "$tools\cargo"
    $env:RUSTUP_HOME = "$tools\rustup"
    $env:PATH = "$env:CARGO_HOME\bin;$env:PATH"
}
Get-Command cargo -ErrorAction Stop | Out-Null
$env:CARGO_TARGET_DIR = "$tools\target"

Invoke-DesktopBuildStep npm.cmd @('ci','--prefix','desktop/studio','--ignore-scripts','--no-fund','--no-audit')
foreach ($component in 'dashboard','render-service','remotion') {
    if (!(Test-Path "$component\node_modules")) {
        Invoke-DesktopBuildStep npm.cmd @('ci','--prefix',$component,'--no-fund','--no-audit')
    }
}
if (!(Test-Path "$tools\node_modules\@embedded-postgres\windows-x64\native\bin\postgres.exe")) {
    Invoke-DesktopBuildStep npm.cmd @('install','--prefix',$tools,'--ignore-scripts','--no-fund','--no-audit','--save-exact','@embedded-postgres/windows-x64@16.16.0-beta.19')
}

$runtime = "$tools\runtime\Scripts\python.exe"
if (!(Test-Path $runtime)) {
    Invoke-DesktopBuildStep python @('-m','venv','--system-site-packages',"$tools\runtime")
}
Invoke-DesktopBuildStep uv @('pip','install','--python',$runtime,'psycopg[binary]==3.3.2','pywin32==312','psutil==7.2.2','python-dotenv','yt-dlp','beautifulsoup4==4.14.3')
& $runtime -c 'import cv2, torch, ultralytics, google.genai, scenedetect, boto3, pilmoji, httpx, bs4, filelock'
if ($LASTEXITCODE -ne 0) {
    Invoke-DesktopBuildStep uv @('pip','install','--python',$runtime,'-r','requirements.txt','torch','torchvision')
}
$audio = "$tools\audio\Scripts\python.exe"
if (!(Test-Path $audio)) { Invoke-DesktopBuildStep uv @('venv',"$tools\audio",'--python','3.11') }
Invoke-DesktopBuildStep uv @('pip','install','--python',$audio,'-r','services/local_audio_events/requirements.txt','faster-whisper==1.2.1','huggingface-hub<1','setuptools<81')
Invoke-DesktopBuildStep uv @('pip','install','--python',$audio,'--no-deps','-r','services/local_audio_events/requirements-model.txt')

$env:VITE_OPENSHORTS_DESKTOP = '1'
$env:VITE_AI_PROVIDER = 'openai-codex'
$env:VITE_AI_MODEL = 'auto'
$env:VITE_AI_ANALYZE_MODEL = 'auto'
Push-Location dashboard
try {
    Invoke-DesktopBuildStep npm.cmd @('run','build','--','--outDir',"$tools\web",'--emptyOutDir')
} finally { Pop-Location }

Push-Location backend-go
try {
    Invoke-DesktopBuildStep go @('build','-o',"$tools\api.exe",'./cmd/api')
} finally { Pop-Location }

$bin = "$PWD\render-service\.native-renderer\binaries"
New-Item -ItemType Directory -Force -Path $bin | Out-Null
Invoke-DesktopBuildStep npm.cmd @('run','build','--prefix','render-service')
Invoke-DesktopBuildStep go @('build','-o',"$bin\ffmpeg.exe",'render-service/tools/ffmpeg-amd-wrapper/main.go')
$probe = (Get-Command ffprobe.exe).Source
if ($probe -match '\\scoop\\shims\\') {
    $probe = Join-Path (Split-Path (Split-Path $probe)) 'apps\ffmpeg\current\bin\ffprobe.exe'
}
Copy-Item -LiteralPath $probe -Destination "$bin\ffprobe.exe" -Force
Copy-Item -LiteralPath 'render-service\node_modules\@remotion\compositor-win32-x64-msvc\remotion.exe' -Destination $bin -Force

Invoke-DesktopBuildStep cargo @('build','--locked','-j','6','--manifest-path','desktop/Cargo.toml')
Copy-Item -LiteralPath "$tools\target\debug\openshorts-desktop.exe" -Destination $exe -Force
$shortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'OpenShorts.lnk'
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
if ($link.TargetPath -and $link.TargetPath -ne $exe) { throw 'Another OpenShorts shortcut already exists.' }
$link.TargetPath = $exe
$link.IconLocation = "$exe,0"
$link.WorkingDirectory = $PWD.Path
$link.Description = 'Start the OpenShorts desktop editor and local services'
$link.Save()
Write-Host "Ready: $shortcut"
