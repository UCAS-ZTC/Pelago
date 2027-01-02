// Re-syncs the files and checks of tasks above that were already handed in, once a task below them settles.
import { delegationReportVersion } from '../../../shared/ztc-bots/pelago-delegation-correction'
import { parseDelegationResultObject } from './pelago-delegation-deliverables'
import { applySubtreeDeliverableRollupToResult } from './pelago-delegation-rollup'
import { withOpenParts } from './pelago-matter-open-parts'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'

/** Walks ancestors up to max depth to re-sync already-settled resultJson in SQLite when a child settles or cancels. */
export async function refreshSettledAncestorResults(
  deps: PelagoSupervisorDeps,
  parentDelegationId: string,
  now: number
): Promise<void> {
  const store = deps.store()
  let ancestorId: string | null = parentDelegationId
  const seenAncestors = new Set<string>()
  for (let hop = 0; hop < 8 && ancestorId && !seenAncestors.has(ancestorId); hop += 1) {
    seenAncestors.add(ancestorId)
    const ancestor = await store.getDelegation(ancestorId).catch(() => null)
    if (!ancestor) {
      break
    }
    if (ancestor.status === 'submitted' || ancestor.status === 'accepted') {
      const withFiles = await applySubtreeDeliverableRollupToResult({
        store,
        delegationId: ancestor.delegationId,
        ownResult: ancestor.resultJson ? parseDelegationResultObject(ancestor.resultJson) : undefined,
        revisionStartedAt: ancestor.revisionCount > 0 ? (ancestor.revisionStartedAt ?? ancestor.updatedAt) : null,
        getArtifactSummaries: deps.getArtifactSummaries
      }).catch(() => undefined)
      // How many parts are still open is told anew with each one that settles.
      const rolled = await withOpenParts(deps, ancestor.delegationId, withFiles).catch(() => withFiles)
      if (rolled) {
        await store
          .updateDelegation(
            ancestor.delegationId,
            { resultJson: JSON.stringify(rolled) },
            now,
            undefined,
            // These files belong to the report that was read, not to a correction that came in meanwhile.
            delegationReportVersion(ancestor)
          )
          .catch(() => undefined)
      }
    }
    ancestorId = ancestor.parentDelegationId
  }
}
