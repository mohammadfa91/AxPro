param(
    [switch]$Uninstall,
    [switch]$SetAsDefault,
    [switch]$OpenDefaultApps,
    [string]$ExePath = "",
    [string]$IconsDir = ""
)

$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot

if (-not $ExePath -and -not $Uninstall) {
    $candidates = @(
        "E:\Program Files\AxPro\axpro.exe",
        (Join-Path $env:ProgramFiles "AxPro\axpro.exe"),
        (Join-Path $env:LOCALAPPDATA "AxPro\app\axpro.exe"),
        (Join-Path $repoRoot "src-tauri\target\release\axpro.exe"),
        (Join-Path $repoRoot "src-tauri\target\debug\axpro.exe")
    )
    foreach ($cand in $candidates) {
        if (Test-Path $cand) {
            $ExePath = (Resolve-Path $cand).Path
            break
        }
    }
    if (-not $ExePath) {
        throw "Could not find axpro.exe. Build it first with 'npm run build' or 'scripts\install_axpro.ps1'."
    }
}

if (-not $IconsDir) {
    if ($ExePath) {
        $instIcons = Join-Path (Split-Path -Parent $ExePath) "icons"
        if (Test-Path (Join-Path $instIcons "file-jpg.ico")) {
            $IconsDir = $instIcons
        }
    }
    if (-not $IconsDir) {
        $repoIcons = Join-Path $repoRoot "src-tauri\icons"
        if (Test-Path $repoIcons) {
            $IconsDir = (Resolve-Path $repoIcons).Path
        }
    }
}

$jpgExts = @(".jpg", ".jpeg")
$pngExts = @(".png")
$otherExts = @(".webp", ".avif", ".heic", ".heif", ".jxl", ".tif", ".tiff", ".bmp", ".gif", ".ico", ".svg", ".tga")
$allExts = $jpgExts + $pngExts + $otherExts

$progIds = @{
    "AxPro JPEG Image" = @{ Label = "JPEG Image (AxPro)"; Icon = "file-jpg.ico" }
    "AxPro PNG Image"  = @{ Label = "PNG Image (AxPro)"; Icon = "file-png.ico" }
    "AxPro Image"      = @{ Label = "Image File (AxPro)"; Icon = "file-other.ico" }
}

function Refresh-ShellIcons {
    try {
        Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class AxProShell {
    [DllImport("shell32.dll")]
    public static extern void SHChangeNotify(int eventId, int flags, IntPtr item1, IntPtr item2);
}
"@ -ErrorAction SilentlyContinue
        [AxProShell]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
    } catch {}
}

if ($Uninstall) {
    Remove-Item -Path "HKCU:\Software\Classes\SystemFileAssociations\image\shell\AxPro" -Recurse -Force -ErrorAction SilentlyContinue
    Remove-ItemProperty -Path "HKCU:\Software\RegisteredApplications" -Name "AxPro" -ErrorAction SilentlyContinue
    Remove-Item -Path "HKCU:\Software\AxPro" -Recurse -Force -ErrorAction SilentlyContinue

    foreach ($ext in $allExts) {
        foreach ($pid in @("AxPro.Image", "AxPro.Image.JPG", "AxPro.Image.PNG", "AxPro.Image.Other", "AxPro JPEG Image", "AxPro PNG Image", "AxPro Image")) {
            Remove-ItemProperty -Path "HKCU:\Software\Classes\$ext\OpenWithProgids" -Name $pid -ErrorAction SilentlyContinue
        }
        $curDefault = (Get-ItemProperty -Path "HKCU:\Software\Classes\$ext" -Name "(Default)" -ErrorAction SilentlyContinue)."(Default)"
        if ($curDefault -like "AxPro*") {
            Remove-ItemProperty -Path "HKCU:\Software\Classes\$ext" -Name "(Default)" -ErrorAction SilentlyContinue
        }
    }
    foreach ($pid in @("AxPro.Image", "AxPro.Image.JPG", "AxPro.Image.PNG", "AxPro.Image.Other", "AxPro JPEG Image", "AxPro PNG Image", "AxPro Image")) {
        Remove-Item -Path "HKCU:\Software\Classes\$pid" -Recurse -Force -ErrorAction SilentlyContinue
    }
    Refresh-ShellIcons
    Write-Host "Removed AxPro Windows Explorer associations."
    exit 0
}

