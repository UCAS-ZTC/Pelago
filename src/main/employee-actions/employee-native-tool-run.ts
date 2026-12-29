// Runs one of Pelago Direct's own tools for an employee on another engine: `pelago bot vault request`,
// `pelago bot doc write`, ... The call goes through the very dispatcher Pelago Direct uses, so permission, sheet,
// checks and record are the same by construction.
import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import type { AgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { Bot } from '../../shared/bot-types'
import type {
  PelagoEmployeeTool,
  PelagoEmployeeToolRunResult
} from '../../shared/ztc-bots/pelago-employee-tool-contract'
import { resolveSandboxedReadPath } from '../pelago-direct/pelago-direct-path-sandbox'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { approvalNoticeWriter } from './employee-action-runtime'
import {
  employeeOfSession,
  employeeToolContext,
  type EmployeeToolContextDeps
} from './employee-tool-context'

const MAX_FROM_BYTES = 4 * 1024 * 1024

function parsed(text: string): Record<string, unknown> | unknown[] {
  let value: unknown
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch (error) {
    throw new Error(
      `The file given with --from is not valid JSON: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  if (typeof value !== 'object' || value === null) {
    throw new Error('The file given with --from must hold a JSON object or a list.')
  }
  return value as Record<string, unknown> | unknown[]
}

/** What the content of the file means for each tool. */
export function argsFromFile(tool: PelagoEmployeeTool, text: string): Record<string, unknown> {
  switch (tool) {
    case 'create_document':
      return { markdown: text }
    case 'web_fetch':
      return { url: (text.trim().split(/\r?\n/, 1)[0] ?? '').trim() }
    case 'web_search':
      return { query: text.trim() }
    case 'draft_email':
      return { body: text }
    case 'a2a_delegate':
      return { prompt: text }
    case 'create_spreadsheet': {
      const value = parsed(text)
      return Array.isArray(value) ? { sheets: value } : { sheets: value.sheets }
    }
    case 'generate_presentation': {
      const value = parsed(text)
      return !Array.isArray(value) && 'spec' in value ? value : { spec: value }
    }
    case 'vault_http_request':
    case 'server_run':
    case 'server_copy': {
      const value = parsed(text)
      if (Array.isArray(value)) {
        throw new Error('The file given with --from must hold one request as a JSON object.')
      }
      return value
    }
    case 'company_tool_add': {
      const value = parsed(text)
      return !Array.isArray(value) && 'draft' in value ? { draft: value.draft } : { draft: value }
    }
    default:
      throw new Error(`"${tool}" takes nothing from a file.`)
  }
}

/** Reads the file as the employee may read files, never as whoever runs the command. */
async function readFrom(path: string, ctx: DirectToolDispatchContext): Promise<string> {
  const { targetPath } = await resolveSandboxedReadPath(ctx.launchDirectory, path, ctx)
  if ((await stat(targetPath)).size > MAX_FROM_BYTES) {
    throw new Error('The file given with --from is over 4 MB.')
  }
  return readFile(targetPath, 'utf8')
}

/** The saved-password tool asks in the chat when the company leaves everything to the employee; from a command
 *  there is no such card, so the owner gets a sheet. */
function withSheetForVault(
  ctx: DirectToolDispatchContext,
  tool: PelagoEmployeeTool
): DirectToolDispatchContext {
  const collab = ctx.pelagoDirectCollab
  if (tool !== 'vault_http_request' || !collab) {
    return ctx
  }
  return {
    ...ctx,
    pelagoDirectCollab: {
      ...collab,
      readGovernancePolicy: async () => {
        const policy = await collab.readGovernancePolicy()
        return policy === 'autonomous' ? 'balanced' : policy
      }
    }
  }
}

export async function runEmployeeTool(
  deps: EmployeeToolContextDeps & { folderOf: (sessionId: string) => Promise<string> },
  input: {
    bot: Bot
    sessionId: string
    permission: AgentChatPermissionChoice | undefined
    actsForOwner?: boolean
    tool: PelagoEmployeeTool
    args: Record<string, unknown>
    from?: string
    signal: AbortSignal
  }
): Promise<PelagoEmployeeToolRunResult> {
  const employee = employeeOfSession(deps.runtime, input.sessionId, {
    allowLookAround: input.tool === 'company_overview'
  })
  if (!employee || employee.bot.id !== input.bot.id) {
    throw new Error('This command works only in a chat of an active employee.')
  }
  const ctx = await employeeToolContext(deps, employee, {
    sessionId: input.sessionId,
    folder: await deps.folderOf(input.sessionId),
    permission: input.permission ?? 'ask',
    actsForOwner: input.actsForOwner ?? true,
    signal: input.signal,
    onNotice: approvalNoticeWriter(input.sessionId)
  })
  const fromFile =
    input.from === undefined ? {} : argsFromFile(input.tool, await readFrom(input.from, ctx))
  const outcome = await dispatchDirectToolCall(
    {
      callId: `employee-tool:${randomUUID()}`,
      name: input.tool,
      argsJson: JSON.stringify({ ...fromFile, ...input.args })
    },
    withSheetForVault({ ...ctx, onOtherEngine: false }, input.tool)
  )
  if (outcome.kind === 'interrupted' || outcome.part.kind !== 'tool_result') {
    return { text: 'Stopped before it was done.', isError: true }
  }
  return { text: outcome.part.text, isError: outcome.part.isError === true }
}
