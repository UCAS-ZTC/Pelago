// Tool schema, Direct policy classifier, sandboxed executor, and concise post-write undo hint for `undo_file_change`.
import { posix } from 'node:path'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import { isSensitiveWorkspaceSecretPath } from './pelago-direct-tool-registry'
import { hasProtectedWritableExternalPath } from './pelago-direct-writable-allowlist'
import { isProtectedPlace, type DirectReadScope } from './pelago-direct-plain-read'
import type { DirectToolExecutionOutput, DirectToolRunContext } from './pelago-direct-tool-runner'
import type { DirectToolPolicyVerdict } from './pelago-direct-tool-policy'
import { isDirectFileChangeTool } from './pelago-direct-file-write-tools'
import { isCompanyBotContext } from './pelago-direct-tool-exec-audit-preview'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch-helpers'
import type { PreExecutionAuditState } from './pelago-direct-tool-exec-gate'

export const UNDO_FILE_CHANGE_TOOL_NAME = 'undo_file_change'

export const PELAGO_DIRECT_UNDO_FILE_TOOL: ModelFabricIrTool = {
  name: UNDO_FILE_CHANGE_TOOL_NAME,
  description:
    'Undo changes to a file and restore the real earlier bytes from Pelago snapshot storage. Use this whenever the owner asks to undo, revert, restore, or go back to a previous version instead of manually editing text back. Without extra options, restores the file to before the latest owner message batch in this chat. Called again it goes one step further back; redo: true brings back what was undone. Pass steps to revert the last N changes, list: true to view undoable changes, or even_if_changed: true ONLY after the owner explicitly agrees to overwrite a later edit.',
  inputSchema: {
    type: 'object',
    properties: {
      path: {
        type: 'string',
        description:
          'Workspace-relative path, or absolute path inside an authorized Shared Deliverable Workspace.'
      },
      steps: {
        type: 'integer',
        description: 'Optional number of recent changes to undo (>= 1). Omit to undo the latest owner-message batch.'
      },
      list: {
        type: 'boolean',
        description: 'When true, list undoable changes for this file (time, who, action, size) without changing disk.'
      },
      redo: {
        type: 'boolean',
        description: 'When true, bring back what the latest undo of this file took away.'
      },
      even_if_changed: {
        type: 'boolean',
        description:
          'Restore even if the file was modified afterward by someone else or another chat. Use ONLY after the owner explicitly agrees.'
      }
    },
    required: ['path']
  }
}

