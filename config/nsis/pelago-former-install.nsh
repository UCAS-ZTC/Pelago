; Takes over from Pelago up to 0.2.24 and keeps away from an original Orca.
;
; Up to 0.2.24 Pelago for Windows was "Orca.exe" with the appId com.stablyai.orca. It therefore had
; the registration AND the default folder (%LOCALAPPDATA%\Programs\orca) of the original Orca, and
; each installer replaced the other program. From 0.2.25 Pelago is Pelago.exe with its own appId.
;
; How the two are told apart: by the files in the folder that the shared registration names.
;   - resources\app-update.yml says "repo: Pelago" in every Pelago since 0.0.1 ("repo: orca" in Orca),
;     or resources\bin\pelago.exe is there (Pelago since 0.1.17; Orca never ships it): former Pelago.
;   - the program is gone, but the entry in Windows' list is called "Pelago": what is left of one.
;   - everything else: not ours. Nothing of it is changed.
; Only HKEY_CURRENT_USER is looked at: no Pelago installer ever installed for all users.
;
; Order, so that a stop at any point leaves one working Pelago:
;   other folder (the normal case): unpack the new program beside the former one, verify it, then
;     delete the former Orca.exe. That is the turning point: if it cannot be deleted, the new files
;     go and the former Pelago stays as it was. After it nothing can fail the update any more.
;   same folder (the user chose a folder of their own): the normal backup and rollback of
;     pelago-upgrade-rollback.nsh, which also knows the former program name.
; The former uninstaller is never started, and no folder with data is touched.

!ifndef PELAGO_FORMER_INSTALL_NSH
!define PELAGO_FORMER_INSTALL_NSH

; Names of its own, or a real Orca and Pelago would overwrite each other's "Open with" entries.
!define /ifndef MARKDOWN_PROGID "Pelago.Markdown"
!define /ifndef TABULAR_PROGID "Pelago.Tabular"

; electron-builder's GUID (UUID v5) of com.stablyai.orca; pelago-former-install.test.ts recomputes it.
!define /ifndef PELAGO_FORMER_INSTALL_KEY "Software\2b325ec9-0ed1-575f-ad70-e08307aee879"
!define /ifndef PELAGO_FORMER_UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\2b325ec9-0ed1-575f-ad70-e08307aee879"
!define PELAGO_FORMER_EXE "Orca.exe"
; In the registration of the new program: a former folder that could not be removed completely.
!define PELAGO_LEFTOVER_VALUE "FormerFolder"

