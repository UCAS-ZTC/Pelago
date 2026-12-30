// Chat-scoped "approve once, never ask again for editing this external folder" persistence & resolver.
import { dirname, isAbsolute, resolve } from 'node:path'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import type {
  PelagoExternalWriteGrant,
  PelagoGovernanceProposalRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import { parsePelagoApprovalPayload } from '../../../shared/ztc-bots/pelago-approval-request-kind'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { mainSessionOf } from '../pelago-model-routing/pelago-model-subrun-slots'
import { invalidateApprovedExternalReadPlacesCache } from './approved-external-read-places'
import {
  reverifyOwnerNamedPlace,
  type ResolvedOwnerNamedPlace
} from './owner-named-path-extract'
import {
  isForbiddenOwnerNamedWritePath,
  normalizeComparablePath,
  type ExternalWriteScope,
  type OwnerNamedPathPolicyOptions
} from './owner-named-write-policy'
import {
  MAX_OWNER_NAMED_CACHED_SESSIONS,
  MAX_OWNER_NAMED_PLACES_PER_SESSION
} from './owner-named-places-collector'

const approvedWriteGrantsCache = new BoundedMap<string, PelagoExternalWriteGrant[]>({
  maxEntries: MAX_OWNER_NAMED_CACHED_SESSIONS
})

/** Invalidates cached approved external-write grants for one session (or all sessions). */
export function invalidateApprovedExternalWritePlacesCache(sessionId?: string): void {
  if (!sessionId) {
    approvedWriteGrantsCache.clear()
    return
  }
  approvedWriteGrantsCache.delete(sessionId)
  const main = mainSessionOf(sessionId)
  if (main !== sessionId) {
    approvedWriteGrantsCache.delete(main)
  }
}

/** Invalidates external read/write grant caches whenever a matching proposal settles. */
export function invalidateExternalGrantCachesForProposal(payloadJson: string): void {
  if (payloadJson.includes('"externalReadGrant"')) {
    invalidateApprovedExternalReadPlacesCache()
  }
  if (payloadJson.includes('"externalWriteGrant"')) {
    invalidateApprovedExternalWritePlacesCache()
  }
}

export function extractExternalWriteGrantFromPayload(
  payload: Record<string, unknown> | null | undefined
): PelagoExternalWriteGrant | null {
  const raw = payload?.externalWriteGrant
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const rec = raw as Record<string, unknown>
  const kind = rec.kind
  const path = rec.path
  if ((kind !== 'dir' && kind !== 'file') || typeof path !== 'string' || !path.trim()) {
    return null
  }
  return { kind, path: path.trim() }
}

/**
 * Filters approved external-write proposals for `sessionId`, strictly ignoring `externalReadGrant`
 * ("read approval != write approval") and re-verifying TOCTOU + write-policy safety on every load.
 */
export async function resolveApprovedExternalWritePlacesFromProposals(
  sessionId: string,
  proposals: readonly PelagoGovernanceProposalRecord[],
  policyOptions?: OwnerNamedPathPolicyOptions
): Promise<{ dirs: string[]; files: string[] }> {
  const platform = policyOptions?.platform ?? process.platform
  const main = mainSessionOf(sessionId)
  const grants: PelagoExternalWriteGrant[] = []
  const seen = new Set<string>()
  for (const proposal of proposals) {
    if (proposal.status !== 'approved') {
      continue
    }
    const payload = parsePelagoApprovalPayload(proposal.payloadJson)
    if (!payload || payload.kind !== 'exec_approval') {
      continue
    }
    const pSession = typeof payload.sessionId === 'string' ? payload.sessionId : ''
    const pMain = typeof payload.mainSessionId === 'string' ? payload.mainSessionId : ''
    if (pSession !== sessionId && pSession !== main && pMain !== main) {
      continue
    }
    const grant = extractExternalWriteGrantFromPayload(payload)
    if (!grant || !isAbsolute(grant.path) || isForbiddenOwnerNamedWritePath(grant.path, policyOptions)) {
      continue
    }
    const key = `${grant.kind}:${normalizeComparablePath(grant.path, platform)}`
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    grants.push(grant)
  }
  const dirs: string[] = []
  const files: string[] = []
  let count = 0
  for (const grant of grants) {
    if (count >= MAX_OWNER_NAMED_PLACES_PER_SESSION) {
      break
    }
    if (
      !isForbiddenOwnerNamedWritePath(grant.path, policyOptions) &&
      (await reverifyOwnerNamedPlace({ kind: grant.kind, path: grant.path }, policyOptions))
    ) {
      if (grant.kind === 'dir') {
        dirs.push(grant.path)
      } else {
        files.push(grant.path)
      }
      count += 1
    }
  }
  return { dirs, files }
}

/** Loads chat-approved external write grants for `sessionId` from `pelago_governance_proposals`. */
export async function loadRuntimeApprovedExternalWritePlaces(
  runtime: OrcaRuntimeService,
  sessionId: string,
  policyOptions?: OwnerNamedPathPolicyOptions
): Promise<{ dirs: string[]; files: string[] }> {
  if (!sessionId) {
    return { dirs: [], files: [] }
  }
  const main = mainSessionOf(sessionId)
  const cached = approvedWriteGrantsCache.get(main)
  if (cached) {
    const dirs: string[] = []
    const files: string[] = []
    for (const grant of cached) {
      if (
        !isForbiddenOwnerNamedWritePath(grant.path, policyOptions) &&
        (await reverifyOwnerNamedPlace({ kind: grant.kind, path: grant.path }, policyOptions))
      ) {
        if (grant.kind === 'dir') {
          dirs.push(grant.path)
        } else {
          files.push(grant.path)
        }
      }
    }
    return { dirs, files }
  }
  const proposals = await runtime.pelagoOrg
    .listApprovedExternalWriteProposals(main)
    .catch(() => [] as PelagoGovernanceProposalRecord[])
  const places = await resolveApprovedExternalWritePlacesFromProposals(main, proposals, policyOptions)
  const rawGrants: PelagoExternalWriteGrant[] = [
    ...places.dirs.map((path): PelagoExternalWriteGrant => ({ kind: 'dir', path })),
    ...places.files.map((path): PelagoExternalWriteGrant => ({ kind: 'file', path }))
  ]
  approvedWriteGrantsCache.set(main, rawGrants)
  return places
}

/** Builds `ExternalWriteScope` from verified owner-named places + chat-approved external write places. */
export function buildExternalWriteScope(
  namedPlaces: readonly Pick<ResolvedOwnerNamedPlace, 'kind' | 'path' | 'fileEditAllowed' | 'wasSymlink'>[],
  approvedWrite: { dirs: readonly string[]; files: readonly string[] }
): ExternalWriteScope | undefined {
  const ownerNamedDirs: string[] = []
  const ownerNamedFiles: string[] = []
  for (const place of namedPlaces) {
    if (place.wasSymlink) {
      continue
    }
    if (place.kind === 'dir') {
      ownerNamedDirs.push(place.path)
    } else if (place.fileEditAllowed !== false) {
      ownerNamedFiles.push(place.path)
    }
  }
  const approvedDirs = [...approvedWrite.dirs]
  const approvedFiles = [...approvedWrite.files]
  if (
    ownerNamedDirs.length === 0 &&
    ownerNamedFiles.length === 0 &&
    approvedDirs.length === 0 &&
    approvedFiles.length === 0
  ) {
    return undefined
  }
  return {
    ...(ownerNamedFiles.length > 0 ? { ownerNamedFiles } : {}),
    ...(ownerNamedDirs.length > 0 ? { ownerNamedDirs } : {}),
    ...(approvedDirs.length > 0 ? { approvedDirs } : {}),
    ...(approvedFiles.length > 0 ? { approvedFiles } : {})
  }
}

/**
 * Maps a canonical external write target file path to its chat-approval write grant target:
 * nearest existing non-forbidden parent directory, or single file if the parent is forbidden.
 */
export async function writeGrantTargetForExternalPath(
  canonicalFilePath: string,
  existed: boolean,
  policyOptions?: OwnerNamedPathPolicyOptions
): Promise<PelagoExternalWriteGrant | null> {
  if (isForbiddenOwnerNamedWritePath(canonicalFilePath, policyOptions)) {
    return null
  }
  let cur = resolve(dirname(canonicalFilePath))
  for (let depth = 0; depth < 16; depth += 1) {
    if (
      cur !== canonicalFilePath &&
      !isForbiddenOwnerNamedWritePath(cur, policyOptions) &&
      (await reverifyOwnerNamedPlace({ kind: 'dir', path: cur }, policyOptions))
    ) {
      return { kind: 'dir', path: cur }
    }
    const parent = resolve(dirname(cur))
    if (parent === cur) {
      break
    }
    cur = parent
  }
  if (
    existed &&
    (await reverifyOwnerNamedPlace({ kind: 'file', path: canonicalFilePath }, policyOptions))
  ) {
    return { kind: 'file', path: canonicalFilePath }
  }
  return null
}
