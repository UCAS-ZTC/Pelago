// Shared tool-card registry (window/CLI/mobile/main safe; zero `src/main` imports).
import type { NativeChatToolCategory } from '../native-chat/tools/native-chat-tool-icon'
import type { PelagoApprovalRequestKind } from '../ztc-bots/pelago-approval-request-kind'
import { A2A_DELEGATE_SHARED_CARD } from './cards/a2a_delegate'
import { A2A_LIST_PEERS_SHARED_CARD } from './cards/a2a_list_peers'
import { APPROVAL_DECIDE_SHARED_CARD } from './cards/approval_decide'
import { APPROVAL_REQUEST_SHARED_CARD } from './cards/approval_request'
import { AUTOMATION_EMERGENCY_STOP_SHARED_CARD } from './cards/automation_emergency_stop'
import { BROWSER_CLICK_SHARED_CARD } from './cards/browser_click'
import { BROWSER_OPEN_SHARED_CARD } from './cards/browser_open'
import { BROWSER_SCREENSHOT_SHARED_CARD } from './cards/browser_screenshot'
import { BROWSER_SCROLL_SHARED_CARD } from './cards/browser_scroll'
import { BROWSER_SNAPSHOT_SHARED_CARD } from './cards/browser_snapshot'
import { BROWSER_TYPE_SHARED_CARD } from './cards/browser_type'
import { COMPANY_OVERVIEW_SHARED_CARD } from './cards/company_overview'
import { COMPANY_TOOL_ADD_SHARED_CARD } from './cards/company_tool_add'
import { CREATE_DOCUMENT_SHARED_CARD } from './cards/create_document'
import { CREATE_SPREADSHEET_SHARED_CARD } from './cards/create_spreadsheet'
import { DELEGATION_DISPATCH_SHARED_CARD } from './cards/delegation_dispatch'
import { DRAFT_EMAIL_SHARED_CARD } from './cards/draft_email'
import { EDIT_DOCUMENT_SHARED_CARD } from './cards/edit_document'
import { EDIT_PRESENTATION_SHARED_CARD } from './cards/edit_presentation'
import { EDIT_SPREADSHEET_SHARED_CARD } from './cards/edit_spreadsheet'
import { GENERATE_PRESENTATION_SHARED_CARD } from './cards/generate_presentation'
import { IM_SEND_FILE_SHARED_CARD } from './cards/im_send_file'
import { READ_FILE_SHARED_CARD } from './cards/read_file'
import { RESOLVE_REFERENCE_SHARED_CARD } from './cards/resolve_reference'
import { RUN_HISTORY_SHARED_CARD } from './cards/run_history'
import { SERVER_COPY_SHARED_CARD } from './cards/server_copy'
import { SERVER_RUN_SHARED_CARD } from './cards/server_run'
import { UNDO_FILE_CHANGE_SHARED_CARD } from './cards/undo_file_change'
import { VAULT_HTTP_REQUEST_SHARED_CARD } from './cards/vault_http_request'
import { VAULT_LIST_CREDENTIALS_SHARED_CARD } from './cards/vault_list_credentials'
import { VERIFY_PRESENTATION_SHARED_CARD } from './cards/verify_presentation'
import { WEB_FETCH_SHARED_CARD } from './cards/web_fetch'
import { WEB_SEARCH_SHARED_CARD } from './cards/web_search'
import type { PelagoToolSharedCard, PelagoToolWordsSpec } from './tool-card-types'

export {
  assertNoCardTableOverlap,
  mergeOrderedEntries,
  mergeOrderedItems,
  mergeOrderedNames,
  mergeOrderedRecord
} from './merge-tool-table'
export { SHARED_APPROVAL_SPECS } from './shared-approval-specs'
export type {
  PelagoToolApprovalSpec,
  PelagoToolDisplaySpec,
  PelagoToolLineLabelSpec,
  PelagoToolLineLabelVerbs,
  PelagoToolSharedCard,
  PelagoToolTextInputKey,
  PelagoToolWordsSpec
} from './tool-card-types'

