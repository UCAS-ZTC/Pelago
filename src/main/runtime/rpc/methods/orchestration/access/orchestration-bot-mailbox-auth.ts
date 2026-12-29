// Bot CLI scoping for `orchestration.inbox`, `orchestration.check`, and `orchestration.workerList`.
import { isOrcaSessionId } from '../../../../../../shared/agent-session/identity/orca-session-address'
import { ORCA_SESSION_ADDRESS_PREFIX } from '../../../../../../shared/agent-session/identity/orca-session-address-prefix'
import type { WorkerTerminalListState } from '../../../../orchestration/terminal-authority/release/worker-terminal-ownership'
import { canonicalOrcaSessionId } from '../../../../orchestration/addressing/session-lineage/canonical-orca-session-id'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import type { RpcContext } from '../../../core'
import {
  collectBotOwnedDispatchIds,
  resolveOrchestrationBotCaller
} from './orchestration-bot-caller-auth'

function normalizeHandleSessionId(raw: string): string | null {
  const trimmed = raw.trim()
  if (trimmed.startsWith(ORCA_SESSION_ADDRESS_PREFIX)) {
    return trimmed.slice(ORCA_SESSION_ADDRESS_PREFIX.length)
  }
  return isOrcaSessionId(trimmed) ? trimmed : null
}

/** Scopes `orchestration.inbox` for bot CLI callers so they can never read other bots' or the owner's mail. */
export function scopeBotInboxParams<T extends { terminal?: string; run?: string }>(
  ctx: Pick<RpcContext, 'runtime' | 'orchestrationCaller' | 'pairedDeviceId'>,
  params: T
): T {
  const caller = resolveOrchestrationBotCaller(ctx)
  if (!caller) {
    return params
  }
  const ownedDispatches = collectBotOwnedDispatchIds(ctx.runtime, caller)
  const ownAddress = `${ORCA_SESSION_ADDRESS_PREFIX}${caller.sessionId}`
  const ownBotAliases = new Set([
    `bot:${caller.bot.id.toLowerCase()}`,
    `bot:${caller.bot.name.trim().toLowerCase()}`
  ])
  if (params.run) {
    const run = ctx.runtime.getOrchestrationDb().getRun(params.run)
    const runCoordinator = run?.coordinator_orca_session_id ?? null
    const runBelongsToCaller =
      runCoordinator !== null &&
      (caller.lineageIds.has(runCoordinator) ||
        (isOrcaSessionId(runCoordinator) && caller.lineageIds.has(canonicalOrcaSessionId(runCoordinator))))
    if (run && !runBelongsToCaller) {
      throw new OrchestrationError(
        'permission_denied',
        `Not authorized to inspect mailbox for Run ${params.run}.`,
        { effectsApplied: false }
      )
    }
  }
  if (!params.terminal) {
    return params.run ? params : { ...params, terminal: ownAddress }
  }
  const target = params.terminal.trim()
  const targetSession = normalizeHandleSessionId(target)
  if (targetSession && caller.lineageIds.has(targetSession)) {
    return params
  }
  if (ownBotAliases.has(target.toLowerCase())) {
    return params
  }
  if (target.startsWith('dispatch:') && ownedDispatches.has(target.slice('dispatch:'.length))) {
    return params
  }
  if (target.startsWith('run:')) {
    const runId = target.slice('run:'.length)
    const run = ctx.runtime.getOrchestrationDb().getRun(runId)
    const runCoordinator = run?.coordinator_orca_session_id ?? null
    if (
      runCoordinator &&
      (caller.lineageIds.has(runCoordinator) ||
        (isOrcaSessionId(runCoordinator) && caller.lineageIds.has(canonicalOrcaSessionId(runCoordinator))))
    ) {
      return params
    }
  }
  throw new OrchestrationError(
    'permission_denied',
    `Not authorized to read inbox for "${params.terminal}".`,
    { effectsApplied: false }
  )
}

