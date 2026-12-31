// Shared-folder same-name overwrite guard for Antigravity & Codex native whole-file writes.
// Runs before approval sheets and coordinates in-flight write claims with Pelago Direct creation tools.
import { resolveSandboxedWritePath } from '../pelago-direct/pelago-direct-path-sandbox'
import {
  activeSharedReservedPathKeys,
  bindSharedFileWriteInspector,
  getRecentSharedWinner,
  isPathInWritableSharedDirs,
  releaseSharedWriteClaim,
  tryAcquireSharedWriteClaim
} from '../pelago-direct/pelago-direct-shared-file-guard'
import { judgeSharedShellFiles } from '../pelago-direct/pelago-direct-shared-shell-gate'
import type { DirectToolDispatchContext } from '../pelago-direct/pelago-direct-tool-dispatch-helpers'
import {
  partsOf,
  type EmployeeAction,
  type EmployeeActionAnswer,
  type EmployeeActionRequest
} from './employee-action'
import type { EmployeeToolCall } from './employee-action-rules'

type HeldClaim = { key: string; claimId: string; botId: string }

export type EmployeeSharedFileGuard = {
  withGuard: (
    action: EmployeeAction,
    request: EmployeeActionRequest,
    ctx: DirectToolDispatchContext,
    runNext: () => Promise<EmployeeActionAnswer>
  ) => Promise<EmployeeActionAnswer>
  ended: (sessionId: string, callId: string, failed: boolean) => void
}

function callClaimKey(sessionId: string, callId: string): string {
  return JSON.stringify([sessionId, callId])
}

function releaseList(claims: readonly HeldClaim[], succeeded: boolean): void {
  for (const claim of claims) {
    releaseSharedWriteClaim(claim.key, claim.claimId, succeeded, claim.botId)
  }
}

export function createEmployeeSharedFileGuard(): EmployeeSharedFileGuard {
  const activeByCall = new Map<string, HeldClaim[]>()

  const releaseForCall = (sessionId: string, callId: string, succeeded: boolean): void => {
    const mapKey = callClaimKey(sessionId, callId)
    const claims = activeByCall.get(mapKey)
    if (!claims) {
      return
    }
    activeByCall.delete(mapKey)
    releaseList(claims, succeeded)
  }

  return {
    withGuard: async (action, request, ctx, runNext) => {
      const wholeWritePaths = partsOf(action).flatMap((part) =>
        part.kind === 'write' && part.wholeFile === true ? [...part.paths] : []
      )
      const inspect = bindSharedFileWriteInspector(ctx.pelagoDirectCollab?.executionGovernance)
      const callerBotId = ctx.botId ?? ctx.initialBotId ?? undefined
      if (wholeWritePaths.length === 0 || !inspect || !callerBotId || !ctx.writableAllowedDirs?.length) {
        return runNext()
      }

      const acquired: HeldClaim[] = []
      const seenKeys = new Set<string>()
      try {
        for (const rawPath of wholeWritePaths) {
          const resolved = await resolveSandboxedWritePath(ctx.launchDirectory, rawPath, {
            writableAllowedDirs: ctx.writableAllowedDirs,
            externalWriteScope: ctx.externalWriteScope
          }).catch(() => null)
          if (!resolved || !(await isPathInWritableSharedDirs(resolved.targetPath, ctx.writableAllowedDirs))) {
            continue
          }
          const claim = tryAcquireSharedWriteClaim(resolved.targetPath, callerBotId)
          if (seenKeys.has(claim.key)) {
            if (claim.acquired) {
              releaseSharedWriteClaim(claim.key, claim.claimId, false, callerBotId)
            }
            continue
          }
          seenKeys.add(claim.key)
          if (!claim.acquired) {
            releaseList(acquired, false)
            const contested = await inspect({
              absPath: resolved.targetPath,
              callerBotId,
              sessionId: request.sessionId,
              turnId: request.turnId ?? undefined,
              toolName: 'write_file',
              isNativeOtherEngineWrite: true,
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
              kind: 'refuse',
              reason:
                contested.kind === 'block'
                  ? contested.message
                  : `"${resolved.displayPath}" is currently being written by another employee; choose another name.`
            }
          }
          acquired.push({ key: claim.key, claimId: claim.claimId, botId: callerBotId })
          const decision = await inspect({
            absPath: resolved.targetPath,
            callerBotId,
            sessionId: request.sessionId,
            turnId: request.turnId ?? undefined,
            toolName: 'write_file',
            isNativeOtherEngineWrite: true,
            inFlightOrRecentAuthor: getRecentSharedWinner(claim.key),
            reservedPathKeys: activeSharedReservedPathKeys()
          })
          if (decision.kind === 'block') {
            releaseList(acquired, false)
            return { kind: 'refuse', reason: decision.message }
          }
        }
      } catch (error) {
        releaseList(acquired, false)
        throw error
      }

      if (acquired.length === 0) {
        return runNext()
      }

      const mapKey = callClaimKey(request.sessionId, request.callId)
      const previous = activeByCall.get(mapKey)
      if (previous) {
        releaseList(previous, false)
      }
      activeByCall.set(mapKey, acquired)
      const onAbort = (): void => releaseForCall(request.sessionId, request.callId, false)
      request.signal.addEventListener('abort', onAbort, { once: true })
      try {
        const answer = await runNext()
        if (answer.kind !== 'allow') {
          releaseForCall(request.sessionId, request.callId, false)
        }
        return answer
      } catch (error) {
        releaseForCall(request.sessionId, request.callId, false)
        throw error
      }
    },

    ended: (sessionId, callId, failed) => {
      releaseForCall(sessionId, callId, !failed)
    }
  }
}

/** Whether a command may touch what it touches in the shared folders; `call` when it takes files away from there. */
export async function sharedFilesOf(
  action: EmployeeAction,
  ctx: DirectToolDispatchContext
): Promise<{ refusal?: string; call?: EmployeeToolCall }> {
  if (action.kind !== 'command') {
    return {}
  }
  const { command, cwd, purpose } = action
  const verdict = await judgeSharedShellFiles(command, cwd, ctx)
  const takesAway = verdict !== null && verdict.own.length + verdict.others.length > 0
  return {
    ...(verdict?.refusal ? { refusal: verdict.refusal } : {}),
    ...(takesAway ? { call: { tool: 'run_shell', args: { command, ...(cwd ? { cwd } : {}), ...(purpose ? { purpose } : {}) } } } : {})
  }
}
