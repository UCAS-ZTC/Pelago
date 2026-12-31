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
  // Core sandboxed file, search, shell & question tools (not carded: Pelago Direct / engine-owned)
  { name: 'list_files', accessKind: 'strict_read_only', compactCategory: 'core', untrustedOutput: false },
  { name: 'grep', accessKind: 'strict_read_only', compactCategory: 'core', untrustedOutput: false },
  { name: 'write_file', accessKind: 'edit', compactCategory: 'core', untrustedOutput: false },
  { name: 'edit_file', accessKind: 'edit', compactCategory: 'core', untrustedOutput: false },
  { name: 'delete_file', accessKind: 'delete', compactCategory: 'files_extra', untrustedOutput: false },
  { name: 'run_shell', accessKind: 'shell', compactCategory: 'core', untrustedOutput: false },
  { name: 'run_batch_script', accessKind: 'batch', compactCategory: 'files_extra', untrustedOutput: false },
  { name: 'ask_user_question', accessKind: 'question', compactCategory: 'files_extra', untrustedOutput: false }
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
    company_checkup: 'browser_open',
    browser_open: 'delegation_report',
    browser_snapshot: 'delegation_report',
    browser_click: 'delegation_report',
    browser_type: 'delegation_report',
    browser_scroll: 'delegation_report',
    browser_screenshot: 'delegation_report',
    delegation_dispatch: 'delegation_report',
    delegation_report: 'run_result',
    run_result: 'delegation_escalate',
    automation_create: 'delegation_escalate',
    automation_edit: 'delegation_escalate',
    automation_trial_accept: 'delegation_escalate',
    run_history: 'delegation_escalate',
    automation_emergency_stop: 'delegation_escalate',
    delegation_escalate: 'delegation_action',
    delegation_ask: 'delegation_action',
    delegation_answer: 'delegation_action',
    delegation_progress: 'delegation_action',
    delegation_action: 'model_stop',
    approval_decide: 'model_stop',
    approval_request: 'model_stop',
    model_stop: 'model_runs',
    model_runs: 'delegation_list',
    draft_email: 'workspace_list'
  }
})
