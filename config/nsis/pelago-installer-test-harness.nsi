; Pelago Windows Installer Compile (-WX) & Transactional Rollback Verification Harness.
; Compiles the REAL config/nsis/pelago-installer.nsh in three modes:
;   1. Standard installer mode (default): runtime executable for automated rollback tests
;   2. One-click + C# progress banner mode (-DONE_CLICK): verifies PelagoSetup.cs + pelago-progress.nsh
;      (add -DHARNESS_VISIBLE for the build that verify-installer-windows.mjs runs on screen)
;   3. Uninstaller mode (-DBUILD_UNINSTALLER): verifies customUnInstall + uninstaller build under -WX
;
; All registry operations in this harness are strictly scoped to isolated test keys under
; HKCU\Software\PelagoRollbackTestHarness\ so developer/CI environments are never modified.

Unicode true
SetCompressor zlib
RequestExecutionLevel user
!ifdef HARNESS_VISIBLE
  SilentInstall normal
  Page instfiles
!else
  SilentInstall silent
!endif
ShowInstDetails nevershow

!ifndef HARNESS_OUT_FILE
  !error "HARNESS_OUT_FILE must be defined (e.g. -DHARNESS_OUT_FILE=...)"
!endif
OutFile "${HARNESS_OUT_FILE}"

!ifndef PRODUCT_NAME
  !define PRODUCT_NAME "Pelago"
!endif
!ifndef PRODUCT_FILENAME
  !define PRODUCT_FILENAME "Pelago"
!endif
!ifndef APP_EXECUTABLE_FILENAME
  !define APP_EXECUTABLE_FILENAME "Pelago.exe"
!endif
!ifndef APP_FILENAME
  !define APP_FILENAME "orca"
!endif
!ifndef APP_PRODUCT_FILENAME
  !define APP_PRODUCT_FILENAME "Pelago"
!endif
!ifndef APP_PACKAGE_NAME
  !define APP_PACKAGE_NAME "orca"
!endif
!ifndef APP_ID
  !define APP_ID "com.ucasztc.pelago.rollback-test"
!endif
!ifndef APP_DESCRIPTION
  !define APP_DESCRIPTION "Pelago - AI Company OS & Focused Coding Workspace"
!endif
!ifndef SHORTCUT_NAME
  !define SHORTCUT_NAME "Pelago"
!endif
!ifndef UNINSTALL_DISPLAY_NAME
  !define UNINSTALL_DISPLAY_NAME "Pelago"
!endif
!ifndef VERSION
  !define VERSION "0.2.0"
!endif
!ifndef INSTALL_REGISTRY_KEY
  !define INSTALL_REGISTRY_KEY "Software\PelagoRollbackTestHarness\Install"
!endif
!ifndef UNINSTALL_REGISTRY_KEY
  !define UNINSTALL_REGISTRY_KEY "Software\PelagoRollbackTestHarness\Uninstall"
!endif
; Where the harness seeds a Pelago up to 0.2.24 (Orca.exe) or an original Orca.
!define PELAGO_FORMER_INSTALL_KEY "Software\PelagoRollbackTestHarness\FormerInstall"
!define PELAGO_FORMER_UNINSTALL_KEY "Software\PelagoRollbackTestHarness\FormerUninstall"

!include "LogicLib.nsh"
!include "FileFunc.nsh"

; Minimal isUpdated flag macro matching electron-builder's generated header (no nested LogicLib).
!macro _isUpdated _a _b _t _f
  Push $R8
  Push $R9
  ClearErrors
  ${GetParameters} $R8
  ${GetOptions} $R8 "--updated" $R9
  Pop $R9
  Pop $R8
  IfErrors `${_f}` `${_t}`
!macroend
!define isUpdated `"" isUpdated ""`

; LangStrings referenced by orca-process-check.nsh.
LangString appRunning 1033 "${PRODUCT_NAME} is running. Click OK to close it."
LangString appClosing 1033 "Closing running ${PRODUCT_NAME}..."
LangString appCannotBeClosed 1033 "${PRODUCT_NAME} cannot be closed."

; Standard electron-builder installer variables referenced by the included hooks.
Var installMode
!ifndef BUILD_UNINSTALLER
  Var appExe
  Var newStartMenuLink
  Var newDesktopLink
  Var oldShortcutName
  Var keepShortcuts
  Var harnessPayloadMode
  Var harnessSimUninstallFail
  Var harnessRunFullShellHooks
!endif

; Include the REAL Pelago NSIS entry point under test.
!include "${__FILEDIR__}\pelago-installer.nsh"

!ifmacrodef customHeader
  !insertmacro customHeader
!endif

