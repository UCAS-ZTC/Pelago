; Pelago Windows transactional upgrade backup, post-install integrity verification,
; and automatic rollback module.
;
; Guarantees:
;   1. Before uninstallOldVersion wipes an existing installation, critical runtime files
;      (Pelago.exe, or Orca.exe up to 0.2.24, resources/, locales/, optional swiftshader/,
;      root DLLs/paks/uninstaller)
;      are staged into a temporary sibling same-volume directory and atomically promoted to
;      <INSTDIR>.pelago-backup (never recursing into userData/app-data or NTFS reparse points).
;      If the sibling parent directory is unwritable, falls back to a persistent writable
;      directory ($LOCALAPPDATA\Pelago-Upgrade-Backup, then $TEMP\Pelago-Upgrade-Backup) —
;      NEVER ephemeral $PLUGINSDIR — so preserved backups survive process exit and crashes.
;   2. Existing install/uninstall registry metadata is snapshotted before uninstallOldVersion.
;   3. Stale leftover backup directories are cleaned safely; crash-recovery backups (sibling
;      or source-matched persistent fallback when $INSTDIR is missing/corrupt) are preserved
;      and adopted across interrupted upgrades.
;   4. After unpacking new files, deterministic integrity verification validates:
;        - $INSTDIR\${APP_EXECUTABLE_FILENAME} (Pelago.exe) non-empty regular file
;        - $INSTDIR\resources\app.asar (or fallback resources\app\package.json) non-empty
;        - $INSTDIR\resources\app.asar.unpacked\out\cli\index.js (or resources\app\out\cli\index.js) non-empty
;        - $INSTDIR\resources\bin\pelago.exe and $INSTDIR\resources\bin\orca.exe non-empty
;        - Simulated failure trigger (/PELAGO_SIMULATE_UPGRADE_VERIFY_FAIL or env = 1)
;   5. On ANY failure: partial corrupt new files are cleaned, the previous installation is
;      restored best-effort (never aborting remaining files/directories if a single file is
;      locked), registry metadata is restored, diagnostics are written to the install log,
;      backup is deleted ONLY after complete verified restoration (otherwise preserved on disk),
;      silent mode (/S) NEVER blocks on a modal MessageBox, interactive mode displays a clear
;      Pelago-branded bilingual error message, and the installer exits with error code 2.
;   6. Only after ALL integrity checks pass is the backup staging directory deleted.

!ifndef PELAGO_UPGRADE_ROLLBACK_NSH_INCLUDED
!define PELAGO_UPGRADE_ROLLBACK_NSH_INCLUDED

!include "LogicLib.nsh"
!include "FileFunc.nsh"

!define PELAGO_BACKUP_SUFFIX ".pelago-backup"
!define PELAGO_BACKUP_TMP_SUFFIX ".pelago-backup.tmp"
!define PELAGO_BACKUP_MARKER ".pelago-backup-ready"
!define PELAGO_BACKUP_SOURCE_FILE ".pelago-backup-source"
!define PELAGO_FALLBACK_BACKUP_SUBDIR "Pelago-Upgrade-Backup"
!define PELAGO_FALLBACK_BACKUP_TMP_SUBDIR "Pelago-Upgrade-Backup.tmp"
!define PELAGO_IO_MAX_RETRIES 10
!define PELAGO_IO_RETRY_SLEEP_MS 250
!define PELAGO_ATTR_DIRECTORY 0x10
!define PELAGO_ATTR_NORMAL 0x80
!define PELAGO_ATTR_REPARSE_POINT 0x400