export const SHARED_TOOL_CARDS = [
  READ_FILE_SHARED_CARD,
  CREATE_DOCUMENT_SHARED_CARD,
  EDIT_DOCUMENT_SHARED_CARD,
  CREATE_SPREADSHEET_SHARED_CARD,
  EDIT_SPREADSHEET_SHARED_CARD,
  GENERATE_PRESENTATION_SHARED_CARD,
  EDIT_PRESENTATION_SHARED_CARD,
  VERIFY_PRESENTATION_SHARED_CARD,
  UNDO_FILE_CHANGE_SHARED_CARD,
  DRAFT_EMAIL_SHARED_CARD,
  WEB_SEARCH_SHARED_CARD,
  WEB_FETCH_SHARED_CARD,
  BROWSER_OPEN_SHARED_CARD,
  BROWSER_SNAPSHOT_SHARED_CARD,
  BROWSER_CLICK_SHARED_CARD,
  BROWSER_TYPE_SHARED_CARD,
  BROWSER_SCROLL_SHARED_CARD,
  BROWSER_SCREENSHOT_SHARED_CARD,
  RESOLVE_REFERENCE_SHARED_CARD,
  VAULT_LIST_CREDENTIALS_SHARED_CARD,
  VAULT_HTTP_REQUEST_SHARED_CARD,
  SERVER_RUN_SHARED_CARD,
  SERVER_COPY_SHARED_CARD,
  DELEGATION_DISPATCH_SHARED_CARD,
  APPROVAL_DECIDE_SHARED_CARD,
  APPROVAL_REQUEST_SHARED_CARD,
  COMPANY_TOOL_ADD_SHARED_CARD,
  COMPANY_OVERVIEW_SHARED_CARD,
  IM_SEND_FILE_SHARED_CARD,
  A2A_LIST_PEERS_SHARED_CARD,
  A2A_DELEGATE_SHARED_CARD,
  RUN_HISTORY_SHARED_CARD,
  AUTOMATION_EMERGENCY_STOP_SHARED_CARD
] as const

export type SharedCardToolName = (typeof SHARED_TOOL_CARDS)[number]['name']

export type SharedCardEmployeeToolName = Extract<
  (typeof SHARED_TOOL_CARDS)[number],
  { readonly employeeTool: true }
>['name']

export type SharedCardBrowserToolName = Extract<
  (typeof SHARED_TOOL_CARDS)[number],
  { readonly display: { readonly iconCategory: 'browser' } }
>['name']

export type SharedCardApprovalKind = NonNullable<
  (typeof SHARED_TOOL_CARDS)[number]['approval']
>['kind']

export const SHARED_TOOL_CARD_BY_NAME: ReadonlyMap<string, PelagoToolSharedCard> = new Map(
  SHARED_TOOL_CARDS.map((card) => [card.name, card])
)

export const SHARED_TOOL_CARD_NAMES: ReadonlySet<string> = new Set(
  SHARED_TOOL_CARDS.map((card) => card.name)
)

export const SHARED_CARD_EMPLOYEE_TOOL_NAMES: readonly SharedCardEmployeeToolName[] =
  SHARED_TOOL_CARDS.filter(
    (card): card is Extract<(typeof SHARED_TOOL_CARDS)[number], { readonly employeeTool: true }> =>
      card.employeeTool === true
  ).map((card) => card.name)

export const SHARED_CARD_BROWSER_TOOL_NAMES: readonly SharedCardBrowserToolName[] =
  SHARED_TOOL_CARDS.filter(
    (
      card
    ): card is Extract<
      (typeof SHARED_TOOL_CARDS)[number],
      { readonly display: { readonly iconCategory: 'browser' } }
    > => card.display.iconCategory === 'browser'
  ).map((card) => card.name)

export function cardNativeToolCommandEntries(): readonly (readonly [string, string])[] {
  const out: (readonly [string, string])[] = []
  for (const card of SHARED_TOOL_CARDS) {
    if (card.command !== null) {
      out.push([card.name, card.command])
    }
  }
  return out
}

export function cardIconCategoryEntries(): readonly (readonly [string, NativeChatToolCategory])[] {
  const out: (readonly [string, NativeChatToolCategory])[] = []
  for (const card of SHARED_TOOL_CARDS) {
    if (card.display.iconCategory !== null) {
      out.push([card.name, card.display.iconCategory])
    }
  }
  return out
}

export function cardActivityNameEntries(): readonly (readonly [string, string])[] {
  const out: (readonly [string, string])[] = []
  for (const card of SHARED_TOOL_CARDS) {
    if (card.display.activityName !== null) {
      out.push([card.name, card.display.activityName])
    }
  }
  return out
}

export function cardToolWordEntries(): readonly (readonly [string, PelagoToolWordsSpec])[] {
  const out: (readonly [string, PelagoToolWordsSpec])[] = []
  for (const card of SHARED_TOOL_CARDS) {
    if (card.display.toolWords !== null) {
      out.push([card.name, card.display.toolWords])
    }
  }
  return out
}

export function cardApprovalAskEntries(): readonly (readonly [PelagoApprovalRequestKind, string])[] {
  const out: (readonly [PelagoApprovalRequestKind, string])[] = []
  for (const card of SHARED_TOOL_CARDS) {
    if (card.approval !== null) {
      out.push([card.approval.kind, card.approval.askCopy])
    }
  }
  return out
}

export function cardApprovalEffectEntries(): readonly (readonly [
  PelagoApprovalRequestKind,
  string
])[] {
  const out: (readonly [PelagoApprovalRequestKind, string])[] = []
  for (const card of SHARED_TOOL_CARDS) {
    if (card.approval !== null) {
      out.push([card.approval.kind, card.approval.effectCopy])
    }
  }
  return out
}
