; Windows setup (.exe, NSIS) hooks – see bundle.windows.nsis.installerHooks in tauri.conf.json.
;
; The NSIS installer finds an earlier install by the product name (registry key
; ...\CurrentVersion\Uninstall\<productName>); there is no upgrade code to pin like the MSI's. The app was called
; "Blau Notes" (and "Simple Notes" before that), so without this an update to Notit would install next to the old
; app instead of replacing it. After Notit is installed, this removes such an old install with its own uninstaller,
; silently. Its notes folder (%LOCALAPPDATA%\com.maxaussprung.simplenotes) is not touched: the uninstaller only
; deletes app data when asked to (/DELETEAPPDATA), and this doesn't ask.

!macro NOTIT_REMOVE_OLD_INSTALL OLDNAME
  Push $R0
  Push $R1
  ReadRegStr $R0 SHCTX "Software\Microsoft\Windows\CurrentVersion\Uninstall\${OLDNAME}" "InstallLocation"
  ; Written with quotes around it.
  StrCpy $R1 $R0 1
  ${If} $R1 == '"'
    StrCpy $R0 $R0 "" 1
    StrCpy $R0 $R0 -1
  ${EndIf}
  ${If} $R0 != ""
  ${AndIf} $R0 != $INSTDIR
  ${AndIf} ${FileExists} "$R0\uninstall.exe"
    ; _?= runs the uninstaller in place, so ExecWait really waits for it.
    ExecWait '"$R0\uninstall.exe" /S _?=$R0'
    Delete "$R0\uninstall.exe"
    RMDir "$R0"
  ${EndIf}
  Pop $R1
  Pop $R0
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro NOTIT_REMOVE_OLD_INSTALL "Blau Notes"
  !insertmacro NOTIT_REMOVE_OLD_INSTALL "Simple Notes"
!macroend