!ifndef BUILD_UNINSTALLER
  ; Folder of a former Pelago, or "". It can be $INSTDIR itself.
  Var /GLOBAL pelagoFormerDir
  ; "1": the shared registration in HKCU belongs to that former Pelago.
  Var /GLOBAL pelagoFormerRegistered
  Var /GLOBAL pelagoFormerShortcutName
  ; "1": $INSTDIR holds a former Pelago, which is replaced in place.
  Var /GLOBAL pelagoReplacesFormer
  ; Main program in $INSTDIR or its backup: Pelago.exe, or Orca.exe of a former Pelago.
  Var /GLOBAL pelagoOldExe
  ; The former Orca.exe whose links are being moved to $appExe, and its folder.
  Var /GLOBAL pelagoGoneExe
  Var /GLOBAL pelagoGoneDir
  ; What is left of a former Pelago from this or an earlier update, or "".
  Var /GLOBAL pelagoLeftoverDir

  ; $INSTDIR is checked by the including macro; this covers a former Pelago in another folder.
  !macro PELAGO_CHECK_FORMER_RUNNING
    Call PelagoCheckFormerRunning
  !macroend

  ; After the new files were verified, before anything is registered.
  !macro PELAGO_RETIRE_FORMER_INSTALL
    Call PelagoRetireFormerInstall
    ; New shortcuts take this as their "Start in" folder.
    SetOutPath $INSTDIR
    ; The shortcuts were moved to the new program. Keep them, and keep a deleted one deleted on an
    ; update, instead of making new ones.
    ${If} $pelagoFormerDir != ""
    ${AndIf} $pelagoFormerShortcutName == "${SHORTCUT_NAME}"
      ${If} ${isUpdated}
      ${OrIf} ${FileExists} "$newStartMenuLink"
        StrCpy $keepShortcuts "true"
      ${EndIf}
    ${EndIf}
  !macroend

  ; After the new program was registered.
  !macro PELAGO_FORGET_FORMER_INSTALL
    Call PelagoForgetFormerInstall
  !macroend

  !macro PELAGO_RETIRE_PROGID PROGID EXT1 EXT2 EXT3
    Push "Software\Classes\${PROGID}\shell\open\command"
    Call PelagoRepointValue
    Pop $R0
    ${If} $R0 == "1"
      ; Somebody's default program keeps working under its former name; otherwise the name goes, or
      ; "Open with" would show Pelago twice.
      StrCpy $R1 "0"
      !insertmacro PELAGO_IS_DEFAULT_PROGID "${EXT1}" "${PROGID}" $R1
      !insertmacro PELAGO_IS_DEFAULT_PROGID "${EXT2}" "${PROGID}" $R1
      !insertmacro PELAGO_IS_DEFAULT_PROGID "${EXT3}" "${PROGID}" $R1
      ${If} $R1 == "1"
        Push "Software\Classes\${PROGID}\DefaultIcon"
        Call PelagoRepointValue
        Pop $R0
      ${Else}
        DeleteRegKey HKCU "Software\Classes\${PROGID}"
        DeleteRegValue HKCU "Software\Classes\${EXT1}\OpenWithProgids" "${PROGID}"
        DeleteRegValue HKCU "Software\Classes\${EXT2}\OpenWithProgids" "${PROGID}"
        DeleteRegValue HKCU "Software\Classes\${EXT3}\OpenWithProgids" "${PROGID}"
      ${EndIf}
      DeleteRegValue HKCU "Software\Classes\Applications\${PELAGO_FORMER_EXE}\SupportedTypes" "${EXT1}"
      DeleteRegValue HKCU "Software\Classes\Applications\${PELAGO_FORMER_EXE}\SupportedTypes" "${EXT2}"
      DeleteRegValue HKCU "Software\Classes\Applications\${PELAGO_FORMER_EXE}\SupportedTypes" "${EXT3}"
      ClearErrors
    ${EndIf}
  !macroend

  ; Sets OUT to "1" when the user made PROGID the default for EXT. Overwrites $R2.
  !macro PELAGO_IS_DEFAULT_PROGID EXT PROGID OUT
    ReadRegStr $R2 HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\${EXT}\UserChoice" "ProgId"
    ${If} $R2 == "${PROGID}"
      StrCpy ${OUT} "1"
    ${EndIf}
    ; Where newer Windows 11 keeps it.
    ReadRegStr $R2 HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\${EXT}\UserChoiceLatest\ProgId" "ProgId"
    ${If} $R2 == "${PROGID}"
      StrCpy ${OUT} "1"
    ${EndIf}
  !macroend

  ; Inserted by customHeader, after the functions of pelago-upgrade-rollback.nsh it builds on.
  !macro PELAGO_FORMER_INSTALL_FUNCTIONS
    ; Stack in: folder. Returns "1" if its files are those of a Pelago.
    Function PelagoHoldsPelagoFiles
      Exch $R0
      Push $R1
      Push $R2
      Push $R3
      !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$R0\resources\bin\pelago.exe" $R3
      ${If} $R3 != "1"
        ClearErrors
        FileOpen $R1 "$R0\resources\app-update.yml" r
        ${IfNot} ${Errors}
          ${Do}
            ClearErrors
            FileRead $R1 $R2
            ${If} ${Errors}
              ${ExitDo}
            ${EndIf}
            ${If} $R2 == "repo: Pelago$\n"
            ${OrIf} $R2 == "repo: Pelago$\r$\n"
            ${OrIf} $R2 == "repo: Pelago"
              StrCpy $R3 "1"
              ${ExitDo}
            ${EndIf}
          ${Loop}
          FileClose $R1
        ${EndIf}
        ClearErrors
      ${EndIf}
      StrCpy $R0 $R3
      Pop $R3
      Pop $R2
      Pop $R1
      Exch $R0
    FunctionEnd

    ; Stack in: path. Returns it without trailing backslashes (a drive root keeps its own).
    Function PelagoTrimFolder
      Exch $R0
      Push $R1
      ${Do}
        StrLen $R1 $R0
        ${If} $R1 <= 3
          ${ExitDo}
        ${EndIf}
        StrCpy $R1 $R0 1 -1
        ${If} $R1 != "\"
          ${ExitDo}
        ${EndIf}
        StrCpy $R0 $R0 -1
      ${Loop}
      Pop $R1
      Exch $R0
    FunctionEnd

    ; Returns the folder for programs of this user, as electron-builder's multiUser.nsh finds it.
    Function PelagoUserProgramsFolder
      Push $R0
      Push $R1
      Push $R2
      StrCpy $R0 "$LOCALAPPDATA\Programs"
      StrCpy $R2 0
      System::Call 'SHELL32::SHGetKnownFolderPath(g "{5CD7AEE2-2219-4A67-B85D-6C9CE15660CB}", i 0x8000, p 0, *p .R2) i .R1'
      ${If} $R1 == 0
        System::Call 'KERNEL32::lstrcpynW(w .R0, p R2, i ${NSIS_MAX_STRLEN}) p'
      ${EndIf}
      ${If} $R2 != 0
        System::Call 'OLE32::CoTaskMemFree(p R2)'
      ${EndIf}
      Pop $R2
      Pop $R1
      Exch $R0
    FunctionEnd

    ; Sets $pelagoFormerDir and $pelagoFormerRegistered, and chooses $INSTDIR so that Pelago is never
    ; put into the folder that belongs to an original Orca. Runs in .onInit and changes nothing.
    Function PelagoFindFormerInstall
      Push $R0
      Push $R1
      Push $R2
      Push $R3
      Push $R4
      Push $R5
      StrCpy $pelagoFormerDir ""
      StrCpy $pelagoFormerRegistered "0"
      StrCpy $pelagoReplacesFormer "0"
      StrCpy $pelagoOldExe "${APP_EXECUTABLE_FILENAME}"
      StrCpy $pelagoGoneExe ""
      StrCpy $pelagoGoneDir ""
      ReadRegStr $pelagoLeftoverDir HKCU "${INSTALL_REGISTRY_KEY}" "${PELAGO_LEFTOVER_VALUE}"

      Call PelagoUserProgramsFolder
      Pop $R5
      ; Registered in HKCU.
      ReadRegStr $R0 HKCU "${PELAGO_FORMER_INSTALL_KEY}" "InstallLocation"
      ReadRegStr $R1 HKCU "${PELAGO_FORMER_UNINSTALL_KEY}" "DisplayName"
      ReadRegStr $pelagoFormerShortcutName HKCU "${PELAGO_FORMER_INSTALL_KEY}" "ShortcutName"
      ${If} $pelagoFormerShortcutName == ""
        StrCpy $pelagoFormerShortcutName "${SHORTCUT_NAME}"
      ${EndIf}
      Push $R0
      Call PelagoTrimFolder
      Pop $R0
      StrLen $R2 $R0
      ${If} $R2 > 3
        Push $R0
        Call PelagoHoldsPelagoFiles
        Pop $R3
        !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$R0\${PELAGO_FORMER_EXE}" $R4
        ${If} $R3 != "1"
        ${AndIf} $R4 != "1"
        ${AndIf} $R1 == "${PRODUCT_NAME}"
          StrCpy $R3 "1"
        ${EndIf}
        ${If} $R3 == "1"
          StrCpy $pelagoFormerDir $R0
          StrCpy $pelagoFormerRegistered "1"
        ${Else}
          !insertmacro PELAGO_LOG "other_program_kept dir=$R0 name=$R1"
        ${EndIf}
      ${ElseIf} $R1 == "${PRODUCT_NAME}"
        ; Only the entry in Windows' list is left.
        StrCpy $pelagoFormerRegistered "1"
      ${EndIf}

      ; Not registered (any more), but still in the former default folder.
      ${If} $pelagoFormerDir == ""
        Push "$R5\${APP_FILENAME}"
        Call PelagoHoldsPelagoFiles
        Pop $R3
        !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$R5\${APP_FILENAME}\${PELAGO_FORMER_EXE}" $R4
        ${If} $R3 == "1"
        ${AndIf} $R4 == "1"
          StrCpy $pelagoFormerDir "$R5\${APP_FILENAME}"
        ${EndIf}
      ${EndIf}

      Push $INSTDIR
      Call PelagoTrimFolder
      Pop $R0
      ${If} $R0 == "$R5\${APP_FILENAME}"
        ; The default of this installer and of the former Pelago, but also of an original Orca.
        StrCpy $INSTDIR "$R5\${PRODUCT_NAME}"
        ReadRegStr $R1 HKCU "${INSTALL_REGISTRY_KEY}" "InstallLocation"
        ${If} $R1 == ""
        ${AndIf} $pelagoFormerDir != ""
        ${AndIf} $pelagoFormerDir != $R0
        ${AndIf} ${FileExists} "$pelagoFormerDir\*.*"
          ; The user had Pelago in a folder of their own: stay there.
          StrCpy $INSTDIR $pelagoFormerDir
        ${EndIf}
      ${Else}
        !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$R0\${PELAGO_FORMER_EXE}" $R4
        ${If} $R4 == "1"
          Push $R0
          Call PelagoHoldsPelagoFiles
          Pop $R3
          ${If} $R3 != "1"
            !insertmacro PELAGO_LOG "other_program_in_instdir dir=$R0"
            StrCpy $INSTDIR "$R5\${PRODUCT_NAME}"
          ${Else}
            StrCpy $pelagoReplacesFormer "1"
          ${EndIf}
        ${EndIf}
      ${EndIf}
      ${If} $INSTDIR == $pelagoFormerDir
        StrCpy $pelagoReplacesFormer "1"
      ${EndIf}
      !insertmacro PELAGO_LOG "former_install dir=$pelagoFormerDir registered=$pelagoFormerRegistered inPlace=$pelagoReplacesFormer"

      ClearErrors
      Pop $R5
      Pop $R4
      Pop $R3
      Pop $R2
      Pop $R1
      Pop $R0
    FunctionEnd

    ; Stack in: folder. Returns "1" and sets $pelagoOldExe if it holds a main program of Pelago.
    ; Only for $INSTDIR and its backups, which are never those of an original Orca.
    Function PelagoFindMainExe
      Exch $R0
      Push $R1
      StrCpy $pelagoOldExe "${APP_EXECUTABLE_FILENAME}"
      !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$R0\${APP_EXECUTABLE_FILENAME}" $R1
      ${If} $R1 != "1"
        !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$R0\${PELAGO_FORMER_EXE}" $R1
        ${If} $R1 == "1"
          StrCpy $pelagoOldExe "${PELAGO_FORMER_EXE}"
        ${EndIf}
      ${EndIf}
      StrCpy $R0 $R1
      Pop $R1
      Exch $R0
    FunctionEnd

    Function PelagoCheckFormerRunning
      ${If} $pelagoFormerDir != ""
      ${AndIf} $pelagoFormerDir != $INSTDIR
        !insertmacro ORCA_CHECK_RUNNING_UNDER $pelagoFormerDir
      ${EndIf}
    FunctionEnd

    ; Deletes the program files of a Pelago and nothing else: a file the user put beside them stays.
    ; Same names as src/main/updater/lifecycle/windows-update-install-directory.ts.
    ; Stack in: folder. Returns "1" if nothing of the program is left.
    Function PelagoRemoveProgramFiles
      Exch $R0
      Push $R1
      Push $R2
      Push $R3
      Push $R4
      Push $R5
      StrCpy $R5 "1"
      SetOutPath $TEMP
      Push "$R0\${PELAGO_FORMER_EXE}"
      Call PelagoDeleteFileWithRetry
      Pop $R1
      ${If} $R1 != "1"
        StrCpy $R5 "0"
      ${EndIf}
      Push "$R0\resources"
      Call PelagoDeleteTreeWithRetry
      Pop $R1
      ${If} $R1 != "1"
        StrCpy $R5 "0"
      ${EndIf}
      Push "$R0\locales"
      Call PelagoDeleteTreeWithRetry
      Pop $R1
      ${If} $R1 != "1"
        StrCpy $R5 "0"
      ${EndIf}
      ClearErrors
      FindFirst $R2 $R3 "$R0\*.*"
      ${DoUntil} $R3 == ""
        StrCpy $R4 "0"
        StrCpy $R1 $R3 "" -4
        ${If} $R1 == ".dll"
        ${OrIf} $R1 == ".pak"
        ${OrIf} $R3 == "${APP_EXECUTABLE_FILENAME}"
        ${OrIf} $R3 == "Uninstall Orca.exe"
        ${OrIf} $R3 == "Uninstall Pelago.exe"
        ${OrIf} $R3 == "icudtl.dat"
        ${OrIf} $R3 == "LICENSE.electron.txt"
        ${OrIf} $R3 == "LICENSES.chromium.html"
        ${OrIf} $R3 == "snapshot_blob.bin"
        ${OrIf} $R3 == "v8_context_snapshot.bin"
        ${OrIf} $R3 == "vk_swiftshader_icd.json"
        ${OrIf} $R3 == "uninstallerIcon.ico"
          StrCpy $R4 "1"
        ${EndIf}
        ${If} $R4 == "1"
          Push "$R0\$R3"
          Call PelagoDeleteFileWithRetry
          Pop $R1
          ${If} $R1 != "1"
            StrCpy $R5 "0"
          ${EndIf}
        ${EndIf}
        ClearErrors
        FindNext $R2 $R3
        ${If} ${Errors}
          ${ExitDo}
        ${EndIf}
      ${Loop}
      FindClose $R2
      ; Only when empty.
      RMDir "$R0"
      ClearErrors
      StrCpy $R0 $R5
      Pop $R5
      Pop $R4
      Pop $R3
      Pop $R2
      Pop $R1
      Exch $R0
    FunctionEnd

    ; Stack in: shortcut that starts $pelagoGoneExe. Gives it $appExe; its name, arguments, hotkey and
    ; an icon of the user's own stay.
    Function PelagoRelinkShortcut
      Exch $R5
      Push $R0
      Push $R1
      Push $R2
      Push $R3
      Push $R4
      System::Call 'ole32::CoCreateInstance(g "${ORCA_CLSID_SHELL_LINK}", p 0, i 1, g "${ORCA_IID_SHELL_LINK_W}", *p .R1) i .R0'
      ${If} $R0 == 0
        System::Call '$R1->0(g "${ORCA_IID_PERSIST_FILE}", *p .R2) i .R0'
        ${If} $R0 == 0
          System::Call '$R2->5(w R5, i 0) i .R0'
          ${If} $R0 == 0
            ; IShellLinkW: SetPath, SetWorkingDirectory, GetIconLocation, SetIconLocation.
            System::Call '$R1->20(w "$appExe") i .R0'
            System::Call '$R1->9(w "$INSTDIR")'
            System::Call '$R1->16(w .R3, i ${NSIS_MAX_STRLEN}, *i .R4)'
            StrCpy $R4 $R3 "" -9
            ${If} $R3 == ""
            ${OrIf} $R4 == "\${PELAGO_FORMER_EXE}"
              System::Call '$R1->17(w "$appExe", i 0)'
            ${EndIf}
            ${If} $R0 == 0
              System::Call '$R2->6(w R5, i 1) i .R0'
            ${EndIf}
          ${EndIf}
          System::Call '$R2->2()'
        ${EndIf}
        System::Call '$R1->2()'
      ${EndIf}
      WinShell::SetLnkAUMI "$R5" "${APP_ID}"
      !insertmacro PELAGO_LOG "shortcut_moved link=$R5 result=$R0"
      ClearErrors
      Pop $R4
      Pop $R3
      Pop $R2
      Pop $R1
      Pop $R0
      Pop $R5
    FunctionEnd

    ; Stack in: folder. Moves every shortcut in it that starts $pelagoGoneExe to $appExe.
    Function PelagoRelinkFolder
      Exch $R9
      Push $R0
      Push $R1
      Push $R2
      Push $R3
      Push $R4
      Push $R5
      Push $R6
      Push $R7
      Push $R8
      ClearErrors
      FindFirst $R7 $R8 "$R9\*.lnk"
      ${DoUntil} $R8 == ""
        StrCpy $R5 "$R9\$R8"
        StrCpy $R6 "0"
        !insertmacro ORCA_READ_SHORTCUT_TARGET $R5 $R4
        ${If} $R4 == $pelagoGoneExe
          StrCpy $R6 "1"
        ${ElseIf} $R8 == "${SHORTCUT_NAME}.lnk"
          ; Windows followed the program into the temporary folder of a former uninstaller.
          StrCpy $R0 $R4 "" -21
          ${If} $R0 == "\old-install\${PELAGO_FORMER_EXE}"
            StrCpy $R6 "1"
          ${EndIf}
        ${EndIf}
        ${If} $R6 == "1"
          ${If} $pelagoFormerShortcutName != "${SHORTCUT_NAME}"
          ${AndIf} $R8 == "$pelagoFormerShortcutName.lnk"
            ; Up to 0.0.5 the shortcut was called Orca; the installer makes new ones named Pelago.
            Delete "$R5"
          ${Else}
            Push $R5
            Call PelagoRelinkShortcut
          ${EndIf}
        ${EndIf}
        ClearErrors
        FindNext $R7 $R8
        ${If} ${Errors}
          ${ExitDo}
        ${EndIf}
      ${Loop}
      FindClose $R7
      ClearErrors
      Pop $R8
      Pop $R7
      Pop $R6
      Pop $R5
      Pop $R4
      Pop $R3
      Pop $R2
      Pop $R1
      Pop $R0
      Pop $R9
    FunctionEnd

    ; Stack in: folder of a former Pelago. Sets what the functions around it work on.
    Function PelagoMoveLinksFrom
      Exch $R0
      StrCpy $pelagoGoneDir $R0
      StrCpy $pelagoGoneExe "$R0\${PELAGO_FORMER_EXE}"
      Push "$DESKTOP"
      Call PelagoRelinkFolder
      Push "$SMPROGRAMS"
      Call PelagoRelinkFolder
      Push "$SMSTARTUP"
      Call PelagoRelinkFolder
      Push "$QUICKLAUNCH"
      Call PelagoRelinkFolder
      Push "$QUICKLAUNCH\User Pinned\TaskBar"
      Call PelagoRelinkFolder
      Push "$QUICKLAUNCH\User Pinned\StartMenu"
      Call PelagoRelinkFolder
      Pop $R0
    FunctionEnd

    Function PelagoRetireFormerInstall
      Push $R0
      ${If} $pelagoFormerDir != ""
      ${AndIf} $pelagoFormerDir != $INSTDIR
        ; It may have been started again while the new files were unpacked.
        Call PelagoCheckFormerRunning
        Push "$pelagoFormerDir\${PELAGO_FORMER_EXE}"
        Call PelagoDeleteFileWithRetry
        Pop $R0
        ${If} $R0 != "1"
          StrCpy $pelagoVerifyFailReason "former_program_in_use"
          Call PelagoPerformRollback
        ${EndIf}
        Push $pelagoFormerDir
        Call PelagoMoveLinksFrom
        Push $pelagoFormerDir
        Call PelagoRemoveProgramFiles
        Pop $R0
        !insertmacro PELAGO_LOG "former_install_removed dir=$pelagoFormerDir complete=$R0"
        ; Left behind by an update that was cut off.
        Push "$pelagoFormerDir${PELAGO_BACKUP_SUFFIX}"
        Call PelagoDeleteTreeWithRetry
        Pop $R0
        Push "$pelagoFormerDir${PELAGO_BACKUP_TMP_SUFFIX}"
        Call PelagoDeleteTreeWithRetry
        Pop $R0
      ${EndIf}
      ${If} $pelagoReplacesFormer == "1"
        ; Already gone, unless $INSTDIR is a place for which no backup could be made.
        Delete "$INSTDIR\${PELAGO_FORMER_EXE}"
        Delete "$INSTDIR\Uninstall Orca.exe"
        Push $INSTDIR
        Call PelagoMoveLinksFrom
      ${EndIf}
      ClearErrors
      Pop $R0
    FunctionEnd

    ; Stack in: key below HKCU. If its default value starts with $pelagoGoneExe, puts $appExe there.
    ; Returns "1" if it did.
    Function PelagoRepointValue
      Exch $R0
      Push $R1
      Push $R2
      Push $R3
      Push $R4
      ReadRegStr $R1 HKCU "$R0" ""
      StrCpy $R2 ""
      StrCpy $R3 $R1 1
      ${If} $R3 == '"'
        StrCpy $R2 '"'
        StrCpy $R1 $R1 "" 1
      ${EndIf}
      StrLen $R3 $pelagoGoneExe
      StrCpy $R4 $R1 $R3
      ${If} $R4 == $pelagoGoneExe
        StrCpy $R1 $R1 "" $R3
        WriteRegStr HKCU "$R0" "" "$R2$appExe$R1"
        StrCpy $R0 "1"
      ${Else}
        StrCpy $R0 "0"
      ${EndIf}
      ClearErrors
      Pop $R4
      Pop $R3
      Pop $R2
      Pop $R1
      Exch $R0
    FunctionEnd

    ; Stack in: folder of a former Pelago. File types, links and the command line.
    Function PelagoForgetFormerFolder
      Exch $R0
      Push $R1
      Push $R2
      StrCpy $pelagoGoneDir $R0
      StrCpy $pelagoGoneExe "$R0\${PELAGO_FORMER_EXE}"
      !insertmacro PELAGO_RETIRE_PROGID "Orca.Markdown" ".md" ".markdown" ".mdx"
      !insertmacro PELAGO_RETIRE_PROGID "Orca.Tabular" ".csv" ".tsv" ".tsv"
      Push "Software\Classes\Applications\${PELAGO_FORMER_EXE}\shell\open\command"
      Call PelagoRepointValue
      Pop $R0
      ; The app registers pelago:// itself, but only when it is started.
      Push "Software\Classes\pelago\shell\open\command"
      Call PelagoRepointValue
      Pop $R0
      Push "Software\Classes\orca\shell\open\command"
      Call PelagoRepointValue
      Pop $R0
      ${If} $pelagoGoneDir != $INSTDIR
        !insertmacro ORCA_REPLACE_USER_PATH_ENTRY "$pelagoGoneDir\resources\bin" "$INSTDIR\resources\bin"
      ${EndIf}
      Pop $R2
      Pop $R1
      Pop $R0
    FunctionEnd

    Function PelagoForgetFormerInstall
      Push $R0
      ${If} $pelagoFormerDir != ""
      ${AndIf} $pelagoFormerDir != $INSTDIR
        Push $pelagoFormerDir
        Call PelagoForgetFormerFolder
      ${EndIf}
      ${If} $pelagoReplacesFormer == "1"
        Push $INSTDIR
        Call PelagoForgetFormerFolder
      ${EndIf}
      ${If} $pelagoFormerRegistered == "1"
        ; An Orca installed in the meantime has written its own folder here.
        ReadRegStr $R0 HKCU "${PELAGO_FORMER_INSTALL_KEY}" "InstallLocation"
        Push $R0
        Call PelagoTrimFolder
        Pop $R0
        ${If} $R0 == $pelagoFormerDir
          DeleteRegKey HKCU "${PELAGO_FORMER_UNINSTALL_KEY}"
          DeleteRegKey HKCU "${PELAGO_FORMER_INSTALL_KEY}"
          !insertmacro PELAGO_LOG "former_registration_removed"
        ${EndIf}
      ${EndIf}
      Call PelagoClearLeftover
      ClearErrors
      Pop $R0
    FunctionEnd

    ; Something (a virus scanner, a terminal standing in it) can hold the former folder or a file in
    ; it. Nothing leads there any more; try again now, and if need be at every later update.
    Function PelagoClearLeftover
      Push $R0
      ${If} $pelagoFormerDir != ""
      ${AndIf} $pelagoFormerDir != $INSTDIR
        StrCpy $pelagoLeftoverDir $pelagoFormerDir
      ${EndIf}
      ${If} $pelagoLeftoverDir != ""
        ReadRegStr $R0 HKCU "${PELAGO_FORMER_INSTALL_KEY}" "InstallLocation"
        Push $R0
        Call PelagoTrimFolder
        Pop $R0
        ${If} $R0 == $pelagoLeftoverDir
        ${OrIf} $pelagoLeftoverDir == $INSTDIR
        ${OrIf} ${FileExists} "$pelagoLeftoverDir\${PELAGO_FORMER_EXE}"
          ; An original Orca was installed there since: not ours any more.
          StrCpy $pelagoLeftoverDir ""
        ${ElseIf} ${FileExists} "$pelagoLeftoverDir\*.*"
          Push $pelagoLeftoverDir
          Call PelagoRemoveProgramFiles
          Pop $R0
          SetOutPath $INSTDIR
        ${EndIf}
      ${EndIf}
      ${If} $pelagoLeftoverDir != ""
      ${AndIf} ${FileExists} "$pelagoLeftoverDir\*.*"
        WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" "${PELAGO_LEFTOVER_VALUE}" $pelagoLeftoverDir
        !insertmacro PELAGO_LOG "former_folder_left dir=$pelagoLeftoverDir"
      ${Else}
        DeleteRegValue HKCU "${INSTALL_REGISTRY_KEY}" "${PELAGO_LEFTOVER_VALUE}"
      ${EndIf}
      ClearErrors
      Pop $R0
    FunctionEnd
  !macroend
!endif

!endif ; PELAGO_FORMER_INSTALL_NSH
