// Startup reconciliation and delegation stall-watchdog lifecycle helper for `PelagoOrgHost`.
import { access } from 'node:fs/promises'
import { bindHandedDeliverableWorkResolver } from '../pelago-handed-deliverables'
import { bindPelagoGroupContextResolver, resolveSafeGroupFolderPath } from './pelago-group-context-registry'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botGroupRoomOfSession } from '../bot-group-runtime'
import type { PelagoApprovalDesk } from './pelago-approval-desk'
import { closeOrphanedExecutionRequests } from './pelago-approval-desk-runtime'
import type { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import type { PelagoOrgRemote } from './pelago-org-ops'

const STALL_SWEEP_INTERVAL_MS = 30_000

export type PelagoDelegationSessionLookup =
  | { kind: 'found'; record: PelagoDelegationRecord }
  | { kind: 'none' }
  | { kind: 'unreadable' }

export type PelagoOrgLifecycle = {
  hasActiveStore: (path?: string) => Promise<boolean>
  /** Throws on any non-ENOENT access error so fail-closed callers distinguish missing DB from unreadable DB. */
  hasActiveStoreStrict: (path?: string) => Promise<boolean>
  reconcileOnStartup: () => Promise<void>
  whenStartupReconciled: () => Promise<void>
  findLatestDelegationForSession: (sessionId: string) => Promise<PelagoDelegationSessionLookup>
  armStallWatchdog: () => void
  dispose: () => void
}

export function createPelagoOrgLifecycle(deps: {
  isDisposed: () => boolean
  storePath: () => string
  hasOpenedStore: (path: string) => boolean
  listDepartments: () => Promise<unknown>
  store: () => PelagoOrgRemote
  notifyProposalDecided: (proposal: PelagoGovernanceProposalRecord) => void
  approvals: PelagoApprovalDesk
  supervisor: PelagoDelegationSupervisor
  ensureChatHost?: () => Promise<unknown>
}): PelagoOrgLifecycle {
  let stallTimer: ReturnType<typeof setTimeout> | null = null
  let startupReconcilePromise: Promise<void> | null = null

  const hasActiveStoreStrict = async (path: string = deps.storePath()): Promise<boolean> => {
    if (deps.isDisposed()) {
      throw new Error('Pelago org store is disposed.')
    }
    if (deps.hasOpenedStore(path)) {
      return true
    }
    try {
      await access(path)
      return true
    } catch (error: unknown) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return false
      }
      throw error
    }
  }

  const hasActiveStore = async (path: string = deps.storePath()): Promise<boolean> => {
    if (deps.isDisposed()) {
      return false
    }
    if (deps.hasOpenedStore(path)) {
      return true
    }
    try {
      await access(path)
      return true
    } catch {
      return false
    }
  }

  const sweepStalledIfActive = async (): Promise<void> => {
    if (deps.isDisposed() || !(await hasActiveStore())) {
      return
    }
    await deps.supervisor.sweepStalledDelegations().catch((error: unknown) => {
      console.warn('[pelago-org] stall watchdog sweep failed', error)
    })
    // Self-stop strictly when zero sweepable (in-flight) delegations remain — true zero-overhead when idle.
    const hasSweepable = await deps
      .store()
      .hasSweepableDelegations()
      .catch(() => false)
    if (hasSweepable && !deps.isDisposed()) {
      armStallWatchdog()
    }
  }

  const armStallWatchdog = (): void => {
    if (deps.isDisposed() || stallTimer) {
      return
    }
    stallTimer = setTimeout(() => {
      stallTimer = null
      void sweepStalledIfActive()
    }, STALL_SWEEP_INTERVAL_MS)
    stallTimer.unref?.()
  }

  const runReconcileOnStartup = async (): Promise<void> => {
    if (deps.isDisposed() || !(await hasActiveStore())) {
      return
    }
    await deps.listDepartments().catch(() => [])
    await closeOrphanedExecutionRequests(deps.store(), (closed) =>
      deps.notifyProposalDecided(closed)
    )
    await deps.approvals
      .resume()
      .catch((error: unknown) => console.warn('[pelago-org] manager requests not resumed', error))
    // Before anything is taken up again: a stop that the end of the app cut short is finished first.
    await deps.supervisor
      .finishMatterStops(deps.ensureChatHost)
      .catch((error: unknown) => console.warn('[pelago-org] stopped tasks not finished', error))
    const hasSweepable = await deps.store().applyStartupGrace().catch(() => false)
    const hasOpenQuestions = await deps.supervisor
      .reconcileQuestionsOnStartup()
      .catch(() => false)
    if ((hasSweepable || hasOpenQuestions) && !deps.isDisposed()) {
      armStallWatchdog()
    }
    void deps.supervisor.sweepExpiredSharedFiles().catch(() => 0)
  }

  const reconcileOnStartup = (): Promise<void> => {
    const run = runReconcileOnStartup().catch((error: unknown) => {
      if (startupReconcilePromise === run) {
        startupReconcilePromise = null
      }
      throw error
    })
    startupReconcilePromise = run
    return run
  }

  const whenStartupReconciled = (): Promise<void> =>
    startupReconcilePromise ?? reconcileOnStartup()

  const findLatestDelegationForSession = async (
    sessionId: string
  ): Promise<PelagoDelegationSessionLookup> => {
    if (deps.isDisposed()) {
      return { kind: 'unreadable' }
    }
    const path = deps.storePath()
    if (!deps.hasOpenedStore(path)) {
      try {
        await access(path)
      } catch (error: unknown) {
        // Distinguish a missing DB file from permission or I/O read failures.
        return error instanceof Error && 'code' in error && error.code === 'ENOENT'
          ? { kind: 'none' }
          : { kind: 'unreadable' }
      }
    }
    try {
      const record = await deps.store().findLatestDelegationBySession(sessionId)
      return record ? { kind: 'found', record } : { kind: 'none' }
    } catch {
      return { kind: 'unreadable' }
    }
  }

  const dispose = (): void => {
    if (stallTimer) {
      clearTimeout(stallTimer)
      stallTimer = null
    }
  }

  return {
    hasActiveStore,
    hasActiveStoreStrict,
    reconcileOnStartup,
    whenStartupReconciled,
    findLatestDelegationForSession,
    armStallWatchdog,
    dispose
  }
}

