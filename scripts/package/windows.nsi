; The Windows installer, made by scripts/package-app.mjs: makensis /DVERSION= /DSOURCE= /DICON= /DOUT= windows.nsi
; For the current user only, so it needs no administrator. The machine, settings and tapes in %APPDATA%\BVE-9100 are not its
; own: an update and the uninstaller leave them alone.
Unicode true
!include MUI2.nsh
!include FileFunc.nsh
!define UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\BVE-9100"

Name "BVE-9100"
OutFile "${OUT}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\BVE-9100" ; fixed, as it is emptied for an update
SetCompressor /SOLID lzma
VIProductVersion "${VERSION}.0"
VIAddVersionKey ProductName "BVE-9100"
VIAddVersionKey FileDescription "BVE-9100 installer"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey ProductVersion "${VERSION}"
VIAddVersionKey LegalCopyright ""

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_FINISHPAGE_RUN "$INSTDIR\BVE-9100.exe"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE English

; A running program cannot be deleted
!macro RemoveApp
  retry:
  ClearErrors
  Delete "$INSTDIR\BVE-9100.exe"
  IfErrors 0 closed
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "BVE-9100 is running. Close it, then try again." /SD IDCANCEL IDRETRY retry
    SetErrorLevel 2
    Abort
  closed:
  RMDir /r "$INSTDIR"
!macroend

Section
  !insertmacro RemoveApp
  SetOutPath "$INSTDIR"
  File /r "${SOURCE}\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\BVE-9100.lnk" "$INSTDIR\BVE-9100.exe"
  CreateShortcut "$DESKTOP\BVE-9100.lnk" "$INSTDIR\BVE-9100.exe"
  WriteRegStr HKCU "${UNINSTALL}" DisplayName "BVE-9100"
  WriteRegStr HKCU "${UNINSTALL}" DisplayVersion "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL}" DisplayIcon "$INSTDIR\BVE-9100.exe"
  WriteRegStr HKCU "${UNINSTALL}" URLInfoAbout "https://github.com/jdanna/BVE9100"
  WriteRegStr HKCU "${UNINSTALL}" UninstallString '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTALL}" QuietUninstallString '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL}" NoModify 1
  WriteRegDWORD HKCU "${UNINSTALL}" NoRepair 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNINSTALL}" EstimatedSize "$0"
SectionEnd

Section Uninstall
  !insertmacro RemoveApp
  Delete "$SMPROGRAMS\BVE-9100.lnk"
  Delete "$DESKTOP\BVE-9100.lnk"
  DeleteRegKey HKCU "${UNINSTALL}"
SectionEnd
