; Included in the Windows installer by electron-builder (nsis.include in electron-builder.yml).
;
; The installer for Windows on Arm holds the arm64 build and no other. electron-builder's own
; processor check only covers an x64 installer on a 32-bit PC, so on an Intel or AMD PC this one
; would remove the copy that is installed and then find nothing to put in its place. It stops
; here instead, before anything is touched. Windows on Arm itself runs either installer.
;
; Not while the uninstaller is being made: that pass runs this same start-up code on the
; computer doing the build, whatever its processor.
!macro preInit
  !ifndef BUILD_UNINSTALLER
    !ifdef APP_ARM64
      !ifndef APP_64
        ${IfNot} ${IsNativeARM64}
          MessageBox MB_OK|MB_ICONSTOP "This installer is for Windows on Arm, and this PC has an Intel or AMD processor. Nothing was changed. Download the x64 installer instead." /SD IDOK
          SetErrorLevel 2
          Quit
        ${EndIf}
      !endif
    !endif
  !endif
!macroend

; Leave an existing handler alone. The separator keeps URL text out of Chromium switches.
!macro customInstall
  ReadRegStr $0 HKCR "hadw\shell\open\command" ""
  ${If} $0 == ""
    WriteRegStr HKCU "Software\Classes\hadw" "" "URL:HA Desktop Widget"
    WriteRegStr HKCU "Software\Classes\hadw" "URL Protocol" ""
    WriteRegStr HKCU "Software\Classes\hadw\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'
  ${EndIf}
!macroend

!macro customUnInstall
  ReadRegStr $0 HKCU "Software\Classes\hadw\shell\open\command" ""
  ${If} $0 == '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'
    DeleteRegKey HKCU "Software\Classes\hadw"
  ${EndIf}
!macroend
