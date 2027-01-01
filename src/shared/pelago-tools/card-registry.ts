// Static shared tool-card registry (ordered barrel; window/CLI/mobile/main safe; zero `src/main` imports).
import { A2A_DELEGATE_SHARED_CARD } from './cards/a2a_delegate'
import { A2A_LIST_PEERS_SHARED_CARD } from './cards/a2a_list_peers'
import { APPROVAL_DECIDE_SHARED_CARD } from './cards/approval_decide'
import { APPROVAL_REQUEST_SHARED_CARD } from './cards/approval_request'
import { ARTIFACT_INSPECT_SHARED_CARD } from './cards/artifact_inspect'
import { AUTOMATION_CREATE_SHARED_CARD } from './cards/automation_create'
import { AUTOMATION_EDIT_SHARED_CARD } from './cards/automation_edit'
import { AUTOMATION_EMERGENCY_STOP_SHARED_CARD } from './cards/automation_emergency_stop'
import { AUTOMATION_TRIAL_ACCEPT_SHARED_CARD } from './cards/automation_trial_accept'
import { BROWSER_CLICK_SHARED_CARD } from './cards/browser_click'
import { BROWSER_OPEN_SHARED_CARD } from './cards/browser_open'
import { BROWSER_SCREENSHOT_SHARED_CARD } from './cards/browser_screenshot'
import { BROWSER_SCROLL_SHARED_CARD } from './cards/browser_scroll'
import { BROWSER_SNAPSHOT_SHARED_CARD } from './cards/browser_snapshot'
import { BROWSER_TYPE_SHARED_CARD } from './cards/browser_type'
import { CODE_BRANCH_INSPECT_SHARED_CARD } from './cards/code_branch_inspect'
import { CODE_TASK_START_SHARED_CARD } from './cards/code_task_start'
import { COMPANY_CHECKUP_SHARED_CARD } from './cards/company_checkup'
import { COMPANY_OVERVIEW_SHARED_CARD } from './cards/company_overview'
import { COMPANY_TOOL_ADD_SHARED_CARD } from './cards/company_tool_add'
import { CREATE_DOCUMENT_SHARED_CARD } from './cards/create_document'
import { CREATE_SPREADSHEET_SHARED_CARD } from './cards/create_spreadsheet'
import { DASHBOARD_CARD_UPSERT_SHARED_CARD } from './cards/dashboard_card_upsert'
import { DELEGATION_ACTION_SHARED_CARD } from './cards/delegation_action'
import { DELEGATION_ANSWER_SHARED_CARD } from './cards/delegation_answer'
import { DELEGATION_ASK_SHARED_CARD } from './cards/delegation_ask'
import { DELEGATION_DISPATCH_SHARED_CARD } from './cards/delegation_dispatch'
import { DELEGATION_ESCALATE_SHARED_CARD } from './cards/delegation_escalate'
import { DELEGATION_LIST_SHARED_CARD } from './cards/delegation_list'
import { DELEGATION_PROGRESS_SHARED_CARD } from './cards/delegation_progress'
import { DELEGATION_REPORT_SHARED_CARD } from './cards/delegation_report'
import { DRAFT_EMAIL_SHARED_CARD } from './cards/draft_email'
import { EDIT_DOCUMENT_SHARED_CARD } from './cards/edit_document'
import { EDIT_PRESENTATION_SHARED_CARD } from './cards/edit_presentation'
import { EDIT_SPREADSHEET_SHARED_CARD } from './cards/edit_spreadsheet'
import { EXTRACT_GROUNDED_SHARED_CARD } from './cards/extract_grounded'
import { GENERATE_PRESENTATION_SHARED_CARD } from './cards/generate_presentation'
import { GOVERNANCE_MATRIX_SHARED_CARD } from './cards/governance_matrix'
import { IM_SEND_FILE_SHARED_CARD } from './cards/im_send_file'
import { MODEL_RUNS_SHARED_CARD } from './cards/model_runs'
import { MODEL_STOP_SHARED_CARD } from './cards/model_stop'
import { PIPELINE_CREATE_SHARED_CARD } from './cards/pipeline_create'
import { PIPELINE_LIST_SHARED_CARD } from './cards/pipeline_list'
import { PIPELINE_RUN_SHARED_CARD } from './cards/pipeline_run'
import { PIPELINE_RUN_STATUS_SHARED_CARD } from './cards/pipeline_run_status'
import { READ_FILE_SHARED_CARD } from './cards/read_file'
import { RESOLVE_REFERENCE_SHARED_CARD } from './cards/resolve_reference'
import { RUN_HISTORY_SHARED_CARD } from './cards/run_history'
import { RUN_RESULT_SHARED_CARD } from './cards/run_result'
import { SERVER_COPY_SHARED_CARD } from './cards/server_copy'
import { SERVER_RUN_SHARED_CARD } from './cards/server_run'
import { SHARED_MEMORY_READ_SHARED_CARD } from './cards/shared_memory_read'
import { SHARED_MEMORY_WRITE_SHARED_CARD } from './cards/shared_memory_write'
import { SUBORDINATE_INSPECT_SHARED_CARD } from './cards/subordinate_inspect'
import { SUBORDINATE_WRITE_SHARED_CARD } from './cards/subordinate_write'
import { TEAMMATE_REPLY_SHARED_CARD } from './cards/teammate_reply'
import { TEAMMATE_SEND_SHARED_CARD } from './cards/teammate_send'
import { UNDO_FILE_CHANGE_SHARED_CARD } from './cards/undo_file_change'
import { VAULT_HTTP_REQUEST_SHARED_CARD } from './cards/vault_http_request'
import { VAULT_LIST_CREDENTIALS_SHARED_CARD } from './cards/vault_list_credentials'
import { VERIFY_PRESENTATION_SHARED_CARD } from './cards/verify_presentation'
import { WEB_FETCH_SHARED_CARD } from './cards/web_fetch'
import { WEB_SEARCH_SHARED_CARD } from './cards/web_search'
import { WORKSPACE_LIST_SHARED_CARD } from './cards/workspace_list'
import type { PelagoToolSharedCard } from './tool-card-types'

