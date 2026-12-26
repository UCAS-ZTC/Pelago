; Optional per-user Windows Explorer folder context menu integration ("Open with Pelago").
; Strictly scoped to HKCU\Software\Classes\Directory\shell\Pelago and
; HKCU\Software\Classes\Directory\Background\shell\Pelago — NEVER writes to HKLM and
; NEVER hijacks default file associations. Cleanly removed on real uninstall.

!ifndef PELAGO_EXPLORER_CONTEXT_MENU_NSH
!define PELAGO_EXPLORER_CONTEXT_MENU_NSH

!include "FileFunc.nsh"

!ifndef BUILD_UNINSTALLER
  !define PELAGO_CTX_MENU_LABEL_EN "Open with ${PRODUCT_NAME}"
  !define PELAGO_CTX_MENU_LABEL_ZH_CN "用 ${PRODUCT_NAME} 打开"
  !define PELAGO_CTX_MENU_LABEL_ZH_TW "以 ${PRODUCT_NAME} 開啟"

  !define PELAGO_CTX_MENU_TASK_EN "Add 'Open with ${PRODUCT_NAME}' to folder context menu"
  !define PELAGO_CTX_MENU_TASK_ZH_CN "在文件夹右键菜单添加「用 ${PRODUCT_NAME} 打开」"
  !define PELAGO_CTX_MENU_TASK_ZH_TW "在資料夾右鍵選單新增「以 ${PRODUCT_NAME} 開啟」"

  ; Resolves localized Explorer menu label and wizard checkbox caption from the user's Windows UI
  ; language without creating extra NSIS language tables (keeps makensis -WX warning-free).
  !macro PELAGO_RESOLVE_CTX_MENU_STRINGS OUT_LABEL OUT_TASK
    Push $R9
    System::Call 'kernel32::GetUserDefaultUILanguage() i .R9'
    ${If} $R9 == 2052
    ${OrIf} $R9 == 4100
      StrCpy ${OUT_LABEL} "${PELAGO_CTX_MENU_LABEL_ZH_CN}"
      StrCpy ${OUT_TASK} "${PELAGO_CTX_MENU_TASK_ZH_CN}"
    ${ElseIf} $R9 == 1028
    ${OrIf} $R9 == 3076
    ${OrIf} $R9 == 5124
      StrCpy ${OUT_LABEL} "${PELAGO_CTX_MENU_LABEL_ZH_TW}"
      StrCpy ${OUT_TASK} "${PELAGO_CTX_MENU_TASK_ZH_TW}"
    ${Else}
      StrCpy ${OUT_LABEL} "${PELAGO_CTX_MENU_LABEL_EN}"
      StrCpy ${OUT_TASK} "${PELAGO_CTX_MENU_TASK_EN}"
    ${EndIf}
    Pop $R9
  !macroend

  ; Optional task checkbox page for interactive non-one-click installers (assisted wizard mode).
  ; Defined strictly inside customPageAfterChangeDir so ONE_CLICK / harness builds have zero
  ; unreferenced functions under makensis -WX.
  !ifndef ONE_CLICK
    !macro customPageAfterChangeDir
      !define PELAGO_HAS_CTX_MENU_PAGE
      !include "nsDialogs.nsh"
      Var /GLOBAL pelagoExplorerContextMenuOptIn
      Var /GLOBAL pelagoCtxMenuDialog
      Var /GLOBAL pelagoCtxMenuCheckbox
      Page custom PelagoExplorerContextMenuPageCreate PelagoExplorerContextMenuPageLeave

      Function PelagoExplorerContextMenuPageCreate
        ${If} $installMode == "all"
          Abort
        ${EndIf}
        nsDialogs::Create 1018
        Pop $pelagoCtxMenuDialog
        ${If} $pelagoCtxMenuDialog == error
          Abort
        ${EndIf}
        Push $R0
        Push $R1
        !insertmacro PELAGO_RESOLVE_CTX_MENU_STRINGS $R0 $R1
        ${NSD_CreateCheckbox} 0 12u 100% 16u "$R1"
        Pop $pelagoCtxMenuCheckbox
        ; Preserve prior per-user opt-in across interactive re-installs.
        ClearErrors
        ReadRegStr $R0 HKCU "Software\Classes\Directory\shell\Pelago" ""
        ${IfNot} ${Errors}
        ${AndIf} $R0 != ""
          ${NSD_Check} $pelagoCtxMenuCheckbox
        ${EndIf}
        Pop $R1
        Pop $R0
        nsDialogs::Show
      FunctionEnd

      Function PelagoExplorerContextMenuPageLeave
        Push $R0
        ${NSD_GetState} $pelagoCtxMenuCheckbox $R0
        ${If} $R0 == ${BST_CHECKED}
          StrCpy $pelagoExplorerContextMenuOptIn "1"
        ${Else}
          StrCpy $pelagoExplorerContextMenuOptIn "0"
        ${EndIf}
        Pop $R0
      FunctionEnd
    !macroend
  !endif

  ; Registers or removes the optional per-user Explorer folder context menu strictly under HKCU.
  ; Opt-in sources (highest priority first):
  ;   1. Explicit CLI flags: /ADD_CONTEXT_MENU, /NO_CONTEXT_MENU, /PELAGO_CONTEXT_MENU=1|0
  ;   2. Wizard checkbox selection ($pelagoExplorerContextMenuOptIn)
  ;   3. Environment override: PELAGO_ADD_CONTEXT_MENU=1|0
  ;   4. Existing HKCU registration preserved & refreshed on upgrade/reinstall.
  !macro PELAGO_INSTALL_EXPLORER_CONTEXT_MENU
    ; Never write per-user HKCU shell keys during an elevated per-machine ($installMode == "all") install.
    ${If} $installMode != "all"
      Push $R0
      Push $R1
      Push $R2
      Push $R3
      Push $R4

      !ifdef PELAGO_HAS_CTX_MENU_PAGE
        StrCpy $R2 "$pelagoExplorerContextMenuOptIn"
      !else
        StrCpy $R2 ""
      !endif

      ; Check explicit CLI flags (/ADD_CONTEXT_MENU, /NO_CONTEXT_MENU, /PELAGO_CONTEXT_MENU=1|0).
      ${GetParameters} $R0
      ClearErrors
      ${GetOptions} $R0 "/PELAGO_CONTEXT_MENU=" $R1
      ${IfNot} ${Errors}
        ${If} $R1 == "1"
          StrCpy $R2 "1"
        ${ElseIf} $R1 == "0"
          StrCpy $R2 "0"
        ${EndIf}
      ${EndIf}

      ClearErrors
      ${GetOptions} $R0 "/ADD_CONTEXT_MENU" $R1
      ${IfNot} ${Errors}
        StrCpy $R2 "1"
      ${EndIf}

      ClearErrors
      ${GetOptions} $R0 "/NO_CONTEXT_MENU" $R1
      ${IfNot} ${Errors}
        StrCpy $R2 "0"
      ${EndIf}

      ; Check optional environment variable override if not explicitly set by CLI or wizard page.
      ${If} $R2 == ""
        ClearErrors
        ReadEnvStr $R1 "PELAGO_ADD_CONTEXT_MENU"
        ${IfNot} ${Errors}
          ${If} $R1 == "1"
            StrCpy $R2 "1"
          ${ElseIf} $R1 == "0"
            StrCpy $R2 "0"
          ${EndIf}
        ${EndIf}
      ${EndIf}

      ; On upgrades or silent re-installs without explicit flag, refresh existing opt-in registration.
      ${If} $R2 == ""
        ClearErrors
        ReadRegStr $R1 HKCU "Software\Classes\Directory\shell\Pelago" ""
        ${IfNot} ${Errors}
        ${AndIf} $R1 != ""
          StrCpy $R2 "1"
        ${EndIf}
      ${EndIf}

      ${If} $R2 == "1"
        !insertmacro PELAGO_RESOLVE_CTX_MENU_STRINGS $R3 $R4
        WriteRegStr HKCU "Software\Classes\Directory\shell\Pelago" "" "$R3"
        WriteRegStr HKCU "Software\Classes\Directory\shell\Pelago" "Icon" "$appExe,0"
        ; Trailing \. prevents Windows CommandLineToArgvW from turning drive roots like "D:\" into an escaped quote.
        WriteRegStr HKCU "Software\Classes\Directory\shell\Pelago\command" "" '"$appExe" "%1\."'

        WriteRegStr HKCU "Software\Classes\Directory\Background\shell\Pelago" "" "$R3"
        WriteRegStr HKCU "Software\Classes\Directory\Background\shell\Pelago" "Icon" "$appExe,0"
        WriteRegStr HKCU "Software\Classes\Directory\Background\shell\Pelago\command" "" '"$appExe" "%V\."'
      ${ElseIf} $R2 == "0"
        DeleteRegKey HKCU "Software\Classes\Directory\shell\Pelago"
        DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\Pelago"
      ${EndIf}

      Pop $R4
      Pop $R3
      Pop $R2
      Pop $R1
      Pop $R0
    ${EndIf}
  !macroend
!endif

; Removes per-user Explorer folder context menu entries cleanly on genuine uninstall.
; Strictly HKCU-only — never touches HKLM or file extension defaults.
!macro PELAGO_UNINSTALL_EXPLORER_CONTEXT_MENU
  ${If} $installMode != "all"
    DeleteRegKey HKCU "Software\Classes\Directory\shell\Pelago"
    DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\Pelago"
  ${EndIf}
!macroend

!endif
