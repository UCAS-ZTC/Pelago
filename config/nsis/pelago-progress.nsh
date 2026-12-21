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

  !macro PELAGO_CHECK_NONEMPTY_FILE PATH OUT
    ; Sets OUT to "1" only when PATH exists, is not a directory, and has non-zero 64-bit size.
    Push $R0
    Push $R1
    Push $R2
    Push $R3
    Push $R4
    StrCpy ${OUT} "0"
    System::Alloc 36
    Pop $R1
    ${If} $R1 != 0
      System::Call 'kernel32::GetFileAttributesExW(w "${PATH}", i 0, p $R1) i .R0'
      ${If} $R0 != 0
        System::Call '*$R1(i .R4, &v24, i .R2, i .R3)'
        IntOp $R4 $R4 & 0x10
        ${If} $R4 == 0
          ${If} $R2 != 0
          ${OrIf} $R3 != 0
            StrCpy ${OUT} "1"
          ${EndIf}
        ${EndIf}
      ${EndIf}
      System::Free $R1
    ${EndIf}
    Pop $R4
    Pop $R3
    Pop $R2
    Pop $R1
    Pop $R0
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

  !macro customInstallStage PHASE
    ; Never let the banner claim success for a missing or truncated installation.
    !if "${PHASE}" == "register"
      Push $1
      Push $2
      Push $3
      Push $4
      !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$appExe" $1
      !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$INSTDIR\resources\app.asar" $2
      !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$INSTDIR\resources\bin\orca.exe" $3
      !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$INSTDIR\resources\bin\pelago.exe" $4
      ${If} $1 != "1"
      ${OrIf} $2 != "1"
      ${OrIf} $3 != "1"
      ${OrIf} $4 != "1"
      ${OrIfNot} ${FileExists} "$INSTDIR\resources\app.asar.unpacked\*.*"
        Pop $4
        Pop $3
        Pop $2
        Pop $1
        ${If} $pelagoBanner == "shown"
          Push $0
          ClearErrors
          FileOpen $0 "$PLUGINSDIR\ui-abort" w
          ${IfNot} ${Errors}
            FileClose $0
          ${EndIf}
          !insertmacro PELAGO_WAIT_BANNER_CLOSE
          ClearErrors
          Pop $0
        ${EndIf}
        MessageBox MB_OK|MB_ICONSTOP "$(decompressionFailed)" /SD IDOK
        SetErrorLevel 2
        Quit
      ${EndIf}
      Pop $4
      Pop $3
      Pop $2
      Pop $1
    !endif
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
  !macroend
!endif
!endif