function toPosixNoTrailing(raw: string): string {
  return posix.normalize(raw.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
}

function relativeToAuthorizedRoots(rawPath: string, scope: DirectReadScope): string | null {
  const norm = toPosixNoTrailing(rawPath)
  const isAbs = norm.startsWith('/') || /^[a-z]:\//i.test(norm)
  if (!isAbs) {
    return norm.replace(/^\.\//, '')
  }
  const lower = norm.toLowerCase()
  for (const dir of [scope.launchDirectory, ...(scope.writableAllowedDirs ?? [])]) {
    if (!dir?.trim()) {
      continue
    }
    const base = toPosixNoTrailing(dir).toLowerCase()
    if (lower.startsWith(`${base}/`)) {
      return norm.slice(base.length + 1)
    }
  }
  return null
}

export function isUndoProtectedPath(rawPath: string, scope: DirectReadScope): boolean {
  const trimmed = rawPath.trim()
  if (!trimmed) {
    return false
  }
  if (isProtectedPlace(trimmed, scope)) {
    return true
  }
  const rel = relativeToAuthorizedRoots(trimmed, scope)
  if (rel !== null) {
    return hasProtectedWritableExternalPath(rel) || isSensitiveWorkspaceSecretPath(rel)
  }
  const normalized = toPosixNoTrailing(trimmed)
  return isSensitiveWorkspaceSecretPath(normalized) && !scope.launchDirectory
}

/** Policy gate for `undo_file_change`: requires owner-acting employee session, never asks for approval. */
export function classifyUndoFileDirectToolPolicy(
  args: Record<string, unknown>,
  ctx: DirectReadScope & {
    isBotSession?: boolean
    hasBoundPersona?: boolean
    isStructuredWorkerSession?: boolean
    hasCollabServices?: boolean
  }
): DirectToolPolicyVerdict {
  if (ctx.actsForOwner !== true) {
    return {
      decision: 'deny',
      reason: 'Tool "undo_file_change" requires an owner-acting employee turn.'
    }
  }
  if (!ctx.isBotSession && !ctx.hasBoundPersona && !ctx.isStructuredWorkerSession) {
    return {
      decision: 'deny',
      reason: 'Tool "undo_file_change" is only available in an active company employee session.'
    }
  }
  const rawPath = typeof args.path === 'string' ? args.path.trim() : ''
  if (rawPath && isUndoProtectedPath(rawPath, ctx)) {
    return {
      decision: 'deny',
      reason: `Refusing to undo protected or sensitive file "${rawPath}".`
    }
  }
  return { decision: 'allow' }
}

export async function execDirectUndoFileChange(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  const rawPath = typeof args.path === 'string' ? args.path.trim() : ''
  if (!rawPath) {
    return { text: 'Missing required string argument "path".', isError: true }
  }
  let steps: number | undefined
  if (args.steps !== undefined) {
    if (
      typeof args.steps !== 'number' ||
      !Number.isFinite(args.steps) ||
      !Number.isInteger(args.steps) ||
      args.steps < 1
    ) {
      return { text: 'Argument "steps" must be a whole number >= 1.', isError: true }
    }
    steps = args.steps
  }
  const list = args.list === true
  const redo = args.redo === true
  const evenIfChanged = args.even_if_changed === true
  if (ctx.actsForOwner !== true) {
    return {
      text: 'Undo is only available during an employee turn acting for the owner.',
      isError: true
    }
  }
  if (!ctx.undoFileChange || !ctx.botId) {
    return {
      text: 'File undo is unavailable in this session.',
      isError: true
    }
  }
  return ctx.undoFileChange({
    sessionId: ctx.sessionId,
    ...(ctx.turnId ? { turnId: ctx.turnId } : {}),
    botId: ctx.botId,
    rawPath,
    launchDirectory: ctx.launchDirectory,
    writableAllowedDirs: ctx.writableAllowedDirs,
    ...(steps !== undefined ? { steps } : {}),
    ...(list ? { list: true } : {}),
    ...(redo ? { redo: true } : {}),
    ...(evenIfChanged ? { evenIfChanged: true } : {}),
    invokedViaEmployeeCli: ctx.invokedViaEmployeeCli === true
  })
}

/** One short hint appended after successful employee file writes/edits when a real snapshot was saved. */
export function appendDirectFileUndoHint(
  text: string,
  options: {
    displayPath: string
    invokedViaEmployeeCli?: boolean
    hasRestorableSnapshot: boolean
  }
): string {
  if (!options.hasRestorableSnapshot) {
    return text
  }
  const hint = options.invokedViaEmployeeCli
    ? `To restore the earlier file, run: pelago bot doc undo --file "${options.displayPath}".`
    : 'To restore the earlier file, call undo_file_change.'
  return text.includes(hint) ? text : `${text}\n${hint}`
}

/** Handles workspace file notification on undo and appends the concise undo hint after snapshotted writes. */
export function finalizeDirectUndoAndHint(
  toolName: string,
  parsedArgs: Record<string, unknown>,
  executed: DirectToolExecutionOutput,
  liveCtx: DirectToolDispatchContext,
  preAudit: PreExecutionAuditState
): string {
  if (
    !executed.isError &&
    toolName === UNDO_FILE_CHANGE_TOOL_NAME &&
    parsedArgs.list !== true &&
    typeof parsedArgs.path === 'string'
  ) {
    liveCtx.pelagoDirectCollab?.notifyWorkspaceFileChanged?.({
      sessionId: liveCtx.sessionId,
      path: parsedArgs.path,
      cwd: liveCtx.launchDirectory
    })
    return executed.text
  }
  if (
    !executed.isError &&
    isDirectFileChangeTool(toolName) &&
    isCompanyBotContext(liveCtx) &&
    preAudit.fileTarget?.before &&
    preAudit.fileTarget.before.irreversible !== true
  ) {
    return appendDirectFileUndoHint(executed.text, {
      displayPath: preAudit.fileTarget.displayPath,
      invokedViaEmployeeCli: liveCtx.invokedViaEmployeeCli,
      hasRestorableSnapshot: true
    })
  }
  return executed.text
}
