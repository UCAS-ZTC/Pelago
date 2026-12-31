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
  { name: 'read_file', accessKind: 'strict_read_only', compactCategory: 'core', untrustedOutput: false },
  { name: 'list_files', accessKind: 'strict_read_only', compactCategory: 'core', untrustedOutput: false },
  { name: 'grep', accessKind: 'strict_read_only', compactCategory: 'core', untrustedOutput: false },
  { name: 'write_file', accessKind: 'edit', compactCategory: 'core', untrustedOutput: false },
  { name: 'edit_file', accessKind: 'edit', compactCategory: 'core', untrustedOutput: false },
  { name: 'delete_file', accessKind: 'delete', compactCategory: 'files_extra', untrustedOutput: false },
  { name: 'undo_file_change', accessKind: 'edit', compactCategory: 'core', untrustedOutput: false },
  { name: 'run_shell', accessKind: 'shell', compactCategory: 'core', untrustedOutput: false },
  { name: 'run_batch_script', accessKind: 'batch', compactCategory: 'files_extra', untrustedOutput: false },
  { name: 'ask_user_question', accessKind: 'question', compactCategory: 'files_extra', untrustedOutput: false },
  { name: 'extract_grounded', accessKind: 'read_only', compactCategory: 'web_research', untrustedOutput: true },
  { name: 'resolve_reference', accessKind: 'strict_read_only', compactCategory: 'files_extra', untrustedOutput: true },
  { name: 'generate_presentation', accessKind: 'edit', compactCategory: 'files_extra', untrustedOutput: false },
  { name: 'edit_presentation', accessKind: 'edit', compactCategory: 'files_extra', untrustedOutput: false },
  { name: 'edit_document', accessKind: 'edit', compactCategory: 'core', untrustedOutput: false },
  { name: 'create_spreadsheet', accessKind: 'edit', compactCategory: 'core', untrustedOutput: false },
  { name: 'edit_spreadsheet', accessKind: 'edit', compactCategory: 'core', untrustedOutput: false },
  { name: 'verify_presentation', accessKind: 'read_only', compactCategory: 'web_research', untrustedOutput: false },
  // Web research tools
  { name: 'web_fetch', accessKind: 'web', compactCategory: 'web_research', untrustedOutput: true },
  // Credential vault proxy tools
  ...['vault_list_credentials', 'server_copy'].map(
    (name) => ({ name, accessKind: 'vault', compactCategory: 'vault', untrustedOutput: true }) as const
  ),
  { name: 'company_tool_add', accessKind: 'collab', compactCategory: 'vault', untrustedOutput: false },
  { name: 'company_overview', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false, managerOnly: true, readOnlyCollab: true },
  // Built-in controlled browser tools
  { name: 'browser_open', accessKind: 'browser', compactCategory: 'browser', untrustedOutput: true },
  { name: 'browser_snapshot', accessKind: 'browser', compactCategory: 'browser', untrustedOutput: true },
  { name: 'browser_click', accessKind: 'browser', compactCategory: 'browser', untrustedOutput: true },
  { name: 'browser_type', accessKind: 'browser', compactCategory: 'browser', untrustedOutput: true },
  { name: 'browser_scroll', accessKind: 'browser', compactCategory: 'browser', untrustedOutput: true },
  { name: 'browser_screenshot', accessKind: 'browser', compactCategory: 'browser', untrustedOutput: true },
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
  { name: 'draft_email', accessKind: 'collab', compactCategory: 'collaboration', untrustedOutput: false },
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
    create_document: 'edit_document',
    web_search: 'web_fetch',
    vault_http_request: 'server_copy',
    server_run: 'server_copy',
    delegation_dispatch: 'delegation_report'
  }
})
