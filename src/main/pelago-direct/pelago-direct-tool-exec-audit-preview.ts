// Target file resolution and pre-approval diff preview helpers for Pelago Direct execution auditing.
import { applyTextEditReplacement } from './workspace-bridge/direct-workspace-bridge'
import {
  applyDirectHashlineEditsToText,
  buildBoundedDirectDiff,
  readDirectPriorForWrite
} from './pelago-direct-file-io'
import { directFileToolPath } from './pelago-direct-file-write-tools'
import { officeFilePreviewText } from '../pelago-office-files/pelago-office-direct-tools'
import {
  PathSandboxError,
  resolveSandboxedDeletePath,
  resolveSandboxedWritePath
} from './pelago-direct-path-sandbox'
import { isShortSleepCommand } from './pelago-cli-command-check'
import { isSafeSingleStructuredWorkerCommand } from './pelago-direct-bot-report-command'
import { isGovernedBotCommand } from './pelago-direct-bot-text-file'
import { isStrictReadOnlyShellCommand } from './pelago-direct-governance-policy'
import { isOwnAgentRead, isOwnCliRead } from './pelago-direct-own-cli-read'
import { isPureCalculation } from './pelago-direct-pure-calculation'
import { readOnlyPythonCommandOpens } from './pelago-direct-python-fs-check'
import {
  resolveOwnAgentReadCheck,
  type DirectToolDispatchContext
} from './pelago-direct-tool-dispatch-helpers'

export function readDirectArgStr(args: Record<string, unknown>, key: string): string {
  const v = args[key]
  return typeof v === 'string' ? v.trim() : ''
}

export function isCompanyBotContext(ctx: DirectToolDispatchContext): boolean {
  return (
    ctx.isBotHomeSession === true ||
    ctx.isStructuredWorkerSession === true ||
    Boolean(ctx.botId || ctx.initialBotId)
  )
}

export async function resolveFileTargetForAudit(
  toolName: string,
  args: Record<string, unknown>,
  ctx: DirectToolDispatchContext
): Promise<
  | { ok: true; absPath: string; displayPath: string; isExternalOwnerPlace?: boolean }
  | { ok: false; sandboxError?: string }
> {
  const rawPath = directFileToolPath(toolName, args)
  if (!rawPath) {
    return { ok: false }
  }
  const writeOpts =
    ctx.writableAllowedDirs?.length || ctx.externalWriteScope
      ? {
          ...(ctx.writableAllowedDirs?.length ? { writableAllowedDirs: ctx.writableAllowedDirs } : {}),
          ...(ctx.externalWriteScope ? { externalWriteScope: ctx.externalWriteScope } : {})
        }
      : undefined
  try {
    const resolved =
      toolName === 'delete_file'
        ? await resolveSandboxedDeletePath(ctx.launchDirectory, rawPath, writeOpts)
        : await resolveSandboxedWritePath(ctx.launchDirectory, rawPath, writeOpts)
    return {
      ok: true,
      absPath: resolved.targetPath,
      displayPath: resolved.displayPath,
      ...(resolved.isExternalOwnerPlace ? { isExternalOwnerPlace: true } : {})
    }
  } catch (err) {
    if (err instanceof PathSandboxError) {
      return { ok: false, sandboxError: err.message }
    }
    return { ok: false }
  }
}

export async function buildPreApprovalFileDiffPreview(
  toolName: string,
  args: Record<string, unknown>,
  absPath: string,
  displayPath: string
): Promise<string | undefined> {
  try {
    const officeText = officeFilePreviewText(toolName, args)
    if (officeText !== null) {
      return buildBoundedDirectDiff(displayPath, '/dev/null', '', officeText)?.patch
    }
    if (toolName === 'write_file' && typeof args.content === 'string') {
      const prior = await readDirectPriorForWrite(absPath, displayPath)
      if (prior.status === 'opaque') {
        return undefined
      }
      return buildBoundedDirectDiff(
        displayPath,
        prior.status === 'missing' ? '/dev/null' : `a/${displayPath}`,
        prior.status === 'text' ? prior.text : '',
        args.content
      )?.patch
    }
    if (toolName === 'edit_file' && Array.isArray(args.hashline_edits)) {
      const prior = await readDirectPriorForWrite(absPath, displayPath)
      if (prior.status !== 'text') {
        return undefined
      }
      const applied = applyDirectHashlineEditsToText(displayPath, prior.text, args.hashline_edits)
      if (!applied.ok || applied.content === prior.text) {
        return undefined
      }
      return buildBoundedDirectDiff(displayPath, `a/${displayPath}`, prior.text, applied.content)?.patch
    }
    if (
      toolName === 'edit_file' &&
      typeof args.old_text === 'string' &&
      typeof args.new_text === 'string' &&
      args.old_text.length > 0
    ) {
      const prior = await readDirectPriorForWrite(absPath, displayPath)
      if (prior.status !== 'text') {
        return undefined
      }
      const edited = applyTextEditReplacement(
        displayPath,
        prior.text,
        args.old_text,
        args.new_text,
        args.replace_all === true
      )
      return 'errorText' in edited || edited.after === prior.text
        ? undefined
        : buildBoundedDirectDiff(displayPath, `a/${displayPath}`, prior.text, edited.after)?.patch
    }
  } catch {
    return undefined
  }
  return undefined
}

/** True when a shell command is read-only/governed and skips workspace fingerprint diffing. */
export function isAuditSkippedShellCommand(
  command: string,
  ctx: DirectToolDispatchContext,
  cwd?: string
): boolean {
  return (
    !command ||
    isStrictReadOnlyShellCommand(command, ctx) ||
    isOwnCliRead(command, ctx) ||
    isOwnAgentRead(command, { ...ctx, canReadOwnAgentSession: resolveOwnAgentReadCheck(ctx) }) ||
    isShortSleepCommand(command) ||
    isPureCalculation(command) ||
    readOnlyPythonCommandOpens(command, { ...ctx, cwd }) !== null ||
    isGovernedBotCommand(command, ctx) ||
    isSafeSingleStructuredWorkerCommand(command)
  )
}

/** Emits a pre-edit notice when an auto-allowed file edit targets a file too large to snapshot for undo. */
export function emitOversizedNoUndoNoticeIfNeeded(
  gateKind: string,
  omittedReason: string | null | undefined,
  emitNotice?: (message: string) => void
): void {
  if (gateKind !== 'approved' && omittedReason === 'exceeds_max_bytes') {
    emitNotice?.('This file is too large to back up; changing it cannot be undone.')
  }
}
