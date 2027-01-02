; Pelago installer progress UI and post-unpack verification hook.
; The C# helper (PelagoSetup.exe) is built into the one-click installer only and has
; no install privileges beyond drawing and observing the NSIS stages.
!ifndef BUILD_UNINSTALLER
  ; Language of every installer window. NSIS picks its own from the Windows display language, which
  ; is English on many PCs whose owner reads Chinese (Chinese Windows with an English display, app
  ; in Chinese). Order: the language Pelago itself shows (an update sets PELAGO_SETUP_LANGUAGE, see
  ; src/main/updater/lifecycle/windows-update-setup-language.ts), the Windows display language, the
  ; language Windows was installed in. Runs in .onInit: NSIS loads its texts after that.
  !macro PELAGO_CHOOSE_LANGUAGE
    Push $R0
    Push $R1
    ReadEnvStr $R0 "PELAGO_SETUP_LANGUAGE"
    ClearErrors
    ${If} $R0 == "zh"
      StrCpy $LANGUAGE 2052
    ${ElseIf} $R0 == "zh-Hant"
      StrCpy $LANGUAGE 1028
    ${ElseIf} $R0 == "en"
      StrCpy $LANGUAGE 1033
    ${Else}
      System::Call 'kernel32::GetUserDefaultUILanguage() i .R0'
      IntOp $R0 $R0 & 0xFFFF
      IntOp $R1 $R0 & 0x3FF
      ${If} $R1 != 4
        System::Call 'kernel32::GetSystemDefaultUILanguage() i .R0'
        IntOp $R0 $R0 & 0xFFFF
        IntOp $R1 $R0 & 0x3FF
      ${EndIf}
      ${If} $R1 == 4
        ; Taiwan, Hong Kong, Macao, and Traditional Chinese without a region.
        ${If} $R0 == 1028
        ${OrIf} $R0 == 3076
        ${OrIf} $R0 == 5124
        ${OrIf} $R0 == 31748
          StrCpy $LANGUAGE 1028
        ${Else}
          StrCpy $LANGUAGE 2052
        ${EndIf}
      ${EndIf}
    ${EndIf}
    !ifdef ONE_CLICK
      ; Kept apart: once .onInit is over, NSIS sets $LANGUAGE back to a language it has texts for.
      StrCpy $pelagoLanguage $LANGUAGE
    !endif
    Pop $R1
    Pop $R0
  !macroend

  !ifdef ONE_CLICK
    !define PELAGO_SOURCES "${__FILEDIR__}"
    Var pelagoBanner
    Var pelagoLanguage

    ; Makes the NSIS window see-through (0) or normal (255). It is not hidden here: it must stay the
    ; active window until PelagoSetup.exe is up, or that window could open behind other programs.
    ; PelagoSetup.exe hides it once its own window is on screen. Overwrites $1.
    !macro PELAGO_NSIS_WINDOW_OPACITY ALPHA
      System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -20) i .r1'
      IntOp $1 $1 | 0x80000
      System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -20, i r1)'
      System::Call 'user32::SetLayeredWindowAttributes(p $HWNDPARENT, i 0, i ${ALPHA}, i 2)'
    !macroend

    !macro customInstallBanner
      !insertmacro PELAGO_NSIS_WINDOW_OPACITY 0
      !tempfile PELAGO_BINARY
      !system '"$%SystemRoot%\Microsoft.NET\Framework\v4.0.30319\csc.exe" /nologo /target:winexe /optimize+ /utf8output /codepage:65001 /out:"${PELAGO_BINARY}" /resource:"${PELAGO_SOURCES}\..\..\resources\icon.png",logo "${PELAGO_SOURCES}\PelagoSetup.cs" "${PELAGO_SOURCES}\Seascape.cs"' = 0
      File "/oname=$PLUGINSDIR\PelagoSetup.exe" "${PELAGO_BINARY}"
      !delfile "${PELAGO_BINARY}"
      !undef PELAGO_BINARY

      StrCpy $pelagoBanner ""
      StrCpy $0 "install"
      IfFileExists "$appExe" 0 +2
      StrCpy $0 "update"
      ${If} $pelagoFormerDir != ""
        StrCpy $0 "update"
      ${EndIf}
      System::Call 'kernel32::GetCurrentProcessId() i .r1'
      ; The updater starts this installer in the folder of the old program. The window would inherit
      ; that as its working folder and keep Windows from removing it.
      SetOutPath $TEMP
      ClearErrors
      Exec '"$PLUGINSDIR\PelagoSetup.exe" $1 "${VERSION}" $0 $pelagoLanguage $HWNDPARENT'
      IfErrors pelagoFallback
      StrCpy $1 0
      pelagoWait:
        IfFileExists "$PLUGINSDIR\ui-ready" pelagoReady
        Sleep 25
        IntOp $1 $1 + 1
        IntCmp $1 80 pelagoFallback pelagoWait pelagoFallback
      pelagoFallback:
        ; Without our window the standard one must be visible.
        !insertmacro PELAGO_NSIS_WINDOW_OPACITY 255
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
      !ifmacrodef PELAGO_RETIRE_FORMER_INSTALL
        !insertmacro PELAGO_RETIRE_FORMER_INSTALL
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
