!macro _AxProRegExt EXT PROGID
  WriteRegStr SHCTX "Software\Classes\${EXT}\OpenWithProgids" "${PROGID}" ""
  WriteRegStr SHCTX "Software\AxPro\Capabilities\FileAssociations" "${EXT}" "${PROGID}"
!macroend

!macro _AxProUnregExt EXT PROGID
  DeleteRegValue SHCTX "Software\Classes\${EXT}\OpenWithProgids" "${PROGID}"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Clean any older duplicate ProgIDs
  DeleteRegKey SHCTX "Software\Classes\AxPro.Image"
  DeleteRegKey SHCTX "Software\Classes\AxPro.Image.JPG"
  DeleteRegKey SHCTX "Software\Classes\AxPro.Image.PNG"
  DeleteRegKey SHCTX "Software\Classes\AxPro.Image.Other"

  ; Assign per-type custom icons directly to Tauri's canonical ProgIDs
  WriteRegStr SHCTX "Software\Classes\AxPro JPEG Image\DefaultIcon" "" "$INSTDIR\icons\file-jpg.ico,0"
  WriteRegStr SHCTX "Software\Classes\AxPro PNG Image\DefaultIcon" "" "$INSTDIR\icons\file-png.ico,0"
  WriteRegStr SHCTX "Software\Classes\AxPro Image\DefaultIcon" "" "$INSTDIR\icons\file-other.ico,0"

  ; Register Explorer "Open with AxPro" context menu
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\image\shell\AxPro" "" "Open with AxPro"
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\image\shell\AxPro" "Icon" "$INSTDIR\axpro.exe,0"
  WriteRegStr SHCTX "Software\Classes\SystemFileAssociations\image\shell\AxPro\command" "" '"$INSTDIR\axpro.exe" "%1"'

  ; Capabilities + RegisteredApplications (Windows Default Apps) matching canonical ProgIDs
  WriteRegStr SHCTX "Software\AxPro\Capabilities" "ApplicationName" "AxPro"
  WriteRegStr SHCTX "Software\AxPro\Capabilities" "ApplicationDescription" "Fast Photo Viewer, Compare, Cutout & AI Studio"
  WriteRegStr SHCTX "Software\RegisteredApplications" "AxPro" "Software\AxPro\Capabilities"

  !insertmacro _AxProRegExt ".jpg" "AxPro JPEG Image"
  !insertmacro _AxProRegExt ".jpeg" "AxPro JPEG Image"
  !insertmacro _AxProRegExt ".png" "AxPro PNG Image"
  !insertmacro _AxProRegExt ".webp" "AxPro Image"
  !insertmacro _AxProRegExt ".avif" "AxPro Image"
  !insertmacro _AxProRegExt ".heic" "AxPro Image"
  !insertmacro _AxProRegExt ".heif" "AxPro Image"
  !insertmacro _AxProRegExt ".jxl" "AxPro Image"
  !insertmacro _AxProRegExt ".tif" "AxPro Image"
  !insertmacro _AxProRegExt ".tiff" "AxPro Image"
  !insertmacro _AxProRegExt ".bmp" "AxPro Image"
  !insertmacro _AxProRegExt ".gif" "AxPro Image"
  !insertmacro _AxProRegExt ".ico" "AxPro Image"
  !insertmacro _AxProRegExt ".svg" "AxPro Image"
  !insertmacro _AxProRegExt ".tga" "AxPro Image"

  ; Bootstrap isolated user Python engine runtime if not yet present
  IfFileExists "$LOCALAPPDATA\AxPro\engine\.venv\Scripts\python.exe" _axpro_venv_ready
    DetailPrint "Setting up AxPro Python engine runtime..."
    nsExec::ExecToLog 'powershell -NoProfile -WindowStyle Hidden -Command "python -m venv \"$env:LOCALAPPDATA\AxPro\engine\.venv\"; & \"$env:LOCALAPPDATA\AxPro\engine\.venv\Scripts\python.exe\" -m pip install -r \"$INSTDIR\engine\requirements.txt\""'
  _axpro_venv_ready:

  ; Refresh Windows Explorer icon cache cleanly
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'

  ; Open Windows Settings -> Default Apps directly on AxPro so user can click "Set default" (Windows protects UserChoice locks)
  ${Unless} ${Silent}
    ExecShell "open" "ms-settings:defaultapps?registeredAppMachine=AxPro"
  ${EndUnless}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DeleteRegKey SHCTX "Software\Classes\SystemFileAssociations\image\shell\AxPro"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "AxPro"
  DeleteRegKey SHCTX "Software\AxPro"

  !insertmacro _AxProUnregExt ".jpg" "AxPro JPEG Image"
  !insertmacro _AxProUnregExt ".jpeg" "AxPro JPEG Image"
  !insertmacro _AxProUnregExt ".png" "AxPro PNG Image"
  !insertmacro _AxProUnregExt ".webp" "AxPro Image"
  !insertmacro _AxProUnregExt ".avif" "AxPro Image"
  !insertmacro _AxProUnregExt ".heic" "AxPro Image"
  !insertmacro _AxProUnregExt ".heif" "AxPro Image"
  !insertmacro _AxProUnregExt ".jxl" "AxPro Image"
  !insertmacro _AxProUnregExt ".tif" "AxPro Image"
  !insertmacro _AxProUnregExt ".tiff" "AxPro Image"
  !insertmacro _AxProUnregExt ".bmp" "AxPro Image"
  !insertmacro _AxProUnregExt ".gif" "AxPro Image"
  !insertmacro _AxProUnregExt ".ico" "AxPro Image"
  !insertmacro _AxProUnregExt ".svg" "AxPro Image"
  !insertmacro _AxProUnregExt ".tga" "AxPro Image"

  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