!ifndef BUILD_UNINSTALLER
  Var /GLOBAL pelagoCleanInstDir
  Var /GLOBAL pelagoBackupDir
  Var /GLOBAL pelagoBackupTmpDir
  Var /GLOBAL pelagoFallbackBackupDir
  Var /GLOBAL pelagoFallbackBackupTmpDir
  Var /GLOBAL pelagoHasBackup
  Var /GLOBAL pelagoBackupAdopted
  Var /GLOBAL pelagoCopyContinueOnError
  Var /GLOBAL pelagoIntegrityVerified
  Var /GLOBAL pelagoVerifyFailReason
  Var /GLOBAL pelagoInstallLogPath
  Var /GLOBAL pelagoRollbackSucceeded

  ; Snapshot of previous installation registry metadata so rollback restores ARP & updater state.
  Var /GLOBAL pelagoRegSnapshotValid
  Var /GLOBAL pelagoRegInstallLocation
  Var /GLOBAL pelagoRegKeepShortcuts
  Var /GLOBAL pelagoRegShortcutName
  Var /GLOBAL pelagoRegMenuDirectory
  Var /GLOBAL pelagoRegDisplayName
  Var /GLOBAL pelagoRegDisplayVersion
  Var /GLOBAL pelagoRegUninstallString
  Var /GLOBAL pelagoRegQuietUninstallString
  Var /GLOBAL pelagoRegDisplayIcon
  Var /GLOBAL pelagoRegPublisher
  Var /GLOBAL pelagoRegComments

  !macro PELAGO_LOG MESSAGE
    Push "${MESSAGE}"
    Call PelagoLogLine
  !macroend

  !macro PELAGO_CHECK_NONEMPTY_FILE PATH OUT
    Push "${PATH}"
    Call PelagoCheckNonEmptyFile
    Pop ${OUT}
  !macroend

  !macro PELAGO_IS_REPARSE_POINT PATH OUT
    Push "${PATH}"
    Call PelagoIsReparsePoint
    Pop ${OUT}
  !macroend

  !macro customHeader
    Function PelagoEnsureLogPath
      Push $R0
      Push $R1
      StrCpy $R1 "0"
      ${If} ${Errors}
        StrCpy $R1 "1"
      ${EndIf}
      ${If} $pelagoInstallLogPath == ""
        ClearErrors
        ReadEnvStr $R0 "PELAGO_INSTALL_LOG"
        ${IfNot} ${Errors}
        ${AndIf} $R0 != ""
          StrCpy $pelagoInstallLogPath $R0
        ${Else}
          StrCpy $pelagoInstallLogPath "$TEMP\pelago-installer.log"
        ${EndIf}
      ${EndIf}
      ClearErrors
      ${If} $R1 == "1"
        SetErrors
      ${EndIf}
      Pop $R1
      Pop $R0
    FunctionEnd

    ; Appends one diagnostic line to $pelagoInstallLogPath + DetailPrint without altering Errors.
    Function PelagoLogLine
      Exch $R0
      Push $R1
      Push $R2
      StrCpy $R2 "0"
      ${If} ${Errors}
        StrCpy $R2 "1"
      ${EndIf}

      DetailPrint "[Pelago] $R0"
      !ifdef LogText
        ${LogText} "[Pelago] $R0"
      !endif
      Call PelagoEnsureLogPath

      ClearErrors
      FileOpen $R1 "$pelagoInstallLogPath" a
      ${IfNot} ${Errors}
        FileSeek $R1 0 END
        FileWrite $R1 "[Pelago v${VERSION}] $R0$\r$\n"
        FileClose $R1
      ${EndIf}

      ClearErrors
      ${If} $R2 == "1"
        SetErrors
      ${EndIf}
      Pop $R2
      Pop $R1
      Pop $R0
    FunctionEnd

    ; Reads the first line of a small marker file, stripping trailing CR/LF. Returns "" on error.
    Function PelagoReadFirstLine
      Exch $R0
      Push $R1
      Push $R2
      Push $R3
      StrCpy $R2 ""
      ClearErrors
      FileOpen $R1 "$R0" r
      ${IfNot} ${Errors}
        FileRead $R1 $R2
        FileClose $R1
        ${Do}
          StrLen $R3 $R2
          ${If} $R3 == 0
            ${ExitDo}
          ${EndIf}
          StrCpy $R3 $R2 1 -1
          ${If} $R3 == "$\r"
          ${OrIf} $R3 == "$\n"
            StrCpy $R2 $R2 -1
          ${Else}
            ${ExitDo}
          ${EndIf}
        ${Loop}
      ${EndIf}
      ClearErrors
      StrCpy $R0 $R2
      Pop $R3
      Pop $R2
      Pop $R1
      Exch $R0
    FunctionEnd

    ; Resolves the persistent fallback backup directory (never ephemeral $PLUGINSDIR).
    ; Prefers optional PELAGO_BACKUP_FALLBACK_ROOT (testing), then $LOCALAPPDATA, then $TEMP.
    Function PelagoResolvePersistentFallbackDirs
      Push $R0
      Push $R1
      StrCpy $R0 ""
      ClearErrors
      ReadEnvStr $R1 "PELAGO_BACKUP_FALLBACK_ROOT"
      ${IfNot} ${Errors}
      ${AndIf} $R1 != ""
        StrCpy $R0 $R1
      ${Else}
        StrCpy $R0 $LOCALAPPDATA
      ${EndIf}

      ; Strip trailing backslash from fallback root.
      ${Do}
        StrLen $R1 $R0
        ${If} $R1 <= 3
          ${ExitDo}
        ${EndIf}
        StrCpy $R1 $R0 1 -1
        ${If} $R1 == "\"
          StrCpy $R0 $R0 -1
        ${Else}
          ${ExitDo}
        ${EndIf}
      ${Loop}

      ${If} $R0 == ""
        StrCpy $R0 $TEMP
      ${EndIf}

      StrCpy $pelagoFallbackBackupDir "$R0\${PELAGO_FALLBACK_BACKUP_SUBDIR}"
      StrCpy $pelagoFallbackBackupTmpDir "$R0\${PELAGO_FALLBACK_BACKUP_TMP_SUBDIR}"
      ClearErrors
      Pop $R1
      Pop $R0
    FunctionEnd

    ; Returns "1" if path exists, is not a directory, is not a reparse point, and size > 0.
    Function PelagoCheckNonEmptyFile
      Exch $R0
      Push $R1
      Push $R2
      Push $R3
      Push $R4
      Push $R5
      StrCpy $R5 "0"
      ${If} $R0 != ""
        System::Alloc 36
        Pop $R1
        ${If} $R1 != 0
          System::Call 'kernel32::GetFileAttributesExW(w R0, i 0, p R1) i .R2'
          ${If} $R2 != 0
            ; WIN32_FILE_ATTRIBUTE_DATA: dwFileAttributes (4), 3xFILETIME (24), nFileSizeHigh (4), nFileSizeLow (4)
            System::Call '*$R1(i .R4, &v24, i .R2, i .R3)'
            IntOp $R4 $R4 & 0x410
            ${If} $R4 == 0
              ${If} $R2 != 0
              ${OrIf} $R3 != 0
                StrCpy $R5 "1"
              ${EndIf}
            ${EndIf}
          ${EndIf}
          System::Free $R1
        ${EndIf}
      ${EndIf}
      StrCpy $R0 $R5
      Pop $R5
      Pop $R4
      Pop $R3
      Pop $R2
      Pop $R1
      Exch $R0
    FunctionEnd

    ; Returns "1" if path exists and has FILE_ATTRIBUTE_REPARSE_POINT (0x400), else "0".
    Function PelagoIsReparsePoint
      Exch $R0
      Push $R1
      StrCpy $R1 "0"
      ${If} $R0 != ""
        System::Call 'kernel32::GetFileAttributesW(w R0) i .R1'
        ${If} $R1 != -1
          IntOp $R1 $R1 & ${PELAGO_ATTR_REPARSE_POINT}
          ${If} $R1 != 0
            StrCpy $R1 "1"
          ${Else}
            StrCpy $R1 "0"
          ${EndIf}
        ${Else}
          StrCpy $R1 "0"
        ${EndIf}
      ${EndIf}
      StrCpy $R0 $R1
      Pop $R1
      Exch $R0
    FunctionEnd

    ; Normalizes $INSTDIR (strips trailing backslashes) and validates it is safe for staging/cleanup.
    ; Returns "1" if safe, "0" if unsafe (empty, drive root, system root, or reparse point).
    Function PelagoNormalizeInstDir
      Push $R0
      Push $R1
      Push $R2
      StrCpy $R0 $INSTDIR
      ${Do}
        StrLen $R1 $R0
        ${If} $R1 <= 3
          ${ExitDo}
        ${EndIf}
        StrCpy $R2 $R0 1 -1
        ${If} $R2 == "\"
          StrCpy $R0 $R0 -1
        ${Else}
          ${ExitDo}
        ${EndIf}
      ${Loop}

      StrCpy $pelagoCleanInstDir ""
      StrLen $R1 $R0
      ${If} $R1 <= 3
        StrCpy $R0 "0"
      ${ElseIf} $R0 == $APPDATA
      ${OrIf} $R0 == $LOCALAPPDATA
      ${OrIf} $R0 == $TEMP
      ${OrIf} $R0 == $PROFILE
      ${OrIf} $R0 == $PROGRAMFILES
      ${OrIf} $R0 == $PROGRAMFILES64
        StrCpy $R0 "0"
      ${Else}
        !insertmacro PELAGO_IS_REPARSE_POINT $R0 $R2
        ${If} $R2 == "1"
          StrCpy $R0 "0"
        ${Else}
          StrCpy $pelagoCleanInstDir $R0
          StrCpy $R0 "1"
        ${EndIf}
      ${EndIf}

      Pop $R2
      Pop $R1
      Exch $R0
    FunctionEnd

    ; Copies one regular file with bounded lock retries; skips reparse points.
    ; Stack in: dst (top), src (second). Returns "1" on success, "0" on failure.
    Function PelagoCopyFileWithRetry
      Exch $R1 ; dst
      Exch
      Exch $R0 ; src
      Push $R2
      Push $R3
      Push $R4

      StrCpy $R4 "0"
      !insertmacro PELAGO_IS_REPARSE_POINT $R0 $R2
      ${If} $R2 == "1"
        ; Never copy symlinks/reparse points into backup or install target.
        StrCpy $R4 "1"
      ${Else}
        StrCpy $R3 0
        ${DoWhile} $R3 < ${PELAGO_IO_MAX_RETRIES}
          System::Call 'kernel32::SetFileAttributesW(w R1, i ${PELAGO_ATTR_NORMAL})'
          System::Call 'kernel32::CopyFileW(w R0, w R1, i 0) i .R2'
          ${If} $R2 != 0
            StrCpy $R4 "1"
            ${ExitDo}
          ${EndIf}
          IntOp $R3 $R3 + 1
          ${If} $R3 < ${PELAGO_IO_MAX_RETRIES}
            Sleep ${PELAGO_IO_RETRY_SLEEP_MS}
          ${EndIf}
        ${Loop}
      ${EndIf}

      StrCpy $R0 $R4
      Pop $R4
      Pop $R3
      Pop $R2
      Exch $R0
      Exch
      Pop $R1
    FunctionEnd

    ; Deletes one regular file (clearing readonly attr) with bounded retries.
    ; Stack in: path. Returns "1" if removed or already absent, "0" on failure.
    Function PelagoDeleteFileWithRetry
      Exch $R0
      Push $R1
      Push $R2
      Push $R3

      StrCpy $R3 "0"
      StrCpy $R2 0
      ${DoWhile} $R2 < ${PELAGO_IO_MAX_RETRIES}
        System::Call 'kernel32::GetFileAttributesW(w R0) i .R1'
        ${If} $R1 == -1
          StrCpy $R3 "1"
          ${ExitDo}
        ${EndIf}
        System::Call 'kernel32::SetFileAttributesW(w R0, i ${PELAGO_ATTR_NORMAL})'
        System::Call 'kernel32::DeleteFileW(w R0) i .R1'
        ${If} $R1 != 0
          StrCpy $R3 "1"
          ${ExitDo}
        ${EndIf}
        IntOp $R2 $R2 + 1
        ${If} $R2 < ${PELAGO_IO_MAX_RETRIES}
          Sleep ${PELAGO_IO_RETRY_SLEEP_MS}
        ${EndIf}
      ${Loop}

      StrCpy $R0 $R3
      Pop $R3
      Pop $R2
      Pop $R1
      Exch $R0
    FunctionEnd

    ; Recursively copies a directory tree safely (no reparse-point traversal, excludes userData/app-data).
    ; When $pelagoCopyContinueOnError == "1" (rollback restore), continues copying remaining files/dirs
    ; best-effort after any locked-file error while still returning "0" so the backup stays preserved.
    ; Stack in: dstDir (top), srcDir (second). Returns "1" if every file succeeded, "0" on any error.
    Function PelagoCopyTreeWithRetry
      Exch $R1 ; dstDir
      Exch
      Exch $R0 ; srcDir
      Push $R2 ; find handle
      Push $R3 ; entry name
      Push $R4 ; attrs / result
      Push $R5 ; src child
      Push $R6 ; dst child
      Push $R7 ; overall ok

      StrCpy $R7 "1"
      System::Call 'kernel32::GetFileAttributesW(w R0) i .R4'
      ${If} $R4 == -1
        StrCpy $R7 "0"
      ${Else}
        IntOp $R5 $R4 & ${PELAGO_ATTR_REPARSE_POINT}
        IntOp $R6 $R4 & ${PELAGO_ATTR_DIRECTORY}
        ${If} $R5 != 0
        ${OrIf} $R6 == 0
          StrCpy $R7 "0"
        ${Else}
          ClearErrors
          CreateDirectory "$R1"
          System::Call 'kernel32::GetFileAttributesW(w R1) i .R4'
          ${If} $R4 == -1
            StrCpy $R7 "0"
          ${Else}
            ClearErrors
            FindFirst $R2 $R3 "$R0\*.*"
            ${IfNot} ${Errors}
              ${Do}
                ${If} $R3 == ""
                  ${ExitDo}
                ${EndIf}
                ${If} $R3 != "."
                ${AndIf} $R3 != ".."
                ${AndIf} $R3 != "${PELAGO_BACKUP_MARKER}"
                ${AndIf} $R3 != "${PELAGO_BACKUP_SOURCE_FILE}"
                  StrCpy $R5 "$R0\$R3"
                  StrCpy $R6 "$R1\$R3"
                  System::Call 'kernel32::GetFileAttributesW(w R5) i .R4'
                  ${If} $R4 != -1
                    Push $R4
                    IntOp $R4 $R4 & ${PELAGO_ATTR_REPARSE_POINT}
                    ${If} $R4 == 0
                      Pop $R4
                      IntOp $R4 $R4 & ${PELAGO_ATTR_DIRECTORY}
                      ${If} $R4 != 0
                        ; Never recursively copy embedded userData/app-data or backup folders.
                        ${If} $R3 != "userData"
                        ${AndIf} $R3 != "app-data"
                        ${AndIf} $R3 != ".pelago-upgrade-backup"
                          Push $R5
                          Push $R6
                          Call PelagoCopyTreeWithRetry
                          Pop $R4
                          ${If} $R4 != "1"
                            StrCpy $R7 "0"
                            ${If} $pelagoCopyContinueOnError != "1"
                              ${ExitDo}
                            ${EndIf}
                          ${EndIf}
                        ${EndIf}
                      ${Else}
                        Push $R5
                        Push $R6
                        Call PelagoCopyFileWithRetry
                        Pop $R4
                        ${If} $R4 != "1"
                          StrCpy $R7 "0"
                          ${If} $pelagoCopyContinueOnError != "1"
                            ${ExitDo}
                          ${EndIf}
                        ${EndIf}
                      ${EndIf}
                    ${Else}
                      Pop $R4
                    ${EndIf}
                  ${EndIf}
                ${EndIf}
                ClearErrors
                FindNext $R2 $R3
                ${If} ${Errors}
                  ${ExitDo}
                ${EndIf}
              ${Loop}
            ${EndIf}
            ${If} $R2 != ""
              FindClose $R2
            ${EndIf}
          ${EndIf}
        ${EndIf}
      ${EndIf}

      StrCpy $R0 $R7
      Pop $R7
      Pop $R6
      Pop $R5
      Pop $R4
      Pop $R3
      Pop $R2
      Exch $R0
      Exch
      Pop $R1
    FunctionEnd

    ; Recursively deletes a directory tree safely without following NTFS reparse points,
    ; clearing read-only attributes and retrying briefly locked files/directories.
    ; Stack in: targetDir. Returns "1" if removed or already absent, "0" on failure.
    Function PelagoDeleteTreeWithRetry
      Exch $R0 ; targetDir
      Push $R1 ; attrs / retry
      Push $R2 ; find handle
      Push $R3 ; entry name
      Push $R4 ; child path
      Push $R5 ; overall ok

      StrCpy $R5 "1"
      StrLen $R1 $R0
      ${If} $R1 <= 3
        StrCpy $R5 "0"
      ${Else}
        System::Call 'kernel32::GetFileAttributesW(w R0) i .R1'
        ${If} $R1 != -1
          Push $R1
          IntOp $R1 $R1 & ${PELAGO_ATTR_REPARSE_POINT}
          ${If} $R1 != 0
            Pop $R1
            ; Remove reparse point link itself without recursing into its target.
            System::Call 'kernel32::RemoveDirectoryW(w R0) i .R1'
            ${If} $R1 == 0
              StrCpy $R5 "0"
            ${EndIf}
          ${Else}
            Pop $R1
            IntOp $R1 $R1 & ${PELAGO_ATTR_DIRECTORY}
            ${If} $R1 == 0
              Push $R0
              Call PelagoDeleteFileWithRetry
              Pop $R5
            ${Else}
              ClearErrors
              FindFirst $R2 $R3 "$R0\*.*"
              ${IfNot} ${Errors}
                ${Do}
                  ${If} $R3 == ""
                    ${ExitDo}
                  ${EndIf}
                  ${If} $R3 != "."
                  ${AndIf} $R3 != ".."
                    StrCpy $R4 "$R0\$R3"
                    System::Call 'kernel32::GetFileAttributesW(w R4) i .R1'
                    ${If} $R1 != -1
                      Push $R1
                      IntOp $R1 $R1 & ${PELAGO_ATTR_REPARSE_POINT}
                      ${If} $R1 != 0
                        Pop $R1
                        System::Call 'kernel32::RemoveDirectoryW(w R4)'
                      ${Else}
                        Pop $R1
                        IntOp $R1 $R1 & ${PELAGO_ATTR_DIRECTORY}
                        ${If} $R1 != 0
                          Push $R4
                          Call PelagoDeleteTreeWithRetry
                          Pop $R1
                          ${If} $R1 != "1"
                            StrCpy $R5 "0"
                          ${EndIf}
                        ${Else}
                          Push $R4
                          Call PelagoDeleteFileWithRetry
                          Pop $R1
                          ${If} $R1 != "1"
                            StrCpy $R5 "0"
                          ${EndIf}
                        ${EndIf}
                      ${EndIf}
                    ${EndIf}
                  ${EndIf}
                  ClearErrors
                  FindNext $R2 $R3
                  ${If} ${Errors}
                    ${ExitDo}
                  ${EndIf}
                ${Loop}
              ${EndIf}
              ${If} $R2 != ""
                FindClose $R2
              ${EndIf}

              StrCpy $R1 0
              ${DoWhile} $R1 < ${PELAGO_IO_MAX_RETRIES}
                System::Call 'kernel32::SetFileAttributesW(w R0, i ${PELAGO_ATTR_NORMAL})'
                System::Call 'kernel32::RemoveDirectoryW(w R0) i .R4'
                ${If} $R4 != 0
                  ${ExitDo}
                ${EndIf}
                System::Call 'kernel32::GetFileAttributesW(w R0) i .R4'
                ${If} $R4 == -1
                  ${ExitDo}
                ${EndIf}
                IntOp $R1 $R1 + 1
                ${If} $R1 < ${PELAGO_IO_MAX_RETRIES}
                  Sleep ${PELAGO_IO_RETRY_SLEEP_MS}
                ${Else}
                  StrCpy $R5 "0"
                ${EndIf}
              ${Loop}
            ${EndIf}
          ${EndIf}
        ${EndIf}
      ${EndIf}

      StrCpy $R0 $R5
      Pop $R5
      Pop $R4
      Pop $R3
      Pop $R2
      Pop $R1
      Exch $R0
    FunctionEnd

    ; Atomically renames a same-volume directory with retries for brief antivirus/indexer locks.
    ; Stack in: dstDir (top), srcDir (second). Returns "1" on success, "0" on failure.
    Function PelagoRenameDirWithRetry
      Exch $R1 ; dstDir
      Exch
      Exch $R0 ; srcDir
      Push $R2
      Push $R3
      Push $R4

      StrCpy $R4 "0"
      StrCpy $R3 0
      ${DoWhile} $R3 < ${PELAGO_IO_MAX_RETRIES}
        System::Call 'kernel32::MoveFileW(w R0, w R1) i .R2'
        ${If} $R2 != 0
          StrCpy $R4 "1"
          ${ExitDo}
        ${EndIf}
        IntOp $R3 $R3 + 1
        ${If} $R3 < ${PELAGO_IO_MAX_RETRIES}
          Sleep ${PELAGO_IO_RETRY_SLEEP_MS}
        ${EndIf}
      ${Loop}

      StrCpy $R0 $R4
      Pop $R4
      Pop $R3
      Pop $R2
      Exch $R0
      Exch
      Pop $R1
    FunctionEnd

    ; Stages critical installation payload from srcInstDir into dstDir:
    ;   - all top-level regular files (main program, root DLLs/paks/dat/bin/ico, Uninstall *.exe)
    ;   - resources/, locales/, and optional swiftshader/ subdirectories
    ; Explicitly excludes arbitrary subdirectories, userData/app-data, and NTFS reparse points.
    ; Honors $pelagoCopyContinueOnError: fail-fast during backup staging ("0"), best-effort during
    ; rollback restore ("1") so one locked file never skips restoring remaining files/subdirectories.
    ; Stack in: dstDir (top), srcInstDir (second). Returns "1" if every item succeeded, "0" otherwise.
    Function PelagoStageInstDirToDir
      Exch $R1 ; dstDir
      Exch
      Exch $R0 ; srcInstDir
      Push $R2 ; find handle
      Push $R3 ; entry name
      Push $R4 ; attrs / status
      Push $R5 ; src child
      Push $R6 ; dst child
      Push $R7 ; overall ok

      StrCpy $R7 "1"
      ClearErrors
      CreateDirectory "$R1"
      System::Call 'kernel32::GetFileAttributesW(w R1) i .R4'
      ${If} $R4 == -1
        StrCpy $R7 "0"
      ${Else}
        ; 1. Copy all regular top-level files (main program, root DLLs, paks, uninstaller, etc.)
        ClearErrors
        FindFirst $R2 $R3 "$R0\*.*"
        ${IfNot} ${Errors}
          ${Do}
            ${If} $R3 == ""
              ${ExitDo}
            ${EndIf}
            ${If} $R3 != "."
            ${AndIf} $R3 != ".."
            ${AndIf} $R3 != "${PELAGO_BACKUP_MARKER}"
            ${AndIf} $R3 != "${PELAGO_BACKUP_SOURCE_FILE}"
              StrCpy $R5 "$R0\$R3"
              StrCpy $R6 "$R1\$R3"
              System::Call 'kernel32::GetFileAttributesW(w R5) i .R4'
              ${If} $R4 != -1
                IntOp $R4 $R4 & 0x410
                ${If} $R4 == 0
                  Push $R5
                  Push $R6
                  Call PelagoCopyFileWithRetry
                  Pop $R4
                  ${If} $R4 != "1"
                    StrCpy $R7 "0"
                    ${If} $pelagoCopyContinueOnError != "1"
                      ${ExitDo}
                    ${EndIf}
                  ${EndIf}
                ${EndIf}
              ${EndIf}
            ${EndIf}
            ClearErrors
            FindNext $R2 $R3
            ${If} ${Errors}
              ${ExitDo}
            ${EndIf}
          ${Loop}
        ${EndIf}
        ${If} $R2 != ""
          FindClose $R2
        ${EndIf}

        ; 2. Copy critical runtime subdirectories if present
        ${If} $R7 == "1"
        ${OrIf} $pelagoCopyContinueOnError == "1"
          StrCpy $R5 "$R0\resources"
          System::Call 'kernel32::GetFileAttributesW(w R5) i .R4'
          ${If} $R4 != -1
            Push $R5
            Push "$R1\resources"
            Call PelagoCopyTreeWithRetry
            Pop $R4
            ${If} $R4 != "1"
              StrCpy $R7 "0"
            ${EndIf}
          ${EndIf}
        ${EndIf}

        ${If} $R7 == "1"
        ${OrIf} $pelagoCopyContinueOnError == "1"
          StrCpy $R5 "$R0\locales"
          System::Call 'kernel32::GetFileAttributesW(w R5) i .R4'
          ${If} $R4 != -1
            Push $R5
            Push "$R1\locales"
            Call PelagoCopyTreeWithRetry
            Pop $R4
            ${If} $R4 != "1"
              StrCpy $R7 "0"
            ${EndIf}
          ${EndIf}
        ${EndIf}

        ${If} $R7 == "1"
        ${OrIf} $pelagoCopyContinueOnError == "1"
          StrCpy $R5 "$R0\swiftshader"
          System::Call 'kernel32::GetFileAttributesW(w R5) i .R4'
          ${If} $R4 != -1
            Push $R5
            Push "$R1\swiftshader"
            Call PelagoCopyTreeWithRetry
            Pop $R4
            ${If} $R4 != "1"
              StrCpy $R7 "0"
            ${EndIf}
          ${EndIf}
        ${EndIf}
      ${EndIf}

      StrCpy $R0 $R7
      Pop $R7
      Pop $R6
      Pop $R5
      Pop $R4
      Pop $R3
      Pop $R2
      Exch $R0
      Exch
      Pop $R1
    FunctionEnd

    ; Removes partial/corrupt new installation payload files from targetInstDir while
    ; leaving unrelated user folders untouched.
    ; Stack in: targetInstDir. Returns "1" on success, "0" if any deletion failed.
    Function PelagoCleanInstDirPayload
      Exch $R0 ; targetInstDir
      Push $R1
      Push $R2
      Push $R3
      Push $R4
      Push $R5

      StrCpy $R5 "1"
      StrLen $R1 $R0
      ${If} $R1 <= 3
        StrCpy $R5 "0"
      ${Else}
        ; Move process working directory out of $INSTDIR before removing subdirectories.
        SetOutPath $TEMP

        ; Remove known runtime subdirectories first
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

        Push "$R0\swiftshader"
        Call PelagoDeleteTreeWithRetry
        Pop $R1
        ${If} $R1 != "1"
          StrCpy $R5 "0"
        ${EndIf}

        ; Remove regular top-level installation files
        ClearErrors
        FindFirst $R2 $R3 "$R0\*.*"
        ${IfNot} ${Errors}
          ${Do}
            ${If} $R3 == ""
              ${ExitDo}
            ${EndIf}
            ${If} $R3 != "."
            ${AndIf} $R3 != ".."
              StrCpy $R4 "$R0\$R3"
              System::Call 'kernel32::GetFileAttributesW(w R4) i .R1'
              ${If} $R1 != -1
                IntOp $R1 $R1 & 0x410
                ${If} $R1 == 0
                  Push $R4
                  Call PelagoDeleteFileWithRetry
                  Pop $R1
                  ${If} $R1 != "1"
                    StrCpy $R5 "0"
                  ${EndIf}
                ${EndIf}
              ${EndIf}
            ${EndIf}
            ClearErrors
            FindNext $R2 $R3
            ${If} ${Errors}
              ${ExitDo}
            ${EndIf}
          ${Loop}
        ${EndIf}
        ${If} $R2 != ""
          FindClose $R2
        ${EndIf}
      ${EndIf}

      StrCpy $R0 $R5
      Pop $R5
      Pop $R4
      Pop $R3
      Pop $R2
      Pop $R1
      Exch $R0
    FunctionEnd

    ; Restores backed-up installation payload from $pelagoBackupDir into $pelagoCleanInstDir
    ; using best-effort copy so a single locked file never prevents restoring all unlocked files
    ; and subdirectories. Keeps $pelagoBackupDir intact unless 100% of files restored cleanly.
    ; Returns "1" if all files restored and core binaries verified non-empty, else "0".
    Function PelagoRestoreBackupToInstDir
      Push $R0
      Push $R1

      StrCpy $R0 "0"
      ${If} $pelagoBackupDir != ""
      ${AndIf} $pelagoCleanInstDir != ""
        StrCpy $pelagoCopyContinueOnError "1"
        Push $pelagoBackupDir
        Push $pelagoCleanInstDir
        Call PelagoStageInstDirToDir
        Pop $R1
        StrCpy $pelagoCopyContinueOnError "0"
        ${If} $R1 == "1"
          !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$pelagoCleanInstDir\$pelagoOldExe" $R1
          ${If} $R1 == "1"
            ; If the backup contained resources\app.asar, also verify it restored non-empty.
            !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$pelagoBackupDir\resources\app.asar" $R1
            ${If} $R1 == "1"
              !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$pelagoCleanInstDir\resources\app.asar" $R1
              ${If} $R1 == "1"
                StrCpy $R0 "1"
              ${EndIf}
            ${Else}
              StrCpy $R0 "1"
            ${EndIf}
          ${EndIf}
        ${EndIf}
      ${EndIf}

      Pop $R1
      Exch $R0
    FunctionEnd

    ; Captures existing install/uninstall registry values before uninstallOldVersion deletes them.
    Function PelagoSnapshotRegistry
      StrCpy $pelagoRegSnapshotValid "0"
      ClearErrors
      ReadRegStr $pelagoRegInstallLocation SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "InstallLocation"
      ReadRegStr $pelagoRegKeepShortcuts SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "KeepShortcuts"
      ReadRegStr $pelagoRegShortcutName SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "ShortcutName"
      ReadRegStr $pelagoRegMenuDirectory SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "MenuDirectory"

      ReadRegStr $pelagoRegDisplayName SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "DisplayName"
      ReadRegStr $pelagoRegDisplayVersion SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion"
      ReadRegStr $pelagoRegUninstallString SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
      ReadRegStr $pelagoRegQuietUninstallString SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "QuietUninstallString"
      ReadRegStr $pelagoRegDisplayIcon SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "DisplayIcon"
      ReadRegStr $pelagoRegPublisher SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "Publisher"
      ReadRegStr $pelagoRegComments SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "Comments"

      ${If} $pelagoRegInstallLocation != ""
      ${OrIf} $pelagoRegUninstallString != ""
        StrCpy $pelagoRegSnapshotValid "1"
      ${EndIf}
      ClearErrors
    FunctionEnd

    ; Restores previously snapshotted registry metadata on rollback.
    Function PelagoRestoreRegistry
      ${If} $pelagoRegSnapshotValid == "1"
        ${If} $pelagoRegInstallLocation != ""
          WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "InstallLocation" $pelagoRegInstallLocation
        ${EndIf}
        ${If} $pelagoRegKeepShortcuts != ""
          WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "KeepShortcuts" $pelagoRegKeepShortcuts
        ${EndIf}
        ${If} $pelagoRegShortcutName != ""
          WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "ShortcutName" $pelagoRegShortcutName
        ${EndIf}
        ${If} $pelagoRegMenuDirectory != ""
          WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "MenuDirectory" $pelagoRegMenuDirectory
        ${Else}
          DeleteRegValue SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "MenuDirectory"
        ${EndIf}

        ${If} $pelagoRegDisplayName != ""
          WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "DisplayName" $pelagoRegDisplayName
        ${EndIf}
        ${If} $pelagoRegDisplayVersion != ""
          WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "DisplayVersion" $pelagoRegDisplayVersion
        ${EndIf}
        ${If} $pelagoRegUninstallString != ""
          WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "UninstallString" $pelagoRegUninstallString
        ${EndIf}
        ${If} $pelagoRegQuietUninstallString != ""
          WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "QuietUninstallString" $pelagoRegQuietUninstallString
        ${EndIf}
        ${If} $pelagoRegDisplayIcon != ""
          WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "DisplayIcon" $pelagoRegDisplayIcon
        ${EndIf}
        ${If} $pelagoRegPublisher != ""
          WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "Publisher" $pelagoRegPublisher
        ${EndIf}
        ${If} $pelagoRegComments != ""
          WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "Comments" $pelagoRegComments
        ${EndIf}
        ${If} $pelagoLeftoverDir != ""
          WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "${PELAGO_LEFTOVER_VALUE}" $pelagoLeftoverDir
        ${EndIf}
        WriteRegDWORD SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "NoModify" 1
        WriteRegDWORD SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "NoRepair" 1
        ClearErrors
      ${EndIf}
    FunctionEnd

    ; Returns "1" if simulated verification failure is requested via env var or CLI flag.
    Function PelagoCheckSimulatedFail
      Push $R0
      Push $R1
      StrCpy $R0 "0"

      ClearErrors
      ReadEnvStr $R1 "PELAGO_SIMULATE_UPGRADE_VERIFY_FAIL"
      ${IfNot} ${Errors}
        ${If} $R1 == "1"
        ${OrIf} $R1 == "true"
          StrCpy $R0 "1"
        ${EndIf}
      ${EndIf}

      ${If} $R0 != "1"
        ClearErrors
        ${GetParameters} $R1
        ${If} $R1 != ""
          Push $R2
          ClearErrors
          ${GetOptions} $R1 "/PELAGO_SIMULATE_UPGRADE_VERIFY_FAIL" $R2
          ${IfNot} ${Errors}
            StrCpy $R0 "1"
          ${EndIf}
          Pop $R2
        ${EndIf}
      ${EndIf}

      ClearErrors
      Pop $R1
      Exch $R0
    FunctionEnd

    ; Executes transactional rollback when verification or uninstall fails.
    Function PelagoPerformRollback
      Push $R0
      Push $R1

      StrCpy $pelagoRollbackSucceeded "0"
      !insertmacro PELAGO_LOG "upgrade_verify_failed reason=$pelagoVerifyFailReason hasBackup=$pelagoHasBackup instdir=$INSTDIR"

      ${If} $pelagoHasBackup == "1"
      ${AndIf} $pelagoBackupDir != ""
        ${If} $pelagoCleanInstDir == ""
          Call PelagoNormalizeInstDir
          Pop $R0
        ${EndIf}

        ${If} $pelagoCleanInstDir != ""
          !insertmacro PELAGO_LOG "rollback_start backupDir=$pelagoBackupDir targetDir=$pelagoCleanInstDir"
          Push $pelagoCleanInstDir
          Call PelagoCleanInstDirPayload
          Pop $R0
          !insertmacro PELAGO_LOG "rollback_clean_partial ok=$R0"

          Call PelagoRestoreBackupToInstDir
          Pop $R1
          ${If} $R1 == "1"
            Call PelagoRestoreRegistry
            StrCpy $pelagoRollbackSucceeded "1"
            !insertmacro PELAGO_LOG "rollback_restore_verified ok=1"

            ; Delete backup directory only AFTER the restored installation is verified intact.
            Push $pelagoBackupDir
            Call PelagoDeleteTreeWithRetry
            Pop $R0
            !insertmacro PELAGO_LOG "rollback_backup_cleanup ok=$R0"
          ${Else}
            ; Even if one locked file prevented a 100% clean copy, restore ARP/InstallLocation
            ; metadata if the main executable is intact on disk, and KEEP the backup preserved.
            !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$pelagoCleanInstDir\$pelagoOldExe" $R0
            ${If} $R0 == "1"
              Call PelagoRestoreRegistry
            ${EndIf}
            !insertmacro PELAGO_LOG "rollback_restore_failed backupPreserved=$pelagoBackupDir"
          ${EndIf}
        ${Else}
          !insertmacro PELAGO_LOG "rollback_skipped_unsafe_instdir backupPreserved=$pelagoBackupDir"
        ${EndIf}
      ${ElseIf} $pelagoFormerDir != ""
      ${AndIf} $pelagoFormerDir != $INSTDIR
        ; The former Pelago in its own folder was not touched, which is as good as a backup; only the
        ; new files have to go.
        Push $INSTDIR
        Call PelagoRemoveProgramFiles
        Pop $R0
        StrCpy $pelagoHasBackup "1"
        StrCpy $pelagoRollbackSucceeded "1"
        !insertmacro PELAGO_LOG "rollback_former_install_kept dir=$pelagoFormerDir cleaned=$R0"
      ${EndIf}

      ; Dismiss Pelago one-click progress window before displaying any modal dialog or exiting.
      !ifmacrodef PELAGO_ABORT_INSTALL_BANNER
        !insertmacro PELAGO_ABORT_INSTALL_BANNER
      !endif

      ; Silent mode (/S) auto-updates must NEVER block on a modal MessageBox.
      ${IfNot} ${Silent}
        ${If} $pelagoHasBackup == "1"
          ${If} $pelagoRollbackSucceeded == "1"
            MessageBox MB_OK|MB_ICONSTOP|MB_TOPMOST|MB_SETFOREGROUND "Pelago update could not be verified and was safely canceled.$\r$\nYour previous Pelago installation has been automatically restored.$\r$\nPlease retry the update or download the latest Pelago installer.$\r$\n$\r$\nPelago 更新校验未通过，已安全取消本次更新。$\r$\n原有的 Pelago 安装已自动恢复，您可以继续使用或重新下载安装包重试。$\r$\n$\r$\nDetails / 详情: $pelagoVerifyFailReason$\r$\nLog / 日志: $pelagoInstallLogPath" /SD IDOK
          ${Else}
            MessageBox MB_OK|MB_ICONSTOP|MB_TOPMOST|MB_SETFOREGROUND "Pelago update failed verification and automatic rollback could not restore all files.$\r$\nA backup of your previous Pelago installation was preserved at:$\r$\n$pelagoBackupDir$\r$\nPlease close any locking apps and re-run the Pelago installer.$\r$\n$\r$\nPelago 更新校验失败且自动回滚未能完整恢复所有文件。$\r$\n旧版本备份已保留在：$pelagoBackupDir$\r$\n请关闭占用程序后重新运行 Pelago 安装包。$\r$\n$\r$\nDetails / 详情: $pelagoVerifyFailReason$\r$\nLog / 日志: $pelagoInstallLogPath" /SD IDOK
          ${EndIf}
        ${Else}
          MessageBox MB_OK|MB_ICONSTOP|MB_TOPMOST|MB_SETFOREGROUND "Pelago installation could not be verified (incomplete or corrupted files).$\r$\nPlease check antivirus interference or re-download the Pelago installer and try again.$\r$\n$\r$\nPelago 安装校验未通过（文件缺失或损坏）。$\r$\n请检查杀毒软件拦截情况或重新下载 Pelago 安装包重试。$\r$\n$\r$\nDetails / 详情: $pelagoVerifyFailReason$\r$\nLog / 日志: $pelagoInstallLogPath" /SD IDOK
        ${EndIf}
      ${EndIf}

      Pop $R1
      Pop $R0
      SetErrorLevel 2
      Quit
    FunctionEnd

    !insertmacro PELAGO_FORMER_INSTALL_FUNCTIONS
  !macroend

  !macro customInit
    StrCpy $pelagoCleanInstDir ""
    StrCpy $pelagoBackupDir ""
    StrCpy $pelagoBackupTmpDir ""
    StrCpy $pelagoFallbackBackupDir ""
    StrCpy $pelagoFallbackBackupTmpDir ""
    StrCpy $pelagoHasBackup "0"
    StrCpy $pelagoBackupAdopted "0"
    StrCpy $pelagoCopyContinueOnError "0"
    StrCpy $pelagoIntegrityVerified "0"
    StrCpy $pelagoVerifyFailReason ""
    StrCpy $pelagoInstallLogPath ""
    StrCpy $pelagoRollbackSucceeded "0"
    StrCpy $pelagoRegSnapshotValid "0"
    StrCpy $pelagoRegInstallLocation ""
    StrCpy $pelagoRegKeepShortcuts ""
    StrCpy $pelagoRegShortcutName ""
    StrCpy $pelagoRegMenuDirectory ""
    StrCpy $pelagoRegDisplayName ""
    StrCpy $pelagoRegDisplayVersion ""
    StrCpy $pelagoRegUninstallString ""
    StrCpy $pelagoRegQuietUninstallString ""
    StrCpy $pelagoRegDisplayIcon ""
    StrCpy $pelagoRegPublisher ""
    StrCpy $pelagoRegComments ""
    !ifmacrodef PELAGO_CHOOSE_LANGUAGE
      !insertmacro PELAGO_CHOOSE_LANGUAGE
    !endif
    Call PelagoEnsureLogPath
    Call PelagoFindFormerInstall
    !insertmacro PELAGO_LOG "init version=${VERSION} language=$LANGUAGE instdir=$INSTDIR"
  !macroend

  ; Stages an atomic same-volume backup of an existing Pelago installation right after
  ; customCheckAppRunning stops active processes and right before uninstallOldVersion runs.
  !macro PELAGO_BEFORE_UNINSTALL_OLD_VERSION
    Push $R0
    Push $R1
    Push $R2

    ${If} $pelagoHasBackup != "1"
      Call PelagoNormalizeInstDir
      Pop $R0
      ${If} $R0 == "1"
        StrCpy $pelagoBackupDir "$pelagoCleanInstDir${PELAGO_BACKUP_SUFFIX}"
        StrCpy $pelagoBackupTmpDir "$pelagoCleanInstDir${PELAGO_BACKUP_TMP_SUFFIX}"
        Call PelagoResolvePersistentFallbackDirs

        ; Always discard any incomplete temporary backup staging directories from an earlier crash.
        Push $pelagoBackupTmpDir
        Call PelagoDeleteTreeWithRetry
        Pop $R1
        Push $pelagoFallbackBackupTmpDir
        Call PelagoDeleteTreeWithRetry
        Pop $R1

        ; Unregistered new files beside a registered former Pelago are an attempt that was cut off,
        ; not an installation to go back to.
        ${If} $pelagoFormerDir != ""
        ${AndIf} $pelagoReplacesFormer != "1"
          ReadRegStr $R1 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" "InstallLocation"
          ${If} $R1 == ""
            Push $pelagoCleanInstDir
            Call PelagoRemoveProgramFiles
            Pop $R1
          ${EndIf}
        ${EndIf}

        ; Check whether $INSTDIR currently has an intact existing installation.
        Push $pelagoCleanInstDir
        Call PelagoFindMainExe
        Pop $R1

        ${If} $R1 != "1"
          ; Crash-recovery case 1: verified sibling backup exists.
          !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$pelagoBackupDir\${PELAGO_BACKUP_MARKER}" $R2
          ${If} $R2 == "1"
            Push $pelagoBackupDir
            Call PelagoFindMainExe
            Pop $R2
            ${If} $R2 == "1"
              StrCpy $pelagoHasBackup "1"
              StrCpy $pelagoBackupAdopted "1"
              !insertmacro PELAGO_LOG "backup_adopted_crash_recovery backupDir=$pelagoBackupDir"
            ${Else}
              Push $pelagoBackupDir
              Call PelagoDeleteTreeWithRetry
              Pop $R2
            ${EndIf}
          ${Else}
            ; Remove stale/incomplete leftover sibling backup folder.
            Push $pelagoBackupDir
            Call PelagoDeleteTreeWithRetry
            Pop $R2
          ${EndIf}

          ; Crash-recovery case 2: verified persistent fallback backup matching this $INSTDIR.
          ${If} $pelagoHasBackup != "1"
          ${AndIf} $pelagoFallbackBackupDir != ""
            !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$pelagoFallbackBackupDir\${PELAGO_BACKUP_MARKER}" $R2
            ${If} $R2 == "1"
              Push $pelagoFallbackBackupDir
              Call PelagoFindMainExe
              Pop $R2
              ${If} $R2 == "1"
                Push "$pelagoFallbackBackupDir\${PELAGO_BACKUP_SOURCE_FILE}"
                Call PelagoReadFirstLine
                Pop $R2
                ${If} $R2 == $pelagoCleanInstDir
                  StrCpy $pelagoBackupDir $pelagoFallbackBackupDir
                  StrCpy $pelagoBackupTmpDir $pelagoFallbackBackupTmpDir
                  StrCpy $pelagoHasBackup "1"
                  StrCpy $pelagoBackupAdopted "1"
                  !insertmacro PELAGO_LOG "backup_adopted_crash_recovery backupDir=$pelagoBackupDir"
                ${EndIf}
              ${EndIf}
            ${EndIf}
          ${EndIf}
        ${Else}
          ; Healthy existing installation detected: snapshot registry and stage an atomic backup.
          Call PelagoSnapshotRegistry

          ; Remove any stale leftover sibling backup directory so the atomic rename target is clear.
          Push $pelagoBackupDir
          Call PelagoDeleteTreeWithRetry
          Pop $R2

          ; Probe sibling same-volume writability; if parent ACL denies writes, fall back to a
          ; persistent writable directory (never ephemeral $PLUGINSDIR).
          ClearErrors
          CreateDirectory "$pelagoBackupTmpDir"
          StrCpy $R1 $pelagoBackupTmpDir
          System::Call 'kernel32::GetFileAttributesW(w R1) i .R2'
          ${If} $R2 == -1
            !insertmacro PELAGO_LOG "backup_sibling_unwritable fallback=$pelagoFallbackBackupDir"
            StrCpy $pelagoBackupDir $pelagoFallbackBackupDir
            StrCpy $pelagoBackupTmpDir $pelagoFallbackBackupTmpDir
            Push $pelagoBackupTmpDir
            Call PelagoDeleteTreeWithRetry
            Pop $R2
            Push $pelagoBackupDir
            Call PelagoDeleteTreeWithRetry
            Pop $R2
            ClearErrors
            CreateDirectory "$pelagoBackupTmpDir"
            StrCpy $R1 $pelagoBackupTmpDir
            System::Call 'kernel32::GetFileAttributesW(w R1) i .R2'
            ${If} $R2 == -1
              ; Secondary persistent fallback under $TEMP (still survives Quit, unlike $PLUGINSDIR).
              StrCpy $pelagoBackupDir "$TEMP\${PELAGO_FALLBACK_BACKUP_SUBDIR}"
              StrCpy $pelagoBackupTmpDir "$TEMP\${PELAGO_FALLBACK_BACKUP_TMP_SUBDIR}"
              StrCpy $pelagoFallbackBackupDir $pelagoBackupDir
              StrCpy $pelagoFallbackBackupTmpDir $pelagoBackupTmpDir
              Push $pelagoBackupTmpDir
              Call PelagoDeleteTreeWithRetry
              Pop $R2
              Push $pelagoBackupDir
              Call PelagoDeleteTreeWithRetry
              Pop $R2
              ClearErrors
              CreateDirectory "$pelagoBackupTmpDir"
            ${EndIf}
          ${EndIf}

          StrCpy $pelagoCopyContinueOnError "0"
          Push $pelagoCleanInstDir
          Push $pelagoBackupTmpDir
          Call PelagoStageInstDirToDir
          Pop $R2

          ; Verify the staged copy itself contains a non-empty main executable before promoting it.
          ${If} $R2 == "1"
            !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$pelagoBackupTmpDir\$pelagoOldExe" $R2
          ${EndIf}

          ${If} $R2 == "1"
            ClearErrors
            FileOpen $R1 "$pelagoBackupTmpDir\${PELAGO_BACKUP_SOURCE_FILE}" w
            ${IfNot} ${Errors}
              FileWrite $R1 "$pelagoCleanInstDir$\r$\n"
              FileClose $R1
            ${Else}
              StrCpy $R2 "0"
            ${EndIf}
          ${EndIf}

          ${If} $R2 == "1"
            ClearErrors
            FileOpen $R1 "$pelagoBackupTmpDir\${PELAGO_BACKUP_MARKER}" w
            ${IfNot} ${Errors}
              FileWrite $R1 "pelago-backup-ready version=${VERSION} source=$pelagoCleanInstDir$\r$\n"
              FileClose $R1
            ${Else}
              StrCpy $R2 "0"
            ${EndIf}
          ${EndIf}

          ${If} $R2 == "1"
            Push $pelagoBackupTmpDir
            Push $pelagoBackupDir
            Call PelagoRenameDirWithRetry
            Pop $R2
          ${EndIf}

          ${If} $R2 == "1"
            StrCpy $pelagoHasBackup "1"
            !insertmacro PELAGO_LOG "backup_staged_ok backupDir=$pelagoBackupDir regSnapshot=$pelagoRegSnapshotValid"
          ${Else}
            ; Fail-closed: abort BEFORE uninstallOldVersion runs so the existing install stays intact.
            Push $pelagoBackupTmpDir
            Call PelagoDeleteTreeWithRetry
            Pop $R1
            StrCpy $pelagoVerifyFailReason "backup_staging_failed"
            !insertmacro PELAGO_LOG "backup_staging_failed_abort_before_uninstall instdir=$pelagoCleanInstDir"
            !ifmacrodef PELAGO_ABORT_INSTALL_BANNER
              !insertmacro PELAGO_ABORT_INSTALL_BANNER
            !endif
            ${IfNot} ${Silent}
              MessageBox MB_OK|MB_ICONSTOP|MB_TOPMOST|MB_SETFOREGROUND "Pelago could not create a safety backup of your existing installation before upgrading.$\r$\nThe upgrade has been safely canceled and your current Pelago installation was not modified.$\r$\nPlease free disk space or close locking programs, then try again.$\r$\n$\r$\nPelago 在更新前无法为当前版本创建安全备份。$\r$\n本次更新已安全取消，您原有的 Pelago 未受影响。$\r$\n请清理磁盘空间或关闭占用程序后重试。$\r$\n$\r$\nLog / 日志: $pelagoInstallLogPath" /SD IDOK
            ${EndIf}
            Pop $R2
            Pop $R1
            Pop $R0
            SetErrorLevel 2
            Quit
          ${EndIf}
        ${EndIf}
      ${EndIf}
    ${EndIf}

    ; electron-builder does not know the registration of a former Pelago, so its uninstallOldVersion
    ; does nothing for it: take the former files out of the shared folder here. The backup is ready.
    ${If} $pelagoReplacesFormer == "1"
    ${AndIf} $pelagoHasBackup == "1"
      Push $INSTDIR
      Call PelagoRemoveProgramFiles
      Pop $R0
      ${If} $R0 != "1"
        StrCpy $pelagoVerifyFailReason "former_files_in_use"
        Call PelagoPerformRollback
      ${EndIf}
    ${EndIf}

    Pop $R2
    Pop $R1
    Pop $R0
  !macroend

  ; Guards against partial failures inside uninstallOldVersion (both SHELL_CONTEXT and per-user twin).
  !macro customUnInstallCheck
    ${If} ${Errors}
      ClearErrors
      !insertmacro PELAGO_LOG "previous_uninstaller_not_launched continuing_with_backup=$pelagoHasBackup"
    ${ElseIf} $R0 != 0
      StrCpy $pelagoVerifyFailReason "previous_uninstall_failed_exit_$R0"
      Call PelagoPerformRollback
    ${EndIf}
  !macroend

  !macro customUnInstallCheckCurrentUser
    !insertmacro customUnInstallCheck
  !macroend

  ; Deterministic post-unpack integrity verification + automatic rollback on any failure.
  !macro PELAGO_POST_INSTALL_VERIFY
    ${If} $pelagoIntegrityVerified != "1"
      Push $R0
      Push $R1
      StrCpy $pelagoVerifyFailReason ""

      ; 1. Main Electron executable ($INSTDIR\Pelago.exe)
      !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$appExe" $R0
      ${If} $R0 != "1"
        StrCpy $pelagoVerifyFailReason "missing_or_empty_exe"
      ${EndIf}

      ; 2. Packaged app archive (resources\app.asar) or unpacked fallback (resources\app\package.json)
      ${If} $pelagoVerifyFailReason == ""
        !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$INSTDIR\resources\app.asar" $R0
        ${If} $R0 != "1"
          !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$INSTDIR\resources\app\package.json" $R1
          ${If} $R1 != "1"
            StrCpy $pelagoVerifyFailReason "missing_or_empty_app_bundle"
          ${EndIf}
        ${EndIf}
      ${EndIf}

      ; 3. Bundled Node CLI entry (resources\app.asar.unpacked\out\cli\index.js or resources\app\out\cli\index.js)
      ${If} $pelagoVerifyFailReason == ""
        !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$INSTDIR\resources\app.asar.unpacked\out\cli\index.js" $R0
        ${If} $R0 != "1"
          !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$INSTDIR\resources\app\out\cli\index.js" $R1
          ${If} $R1 != "1"
            StrCpy $pelagoVerifyFailReason "missing_or_empty_cli_entry"
          ${EndIf}
        ${EndIf}
      ${EndIf}

      ; 4. Bundled Windows CLI launcher shims (resources\bin\pelago.exe and resources\bin\orca.exe)
      ${If} $pelagoVerifyFailReason == ""
        !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$INSTDIR\resources\bin\pelago.exe" $R0
        !insertmacro PELAGO_CHECK_NONEMPTY_FILE "$INSTDIR\resources\bin\orca.exe" $R1
        ${If} $R0 != "1"
        ${OrIf} $R1 != "1"
          StrCpy $pelagoVerifyFailReason "missing_or_empty_cli_launcher"
        ${EndIf}
      ${EndIf}

      ; 5. Automated rollback test hook: /PELAGO_SIMULATE_UPGRADE_VERIFY_FAIL or env var = 1
      ${If} $pelagoVerifyFailReason == ""
        Call PelagoCheckSimulatedFail
        Pop $R0
        ${If} $R0 == "1"
          StrCpy $pelagoVerifyFailReason "simulated_upgrade_verify_failure"
        ${EndIf}
      ${EndIf}

      Pop $R1
      Pop $R0

      ${If} $pelagoVerifyFailReason != ""
        Call PelagoPerformRollback
      ${EndIf}

      StrCpy $pelagoIntegrityVerified "1"
      !insertmacro PELAGO_LOG "upgrade_verify_passed instdir=$INSTDIR"
    ${EndIf}
  !macroend

  ; Commits a verified upgrade by cleanly removing the staged backup directory (sibling & fallback).
  !macro PELAGO_POST_INSTALL_COMMIT
    Push $R0
    ${If} $pelagoIntegrityVerified == "1"
      ${If} $pelagoBackupDir != ""
        Push $pelagoBackupDir
        Call PelagoDeleteTreeWithRetry
        Pop $R0
        !insertmacro PELAGO_LOG "upgrade_commit_backup_cleanup ok=$R0 adopted=$pelagoBackupAdopted backupDir=$pelagoBackupDir"
      ${EndIf}
      ${If} $pelagoBackupTmpDir != ""
        Push $pelagoBackupTmpDir
        Call PelagoDeleteTreeWithRetry
        Pop $R0
      ${EndIf}
      ; Also clean any source-matched persistent fallback backup left over from an earlier run.
      ${If} $pelagoFallbackBackupDir != ""
      ${AndIf} $pelagoFallbackBackupDir != $pelagoBackupDir
        Push "$pelagoFallbackBackupDir\${PELAGO_BACKUP_SOURCE_FILE}"
        Call PelagoReadFirstLine
        Pop $R0
        ${If} $R0 == $pelagoCleanInstDir
          Push $pelagoFallbackBackupDir
          Call PelagoDeleteTreeWithRetry
          Pop $R0
        ${EndIf}
      ${EndIf}
      ${If} $pelagoFallbackBackupTmpDir != ""
      ${AndIf} $pelagoFallbackBackupTmpDir != $pelagoBackupTmpDir
        Push $pelagoFallbackBackupTmpDir
        Call PelagoDeleteTreeWithRetry
        Pop $R0
      ${EndIf}
      StrCpy $pelagoHasBackup "0"
    ${EndIf}
    Pop $R0
  !macroend
!endif

!endif ; PELAGO_UPGRADE_ROLLBACK_NSH_INCLUDED
