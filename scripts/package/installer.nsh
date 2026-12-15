; Added to electron-builder's Windows installer (desktop/electron-builder.config.cjs, nsis.include).
; BVE-9100 1.3.2 and older had an installer of their own, in the same folder. This removes that version first, with its
; own uninstaller, so that its Uninstall.exe, its shortcuts and its entry in Apps do not stay. The machine, settings and tapes
; in %APPDATA%\BVE-9100 stay.
!define OLD_UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\BVE-9100"

!macro customInit
  ReadRegStr $0 HKCU "${OLD_UNINSTALL}" "UninstallString"
  ${If} $0 != ""
    ExecWait '$0 /S _?=$LOCALAPPDATA\Programs\BVE-9100'
    ReadRegStr $0 HKCU "${OLD_UNINSTALL}" "UninstallString"
    ${If} $0 == ""
      Delete "$LOCALAPPDATA\Programs\BVE-9100\Uninstall.exe"
    ${EndIf}
  ${EndIf}
!macroend
