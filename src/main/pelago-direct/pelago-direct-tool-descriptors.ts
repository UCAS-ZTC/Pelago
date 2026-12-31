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
  // Credential vault proxy tools
  ...['vault_list_credentials', 'server_copy'].map(
    (name) => ({ name, accessKind: 'vault', compactCategory: 'vault', untrustedOutput: true }) as const
  ),
  { name: 'company_tool_add', accessKind: 'collab', compactCategory: 'vault', untrustedOutput: false },
  { name: 'company_overview', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false, managerOnly: true, readOnlyCollab: true },
  // Native collaboration, pipeline, memory, dev-code & A2A tools
  { name: 'delegation_report', accessKind: 'collab', compactCategory: 'core', untrustedOutput: false },
  { name: 'run_result', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false },
  { name: 'automation_create', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false },
  { name: 'automation_edit', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false },
  { name: 'automation_trial_accept', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false },
  { name: 'run_history', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false, readOnlyCollab: true },
  { name: 'automation_emergency_stop', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false },
  { name: 'delegation_escalate', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false },
  { name: 'delegation_ask', accessKind: 'collab', compactCategory: 'core', untrustedOutput: false },
  { name: 'delegation_answer', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false },
  { name: 'delegation_progress', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false },
  { name: 'delegation_action', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false, managerOnly: true },
  { name: 'approval_decide', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false, managerOnly: true },
  // Core: an employee who cannot see it writes the request into the answer as text, and nobody is asked.
  { name: 'approval_request', accessKind: 'collab', compactCategory: 'core', untrustedOutput: false },
  { name: 'model_stop', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false },
  { name: 'model_runs', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: true, readOnlyCollab: true },
  { name: 'delegation_list', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false, readOnlyCollab: true },
  { name: 'teammate_send', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false },
  { name: 'teammate_reply', accessKind: 'collab', compactCategory: 'core', untrustedOutput: false },
  { name: 'dashboard_card_upsert', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false },
  { name: 'pipeline_list', accessKind: 'collab', compactCategory: 'pipelines', untrustedOutput: false, readOnlyCollab: true },
  { name: 'pipeline_create', accessKind: 'collab', compactCategory: 'pipelines', untrustedOutput: false },
  { name: 'pipeline_run', accessKind: 'collab', compactCategory: 'pipelines', untrustedOutput: false },
  { name: 'pipeline_run_status', accessKind: 'collab', compactCategory: 'pipelines', untrustedOutput: false, readOnlyCollab: true },
  { name: 'shared_memory_read', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false, readOnlyCollab: true },
  { name: 'shared_memory_write', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false },
  { name: 'im_send_file', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false },
  { name: 'workspace_list', accessKind: 'collab', compactCategory: 'dev_code', untrustedOutput: false, readOnlyCollab: true },
  { name: 'code_task_start', accessKind: 'collab', compactCategory: 'dev_code', untrustedOutput: false },
  { name: 'code_branch_inspect', accessKind: 'collab', compactCategory: 'dev_code', untrustedOutput: false, readOnlyCollab: true },
  { name: 'artifact_inspect', accessKind: 'collab', compactCategory: 'dev_code', untrustedOutput: false, readOnlyCollab: true },
  { name: 'a2a_list_peers', accessKind: 'collab', compactCategory: 'a2a', untrustedOutput: true, readOnlyCollab: true },
  { name: 'a2a_delegate', accessKind: 'collab', compactCategory: 'a2a', untrustedOutput: true },
  { name: 'subordinate_inspect', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false, managerOnly: true, readOnlyCollab: true },
  { name: 'subordinate_write', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false, managerOnly: true },
  { name: 'governance_matrix', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false, readOnlyCollab: true }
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
    vault_http_request: 'server_copy',
    server_run: 'server_copy',
    browser_open: 'delegation_report',
    browser_snapshot: 'delegation_report',
    browser_click: 'delegation_report',
    browser_type: 'delegation_report',
    browser_scroll: 'delegation_report',
    browser_screenshot: 'delegation_report',
    delegation_dispatch: 'delegation_report',
    draft_email: 'workspace_list'
  }
})
