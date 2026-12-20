; Built into the one-click installer only. The helper has no install privileges
; or responsibilities beyond drawing and observing the actual NSIS stages.
!ifdef ONE_CLICK
!ifndef BUILD_UNINSTALLER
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

  !macro customInstallStage PHASE
    ; Never let the banner claim success for a missing installation.
    !if "${PHASE}" == "register"
      ${IfNot} ${FileExists} "$appExe"
      ${OrIfNot} ${FileExists} "$INSTDIR\resources\app.asar"
        MessageBox MB_OK|MB_ICONSTOP "$(decompressionFailed)" /SD IDOK
        SetErrorLevel 2
        Quit
      ${EndIf}
    !endif
    ${If} $pelagoBanner == "shown"
      Push $0
      ClearErrors
      FileOpen $0 "$PLUGINSDIR\ui-${PHASE}" w
      ${IfNot} ${Errors}
        FileClose $0
      ${EndIf}
      !if "${PHASE}" == "complete"
        ; Bound the final acknowledgement. A blocked UI must not block setup.
        StrCpy $0 0
        pelagoFinish:
          IfFileExists "$PLUGINSDIR\ui-closed" pelagoFinished
          Sleep 25
          IntOp $0 $0 + 1
          IntCmp $0 40 pelagoFinished pelagoFinish pelagoFinished
        pelagoFinished:
      !endif
      ClearErrors
      Pop $0
    ${EndIf}
  !macroend
!endif
!endif