export const SHARED_TOOL_CARDS = [
  READ_FILE_SHARED_CARD,
  EXTRACT_GROUNDED_SHARED_CARD,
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
  DELEGATION_REPORT_SHARED_CARD,
  DELEGATION_ESCALATE_SHARED_CARD,
  DELEGATION_ACTION_SHARED_CARD,
  DELEGATION_LIST_SHARED_CARD,
  DELEGATION_ASK_SHARED_CARD,
  DELEGATION_ANSWER_SHARED_CARD,
  DELEGATION_PROGRESS_SHARED_CARD,
  APPROVAL_DECIDE_SHARED_CARD,
  APPROVAL_REQUEST_SHARED_CARD,
  MODEL_RUNS_SHARED_CARD,
  MODEL_STOP_SHARED_CARD,
  COMPANY_TOOL_ADD_SHARED_CARD,
  COMPANY_OVERVIEW_SHARED_CARD,
  COMPANY_CHECKUP_SHARED_CARD,
  TEAMMATE_SEND_SHARED_CARD,
  TEAMMATE_REPLY_SHARED_CARD,
  DASHBOARD_CARD_UPSERT_SHARED_CARD,
  PIPELINE_LIST_SHARED_CARD,
  PIPELINE_CREATE_SHARED_CARD,
  PIPELINE_RUN_SHARED_CARD,
  PIPELINE_RUN_STATUS_SHARED_CARD,
  SHARED_MEMORY_READ_SHARED_CARD,
  SHARED_MEMORY_WRITE_SHARED_CARD,
  IM_SEND_FILE_SHARED_CARD,
  WORKSPACE_LIST_SHARED_CARD,
  CODE_TASK_START_SHARED_CARD,
  CODE_BRANCH_INSPECT_SHARED_CARD,
  ARTIFACT_INSPECT_SHARED_CARD,
  A2A_LIST_PEERS_SHARED_CARD,
  A2A_DELEGATE_SHARED_CARD,
  SUBORDINATE_INSPECT_SHARED_CARD,
  SUBORDINATE_WRITE_SHARED_CARD,
  GOVERNANCE_MATRIX_SHARED_CARD,
  RUN_RESULT_SHARED_CARD,
  AUTOMATION_CREATE_SHARED_CARD,
  AUTOMATION_EDIT_SHARED_CARD,
  AUTOMATION_TRIAL_ACCEPT_SHARED_CARD,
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
