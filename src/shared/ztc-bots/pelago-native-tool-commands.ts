// Shared name-only mapping from Pelago Direct native tool names to their governed Pelago CLI commands.
// Kept pure and runtime-safe so both engine parity rules and feature-parity checks share one source of truth.
import { cardNativeToolCommandEntries, mergeOrderedRecord } from '../pelago-tools'

export const HANDWRITTEN_NATIVE_TOOL_COMMANDS: Readonly<Record<string, string>> = {}

export const PELAGO_NATIVE_TOOL_COMMANDS: Readonly<Record<string, string>> = mergeOrderedRecord({
  tableName: 'PELAGO_NATIVE_TOOL_COMMANDS',
  generated: cardNativeToolCommandEntries(),
  handwritten: Object.entries(HANDWRITTEN_NATIVE_TOOL_COMMANDS),
  insertBefore: {
    resolve_reference: 'generate_presentation',
    generate_presentation: 'create_document',
    edit_presentation: 'create_document',
    vault_list_credentials: 'browser_open',
    vault_http_request: 'browser_open',
    company_tool_add: 'server_run',
    company_overview: 'server_run',
    company_checkup: 'server_run',
    server_run: 'browser_open',
    server_copy: 'browser_open',
    draft_email: 'workspace_list'
  }
})