/** Ensures bot CLI callers only run `orchestration.check` on their own verified session mailbox and owner turns. */
export function assertBotCheckCallerAuthorized(
  ctx: Pick<RpcContext, 'runtime' | 'orchestrationCaller' | 'pairedDeviceId'>,
  params: { terminal?: string; run?: string }
): void {
  const caller = resolveOrchestrationBotCaller(ctx)
  if (!caller) {
    return
  }
  if (params.terminal) {
    const targetSession = normalizeHandleSessionId(params.terminal)
    if (!targetSession || !caller.lineageIds.has(targetSession)) {
      throw new OrchestrationError(
        'permission_denied',
        `Not authorized to check mailbox for "${params.terminal}".`,
        { effectsApplied: false }
      )
    }
  }
  if (params.run && params.run !== 'run_unbound') {
    const run = ctx.runtime.getOrchestrationDb().getRun(params.run)
    const coord = run?.coordinator_orca_session_id ?? null
    if (
      run &&
      (!coord ||
        (!caller.lineageIds.has(coord) &&
          !(isOrcaSessionId(coord) && caller.lineageIds.has(canonicalOrcaSessionId(coord)))))
    ) {
      throw new OrchestrationError(
        'permission_denied',
        `Not authorized to check Run ${params.run}.`,
        { effectsApplied: false }
      )
    }
  }
}

/** Lists only workers owned by a bot CLI caller (returns null for non-bot callers so normal listing runs). */
export async function listScopedWorkerPageForBot<
  TParams extends { includeRemote?: boolean; on?: string; limit?: number; paginate?: boolean; cursor?: string },
  TWorker extends { dispatchId: string; terminalState: WorkerTerminalListState | null }
>(
  ctx: Pick<RpcContext, 'runtime' | 'orchestrationCaller' | 'pairedDeviceId'>,
  params: TParams,
  defaultLimit: number,
  loadLocal: (unpagedParams: TParams) => Promise<{ workers: readonly TWorker[] }>
): Promise<{
  workers: TWorker[]
  counts: Partial<Record<WorkerTerminalListState, number>>
  page: { limit: number; total: number; hasMore: boolean; nextCursor: null }
} | null> {
  const caller = resolveOrchestrationBotCaller(ctx)
  if (!caller) {
    return null
  }
  if (params.includeRemote || params.on) {
    throw new OrchestrationError(
      'permission_denied',
      'Company employees cannot list remote server workers.',
      { effectsApplied: false }
    )
  }
  const owned = collectBotOwnedDispatchIds(ctx.runtime, caller)
  const full = await loadLocal({
    ...params,
    paginate: false,
    limit: undefined,
    cursor: undefined,
    includeRemote: false
  })
  const limit = params.limit ?? defaultLimit
  const scoped = full.workers.filter((w) => owned.has(w.dispatchId))
  const counts: Partial<Record<WorkerTerminalListState, number>> = {}
  for (const w of scoped) {
    if (w.terminalState !== null) {
      counts[w.terminalState] = (counts[w.terminalState] ?? 0) + 1
    }
  }
  return {
    workers: scoped.slice(0, limit),
    counts,
    page: { limit, total: scoped.length, hasMore: scoped.length > limit, nextCursor: null }
  }
}

/** Wraps `orchestration.workerList` so bot CLI callers only see dispatches they spawned. */
export function withBotScopedWorkerList<
  TParams extends { includeRemote?: boolean; on?: string; limit?: number; paginate?: boolean; cursor?: string },
  TWorker extends { dispatchId: string; terminalState: WorkerTerminalListState | null },
  TFull
>(
  defaultLimit: number,
  loadLocal: (runtime: RpcContext['runtime'], params: TParams) => Promise<{ workers: readonly TWorker[] }>,
  handler: (params: TParams, ctx: RpcContext) => Promise<TFull>
): (params: TParams, ctx: RpcContext) => Promise<
  | TFull
  | {
      workers: TWorker[]
      counts: Partial<Record<WorkerTerminalListState, number>>
      page: { limit: number; total: number; hasMore: boolean; nextCursor: null }
    }
> {
  return async (params, ctx) => {
    const botPage = await listScopedWorkerPageForBot(ctx, params, defaultLimit, (p) =>
      loadLocal(ctx.runtime, p)
    )
    return botPage ?? handler(params, ctx)
  }
}
