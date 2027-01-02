// What a command that takes files out of the shared folders comes to: nothing to ask about when they are all the
// employee's own, else one question that names every file and who made it.
import { basename } from 'node:path'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { ClassifiedApprovalBoundary } from './pelago-direct-approval-boundary'
import { normalizeBoundaryPathKey } from './pelago-direct-boundary-git-delete'
import type { SharedShellVerdict } from './pelago-direct-shared-shell-gate'

/** A rename is no loss, so the owner's order to rename the file is enough; what is deleted beside it needs its own. */
function requestWithRenames(
  request: ClassifiedApprovalBoundary['ownerSaidSoRequest'],
  { others, renames }: SharedShellVerdict
): ClassifiedApprovalBoundary['ownerSaidSoRequest'] {
  if (!renames) {
    return request
  }
  const named = renames.map(({ from, to }) => ({ from: basename(from), to: basename(to) }))
  if (renames.length === others.length) {
    return {
      boundary: 'lasting_delete',
      actionKind: 'workspace_work',
      destination: named.map(({ from }) => from).join(', '),
      renames: named
    }
  }
  return request?.requiredDestinations?.length ? { ...request, renames: named } : null
}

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
      matterScope: classified.matterScope?.kind === 'lasting_delete' ? classified.matterScope : null,
      ownerSaidSoRequest: requestWithRenames(ownerSaidSoRequest, shared)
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
