// Declarative built-in and collaboration tool metadata table for `DirectToolRegistry`.
import { mergeOrderedItems } from '../../shared/pelago-tools'
import { cardDirectToolDescriptors } from '../pelago-tools'
import type { CompactToolCategory } from './pelago-direct-compact-tool-catalog'

export type DirectToolAccessKind =
  | 'strict_read_only'
  | 'read_only'
  | 'edit'
  | 'delete'
  | 'shell'
  | 'batch'
  | 'question'
  | 'web'
  | 'vault'
  | 'browser'
  | 'collab'

export type DirectToolDescriptor = {
  readonly name: string
  readonly accessKind: DirectToolAccessKind
  readonly compactCategory: CompactToolCategory
  readonly untrustedOutput: boolean
  readonly managerOnly?: boolean
  readonly readOnlyCollab?: boolean
}

export const HANDWRITTEN_DIRECT_TOOL_DESCRIPTORS: readonly DirectToolDescriptor[] = [
  // Core sandboxed file, search, shell, question & grounding tools
  { name: 'list_files', accessKind: 'strict_read_only', compactCategory: 'core', untrustedOutput: false },
  { name: 'grep', accessKind: 'strict_read_only', compactCategory: 'core', untrustedOutput: false },
  { name: 'write_file', accessKind: 'edit', compactCategory: 'core', untrustedOutput: false },
  { name: 'edit_file', accessKind: 'edit', compactCategory: 'core', untrustedOutput: false },
  { name: 'delete_file', accessKind: 'delete', compactCategory: 'files_extra', untrustedOutput: false },
  { name: 'run_shell', accessKind: 'shell', compactCategory: 'core', untrustedOutput: false },
  { name: 'run_batch_script', accessKind: 'batch', compactCategory: 'files_extra', untrustedOutput: false },
  { name: 'ask_user_question', accessKind: 'question', compactCategory: 'files_extra', untrustedOutput: false },
  { name: 'extract_grounded', accessKind: 'read_only', compactCategory: 'web_research', untrustedOutput: true },
  // Native collaboration, pipeline & dev-code tools not yet migrated to tool cards
  { name: 'automation_create', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false },
  { name: 'automation_edit', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false },
  { name: 'automation_trial_accept', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false },
  { name: 'model_stop', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false },
  { name: 'model_runs', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: true, readOnlyCollab: true },
  { name: 'pipeline_list', accessKind: 'collab', compactCategory: 'pipelines', untrustedOutput: false, readOnlyCollab: true },
  { name: 'pipeline_create', accessKind: 'collab', compactCategory: 'pipelines', untrustedOutput: false },
  { name: 'pipeline_run', accessKind: 'collab', compactCategory: 'pipelines', untrustedOutput: false },
  { name: 'pipeline_run_status', accessKind: 'collab', compactCategory: 'pipelines', untrustedOutput: false, readOnlyCollab: true },
  { name: 'code_task_start', accessKind: 'collab', compactCategory: 'dev_code', untrustedOutput: false },
  { name: 'code_branch_inspect', accessKind: 'collab', compactCategory: 'dev_code', untrustedOutput: false, readOnlyCollab: true }
]

export const BUILTIN_DIRECT_TOOL_DESCRIPTORS: readonly DirectToolDescriptor[] = mergeOrderedItems({
  tableName: 'BUILTIN_DIRECT_TOOL_DESCRIPTORS',
  generated: cardDirectToolDescriptors(),
  handwritten: HANDWRITTEN_DIRECT_TOOL_DESCRIPTORS,
  getKey: (descriptor) => descriptor.name,
  insertBefore: {
    read_file: 'list_files',
    undo_file_change: 'run_shell',
    resolve_reference: 'generate_presentation',
    generate_presentation: 'create_document',
    edit_presentation: 'create_document',
    create_document: 'vault_list_credentials',
    edit_document: 'vault_list_credentials',
    create_spreadsheet: 'vault_list_credentials',
    edit_spreadsheet: 'vault_list_credentials',
    verify_presentation: 'vault_list_credentials',
    web_search: 'vault_list_credentials',
    web_fetch: 'vault_list_credentials',
    vault_list_credentials: 'browser_open',
    vault_http_request: 'browser_open',
    server_run: 'browser_open',
    server_copy: 'browser_open',
    company_tool_add: 'browser_open',
    company_overview: 'browser_open',
    browser_open: 'delegation_report',
    browser_snapshot: 'delegation_report',
    browser_click: 'delegation_report',
    browser_type: 'delegation_report',
    browser_scroll: 'delegation_report',
    browser_screenshot: 'delegation_report',
    delegation_dispatch: 'delegation_report',
    delegation_report: 'automation_create',
    run_result: 'automation_create',
    run_history: 'delegation_escalate',
    automation_emergency_stop: 'delegation_escalate',
    delegation_escalate: 'delegation_action',
    delegation_ask: 'delegation_action',
    delegation_answer: 'delegation_action',
    delegation_progress: 'delegation_action',
    delegation_action: 'model_stop',
    approval_decide: 'model_stop',
    approval_request: 'model_stop',
    delegation_list: 'pipeline_list',
    teammate_send: 'pipeline_list',
    teammate_reply: 'pipeline_list',
    dashboard_card_upsert: 'pipeline_list',
    shared_memory_read: 'draft_email',
    shared_memory_write: 'draft_email',
    im_send_file: 'draft_email',
    draft_email: 'code_task_start',
    workspace_list: 'code_task_start'
  }
})
