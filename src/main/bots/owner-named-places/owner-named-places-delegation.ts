// Delegation-chain intersection helpers for propagating owner-named read-only places to assignees.
import { relative, resolve } from 'node:path'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { isDescendantOrEqual } from '../../filesystem/local-file-io/filesystem-path-containment'
import { hasSensitiveExternalRelativePath } from '../../pelago-direct/pelago-direct-readonly-allowlist'
import type { ResolvedOwnerNamedPlace } from './owner-named-path-extract'
import { normalizeComparablePath } from './owner-named-path-policy'

/** Matches existing delegation chain depth limit in `pelago-matter-approval-grants.ts`. */
export const MAX_DELEGATION_INHERITANCE_DEPTH = 16

/** Keeps only task-mentioned places that lie inside (or equal) an issuer's verified owner-named places. */
export function intersectTaskWithParentPlaces(
  taskPlaces: readonly ResolvedOwnerNamedPlace[],
  parentPlaces: readonly ResolvedOwnerNamedPlace[],
  platform: NodeJS.Platform
): ResolvedOwnerNamedPlace[] {
  const parentDirs = parentPlaces.filter((p) => p.kind === 'dir').map((p) => resolve(p.path))
  const parentFiles = new Set(
    parentPlaces
      .filter((p) => p.kind === 'file')
      .map((p) => normalizeComparablePath(p.path, platform))
  )
  const allowed: ResolvedOwnerNamedPlace[] = []
  for (const taskPlace of taskPlaces) {
    const abs = resolve(taskPlace.path)
    if (taskPlace.kind === 'dir') {
      if (parentDirs.some((dir) => isDescendantOrEqual(abs, dir))) {
        allowed.push(taskPlace)
      }
      continue
    }
    if (parentFiles.has(normalizeComparablePath(abs, platform))) {
      allowed.push(taskPlace)
      continue
    }
    const coveringDir = parentDirs.find((dir) => isDescendantOrEqual(abs, dir))
    if (coveringDir && !hasSensitiveExternalRelativePath(relative(coveringDir, abs))) {
      allowed.push(taskPlace)
    }
  }
  return allowed
}

export async function resolveDelegationParentSessionId(
  delegation: PelagoDelegationRecord,
  getDelegation?: (delegationId: string) => Promise<PelagoDelegationRecord | null>
): Promise<string | null> {
  if (delegation.issuerSessionId?.trim()) {
    return delegation.issuerSessionId.trim()
  }
  if (delegation.parentDelegationId && getDelegation) {
    const parent = await getDelegation(delegation.parentDelegationId).catch(() => null)
    return parent?.assigneeSessionId?.trim() || null
  }
  return null
}
