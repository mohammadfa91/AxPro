param(
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA "AxPro\app"),
    [switch]$SkipBuild,
    [switch]$SetAsDefault = $true,
    [switch]$NoDesktopShortcut,
    [switch]$Uninstall
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$userEngineDir = Join-Path $env:LOCALAPPDATA "AxPro\engine"
$uninstallReg = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\AxPro"
$startShortcut = Join-Path ([Environment]::GetFolderPath("Programs")) "AxPro.lnk"
$desktopShortcut = Join-Path ([Environment]::GetFolderPath("Desktop")) "AxPro.lnk"
$regScript = Join-Path $PSScriptRoot "register_windows_open_with.ps1"

if ($Uninstall) {
    & powershell -NoProfile -ExecutionPolicy Bypass -File $regScript -Uninstall
    Remove-Item $startShortcut -Force -ErrorAction SilentlyContinue
    Remove-Item $desktopShortcut -Force -ErrorAction SilentlyContinue
    Remove-Item $uninstallReg -Recurse -Force -ErrorAction SilentlyContinue
    if (Test-Path $InstallDir) {
        Remove-Item $InstallDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    Write-Host "Uninstalled AxPro cleanly from '$InstallDir' (AI models in %LOCALAPPDATA%\AxPro\models kept unless manually deleted)."
    exit 0
}

$releaseExe = Join-Path $repoRoot "src-tauri\target\release\axpro.exe"
if (-not $SkipBuild) {
    Write-Host "==> Building AxPro Release binary & NSIS Setup..."
    Push-Location $repoRoot
    try {
        npm run build
        if ($LASTEXITCODE -ne 0) {
            throw "npm run build failed with exit code $LASTEXITCODE"
        }
    } finally {
        Pop-Location
    }
}

if (-not (Test-Path $releaseExe)) {
    throw "Release binary not found at '$releaseExe'. Run without -SkipBuild first."
}

Write-Host "==> Installing AxPro into '$InstallDir'..."
New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $InstallDir "icons") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $InstallDir "engine\core") -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $InstallDir "engine\tools") -Force | Out-Null

Copy-Item $releaseExe (Join-Path $InstallDir "axpro.exe") -Force
Copy-Item (Join-Path $repoRoot "src-tauri\icons\*.ico") (Join-Path $InstallDir "icons") -Force
Copy-Item (Join-Path $repoRoot "engine\main.py") (Join-Path $InstallDir "engine\main.py") -Force
Copy-Item (Join-Path $repoRoot "engine\requirements.txt") (Join-Path $InstallDir "engine\requirements.txt") -Force
Copy-Item (Join-Path $repoRoot "engine\core\*.py") (Join-Path $InstallDir "engine\core") -Force
Copy-Item (Join-Path $repoRoot "engine\tools\*.py") (Join-Path $InstallDir "engine\tools") -Force

# Ensure standalone user Python runtime exists under %LOCALAPPDATA%\AxPro\engine\.venv
$userPy = Join-Path $userEngineDir ".venv\Scripts\python.exe"
if (-not (Test-Path $userPy)) {
    Write-Host "==> Setting up Python engine environment in '$userEngineDir\.venv'..."
    New-Item -ItemType Directory -Path $userEngineDir -Force | Out-Null
    $basePy = $null
    $repoVenvPy = Join-Path $repoRoot "engine\.venv\Scripts\python.exe"
    if (Test-Path $repoVenvPy) {
        $basePy = & $repoVenvPy -c "import sys; print(sys.base_executable)"
    } else {
        $cmdPy = Get-Command python -ErrorAction SilentlyContinue
        if ($cmdPy) { $basePy = $cmdPy.Source }
    }
    if (-not $basePy -or -not (Test-Path $basePy)) {
        throw "Could not find a Python 3 interpreter to create AxPro's runtime venv."
    }
    & $basePy -m venv (Join-Path $userEngineDir ".venv")
    & $userPy -m pip install --upgrade pip
    & $userPy -m pip install -r (Join-Path $InstallDir "engine\requirements.txt")
}

# Create Start Menu & Desktop Shortcuts with custom jpg.png-derived icon
$installedExe = Join-Path $InstallDir "axpro.exe"
$installedIco = Join-Path $InstallDir "icons\icon.ico"
$wsh = New-Object -ComObject WScript.Shell

$scStart = $wsh.CreateShortcut($startShortcut)
$scStart.TargetPath = $installedExe
$scStart.WorkingDirectory = $InstallDir
$scStart.IconLocation = "$installedIco,0"
$scStart.Description = "AxPro — Image Viewer, Compare & AI Studio"
$scStart.Save()

if (-not $NoDesktopShortcut) {
    $scDesk = $wsh.CreateShortcut($desktopShortcut)
    $scDesk.TargetPath = $installedExe
    $scDesk.WorkingDirectory = $InstallDir
    $scDesk.IconLocation = "$installedIco,0"
    $scDesk.Description = "AxPro — Image Viewer, Compare & AI Studio"
    $scDesk.Save()
}

# Register Windows Explorer file associations with custom per-type icons (JPG, PNG, Other)
& powershell -NoProfile -ExecutionPolicy Bypass -File $regScript -ExePath $installedExe -IconsDir (Join-Path $InstallDir "icons") -SetAsDefault:$SetAsDefault

# Register in Windows Settings -> Apps / Uninstall
$uninstallCmd = "powershell -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Uninstall -InstallDir `"$InstallDir`""
New-Item -Path $uninstallReg -Force | Out-Null
Set-ItemProperty -Path $uninstallReg -Name "DisplayName" -Value "AxPro"
Set-ItemProperty -Path $uninstallReg -Name "DisplayVersion" -Value "0.1.0"
Set-ItemProperty -Path $uninstallReg -Name "Publisher" -Value "AxPro"
Set-ItemProperty -Path $uninstallReg -Name "DisplayIcon" -Value "$installedIco,0"
Set-ItemProperty -Path $uninstallReg -Name "InstallLocation" -Value $InstallDir
Set-ItemProperty -Path $uninstallReg -Name "UninstallString" -Value $uninstallCmd
Set-ItemProperty -Path $uninstallReg -Name "NoModify" -PropertyType DWord -Value 1
Set-ItemProperty -Path $uninstallReg -Name "NoRepair" -PropertyType DWord -Value 1

$nsisOut = Join-Path $repoRoot "src-tauri\target\release\bundle\nsis"
Write-Host ""
Write-Host "AxPro installed to: $InstallDir"
if (Test-Path $nsisOut) {
    $setupFiles = Get-ChildItem $nsisOut -Filter "*.exe" | ForEach-Object { $_.FullName }
    if ($setupFiles) {
        Write-Host "Standalone NSIS Installer generated at: $($setupFiles -join ', ')"
    }
}
Write-Host "Custom file icons applied (JPG -> file-jpg.ico, PNG -> file-png.ico, Other formats -> file-other.ico)."
