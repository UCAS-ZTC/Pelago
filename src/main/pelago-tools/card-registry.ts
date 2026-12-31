// Static main-process Pelago tool-card registry (ordered barrel; zero runtime dependency on executors).
import { A2A_DELEGATE_CARD } from './cards/a2a_delegate'
import { A2A_LIST_PEERS_CARD } from './cards/a2a_list_peers'
import { APPROVAL_DECIDE_CARD } from './cards/approval_decide'
import { APPROVAL_REQUEST_CARD } from './cards/approval_request'
import { AUTOMATION_EMERGENCY_STOP_CARD } from './cards/automation_emergency_stop'
import { BROWSER_CLICK_CARD } from './cards/browser_click'
import { BROWSER_OPEN_CARD } from './cards/browser_open'
import { BROWSER_SCREENSHOT_CARD } from './cards/browser_screenshot'
import { BROWSER_SCROLL_CARD } from './cards/browser_scroll'
import { BROWSER_SNAPSHOT_CARD } from './cards/browser_snapshot'
import { BROWSER_TYPE_CARD } from './cards/browser_type'
import { COMPANY_OVERVIEW_CARD } from './cards/company_overview'
import { COMPANY_TOOL_ADD_CARD } from './cards/company_tool_add'
import { CREATE_DOCUMENT_CARD } from './cards/create_document'
import { CREATE_SPREADSHEET_CARD } from './cards/create_spreadsheet'
import { DELEGATION_DISPATCH_CARD } from './cards/delegation_dispatch'
import { DRAFT_EMAIL_CARD } from './cards/draft_email'
import { EDIT_DOCUMENT_CARD } from './cards/edit_document'
import { EDIT_PRESENTATION_CARD } from './cards/edit_presentation'
import { EDIT_SPREADSHEET_CARD } from './cards/edit_spreadsheet'
import { GENERATE_PRESENTATION_CARD } from './cards/generate_presentation'
import { IM_SEND_FILE_CARD } from './cards/im_send_file'
import { READ_FILE_CARD } from './cards/read_file'
import { RESOLVE_REFERENCE_CARD } from './cards/resolve_reference'
import { RUN_HISTORY_CARD } from './cards/run_history'
import { SERVER_COPY_CARD } from './cards/server_copy'
import { SERVER_RUN_CARD } from './cards/server_run'
import { UNDO_FILE_CHANGE_CARD } from './cards/undo_file_change'
import { VAULT_HTTP_REQUEST_CARD } from './cards/vault_http_request'
import { VAULT_LIST_CREDENTIALS_CARD } from './cards/vault_list_credentials'
import { VERIFY_PRESENTATION_CARD } from './cards/verify_presentation'
import { WEB_FETCH_CARD } from './cards/web_fetch'
import { WEB_SEARCH_CARD } from './cards/web_search'
import type { PelagoToolCard, PelagoToolGroup } from './tool-card-types'

export {
  A2A_DELEGATE_CARD,
  A2A_LIST_PEERS_CARD,
  APPROVAL_REQUEST_CARD,
  AUTOMATION_EMERGENCY_STOP_CARD,
  READ_FILE_CARD,
  RESOLVE_REFERENCE_CARD,
  RUN_HISTORY_CARD,
  UNDO_FILE_CHANGE_CARD
}

export const TOOL_CARDS = [
  READ_FILE_CARD,
  CREATE_DOCUMENT_CARD,
  EDIT_DOCUMENT_CARD,
  CREATE_SPREADSHEET_CARD,
  EDIT_SPREADSHEET_CARD,
  GENERATE_PRESENTATION_CARD,
  EDIT_PRESENTATION_CARD,
  VERIFY_PRESENTATION_CARD,
  UNDO_FILE_CHANGE_CARD,
  DRAFT_EMAIL_CARD,
  WEB_SEARCH_CARD,
  WEB_FETCH_CARD,
  BROWSER_OPEN_CARD,
  BROWSER_SNAPSHOT_CARD,
  BROWSER_CLICK_CARD,
  BROWSER_TYPE_CARD,
  BROWSER_SCROLL_CARD,
  BROWSER_SCREENSHOT_CARD,
  RESOLVE_REFERENCE_CARD,
  VAULT_LIST_CREDENTIALS_CARD,
  VAULT_HTTP_REQUEST_CARD,
  SERVER_RUN_CARD,
  SERVER_COPY_CARD,
  DELEGATION_DISPATCH_CARD,
  APPROVAL_DECIDE_CARD,
  APPROVAL_REQUEST_CARD,
  COMPANY_TOOL_ADD_CARD,
  COMPANY_OVERVIEW_CARD,
  IM_SEND_FILE_CARD,
  A2A_LIST_PEERS_CARD,
  A2A_DELEGATE_CARD,
  RUN_HISTORY_CARD,
  AUTOMATION_EMERGENCY_STOP_CARD
] as const

export type CardToolName = (typeof TOOL_CARDS)[number]['name']

export type CardToolNameInGroup<G extends PelagoToolGroup> = Extract<
  (typeof TOOL_CARDS)[number],
  { readonly group: G }
>['name']

export const TOOL_CARD_BY_NAME: ReadonlyMap<string, PelagoToolCard> = new Map(
  TOOL_CARDS.map((card) => [card.name, card])
)

export const TOOL_CARD_NAMES: ReadonlySet<string> = new Set(TOOL_CARDS.map((card) => card.name))
