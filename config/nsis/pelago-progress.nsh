; Pelago installer progress UI and post-unpack verification hook.
; The C# helper (PelagoSetup.exe) is built into the one-click installer only and has
; no install privileges beyond drawing and observing the NSIS stages.
!ifndef BUILD_UNINSTALLER
  !ifdef ONE_CLICK
    !define PELAGO_SOURCES "${__FILEDIR__}"
    Var pelagoBanner
    !macro customInstallBanner
      !tempfile PELAGO_BINARY
      !system '"$%SystemRoot%\Microsoft.NET\Framework\v4.0.30319\csc.exe" /nologo /target:winexe /optimize+ /utf8output /codepage:65001 /out:"${PELAGO_BINARY}" /resource:"${PELAGO_SOURCES}\..\..\resources\icon.png",logo "${PELAGO_SOURCES}\PelagoSetup.cs" "${PELAGO_SOURCES}\Seascape.cs"' = 0
      File "/oname=$PLUGINSDIR\PelagoSetup.exe" "${PELAGO_BINARY}"
      !delfile "${PELAGO_BINARY}"
      !undef PELAGO_BINARY

      StrCpy $pelagoBanner ""
      StrCpy $0 "install"
      IfFileExists "$appExe" 0 +2
      StrCpy $0 "update"
      System::Call 'kernel32::GetCurrentProcessId() i .r1'
      ClearErrors
      Exec '"$PLUGINSDIR\PelagoSetup.exe" $1 "${VERSION}" $0'
      IfErrors pelagoFallback
      StrCpy $1 0
      pelagoWait:
        IfFileExists "$PLUGINSDIR\ui-ready" pelagoReady
        Sleep 25
        IntOp $1 $1 + 1
        IntCmp $1 80 pelagoFallback pelagoWait pelagoFallback
      pelagoFallback:
        StrCpy $0 ""
        ClearErrors
        Goto pelagoBannerEnd
      pelagoReady:
        FileOpen $1 "$PLUGINSDIR\ui-show" w
        IfErrors pelagoFallback
        FileClose $1
        StrCpy $pelagoBanner "shown"
        StrCpy $0 "shown"
      pelagoBannerEnd:
    !macroend

    !macro PELAGO_WAIT_BANNER_CLOSE
      ; Bound the wait so a blocked UI helper can never stall setup completion or error exit.
      Push $0
      StrCpy $0 0
      ${DoWhile} $0 < 40
        ${If} ${FileExists} "$PLUGINSDIR\ui-closed"
          ${ExitDo}
        ${EndIf}
        Sleep 25
        IntOp $0 $0 + 1
      ${Loop}
      Pop $0
    !macroend

    !macro PELAGO_ABORT_INSTALL_BANNER
      ${If} $pelagoBanner == "shown"
        Push $0
        ClearErrors
        FileOpen $0 "$PLUGINSDIR\ui-abort" w
        ${IfNot} ${Errors}
          FileClose $0
        ${EndIf}
        !insertmacro PELAGO_WAIT_BANNER_CLOSE
        StrCpy $pelagoBanner ""
        ClearErrors
        Pop $0
      ${EndIf}
    !macroend
  !endif

  !macro customInstallStage PHASE
    ; Verify newly unpacked files (and roll back to the previous installation on failure)
    ; BEFORE writing new registry keys, shortcuts, or letting the banner advance to register.
    !if "${PHASE}" == "register"
      !ifmacrodef PELAGO_POST_INSTALL_VERIFY
        !insertmacro PELAGO_POST_INSTALL_VERIFY
      !endif
    !endif
    !ifdef ONE_CLICK
      ${If} $pelagoBanner == "shown"
        Push $0
        ClearErrors
        FileOpen $0 "$PLUGINSDIR\ui-${PHASE}" w
        ${IfNot} ${Errors}
          FileClose $0
        ${EndIf}
        !if "${PHASE}" == "complete"
          !insertmacro PELAGO_WAIT_BANNER_CLOSE
        !endif
        ClearErrors
        Pop $0
      ${EndIf}
    !endif
  !macroend
!endif
