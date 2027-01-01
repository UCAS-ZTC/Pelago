// Shared-folder overwrite pre-gate and execution wrappers for Pelago Direct creation tools, downloads, and screenshots.
import type {
  SharedFileOverwriteDecision,
  SharedFileWriteInspectInput
} from '../bots/pelago-org/pelago-shared-file-overwrite-policy'
import { SharedFileExistsRaceError } from './pelago-direct-exclusive-file-write'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import { resolveSandboxedWritePath } from './pelago-direct-path-sandbox'
import {
  activeSharedReservedPathKeys,
  canonicalSharedGuardKey,
  getInFlightOrRecentSharedAuthor,
  getRecentSharedWinner,
  isPathInWritableSharedDirs,
  releaseSharedWriteClaim,
  tryAcquireSharedWriteClaim
} from './pelago-direct-shared-file-claims'
import type { PendingDirectToolCall } from './pelago-direct-stream-iteration'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch-helpers'
import type { DirectToolExecutionOutput, DirectToolRunContext } from './pelago-direct-tool-runner'

export {
  SharedFileExistsRaceError,
  writeFileDurableOrExclusive,
  writeFileExclusiveDurable
} from './pelago-direct-exclusive-file-write'
export {
  activeSharedReservedPathKeys,
  canonicalSharedGuardKey,
  getInFlightOrRecentSharedAuthor,
  getRecentSharedWinner,
  isPathInWritableSharedDirs,
  releaseSharedWriteClaim,
  resetSharedFileGuardMemoryForTests,
  tryAcquireSharedWriteClaim
} from './pelago-direct-shared-file-claims'

