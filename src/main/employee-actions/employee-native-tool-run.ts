// Runs one of Pelago Direct's own tools for an employee on another engine: `pelago bot vault request`,
// `pelago bot doc write`, ... The call goes through the very dispatcher Pelago Direct uses, so permission, sheet,
// checks and record are the same by construction.
import { randomUUID } from 'node:crypto'
import { readFile, stat, writeFile } from 'node:fs/promises'
import type { AgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { Bot } from '../../shared/bot-types'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type {
  PelagoEmployeeTool,
  PelagoEmployeeToolRunResult
} from '../../shared/ztc-bots/pelago-employee-tool-contract'
import {
  ensureSandboxedParentDir,
  resolveSandboxedReadPath,
  resolveSandboxedWritePath
} from '../pelago-direct/pelago-direct-path-sandbox'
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
    case 'browser_open':
      return { url: (text.trim().split(/\r?\n/, 1)[0] ?? '').trim() }
    case 'browser_type':
      return { value: text }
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

/** Saved-password calls and ask-mode mutating browser actions ask in chat when company policy is autonomous;
 *  from a CLI command there is no chat card, so step down to balanced to show an owner approval sheet instead. */
function withSheetForInteractiveTool(
  ctx: DirectToolDispatchContext,
  tool: PelagoEmployeeTool
): DirectToolDispatchContext {
  const collab = ctx.pelagoDirectCollab
  const needsSheet =
    tool === 'vault_http_request' ||
    (tool === 'read_file' && ctx.actsForOwner !== false && ctx.readOnlyMode == null) ||
    ((tool === 'browser_click' || tool === 'browser_type') && ctx.permissionMode === 'ask')
  if (!needsSheet || !collab) {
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

async function saveScreenshotIfRequested(
  outPath: string | undefined,
  images: readonly { mediaType?: string; data?: string }[] | undefined,
  ctx: DirectToolDispatchContext
): Promise<{ savedPath: string; bytes: number } | { error: string } | null> {
  if (!outPath) {
    return null
  }
  const image = images?.[0]
  if (!image?.data) {
    return { error: 'the browser gave no picture. Nothing was saved.' }
  }
  if (!/\.png$/i.test(outPath)) {
    return { error: '--out must name a new .png file. Nothing was saved.' }
  }
  try {
    const resolved = await resolveSandboxedWritePath(ctx.launchDirectory, outPath, ctx)
    await ensureSandboxedParentDir(resolved.realRoot, resolved.targetPath)
    const buffer = Buffer.from(image.data, 'base64')
    // Only a new file: a picture never takes the place of something that is there.
    await writeFile(resolved.targetPath, buffer, { flag: 'wx' })
    return { savedPath: resolved.displayPath, bytes: buffer.length }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      return { error: 'there is a file of that name already. Choose another name.' }
    }
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

export async function runEmployeeTool(
  deps: EmployeeToolContextDeps & { folderOf: (sessionId: string) => Promise<string> },
  input: {
    bot: Bot
    sessionId: string
    permission: AgentChatPermissionChoice | undefined
    actsForOwner?: boolean
    readOnlyMode?: ReadOnlySessionMode | null
    tool: PelagoEmployeeTool
    args: Record<string, unknown>
    from?: string
    signal: AbortSignal
  }
): Promise<PelagoEmployeeToolRunResult> {
  const employee = employeeOfSession(deps.runtime, input.sessionId, {
    allowLookAround: input.tool === 'company_overview' || input.tool === 'read_file'
  })
  if (!employee || employee.bot.id !== input.bot.id) {
    throw new Error('This command works only in a chat of an active employee.')
  }
  const ctx = await employeeToolContext(deps, employee, {
    sessionId: input.sessionId,
    folder: await deps.folderOf(input.sessionId),
    permission: input.permission ?? 'ask',
    ...(input.actsForOwner !== undefined ? { actsForOwner: input.actsForOwner } : {}),
    ...(input.readOnlyMode !== undefined ? { readOnlyMode: input.readOnlyMode } : {}),
    attachVisionOcr: input.tool === 'read_file',
    signal: input.signal,
    onNotice: approvalNoticeWriter(input.sessionId)
  })
  const fromFile =
    input.from === undefined ? {} : argsFromFile(input.tool, await readFrom(input.from, ctx))
  const outPath =
    input.tool === 'browser_screenshot' && typeof input.args.out === 'string' && input.args.out.trim()
      ? input.args.out.trim()
      : undefined
  const mergedArgs: Record<string, unknown> = { ...fromFile, ...input.args }
  if (input.tool === 'browser_screenshot') {
    delete mergedArgs.out
  }
  const dispatchCtx: DirectToolDispatchContext = {
    ...ctx,
    onOtherEngine: false,
    ...(input.tool === 'browser_screenshot' ? { supportsVision: true } : {})
  }
  const outcome = await dispatchDirectToolCall(
    {
      callId: `employee-tool:${randomUUID()}`,
      name: input.tool,
      argsJson: JSON.stringify(mergedArgs)
    },
    withSheetForInteractiveTool(dispatchCtx, input.tool)
  )
  if (outcome.kind === 'interrupted' || outcome.part.kind !== 'tool_result') {
    return { text: 'Stopped before it was done.', isError: true }
  }
  if (input.tool === 'browser_screenshot' && !outcome.part.isError) {
    const saved = await saveScreenshotIfRequested(outPath, outcome.part.images, ctx)
    if (saved && 'error' in saved) {
      return { text: `Could not save screenshot: ${saved.error}`, isError: true }
    }
    if (saved) {
      return {
        text: `${outcome.part.text}\nSaved screenshot to: ${saved.savedPath} (${saved.bytes} bytes).`,
        isError: false
      }
    }
  }
  return { text: outcome.part.text, isError: outcome.part.isError === true }
}
