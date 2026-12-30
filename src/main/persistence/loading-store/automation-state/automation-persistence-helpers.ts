// Context symbol and operation-builder helpers backing AutomationPersistence.
import { getWorktreePathBasenameFromId } from '../../../../shared/worktree/id'
import { normalizeAutomationRunWorkspaceDisplayName } from '../../scheduling-automations/automation-context-migration'
import type { AutomationDefinitionOperations } from '../../scheduling-automations/automation-definition-operations'
import type { AutomationRunOperations } from '../../scheduling-automations/automation-run-operations'
import type { StoreRuntimeState } from '../store-runtime-state'
import type { WriteFlushBarrierOperations } from '../profile-writing/write-flush-barriers'
import type { ProfilePreferences } from '../profile-preferences/profile-preferences'

export type AutomationPersistenceRuntime = Pick<
  StoreRuntimeState,
  | 'automationListProjectionCache'
  | 'automationRunsChanges'
  | 'dirtyProfileStateDomains'
  | 'state'
  | 'stateWriteListeners'
  | 'storageAuthority'
>

export const automationPersistenceContext = Symbol('AutomationPersistence')

export type AutomationPersistenceContext = {
  runtime: AutomationPersistenceRuntime
  flushBarriers: WriteFlushBarrierOperations
  preferences: ProfilePreferences
}

export type AutomationPersistenceOwner = {
  readonly [automationPersistenceContext]: AutomationPersistenceContext
}

export function getAutomationDefinitionOperations(
  owner: AutomationPersistenceOwner
): AutomationDefinitionOperations {
  const { runtime, preferences } = owner[automationPersistenceContext]
  return {
    state: runtime.state,
    storageAuthority: runtime.storageAuthority,
    flush: () => flushAutomationDefinitions(owner),
    recordCreated: () => preferences.recordFeatureInteraction('automation-created'),
    recordAutomationRunsDelta: (delta, prev, next) =>
      runtime.automationRunsChanges.recordDeltaOrReplace(
        delta,
        prev,
        next,
        runtime.dirtyProfileStateDomains
      )
  }
}

export function getAutomationRunOperations(
  owner: AutomationPersistenceOwner
): AutomationRunOperations {
  const { runtime, flushBarriers, preferences } = owner[automationPersistenceContext]
  return {
    state: runtime.state,
    flush: () => {
      markAutomationDomains(owner)
      flushBarriers.flushTracked()
    },
    recordAutomationRunsDelta: (delta, prev, next) =>
      runtime.automationRunsChanges.recordDeltaOrReplace(delta, prev, next),
    recordManualRun: () => preferences.recordFeatureInteraction('automation-run'),
    getWorkspaceDisplayName: (workspaceId) =>
      getAutomationRunWorkspaceDisplayName(owner, workspaceId)
  }
}

export function getAutomationRunWorkspaceDisplayName(
  owner: AutomationPersistenceOwner,
  workspaceId: string | null | undefined
): string | null {
  if (!workspaceId) {
    return null
  }
  return normalizeAutomationRunWorkspaceDisplayName(
    owner[automationPersistenceContext].runtime.state.worktreeMeta[workspaceId]?.displayName ??
      getWorktreePathBasenameFromId(workspaceId)
  )
}

function markAutomationDomains(owner: AutomationPersistenceOwner): void {
  const dirtyDomains = owner[automationPersistenceContext].runtime.dirtyProfileStateDomains
  if (dirtyDomains !== null) {
    dirtyDomains.add('automations')
    dirtyDomains.add('automationRuns')
  }
}

export function flushAutomationDefinitions(owner: AutomationPersistenceOwner): void {
  const { runtime, flushBarriers } = owner[automationPersistenceContext]
  runtime.dirtyProfileStateDomains?.add('automations')
  flushBarriers.flushTracked()
  for (const listener of runtime.stateWriteListeners) {
    try {
      listener(['automations'])
    } catch (error) {
      console.error('[store] state write listener failed:', error)
    }
  }
}
