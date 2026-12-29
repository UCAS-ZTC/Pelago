// Startup reconciliation and delegation stall-watchdog lifecycle helper for `PelagoOrgHost`.
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoApprovalDesk } from './pelago-approval-desk'
import { closeOrphanedExecutionRequests } from './pelago-approval-desk-runtime'
import type { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import type { PelagoOrgRemote } from './pelago-org-ops'

const STALL_SWEEP_INTERVAL_MS = 30_000

export type PelagoOrgLifecycle = {
  reconcileOnStartup: () => Promise<void>
  armStallWatchdog: () => void
  dispose: () => void
}

export function createPelagoOrgLifecycle(deps: {
  isDisposed: () => boolean
  hasActiveStore: () => Promise<boolean>
  listDepartments: () => Promise<unknown>
  store: () => PelagoOrgRemote
  notifyProposalDecided: (proposal: PelagoGovernanceProposalRecord) => void
  approvals: PelagoApprovalDesk
  supervisor: PelagoDelegationSupervisor
}): PelagoOrgLifecycle {
  let stallTimer: ReturnType<typeof setTimeout> | null = null

  const sweepStalledIfActive = async (): Promise<void> => {
    if (deps.isDisposed() || !(await deps.hasActiveStore())) {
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

  const reconcileOnStartup = async (): Promise<void> => {
    if (deps.isDisposed() || !(await deps.hasActiveStore())) {
      return
    }
    await deps.listDepartments().catch(() => [])
    await closeOrphanedExecutionRequests(deps.store(), (closed) =>
      deps.notifyProposalDecided(closed)
    )
    await deps.approvals
      .resume()
      .catch((error: unknown) => console.warn('[pelago-org] manager requests not resumed', error))
    const hasSweepable = await deps.store().applyStartupGrace().catch(() => false)
    if (hasSweepable && !deps.isDisposed()) {
      armStallWatchdog()
    }
  }

  const dispose = (): void => {
    if (stallTimer) {
      clearTimeout(stallTimer)
      stallTimer = null
    }
  }

  return { reconcileOnStartup, armStallWatchdog, dispose }
}
