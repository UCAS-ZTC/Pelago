// One-click handoff from Company Mode code delivery cards into Engineering Mode Diff + Employee IDE context.
import { returnToTerminalView } from '@/components/app-rail/app-rail-navigation'
import { activateWorktreeFromSidebar } from '@/lib/workspace/activation/sidebar-worktree-activation'
import { useAppStore } from '@/store/index'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { getRepoIdFromWorktreeId } from '../../../shared/worktree/id'
import { isWorktreeRetiredByRemoval } from '../../../shared/worktree/removal/removal-visibility'
import type { PelagoCodeDeliverySummary } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import {
  getPelagoIdeAgentSession,
  updatePelagoIdeAgentComposerDraft
} from './pelago-ide-agent-session-registry'
import {
  setPelagoIdeLeftOpen,
  setPelagoIdeLeftTab,
  setPelagoIdeRightAgentOpen
} from './pelago-ide-layout-store'
import { switchPelagoWorkspaceTier } from './pelago-mode-workspace-memory'

let reviewJumpSeq = 0

function findWorktreeInStore(worktreeId: string) {
  const byRepo = useAppStore.getState().worktreesByRepo
  for (const list of Object.values(byRepo)) {
    const found = list.find((wt) => wt.id === worktreeId)
    if (found) {
      return found
    }
  }
  return null
}

/**
 * Switches cleanly from Company Mode into Engineering Mode, activates the isolated delivery worktree,
 * hydrates its live Git status & branch comparison into the store, opens its Combined Diff + Source Control
 * sidebar, and pre-binds the delivering employee in the right-side IDE Coding Agent panel when no session
 * is open yet. Aborts cleanly without switching modes if the target worktree is missing or retired.
 */
export async function openWorktreeDiffInEngineeringMode(input: {
  codeDelivery: PelagoCodeDeliverySummary
  hostId?: ExecutionHostId
  bindBotId?: string | null
}): Promise<boolean> {
  const { codeDelivery } = input
  const worktreeId = codeDelivery.worktreeId.trim()
  if (!worktreeId) {
    return false
  }
  const seq = ++reviewJumpSeq
  const targetHostId = input.hostId ?? LOCAL_EXECUTION_HOST_ID
  const repoId = codeDelivery.repoId?.trim() || getRepoIdFromWorktreeId(worktreeId)

  // Hydrate newly created background worker worktrees into the renderer store before validating/activating.
  let worktree = findWorktreeInStore(worktreeId)
  if ((!worktree || isWorktreeRetiredByRemoval(worktree)) && repoId) {
    await useAppStore
      .getState()
      .fetchWorktrees(repoId, { forceFresh: true, executionHostId: targetHostId })
      .catch(() => undefined)
    if (seq !== reviewJumpSeq) {
      return false
    }
    worktree = findWorktreeInStore(worktreeId)
  }

  // Never switch modes or mutate drafts if the worktree does not exist or is retired/removed.
  if (!worktree || !worktree.path || isWorktreeRetiredByRemoval(worktree)) {
    return false
  }
  const resolvedPath = worktree.path

  // Pre-bind the delivering employee in the IDE panel for this worktree if no session is active yet.
  if (
    targetHostId === LOCAL_EXECUTION_HOST_ID &&
    input.bindBotId?.trim() &&
    !getPelagoIdeAgentSession(targetHostId, worktreeId)
  ) {
    updatePelagoIdeAgentComposerDraft(targetHostId, worktreeId, {
      personaBotId: input.bindBotId.trim()
    })
  }

  switchPelagoWorkspaceTier('pro', { exitZen: true, skipRestore: true })
  returnToTerminalView(useAppStore)
  await activateWorktreeFromSidebar(worktreeId, targetHostId)
  if (seq !== reviewJumpSeq) {
    return false
  }

  // Hydrate live Git working-tree status & branch compare BEFORE mounting SourceControl so
  // `<SourceControl />`'s own compare effect cannot race and drop `review-jump`'s hydrated entries.
  const liveStatus =
    typeof window.api?.git?.status === 'function'
      ? await window.api.git.status({ worktreePath: resolvedPath }).catch(() => null)
      : null
  if (seq !== reviewJumpSeq) {
    return false
  }
  if (liveStatus && !liveStatus.readError) {
    useAppStore.getState().setGitStatus(worktreeId, liveStatus)
  }

  const storeRepo = useAppStore
    .getState()
    .repos.find((r) => r.id === (worktree.repoId || repoId))
  const baseCandidates = [
    codeDelivery.baseRef?.trim(),
    storeRepo?.worktreeBaseRef?.trim(),
    'main',
    'master'
  ].filter((ref): ref is string => Boolean(ref))
  let compare: Awaited<ReturnType<NonNullable<typeof window.api.git.branchCompare>>> | null = null
  if (typeof window.api?.git?.branchCompare === 'function') {
    for (const candidateRef of new Set(baseCandidates)) {
      const requestKey = `review-jump:${worktreeId}:${seq}:${candidateRef}`
      useAppStore
        .getState()
        .beginGitBranchCompareRequest(worktreeId, requestKey, candidateRef, {
          preserveExistingSummary: true
        })
      const probe = await window.api.git
        .branchCompare({ worktreePath: resolvedPath, baseRef: candidateRef })
        .catch(() => null)
      if (seq !== reviewJumpSeq) {
        return false
      }
      if (probe && probe.summary.status === 'ready') {
        compare = probe
        useAppStore.getState().setGitBranchCompareResult(worktreeId, requestKey, probe)
        break
      }
    }
  }

  setPelagoIdeLeftOpen(true)
  setPelagoIdeLeftTab('source-control')
  setPelagoIdeRightAgentOpen(true)

  const hydratedEntries =
    liveStatus && !liveStatus.readError
      ? liveStatus.entries
      : (useAppStore.getState().gitStatusByWorktree[worktreeId] ?? [])

  if (hydratedEntries.length > 0) {
    // Combines cleanly with the hydrated branch compare into `'combined-all'` when branch commits also exist.
    useAppStore
      .getState()
      .openAllDiffs(worktreeId, resolvedPath, undefined, undefined, hydratedEntries)
    return true
  }

  if (compare?.summary.status === 'ready' && compare.summary.changedFiles > 0) {
    useAppStore.getState().openBranchAllDiffs(worktreeId, resolvedPath, compare.summary)
    return true
  }

  // Fallback without freezing an empty snapshot so live git watchers can populate if changes appear.
  useAppStore.getState().openAllDiffs(worktreeId, resolvedPath)
  return true
}