/** Binds both active-host group-context and handed-deliverable resolvers for `PelagoOrgHost`. */
export function bindPelagoOrgHostResolvers(deps: {
  isDisposed: () => boolean
  runtime: () => OrcaRuntimeService
  getGroupMeta: (groupId: string) => Promise<{
    purpose?: string | null
    kind?: string
    customKindLabel?: string | null
  } | null>
  listActiveDelegations: (botId: string) => Promise<readonly PelagoDelegationRecord[]>
}): () => void {
  const unGroup = bindPelagoGroupContextResolver({
    isDisposed: deps.isDisposed,
    findRoom: (sessionId) => botGroupRoomOfSession(deps.runtime(), sessionId),
    resolveGroupFolderPath: (group) =>
      resolveSafeGroupFolderPath(deps.runtime().listFolderWorkspaces, group),
    getGroupMeta: deps.getGroupMeta
  })
  const unHanded = bindHandedDeliverableWorkResolver({
    isDisposed: deps.isDisposed,
    listBots: () => deps.runtime().bots.list(),
    listActiveDelegations: deps.listActiveDelegations,
    listOpenIncomingRequests: (botId) =>
      deps.runtime().getExistingOrchestrationDb?.()?.listOpenIncomingBotRequests?.(botId) ?? []
  })
  return () => {
    unGroup()
    unHanded()
  }
}

/** Which company tools an employee may use depends on their department, so the tool servers look again. */
export function refreshToolServersAfterDepartmentChange(): void {
  void import('../../pelago-direct/pelago-direct-mcp-registry')
    .then(({ invalidatePelagoDirectMcpForVaultBindings }) =>
      invalidatePelagoDirectMcpForVaultBindings()
    )
    .catch(() => undefined)
}