function readTrimmedStr(args: Record<string, unknown>, key: string): string | null {
  const value = args[key]
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

/** Extracts the destination path argument for whole-file creation and deliverable-saving tools. */
export function sharedCreationTargetPath(toolName: string, args: Record<string, unknown>): string | null {
  switch (toolName) {
    case 'create_spreadsheet':
    case 'create_document':
    case 'write_file':
      return readTrimmedStr(args, 'path')
    case 'generate_presentation':
      return readTrimmedStr(args, 'output_path')
    case 'browser_screenshot':
      return readTrimmedStr(args, 'save_as')
    case 'vault_http_request':
      return readTrimmedStr(args, 'save_response_to')
    case 'server_copy':
      return readTrimmedStr(args, 'download') ? readTrimmedStr(args, 'to') : null
    default:
      return null
  }
}

function isNewOnlyDeliverableTool(toolName: string): boolean {
  return toolName === 'browser_screenshot' || toolName === 'vault_http_request' || toolName === 'server_copy'
}

export function bindSharedFileWriteInspector(
  bridge: PelagoDirectExecutionGovernanceBridge | undefined
): PelagoDirectExecutionGovernanceBridge['inspectSharedFileWrite'] {
  const inspect = bridge?.inspectSharedFileWrite
  if (!inspect) {
    return undefined
  }
  const readOwnerMsgs = bridge.readVerifiedOwnerMessages
  return (input: SharedFileWriteInspectInput) =>
    inspect({
      ...input,
      ...(readOwnerMsgs && !input.readVerifiedOwnerMessages ? { readVerifiedOwnerMessages: readOwnerMsgs } : {})
    })
}

/** Runs BEFORE approval sheets so same-name collisions in shared folders refuse immediately even in strict mode. */
export async function precheckSharedFileCreationGate(
  call: PendingDirectToolCall,
  parsedArgs: Record<string, unknown>,
  ctx: DirectToolDispatchContext,
  bridge: PelagoDirectExecutionGovernanceBridge | undefined
): Promise<{ kind: 'deny'; reason: string } | null> {
  const inspect = bindSharedFileWriteInspector(bridge)
  const callerBotId = ctx.botId ?? ctx.initialBotId ?? undefined
  const rawPath = sharedCreationTargetPath(call.name, parsedArgs)
  if (!inspect || !callerBotId || !rawPath || !ctx.writableAllowedDirs?.length) {
    return null
  }
  const resolved = await resolveSandboxedWritePath(ctx.launchDirectory, rawPath, {
    writableAllowedDirs: ctx.writableAllowedDirs,
    externalWriteScope: ctx.externalWriteScope
  }).catch(() => null)
  if (!resolved || !(await isPathInWritableSharedDirs(resolved.targetPath, ctx.writableAllowedDirs))) {
    return null
  }
  const key = canonicalSharedGuardKey(resolved.targetPath)
  const decision = await inspect({
    absPath: resolved.targetPath,
    callerBotId,
    sessionId: ctx.sessionId,
    turnId: ctx.turnId,
    toolName: call.name,
    invokedViaEmployeeCli: ctx.invokedViaEmployeeCli,
    forceNewOnly: isNewOnlyDeliverableTool(call.name),
    inFlightOrRecentAuthor: getInFlightOrRecentSharedAuthor(key),
    reservedPathKeys: activeSharedReservedPathKeys()
  })
  return decision.kind === 'block' ? { kind: 'deny', reason: decision.message } : null
}

/** Wraps whole-file creation tool execution with synchronous in-flight locking and exclusive atomic writes. */
export async function runWithSharedFileCreationGuard(
  toolName: string,
  args: Record<string, unknown>,
  ctx: DirectToolRunContext,
  run: (guardedCtx: DirectToolRunContext) => Promise<DirectToolExecutionOutput>
): Promise<DirectToolExecutionOutput> {
  const inspect = ctx.inspectSharedFileWrite
  const callerBotId = ctx.botId ?? ctx.initialBotId ?? undefined
  const rawPath = sharedCreationTargetPath(toolName, args)
  if (!inspect || !callerBotId || !rawPath || !ctx.writableAllowedDirs?.length) {
    return run(ctx)
  }
  const resolved = await resolveSandboxedWritePath(ctx.launchDirectory, rawPath, {
    writableAllowedDirs: ctx.writableAllowedDirs,
    externalWriteScope: ctx.externalWriteScope
  }).catch(() => null)
  if (!resolved || !(await isPathInWritableSharedDirs(resolved.targetPath, ctx.writableAllowedDirs))) {
    return run(ctx)
  }
  const targetAbs = resolved.targetPath
  const forceNewOnly = isNewOnlyDeliverableTool(toolName)
  const claim = tryAcquireSharedWriteClaim(targetAbs, callerBotId)
  if (!claim.acquired) {
    const contestedDecision = await inspect({
      absPath: targetAbs,
      callerBotId,
      sessionId: ctx.sessionId,
      turnId: ctx.turnId,
      toolName,
      invokedViaEmployeeCli: ctx.invokedViaEmployeeCli,
      forceNewOnly: true,
      inFlightOrRecentAuthor: {
        botId: claim.holder.botId,
        actorName: null,
        actorKind: 'bot',
        writtenAt: claim.holder.startedAt,
        delegationId: null,
        source: 'in_flight'
      },
      reservedPathKeys: activeSharedReservedPathKeys()
    })
    return {
      text:
        contestedDecision.kind === 'block'
          ? contestedDecision.message
          : `"${resolved.displayPath}" is currently being written by another employee; choose another name.`,
      isError: true
    }
  }

  let succeeded = false
  try {
    const decision = await inspect({
      absPath: targetAbs,
      callerBotId,
      sessionId: ctx.sessionId,
      turnId: ctx.turnId,
      toolName,
      invokedViaEmployeeCli: ctx.invokedViaEmployeeCli,
      forceNewOnly,
      inFlightOrRecentAuthor: getRecentSharedWinner(claim.key),
      reservedPathKeys: activeSharedReservedPathKeys()
    })
    if (decision.kind === 'block') {
      return { text: decision.message, isError: true }
    }
    const exclusiveCreate =
      forceNewOnly || (decision.kind === 'allow' && decision.reason === 'not_existing')
    let out: DirectToolExecutionOutput
    try {
      out = await run({ ...ctx, exclusiveCreate })
    } catch (error) {
      if (error instanceof SharedFileExistsRaceError) {
        const afterRace = await inspect({
          absPath: targetAbs,
          callerBotId,
          sessionId: ctx.sessionId,
          turnId: ctx.turnId,
          toolName,
          invokedViaEmployeeCli: ctx.invokedViaEmployeeCli,
          forceNewOnly: true,
          inFlightOrRecentAuthor: getRecentSharedWinner(claim.key),
          reservedPathKeys: activeSharedReservedPathKeys()
        })
        return {
          text: afterRace.kind === 'block' ? afterRace.message : error.message,
          isError: true
        }
      }
      throw error
    }
    succeeded = !out.isError
    if (!out.isError && decision.kind === 'allow_records_unavailable') {
      return { ...out, text: `${out.text}\n${decision.note}` }
    }
    return out
  } finally {
    releaseSharedWriteClaim(claim.key, claim.claimId, succeeded, callerBotId)
  }
}

/** Rich collision message for new-only deliverable writers (`browser_screenshot`, `vault_http_request`, `server_copy`). */
export async function checkNewOnlySharedDeliverableCollision(
  absPath: string,
  toolName: string,
  ctx: DirectToolRunContext
): Promise<string | null> {
  const inspect = ctx.inspectSharedFileWrite
  const callerBotId = ctx.botId ?? ctx.initialBotId ?? undefined
  if (!inspect || !callerBotId || !(await isPathInWritableSharedDirs(absPath, ctx.writableAllowedDirs))) {
    return null
  }
  const decision: SharedFileOverwriteDecision = await inspect({
    absPath,
    callerBotId,
    sessionId: ctx.sessionId,
    turnId: ctx.turnId,
    toolName,
    invokedViaEmployeeCli: ctx.invokedViaEmployeeCli,
    forceNewOnly: true,
    inFlightOrRecentAuthor: getRecentSharedWinner(canonicalSharedGuardKey(absPath)),
    reservedPathKeys: activeSharedReservedPathKeys()
  })
  return decision.kind === 'block' ? decision.message : null
}
