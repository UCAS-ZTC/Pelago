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
  const dirsOf = (places: readonly ResolvedOwnerNamedPlace[]): string[] =>
    places.filter((p) => p.kind === 'dir').map((p) => resolve(p.path))
  const parentDirs = dirsOf(parentPlaces)
  const parentWritableDirs = dirsOf(parentPlaces.filter((p) => p.fileEditAllowed !== false))
  const parentEditableFiles = new Set(
    parentPlaces
      .filter((p) => p.kind === 'file' && p.fileEditAllowed !== false)
      .map((p) => normalizeComparablePath(p.path, platform))
  )
  const parentReadOnlyFiles = new Set(
    parentPlaces
      .filter((p) => p.kind === 'file' && p.fileEditAllowed === false)
      .map((p) => normalizeComparablePath(p.path, platform))
  )
  const allowed: ResolvedOwnerNamedPlace[] = []
  for (const taskPlace of taskPlaces) {
    const abs = resolve(taskPlace.path)
    if (taskPlace.kind === 'dir') {
      if (parentWritableDirs.some((dir) => isDescendantOrEqual(abs, dir))) {
        allowed.push(taskPlace)
      } else if (parentDirs.some((dir) => isDescendantOrEqual(abs, dir))) {
        allowed.push({ ...taskPlace, fileEditAllowed: false })
      }
      continue
    }
    const key = normalizeComparablePath(abs, platform)
    if (parentEditableFiles.has(key)) {
      allowed.push({ ...taskPlace, fileEditAllowed: true })
      continue
    }
    if (parentReadOnlyFiles.has(key)) {
      allowed.push({ ...taskPlace, fileEditAllowed: false })
      continue
    }
    const coveringDir = parentDirs.find((dir) => isDescendantOrEqual(abs, dir))
    if (coveringDir && !hasSensitiveExternalRelativePath(relative(coveringDir, abs))) {
      // File was derived from a parent folder, not named directly by the owner: keep read-only
      // inheritance so editing an existing file still asks once instead of escalating privilege.
      allowed.push({ ...taskPlace, fileEditAllowed: false })
    }
  }
  return allowed
}

/** Everybody on an order is given the owner's own words, so what these name may be looked at, even where a manager forgot
 *  to hand it on. Writing there still takes a task that says so. */
export const onlyToRead = (places: readonly ResolvedOwnerNamedPlace[]): ResolvedOwnerNamedPlace[] =>
  places.map((place) => ({ ...place, fileEditAllowed: false }))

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
