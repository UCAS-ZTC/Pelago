// The tools Pelago Direct has built in, as commands for employees on another engine (Antigravity, Codex). The host
// runs the same function for both, with the same checks and the same record.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { pelagoBotCallerFields } from './pelago-governance-contract'

export const PELAGO_EMPLOYEE_TOOLS = [
  'approval_decide',
  'approval_request',
  'im_send_file',
  'vault_list_credentials',
  'vault_http_request',
  'company_tool_add',
  'company_overview',
  'run_history',
  'automation_emergency_stop',
  'server_run',
  'server_copy',
  'read_file',
  'create_document',
  'edit_document',
  'create_spreadsheet',
  'edit_spreadsheet',
  'generate_presentation',
  'edit_presentation',
  'verify_presentation',
  'undo_file_change',
  'draft_email',
  'a2a_list_peers',
  'a2a_delegate',
  'web_search',
  'web_fetch',
  'browser_open',
  'browser_snapshot',
  'browser_click',
  'browser_type',
  'browser_scroll',
  'browser_screenshot',
  'resolve_reference'
] as const
export type PelagoEmployeeTool = (typeof PELAGO_EMPLOYEE_TOOLS)[number]

export const PELAGO_EMPLOYEE_TOOL_RUN_METHOD = 'bots.employeeTool.run'

export const PelagoEmployeeToolRunParams = lazyZodSchema(() =>
  z.strictObject({
    tool: z.enum(PELAGO_EMPLOYEE_TOOLS),
    args: z.record(z.string(), z.unknown()),
    /** A file the host reads the longer part of the request from: the text, the rows, the address. */
    from: z.string().min(1).max(2_000).optional(),
    ...pelagoBotCallerFields()
  })
)

export type PelagoEmployeeToolRunResult = { text: string; isError: boolean }
