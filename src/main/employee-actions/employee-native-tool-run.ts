// Runs one of Pelago Direct's own tools for an employee on another engine: `pelago bot vault request`,
// `pelago bot doc write`, ... The call goes through the very dispatcher Pelago Direct uses, so permission, sheet,
// checks and record are the same by construction.
import { randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import type { AgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { Bot } from '../../shared/bot-types'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type {
  PelagoEmployeeTool,
  PelagoEmployeeToolRunResult
} from '../../shared/ztc-bots/pelago-employee-tool-contract'
import type { ToolEntranceTool } from '../../shared/ztc-bots/pelago-tool-entrance'
import {
  FileTooLargeError,
  readLocalFileBounded
} from '../filesystem/local-file-io/local-regular-file-read'
import { PathSandboxError, resolveSandboxedReadPath } from '../pelago-direct/pelago-direct-path-sandbox'
import { dispatchDirectToolCall } from '../pelago-direct/pelago-direct-tool-dispatch'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import { TOOL_CARD_BY_NAME, type PelagoToolFromFileSpec } from '../pelago-tools'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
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

export const HANDWRITTEN_ARGS_FROM_FILE_TOOLS = [
  'edit_document',
  'web_fetch',
  'browser_open',
  'browser_type',
  'draft_email',
  'a2a_delegate',
  'create_spreadsheet',
  'edit_spreadsheet',
  'generate_presentation',
  'edit_presentation',
  'server_copy',
  'company_tool_add'
] as const

function applyFromFileSpec(
  spec: PelagoToolFromFileSpec,
  text: string
): Record<string, unknown> {
  switch (spec.kind) {
    case 'raw_text':
      return { [spec.field]: text }
    case 'trimmed_text':
      return { [spec.field]: text.trim() }
    case 'first_line_text':
      return { [spec.field]: (text.trim().split(/\r?\n/, 1)[0] ?? '').trim() }
    case 'json_object': {
      const value = parsed(text)
      if (Array.isArray(value)) {
        throw new Error('The file given with --from must hold one request as a JSON object.')
      }
      return value
    }
    case 'json_array_or_field': {
      const value = parsed(text)
      if (Array.isArray(value)) {
        return { [spec.field]: value }
      }
      return {
        [spec.field]: value[spec.field],
        ...(spec.copyTrueBoolField && value[spec.copyTrueBoolField] === true
          ? { [spec.copyTrueBoolField]: true }
          : {})
      }
    }
    case 'json_object_or_wrap': {
      const value = parsed(text)
      if (!Array.isArray(value) && spec.field in value) {
        return spec.mergeIfFieldPresent ? value : { [spec.field]: value[spec.field] }
      }
      return { [spec.field]: value }
    }
  }
}

/** What the content of the file means for each tool. */
export function argsFromFile(
  tool: PelagoEmployeeTool | ToolEntranceTool,
  text: string
): Record<string, unknown> {
  const card = TOOL_CARD_BY_NAME.get(tool)
  if (card) {
    if (!card.fromFile) {
      throw new Error(`"${tool}" takes nothing from a file.`)
    }
    return applyFromFileSpec(card.fromFile, text)
  }
  switch (tool) {
    case 'edit_document': {
      const value = parsed(text)
      return Array.isArray(value) ? { changes: value } : { changes: value.changes }
    }
    case 'web_fetch':
    case 'browser_open':
      return { url: (text.trim().split(/\r?\n/, 1)[0] ?? '').trim() }
    case 'browser_type':
      return { value: text }
    case 'draft_email':
      return { body: text }
    case 'a2a_delegate':
      return { prompt: text }
    case 'create_spreadsheet': {
      const value = parsed(text)
      return Array.isArray(value) ? { sheets: value } : { sheets: value.sheets }
    }
    case 'edit_spreadsheet': {
      const value = parsed(text)
      if (Array.isArray(value)) {
        return { changes: value }
      }
      return {
        changes: value.changes,
        ...(value.allow_ref_errors === true ? { allow_ref_errors: true } : {})
      }
    }
    case 'generate_presentation': {
      const value = parsed(text)
      return !Array.isArray(value) && 'spec' in value ? value : { spec: value }
    }
    case 'edit_presentation': {
      const value = parsed(text)
      return Array.isArray(value) ? { changes: value } : { changes: value.changes }
    }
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

/** Reads the file as the employee may read files with O_NOFOLLOW + bounded fd read, never following symlinks. */
async function readFrom(path: string, ctx: DirectToolDispatchContext): Promise<string> {
  const { targetPath } = await resolveSandboxedReadPath(ctx.launchDirectory, path, ctx)
  const fsTarget = windowsFsPath(targetPath)
  const isWin = process.platform === 'win32'
  let preStat: Awaited<ReturnType<typeof lstat>> | null = null
  let preReal: string | null = null
  if (isWin) {
    preStat = await lstat(fsTarget, { bigint: true })
    if (preStat.isSymbolicLink() || !preStat.isFile()) {
      throw new PathSandboxError(`Refusing to read non-regular or linked file "${path}".`)
    }
    preReal = await realpath(fsTarget)
  }
  let flags = fsConstants.O_RDONLY
  if (typeof fsConstants.O_NONBLOCK === 'number') { flags |= fsConstants.O_NONBLOCK }
  if (typeof fsConstants.O_NOFOLLOW === 'number') { flags |= fsConstants.O_NOFOLLOW }
  const handle = await open(fsTarget, flags)
  try {
    const info = await handle.stat({ bigint: true })
    if (!info.isFile()) {
      throw new PathSandboxError(`Path "${path}" is not a regular file.`)
    }
    if (isWin && preStat && preReal !== null) {
      const postReal = await realpath(fsTarget).catch(() => null)
      if (
        info.dev !== preStat.dev ||
        info.ino !== preStat.ino ||
        !postReal ||
        postReal.replace(/^\\\\\?\\/, '').toLowerCase() !== preReal.replace(/^\\\\\?\\/, '').toLowerCase()
      ) {
        throw new PathSandboxError(`Refusing read: "${path}" changed during open.`)
      }
    }
    if (info.size > BigInt(MAX_FROM_BYTES)) {
      throw new Error('The file given with --from is over 4 MB.')
    }
    return (await readLocalFileBounded(handle, MAX_FROM_BYTES, Number(info.size))).toString('utf8')
  } catch (error) {
    if (error instanceof FileTooLargeError) {
      throw new Error('The file given with --from is over 4 MB.')
    }
    throw error
  } finally {
    await handle.close()
  }
}

/** Saved-password calls and ask-mode mutating browser actions ask in chat when company policy is autonomous;
 *  from a CLI command there is no chat card, so step down to balanced to show an owner approval sheet instead. */
function withSheetForInteractiveTool(
  ctx: DirectToolDispatchContext,
  tool: PelagoEmployeeTool | ToolEntranceTool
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

export async function runEmployeeTool(
  deps: EmployeeToolContextDeps & { folderOf: (sessionId: string) => Promise<string> },
  input: {
    bot: Bot
    sessionId: string
    turnId?: string
    permission: AgentChatPermissionChoice | undefined
    interactionMode?: 'default' | 'plan' | 'ask'
    actsForOwner?: boolean
    readOnlyMode?: ReadOnlySessionMode | null
    tool: PelagoEmployeeTool | ToolEntranceTool
    args: Record<string, unknown>
    from?: string
    /** Called as a tool at the entrance, not as a command: hints name parameters, and pictures are shown. */
    isDirectCall?: boolean
    signal: AbortSignal
  }
): Promise<PelagoEmployeeToolRunResult> {
  const employee = employeeOfSession(deps.runtime, input.sessionId, {
    allowLookAround:
      input.tool === 'company_overview' || input.tool === 'run_history' || input.tool === 'read_file'
  })
  if (!employee || employee.bot.id !== input.bot.id) {
    throw new Error('This command works only in a chat of an active employee.')
  }
  const ctx = await employeeToolContext(deps, employee, {
    sessionId: input.sessionId,
    ...(input.turnId ? { turnId: input.turnId } : {}),
    folder: await deps.folderOf(input.sessionId),
    permission: input.permission ?? 'ask',
    ...(input.interactionMode ? { interactionMode: input.interactionMode } : {}),
    ...(input.actsForOwner !== undefined ? { actsForOwner: input.actsForOwner } : {}),
    ...(input.readOnlyMode !== undefined ? { readOnlyMode: input.readOnlyMode } : {}),
    attachVisionOcr: input.tool === 'read_file',
    signal: input.signal,
    onNotice: approvalNoticeWriter(input.sessionId)
  })
  const fromFile =
    input.from === undefined ? {} : argsFromFile(input.tool, await readFrom(input.from, ctx))
  const dispatchCtx: DirectToolDispatchContext = {
    ...ctx,
    onOtherEngine: false,
    invokedViaEmployeeCli: !input.isDirectCall,
    ...(input.isDirectCall || input.tool === 'browser_screenshot' ? { supportsVision: true } : {}),
    ...(input.tool === 'read_file' && !input.isDirectCall
      ? { imageOutputMode: 'text-only-cli' as const }
      : {})
  }
  const outcome = await dispatchDirectToolCall(
    {
      callId: `employee-tool:${randomUUID()}`,
      name: input.tool,
      argsJson: JSON.stringify({ ...fromFile, ...input.args })
    },
    withSheetForInteractiveTool(dispatchCtx, input.tool)
  )
  if (outcome.kind === 'interrupted' || outcome.part.kind !== 'tool_result') {
    return { text: 'Stopped before it was done.', isError: true }
  }
  const images = input.isDirectCall
    ? (outcome.part.images ?? []).flatMap(({ mediaType, data }) =>
        mediaType && data ? [{ mediaType, data }] : []
      )
    : []
  return {
    text: outcome.part.text,
    isError: outcome.part.isError === true,
    ...(images.length > 0 ? { images } : {})
  }
}
