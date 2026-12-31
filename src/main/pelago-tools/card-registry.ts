// Static main-process Pelago tool-card registry (ordered barrel; zero runtime dependency on executors).
import { A2A_DELEGATE_CARD } from './cards/a2a_delegate'
import { A2A_LIST_PEERS_CARD } from './cards/a2a_list_peers'
import { APPROVAL_DECIDE_CARD } from './cards/approval_decide'
import { APPROVAL_REQUEST_CARD } from './cards/approval_request'
import { ARTIFACT_INSPECT_CARD } from './cards/artifact_inspect'
import { AUTOMATION_CREATE_CARD } from './cards/automation_create'
import { AUTOMATION_EDIT_CARD } from './cards/automation_edit'
import { AUTOMATION_EMERGENCY_STOP_CARD } from './cards/automation_emergency_stop'
import { AUTOMATION_TRIAL_ACCEPT_CARD } from './cards/automation_trial_accept'
import { BROWSER_CLICK_CARD } from './cards/browser_click'
import { BROWSER_OPEN_CARD } from './cards/browser_open'
import { BROWSER_SCREENSHOT_CARD } from './cards/browser_screenshot'
import { BROWSER_SCROLL_CARD } from './cards/browser_scroll'
import { BROWSER_SNAPSHOT_CARD } from './cards/browser_snapshot'
import { BROWSER_TYPE_CARD } from './cards/browser_type'
import { CODE_BRANCH_INSPECT_CARD } from './cards/code_branch_inspect'
import { CODE_TASK_START_CARD } from './cards/code_task_start'
import { COMPANY_CHECKUP_CARD } from './cards/company_checkup'
import { COMPANY_OVERVIEW_CARD } from './cards/company_overview'
import { COMPANY_TOOL_ADD_CARD } from './cards/company_tool_add'
import { CREATE_DOCUMENT_CARD } from './cards/create_document'
import { CREATE_SPREADSHEET_CARD } from './cards/create_spreadsheet'
import { DASHBOARD_CARD_UPSERT_CARD } from './cards/dashboard_card_upsert'
import { DELEGATION_ACTION_CARD } from './cards/delegation_action'
import { DELEGATION_ANSWER_CARD } from './cards/delegation_answer'
import { DELEGATION_ASK_CARD } from './cards/delegation_ask'
import { DELEGATION_DISPATCH_CARD } from './cards/delegation_dispatch'
import { DELEGATION_ESCALATE_CARD } from './cards/delegation_escalate'
import { DELEGATION_LIST_CARD } from './cards/delegation_list'
import { DELEGATION_PROGRESS_CARD } from './cards/delegation_progress'
import { DELEGATION_REPORT_CARD } from './cards/delegation_report'
import { DRAFT_EMAIL_CARD } from './cards/draft_email'
import { EDIT_DOCUMENT_CARD } from './cards/edit_document'
import { EDIT_PRESENTATION_CARD } from './cards/edit_presentation'
import { EDIT_SPREADSHEET_CARD } from './cards/edit_spreadsheet'
import { EXTRACT_GROUNDED_CARD } from './cards/extract_grounded'
import { GENERATE_PRESENTATION_CARD } from './cards/generate_presentation'
import { GOVERNANCE_MATRIX_CARD } from './cards/governance_matrix'
import { IM_SEND_FILE_CARD } from './cards/im_send_file'
import { MODEL_RUNS_CARD } from './cards/model_runs'
import { MODEL_STOP_CARD } from './cards/model_stop'
import { PIPELINE_CREATE_CARD } from './cards/pipeline_create'
import { PIPELINE_LIST_CARD } from './cards/pipeline_list'
import { PIPELINE_RUN_CARD } from './cards/pipeline_run'
import { PIPELINE_RUN_STATUS_CARD } from './cards/pipeline_run_status'
import { READ_FILE_CARD } from './cards/read_file'
import { RESOLVE_REFERENCE_CARD } from './cards/resolve_reference'
import { RUN_HISTORY_CARD } from './cards/run_history'
import { RUN_RESULT_CARD } from './cards/run_result'
import { SERVER_COPY_CARD } from './cards/server_copy'
import { SERVER_RUN_CARD } from './cards/server_run'
import { SHARED_MEMORY_READ_CARD } from './cards/shared_memory_read'
import { SHARED_MEMORY_WRITE_CARD } from './cards/shared_memory_write'
import { SUBORDINATE_INSPECT_CARD } from './cards/subordinate_inspect'
import { SUBORDINATE_WRITE_CARD } from './cards/subordinate_write'
import { TEAMMATE_REPLY_CARD } from './cards/teammate_reply'
import { TEAMMATE_SEND_CARD } from './cards/teammate_send'
import { UNDO_FILE_CHANGE_CARD } from './cards/undo_file_change'
import { VAULT_HTTP_REQUEST_CARD } from './cards/vault_http_request'
import { VAULT_LIST_CREDENTIALS_CARD } from './cards/vault_list_credentials'
import { VERIFY_PRESENTATION_CARD } from './cards/verify_presentation'
import { WEB_FETCH_CARD } from './cards/web_fetch'
import { WEB_SEARCH_CARD } from './cards/web_search'
import { WORKSPACE_LIST_CARD } from './cards/workspace_list'
import type { PelagoToolCard, PelagoToolGroup } from './tool-card-types'

