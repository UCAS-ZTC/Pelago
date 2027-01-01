// What a command that takes files out of the shared folders comes to: nothing to ask about when they are all the
// employee's own, else one question that names every file and who made it.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { ClassifiedApprovalBoundary } from './pelago-direct-approval-boundary'
import { normalizeBoundaryPathKey } from './pelago-direct-boundary-git-delete'
import type { SharedShellVerdict } from './pelago-direct-shared-shell-gate'

export function withSharedFiles(
  classified: ClassifiedApprovalBoundary,
  shared: SharedShellVerdict | null | undefined,
  policy: PelagoGovernancePolicy
): ClassifiedApprovalBoundary & { takesOnlyOwn?: true } {
  const { boundary, ownerSaidSoRequest } = classified
  if (!shared || policy !== 'balanced' || (boundary !== null && boundary !== 'lasting_delete')) {
    return classified
  }
  if (shared.others.length > 0) {
    const target = shared.others.map(({ label }) => label).join(', ')
    return {
      ...classified,
      boundary: 'lasting_delete',
      boundaryTarget: target,
      boundaryDetail: { actionKind: 'lasting_delete', target },
      matterScope: classified.matterScope?.kind === 'lasting_delete' ? classified.matterScope : null
    }
  }
  const own = new Set(
    [...shared.own, ...shared.ownDeletes].map((path) => normalizeBoundaryPathKey(path))
  )
  const deleted = ownerSaidSoRequest?.requiredDestinations ?? []
  const isAllOwn =
    boundary === 'lasting_delete' &&
    shared.losesOwn !== true &&
    deleted.length > 0 &&
    deleted.every(({ primary }) => own.has(primary))
  return isAllOwn ? { ...classified, takesOnlyOwn: true } : classified
}