!ifndef BUILD_UNINSTALLER
  ; Helper to write a non-empty or empty test file safely.
  Function HarnessWriteFile
    Exch $R1 ; content
    Exch
    Exch $R0 ; path
    Push $R2
    ClearErrors
    FileOpen $R2 "$R0" w
    ${IfNot} ${Errors}
      ${If} $R1 != ""
        FileWrite $R2 $R1
      ${EndIf}
      FileClose $R2
    ${EndIf}
    Pop $R2
    Pop $R0
    Pop $R1
  FunctionEnd

  ; Simulates electron-builder's uninstallOldVersion wiping $INSTDIR and deleting registry keys.
  Function HarnessSimulateOldUninstall
    Push $R0
    Push $R1
    StrCpy $R0 0
    ${If} $harnessSimUninstallFail == "1"
      ; Simulate a mid-uninstall partial wipe before returning non-zero exit code 5.
      Delete "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      StrCpy $R0 5
    ${Else}
      ; Only wipe if a previous registry entry or existing program existed (upgrade path).
      ReadRegStr $R1 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "InstallLocation"
      ${If} $R1 != ""
      ${OrIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
        SetOutPath $TEMP
        RMDir /r "$INSTDIR\resources"
        RMDir /r "$INSTDIR\locales"
        RMDir /r "$INSTDIR\swiftshader"
        Delete "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
        Delete "$INSTDIR\*.dll"
        Delete "$INSTDIR\*.pak"
        Delete "$INSTDIR\*.dat"
        Delete "$INSTDIR\*.bin"
        Delete "$INSTDIR\Uninstall *.exe"
        DeleteRegKey SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}"
        DeleteRegKey SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}"
      ${EndIf}
    ${EndIf}
    Pop $R1
    Exch $R0
  FunctionEnd

  ; Writes fake v2 installation files according to $harnessPayloadMode.
  Function HarnessUnpackV2Payload
    CreateDirectory "$INSTDIR"
    CreateDirectory "$INSTDIR\resources"
    CreateDirectory "$INSTDIR\resources\bin"
    CreateDirectory "$INSTDIR\locales"

    ; Always drop a v2-only marker file so rollback tests prove partial v2 files are cleaned up.
    Push "$INSTDIR\v2-partial-artifact.dll"
    Push "PELAGO_V2_PARTIAL_MARKER"
    Call HarnessWriteFile

    Push "$INSTDIR\locales\en-US.pak"
    Push "V2_EN_US_PAK"
    Call HarnessWriteFile

    Push "$INSTDIR\locales\zh-CN.pak"
    Push "V2_ZH_CN_PAK"
    Call HarnessWriteFile

    Push "$INSTDIR\ffmpeg.dll"
    Push "V2_FFMPEG_DLL"
    Call HarnessWriteFile

    Push "$INSTDIR\Uninstall Pelago.exe"
    Push "V2_UNINSTALLER_STUB"
    Call HarnessWriteFile

    ${If} $harnessPayloadMode == "corrupt_exe"
      ; 0-byte Pelago.exe (truncated extraction)
      Push "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      Push ""
      Call HarnessWriteFile
    ${Else}
      Push "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      Push "PELAGO_V2_BINARY_PAYLOAD"
      Call HarnessWriteFile
    ${EndIf}

    ${If} $harnessPayloadMode == "unpacked_layout"
      CreateDirectory "$INSTDIR\resources\app"
      CreateDirectory "$INSTDIR\resources\app\out"
      CreateDirectory "$INSTDIR\resources\app\out\cli"
      Push "$INSTDIR\resources\app\package.json"
      Push '{"name":"orca","version":"0.2.0"}'
      Call HarnessWriteFile
      Push "$INSTDIR\resources\app\out\cli\index.js"
      Push "console.log('pelago v2 unpacked cli');"
      Call HarnessWriteFile
    ${Else}
      ${If} $harnessPayloadMode == "corrupt_asar"
        ; 0-byte resources\app.asar
        Push "$INSTDIR\resources\app.asar"
        Push ""
        Call HarnessWriteFile
      ${Else}
        Push "$INSTDIR\resources\app.asar"
        Push "PELAGO_V2_ASAR_ARCHIVE_BYTES"
        Call HarnessWriteFile
      ${EndIf}

      ${If} $harnessPayloadMode != "corrupt_cli"
        CreateDirectory "$INSTDIR\resources\app.asar.unpacked"
        CreateDirectory "$INSTDIR\resources\app.asar.unpacked\out"
        CreateDirectory "$INSTDIR\resources\app.asar.unpacked\out\cli"
        Push "$INSTDIR\resources\app.asar.unpacked\out\cli\index.js"
        Push "console.log('pelago v2 cli');"
        Call HarnessWriteFile
      ${EndIf}
    ${EndIf}

    ${If} $harnessPayloadMode != "corrupt_launcher"
      Push "$INSTDIR\resources\bin\pelago.exe"
      Push "PELAGO_V2_CLI_LAUNCHER"
      Call HarnessWriteFile
      Push "$INSTDIR\resources\bin\orca.exe"
      Push "ORCA_V2_CLI_LAUNCHER"
      Call HarnessWriteFile
    ${Else}
      Push "$INSTDIR\resources\bin\orca.exe"
      Push "ORCA_V2_CLI_LAUNCHER"
      Call HarnessWriteFile
    ${EndIf}
  FunctionEnd
!endif