export {
  A2A_DELEGATE_CARD,
  A2A_LIST_PEERS_CARD,
  APPROVAL_REQUEST_CARD,
  ARTIFACT_INSPECT_CARD,
  AUTOMATION_CREATE_CARD,
  AUTOMATION_EDIT_CARD,
  AUTOMATION_EMERGENCY_STOP_CARD,
  AUTOMATION_TRIAL_ACCEPT_CARD,
  CODE_BRANCH_INSPECT_CARD,
  CODE_TASK_START_CARD,
  DASHBOARD_CARD_UPSERT_CARD,
  DELEGATION_ANSWER_CARD,
  DELEGATION_ASK_CARD,
  DELEGATION_PROGRESS_CARD,
  EXTRACT_GROUNDED_CARD,
  GOVERNANCE_MATRIX_CARD,
  MODEL_RUNS_CARD,
  MODEL_STOP_CARD,
  PIPELINE_CREATE_CARD,
  PIPELINE_LIST_CARD,
  PIPELINE_RUN_CARD,
  PIPELINE_RUN_STATUS_CARD,
  READ_FILE_CARD,
  RESOLVE_REFERENCE_CARD,
  RUN_HISTORY_CARD,
  RUN_RESULT_CARD,
  SUBORDINATE_INSPECT_CARD,
  SUBORDINATE_WRITE_CARD,
  TEAMMATE_REPLY_CARD,
  TEAMMATE_SEND_CARD,
  UNDO_FILE_CHANGE_CARD,
  WORKSPACE_LIST_CARD
}

export const TOOL_CARDS = [
  READ_FILE_CARD,
  EXTRACT_GROUNDED_CARD,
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
  DELEGATION_REPORT_CARD,
  DELEGATION_ESCALATE_CARD,
  DELEGATION_ACTION_CARD,
  DELEGATION_LIST_CARD,
  DELEGATION_ASK_CARD,
  DELEGATION_ANSWER_CARD,
  DELEGATION_PROGRESS_CARD,
  APPROVAL_DECIDE_CARD,
  APPROVAL_REQUEST_CARD,
  MODEL_RUNS_CARD,
  MODEL_STOP_CARD,
  COMPANY_TOOL_ADD_CARD,
  COMPANY_OVERVIEW_CARD,
  COMPANY_CHECKUP_CARD,
  TEAMMATE_SEND_CARD,
  TEAMMATE_REPLY_CARD,
  DASHBOARD_CARD_UPSERT_CARD,
  PIPELINE_LIST_CARD,
  PIPELINE_CREATE_CARD,
  PIPELINE_RUN_CARD,
  PIPELINE_RUN_STATUS_CARD,
  SHARED_MEMORY_READ_CARD,
  SHARED_MEMORY_WRITE_CARD,
  IM_SEND_FILE_CARD,
  WORKSPACE_LIST_CARD,
  CODE_TASK_START_CARD,
  CODE_BRANCH_INSPECT_CARD,
  ARTIFACT_INSPECT_CARD,
  A2A_LIST_PEERS_CARD,
  A2A_DELEGATE_CARD,
  SUBORDINATE_INSPECT_CARD,
  SUBORDINATE_WRITE_CARD,
  GOVERNANCE_MATRIX_CARD,
  RUN_RESULT_CARD,
  AUTOMATION_CREATE_CARD,
  AUTOMATION_EDIT_CARD,
  AUTOMATION_TRIAL_ACCEPT_CARD,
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
