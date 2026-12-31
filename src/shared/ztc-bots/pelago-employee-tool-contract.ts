// The tools Pelago Direct has built in, as commands for employees on another engine (Antigravity, Codex). The host
// runs the same function for both, with the same checks and the same record.
import * as z from 'zod'
import {
  mergeOrderedNames,
  SHARED_CARD_EMPLOYEE_TOOL_NAMES,
  type SharedCardEmployeeToolName
} from '../pelago-tools'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { pelagoBotCallerFields } from './pelago-governance-contract'

export const HANDWRITTEN_PELAGO_EMPLOYEE_TOOLS = [
  'approval_decide',
  'approval_request',
  'im_send_file',
  'vault_list_credentials',
  'company_tool_add',
  'company_overview',
  'run_history',
  'automation_emergency_stop',
  'server_copy',
  'read_file',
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
  'web_fetch',
  'browser_open',
  'browser_snapshot',
  'browser_click',
  'browser_type',
  'browser_scroll',
  'browser_screenshot',
  'resolve_reference'
] as const

export type PelagoEmployeeTool =
  | SharedCardEmployeeToolName
  | (typeof HANDWRITTEN_PELAGO_EMPLOYEE_TOOLS)[number]

export const PELAGO_EMPLOYEE_TOOLS = mergeOrderedNames<PelagoEmployeeTool>({
  tableName: 'PELAGO_EMPLOYEE_TOOLS',
  generated: SHARED_CARD_EMPLOYEE_TOOL_NAMES,
  handwritten: HANDWRITTEN_PELAGO_EMPLOYEE_TOOLS,
  insertBefore: {
    vault_http_request: 'company_tool_add',
    server_run: 'server_copy',
    create_document: 'edit_document',
    web_search: 'web_fetch'
  }
})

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

/** `images`: only where the employee calls the tool itself; a command prints text. */
export type PelagoEmployeeToolRunResult = {
  text: string
  isError: boolean
  images?: readonly { mediaType: string; data: string }[]
}
