param([string]$InstallDirectory = 'D:\AppData\OpenShorts')

# Build from the checkout and install the launcher and runtime under InstallDirectory.
$ErrorActionPreference = 'Stop'
Set-Location (Resolve-Path "$PSScriptRoot\..")
$tools = Join-Path $PWD '.local-data\desktop'
$installRoot = [IO.Path]::GetFullPath($InstallDirectory)
$installedTools = Join-Path $installRoot 'tools'
$dataDir = Join-Path $installRoot 'data'
$legacyData = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'OpenShorts'))
$installComparable = $installRoot.TrimEnd('\')
$legacyComparable = $legacyData.TrimEnd('\')
$installPrefix = $installComparable + '\'
$legacyPrefix = $legacyComparable + '\'
$pathsOverlap = [string]::Equals($installComparable, $legacyComparable, [StringComparison]::OrdinalIgnoreCase) -or
    $installComparable.StartsWith($legacyPrefix, [StringComparison]::OrdinalIgnoreCase) -or
    $legacyComparable.StartsWith($installPrefix, [StringComparison]::OrdinalIgnoreCase)
if ($pathsOverlap) { throw 'The install folder cannot overlap the existing OpenShorts data folder.' }
$volumeRoot = [IO.Path]::GetPathRoot($installRoot).TrimEnd('\')
if ([string]::Equals($installComparable, $volumeRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Choose a dedicated folder below the drive root, such as D:\AppData\OpenShorts.'
}
$exe = Join-Path $tools 'OpenShorts.exe'
if (Get-CimInstance Win32_Process | Where-Object {
    $_.Name -ieq 'OpenShorts.exe' -or
    $_.CommandLine -match 'desktop[\\/]supervisor\.py.*--desktop'
}) {
    throw 'Close OpenShorts Desktop before rebuilding.'
}
if (!(Test-Path .env)) { throw 'Set up the storage provider in the root .env first.' }

$ancestor = $installRoot
while ($ancestor) {
    if (Test-Path -LiteralPath $ancestor) {
        $item = Get-Item -LiteralPath $ancestor -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "The install path contains a reparse point: $ancestor"
        }
    }
    $parent = Split-Path -Parent $ancestor
    if (!$parent -or $parent -eq $ancestor) { break }
    $ancestor = $parent
}

if (Test-Path -LiteralPath $installRoot) {
    $installItem = Get-Item -LiteralPath $installRoot -Force
    if (!$installItem.PSIsContainer) { throw "The install path is not a folder: $installRoot" }
    $entries = @(Get-ChildItem -LiteralPath $installRoot -Force)
    $allowedNames = @('data', 'tools', 'OpenShorts.exe', 'checkout.txt')
    $unknownEntries = @($entries | Where-Object { $_.Name -notin $allowedNames })
    if ($unknownEntries.Count) {
        throw "The install folder contains unrelated items: $($unknownEntries.Name -join ', '). Choose a dedicated OpenShorts folder."
    }
    $knownTools = (Test-Path (Join-Path $installedTools 'runtime\Scripts\python.exe')) -or
        (Test-Path (Join-Path $installedTools 'node_modules\@embedded-postgres\windows-x64\native\bin\postgres.exe')) -or
        (Test-Path (Join-Path $installedTools 'web\index.html'))
    $knownData = (Test-Path (Join-Path $dataDir 'postgres16\PG_VERSION')) -or
        (Test-Path (Join-Path $dataDir 'media-root.txt')) -or
        (Test-Path (Join-Path $dataDir 'HyperFrames'))
    $recognizedInstall = ($entries.Name -contains 'OpenShorts.exe') -or
        ($entries.Name -contains 'checkout.txt') -or $knownTools -or $knownData
    $nonEmptyEntries = @($entries | Where-Object {
        !$_.PSIsContainer -or (Get-ChildItem -LiteralPath $_.FullName -Force | Select-Object -First 1)
    })
    if ($nonEmptyEntries.Count -and !$recognizedInstall) {
        throw "The install folder is not a recognized OpenShorts installation: $installRoot"
    }
    $reparseEntries = @(Get-ChildItem -LiteralPath $installRoot -Force -Recurse |
        Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint })
    if ($reparseEntries.Count) { throw "The install folder contains a reparse point: $($reparseEntries[0].FullName)" }
}

$legacyCluster = Test-Path (Join-Path $legacyData 'postgres16\PG_VERSION')
$destinationCluster = Test-Path (Join-Path $dataDir 'postgres16\PG_VERSION')
$destinationEmpty = (Test-Path $dataDir) -and !(Get-ChildItem -LiteralPath $dataDir -Force | Select-Object -First 1)
if ((Test-Path $dataDir) -and !$destinationEmpty -and $legacyCluster -and !$destinationCluster) {
    throw "The destination data folder is populated but has no PostgreSQL cluster: $dataDir. Resolve this conflict before setup; the old data is preserved at $legacyData."
}

# D:\AppData has broad inherited permissions. Protect only this dedicated application folder.
New-Item -ItemType Directory -Force -Path $installRoot | Out-Null
$currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
& icacls.exe $installRoot /inheritance:r /grant:r `
    "*$currentSid`:(OI)(CI)F" `
    '*S-1-5-18:(OI)(CI)F' `
    '*S-1-5-32-544:(OI)(CI)F' /T /C /Q | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Could not restrict permissions on $installRoot." }

if ($destinationEmpty) { Remove-Item -LiteralPath $dataDir -Force }
if (!(Test-Path $dataDir) -and (Test-Path $legacyData)) {
    $migrationStage = Join-Path $installRoot ('.data-migration-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Force -Path $migrationStage | Out-Null
    Get-ChildItem -LiteralPath $legacyData -Force |
        Copy-Item -Destination $migrationStage -Recurse -Force
    Move-Item -LiteralPath $migrationStage -Destination $dataDir
    Write-Host "Copied existing OpenShorts data to $dataDir. The source data is preserved."
}
New-Item -ItemType Directory -Force -Path $tools,$installedTools,$dataDir | Out-Null
function Invoke-DesktopBuildStep {
    param([string]$Tool, [string[]]$Arguments)
    & $Tool @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Tool failed with code $LASTEXITCODE" }
}

foreach ($tool in 'bun.exe','go','uv','python','ffmpeg','ffprobe','ollama') {
    Get-Command $tool -ErrorAction Stop | Out-Null
}
if ((bun --version) -notmatch '^1\.5\.\d+$') {
    throw 'Install Bun 1.5.x before running desktop setup.'
}
if (Test-Path "$tools\cargo\bin\cargo.exe") {
    $env:CARGO_HOME = "$tools\cargo"
    $env:RUSTUP_HOME = "$tools\rustup"
    $env:PATH = "$env:CARGO_HOME\bin;$env:PATH"
}
Get-Command cargo -ErrorAction Stop | Out-Null
$env:CARGO_TARGET_DIR = "$tools\target"

foreach ($component in 'desktop/studio','dashboard','render-service','remotion') {
    Invoke-DesktopBuildStep bun.exe @('install','--cwd',$component,'--frozen-lockfile','--ignore-scripts')
}
if (!(Test-Path "$tools\node_modules\@embedded-postgres\windows-x64\native\bin\postgres.exe")) {
    Invoke-DesktopBuildStep bun.exe @('add','--cwd',$tools,'--ignore-scripts','--exact','@embedded-postgres/windows-x64@16.16.0-beta.19')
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
    Invoke-DesktopBuildStep bun.exe @('run','build','--outDir',"$tools\web")
} finally { Pop-Location }

Push-Location backend-go
try {
    Invoke-DesktopBuildStep go @('build','-o',"$tools\api.exe",'./cmd/api')
} finally { Pop-Location }

$bin = "$PWD\render-service\.native-renderer\binaries"
New-Item -ItemType Directory -Force -Path $bin | Out-Null
Invoke-DesktopBuildStep bun.exe @('run','--cwd','render-service','build')
Invoke-DesktopBuildStep go @('build','-o',"$bin\ffmpeg.exe",'render-service/tools/ffmpeg-amd-wrapper/main.go')
$probe = (Get-Command ffprobe.exe).Source
if ($probe -match '\\scoop\\shims\\') {
    $probe = Join-Path (Split-Path (Split-Path $probe)) 'apps\ffmpeg\current\bin\ffprobe.exe'
}
Copy-Item -LiteralPath $probe -Destination "$bin\ffprobe.exe" -Force
Copy-Item -LiteralPath 'render-service\node_modules\@remotion\compositor-win32-x64-msvc\remotion.exe' -Destination $bin -Force

Invoke-DesktopBuildStep cargo @('build','--locked','-j','6','--manifest-path','desktop/Cargo.toml')
Copy-Item -LiteralPath "$tools\target\debug\openshorts-desktop.exe" -Destination $exe -Force
foreach ($directory in 'audio','node_modules','runtime','web') {
    $sourceDirectory = Join-Path $tools $directory
    $destinationDirectory = Join-Path $installedTools $directory
    New-Item -ItemType Directory -Force -Path $destinationDirectory | Out-Null
    & robocopy $sourceDirectory $destinationDirectory /E /R:2 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -gt 7) { throw "Copying $directory to the install folder failed." }
}
Copy-Item -LiteralPath (Join-Path $tools 'api.exe') -Destination $installedTools -Force
Copy-Item -LiteralPath $exe -Destination (Join-Path $installedTools 'OpenShorts.exe') -Force
Copy-Item -LiteralPath $exe -Destination (Join-Path $installRoot 'OpenShorts.exe') -Force
[IO.File]::WriteAllText(
    (Join-Path $installRoot 'checkout.txt'),
    $PWD.Path,
    [Text.UTF8Encoding]::new($false)
)
$shortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'OpenShorts.lnk'
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
$installedExe = Join-Path $installRoot 'OpenShorts.exe'
$link.TargetPath = $installedExe
$link.IconLocation = "$installedExe,0"
$link.WorkingDirectory = $PWD.Path
$link.Description = 'Start the OpenShorts desktop editor and local services'
$link.Save()
Write-Host "Installed: $installedExe"
Write-Host "Data: $dataDir"
Write-Host "Ready: $shortcut"