Function .onInit
  SetRegView 64
  SetShellVarContext current
  StrCpy $installMode "CurrentUser"

  !ifdef BUILD_UNINSTALLER
    WriteUninstaller "$TEMP\pelago-harness-uninstaller.exe"
    SetErrorLevel 0
    Quit
  !else
    ; Match electron-builder multiUser.nsh: resolve /D=... even when path contains spaces.
    ${If} $INSTDIR == ""
      StrCpy $R0 $CMDLINE
      StrLen $R1 $R0
      IntOp $R1 $R1 - 2
      StrCpy $R2 0
      ${Do}
        StrCpy $R3 $R0 3 $R2
        ${If} $R3 == "/D="
        ${OrIf} $R3 == "/d="
          IntOp $R2 $R2 + 3
          StrCpy $INSTDIR $R0 "" $R2
          ; Strip surrounding quotes if a caller quoted /D=...
          StrCpy $R3 $INSTDIR 1
          ${If} $R3 == '"'
            StrCpy $INSTDIR $INSTDIR "" 1
          ${EndIf}
          StrCpy $R3 $INSTDIR 1 -1
          ${If} $R3 == '"'
            StrCpy $INSTDIR $INSTDIR -1
          ${EndIf}
          ${ExitDo}
        ${EndIf}
        IntOp $R2 $R2 + 1
      ${LoopUntil} $R2 > $R1
    ${EndIf}

    StrCpy $newStartMenuLink ""
    StrCpy $newDesktopLink ""
    StrCpy $oldShortcutName ""
    StrCpy $keepShortcuts "false"
    StrCpy $harnessPayloadMode "healthy"
    StrCpy $harnessSimUninstallFail "0"
    StrCpy $harnessRunFullShellHooks "0"

    ClearErrors
    ReadEnvStr $R0 "HARNESS_PAYLOAD"
    ${IfNot} ${Errors}
    ${AndIf} $R0 != ""
      StrCpy $harnessPayloadMode $R0
    ${EndIf}

    ClearErrors
    ReadEnvStr $R0 "HARNESS_SIMULATE_UNINSTALL_FAIL"
    ${IfNot} ${Errors}
    ${AndIf} $R0 == "1"
      StrCpy $harnessSimUninstallFail "1"
    ${EndIf}

    !ifmacrodef customInit
      !insertmacro customInit
    !endif
  !endif
FunctionEnd

Section "install"
  !ifndef BUILD_UNINSTALLER
    InitPluginsDir
    StrCpy $appExe "$INSTDIR\${APP_EXECUTABLE_FILENAME}"

    !ifdef ONE_CLICK
      ${IfNot} ${Silent}
        !ifmacrodef customInstallBanner
          !insertmacro customInstallBanner
        !endif
      ${EndIf}
    !endif

    ; 1. Stop running processes under $INSTDIR\ and stage atomic upgrade backup.
    !insertmacro customCheckAppRunning

    ; 2. Simulate uninstallOldVersion and run customUnInstallCheck.
    Call HarnessSimulateOldUninstall
    Pop $R0
    ClearErrors
    !ifmacrodef customUnInstallCheck
      !insertmacro customUnInstallCheck
    !endif

    ; 3. Unpack stage + fake v2 payload.
    !ifmacrodef customInstallStage
      !insertmacro customInstallStage unpack
    !endif
    !ifdef HARNESS_VISIBLE
      ; Time for verify-installer-windows.mjs to look at the screen.
      Sleep 12000
    !endif
    Call HarnessUnpackV2Payload

    ; 4. Register stage (runs PELAGO_POST_INSTALL_VERIFY -> rolls back on any failure).
    !ifmacrodef customInstallStage
      !insertmacro customInstallStage register
    !endif

    ; 5. Write v2 isolated test registry metadata.
    WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "InstallLocation" "$INSTDIR"
    WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "KeepShortcuts" "true"
    WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "ShortcutName" "${SHORTCUT_NAME}"
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "DisplayName" "${UNINSTALL_DISPLAY_NAME}"
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion" "${VERSION}"
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "UninstallString" '"$INSTDIR\Uninstall Pelago.exe" /currentuser'
    WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall Pelago.exe" /currentuser /S'

    ; 6. Compile-verify full customInstall macro while avoiding HKCU Software\Classes mutation in tests.
    ${If} $harnessRunFullShellHooks == "1"
      !insertmacro customInstall
    ${Else}
      !ifmacrodef PELAGO_POST_INSTALL_VERIFY
        !insertmacro PELAGO_POST_INSTALL_VERIFY
      !endif
      !ifmacrodef PELAGO_FORGET_FORMER_INSTALL
        !insertmacro PELAGO_FORGET_FORMER_INSTALL
      !endif
      !ifmacrodef PELAGO_POST_INSTALL_COMMIT
        !insertmacro PELAGO_POST_INSTALL_COMMIT
      !endif
    ${EndIf}

    !ifmacrodef customInstallStage
      !insertmacro customInstallStage complete
    !endif

    SetErrorLevel 0
    Quit
  !endif
SectionEnd

!ifdef BUILD_UNINSTALLER
  Function un.onInit
    SetShellVarContext current
    StrCpy $installMode "CurrentUser"
  FunctionEnd

  Section "Uninstall"
    !insertmacro customCheckAppRunning
    !insertmacro customUnInstall
  SectionEnd
!endif