# Remove legacy duplicate ProgIDs if present
foreach ($oldPid in @("AxPro.Image", "AxPro.Image.JPG", "AxPro.Image.PNG", "AxPro.Image.Other")) {
    Remove-Item -Path "HKCU:\Software\Classes\$oldPid" -Recurse -Force -ErrorAction SilentlyContinue
}

# Register canonical ProgIDs with custom file-type icons
foreach ($kv in $progIds.GetEnumerator()) {
    $progId = $kv.Key
    $info = $kv.Value
    $icoFile = if ($IconsDir) { Join-Path $IconsDir $info.Icon } else { "" }
    $iconVal = if ($icoFile -and (Test-Path $icoFile)) { "`"$icoFile`",0" } else { "`"$ExePath`",0" }

    New-Item -Path "HKCU:\Software\Classes\$progId\DefaultIcon" -Force | Out-Null
    New-Item -Path "HKCU:\Software\Classes\$progId\shell\open\command" -Force | Out-Null
    Set-ItemProperty -Path "HKCU:\Software\Classes\$progId" -Name "(Default)" -Value $info.Label
    Set-ItemProperty -Path "HKCU:\Software\Classes\$progId\DefaultIcon" -Name "(Default)" -Value $iconVal
    Set-ItemProperty -Path "HKCU:\Software\Classes\$progId\shell\open\command" -Name "(Default)" -Value "`"$ExePath`" `"%1`""
}

# Register right-click "Open with AxPro"
$appIco = if ($IconsDir -and (Test-Path (Join-Path $IconsDir "icon.ico"))) {
    "`"$(Join-Path $IconsDir 'icon.ico')`",0"
} else {
    "`"$ExePath`",0"
}
New-Item -Path "HKCU:\Software\Classes\SystemFileAssociations\image\shell\AxPro\command" -Force | Out-Null
Set-ItemProperty -Path "HKCU:\Software\Classes\SystemFileAssociations\image\shell\AxPro" -Name "(Default)" -Value "Open with AxPro"
Set-ItemProperty -Path "HKCU:\Software\Classes\SystemFileAssociations\image\shell\AxPro" -Name "Icon" -Value $appIco
Set-ItemProperty -Path "HKCU:\Software\Classes\SystemFileAssociations\image\shell\AxPro\command" -Name "(Default)" -Value "`"$ExePath`" `"%1`""

# Register Windows Default Apps Capabilities
New-Item -Path "HKCU:\Software\AxPro\Capabilities\FileAssociations" -Force | Out-Null
Set-ItemProperty -Path "HKCU:\Software\AxPro\Capabilities" -Name "ApplicationName" -Value "AxPro"
Set-ItemProperty -Path "HKCU:\Software\AxPro\Capabilities" -Name "ApplicationDescription" -Value "Fast Photo Viewer, Compare, Cutout & AI Studio"
New-Item -Path "HKCU:\Software\RegisteredApplications" -Force | Out-Null
Set-ItemProperty -Path "HKCU:\Software\RegisteredApplications" -Name "AxPro" -Value "Software\AxPro\Capabilities"

function Register-ExtGroup([string[]]$exts, [string]$progId) {
    foreach ($ext in $exts) {
        New-Item -Path "HKCU:\Software\Classes\$ext\OpenWithProgids" -Force | Out-Null
        foreach ($oldPid in @("AxPro.Image", "AxPro.Image.JPG", "AxPro.Image.PNG", "AxPro.Image.Other")) {
            Remove-ItemProperty -Path "HKCU:\Software\Classes\$ext\OpenWithProgids" -Name $oldPid -ErrorAction SilentlyContinue
        }
        New-ItemProperty -Path "HKCU:\Software\Classes\$ext\OpenWithProgids" -Name $progId -PropertyType String -Value "" -Force | Out-Null
        Set-ItemProperty -Path "HKCU:\Software\AxPro\Capabilities\FileAssociations" -Name $ext -Value $progId
        if ($SetAsDefault) {
            Set-ItemProperty -Path "HKCU:\Software\Classes\$ext" -Name "(Default)" -Value $progId
        }
    }
}

Register-ExtGroup -exts $jpgExts -progId "AxPro JPEG Image"
Register-ExtGroup -exts $pngExts -progId "AxPro PNG Image"
Register-ExtGroup -exts $otherExts -progId "AxPro Image"

Refresh-ShellIcons
Write-Host "Registered AxPro ('$ExePath') with custom icons from '$IconsDir' (SetAsDefault=$SetAsDefault)."
if ($OpenDefaultApps) {
    Start-Process "ms-settings:defaultapps?registeredAppUser=AxPro"
}
