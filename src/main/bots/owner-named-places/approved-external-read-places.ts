// Chat-scoped "approve once, never ask again for the same place" persistence & runtime place merger.
import { dirname, isAbsolute, resolve } from 'node:path'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import type {
  PelagoExternalReadGrant,
  PelagoGovernanceProposalRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import { parsePelagoApprovalPayload } from '../../../shared/ztc-bots/pelago-approval-request-kind'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { mainSessionOf } from '../pelago-model-routing/pelago-model-subrun-slots'
import { ownerWordsOfOrder } from '../pelago-org/pelago-order-original'
import { reverifyOwnerNamedPlace } from './owner-named-path-extract'
import {
  isForbiddenOwnerNamedPath,
  normalizeComparablePath,
  type OwnerNamedPathPolicyOptions
} from './owner-named-path-policy'
import {
  buildExternalWriteScope,
  loadRuntimeApprovedExternalWritePlaces
} from './approved-external-write-places'
import {
  MAX_OWNER_NAMED_CACHED_SESSIONS,
  MAX_OWNER_NAMED_PLACES_PER_SESSION,
  resolveEffectiveOwnerNamedPlaces,
  splitPlacesByKind,
  type OwnerNamedPlacesCollectorDeps,
  type SessionReadPlaces
} from './owner-named-places-collector'

const approvedGrantsCache = new BoundedMap<string, PelagoExternalReadGrant[]>({
  maxEntries: MAX_OWNER_NAMED_CACHED_SESSIONS
})

/** Invalidates cached approved external-read grants for one session (or all sessions). */
export function invalidateApprovedExternalReadPlacesCache(sessionId?: string): void {
  if (!sessionId) {
    approvedGrantsCache.clear()
    return
  }
  approvedGrantsCache.delete(sessionId)
  const main = mainSessionOf(sessionId)
  if (main !== sessionId) {
    approvedGrantsCache.delete(main)
  }
}

export function extractExternalReadGrantFromPayload(
  payload: Record<string, unknown> | null | undefined
): PelagoExternalReadGrant | null {
  const raw = payload?.externalReadGrant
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

/** Filters approved proposals for `sessionId`, re-verifying TOCTOU and policy safety on every load. */
export async function resolveApprovedExternalReadPlacesFromProposals(
  sessionId: string,
  proposals: readonly PelagoGovernanceProposalRecord[],
  policyOptions?: OwnerNamedPathPolicyOptions
): Promise<SessionReadPlaces> {
  const platform = policyOptions?.platform ?? process.platform
  const main = mainSessionOf(sessionId)
  const grants: PelagoExternalReadGrant[] = []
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
    const grant = extractExternalReadGrantFromPayload(payload)
    if (!grant || !isAbsolute(grant.path)) {
      continue
    }
    const key = `${grant.kind}:${normalizeComparablePath(grant.path, platform)}`
    if (seen.has(key)) {
      continue
    }
    seen.add(key)
    grants.push(grant)
  }
  const live: PelagoExternalReadGrant[] = []
  for (const grant of grants) {
    if (live.length >= MAX_OWNER_NAMED_PLACES_PER_SESSION) {
      break
    }
    if (await reverifyOwnerNamedPlace({ kind: grant.kind, path: grant.path }, policyOptions)) {
      live.push(grant)
    }
  }
  return splitPlacesByKind(live)
}

/** Loads chat-approved external read grants for `sessionId` from `pelago_governance_proposals`. */
export async function loadRuntimeApprovedExternalReadPlaces(
  runtime: OrcaRuntimeService,
  sessionId: string,
  policyOptions?: OwnerNamedPathPolicyOptions
): Promise<SessionReadPlaces> {
  if (!sessionId) {
    return { dirs: [], files: [] }
  }
  const main = mainSessionOf(sessionId)
  const cached = approvedGrantsCache.get(main)
  if (cached) {
    const live: PelagoExternalReadGrant[] = []
    for (const grant of cached) {
      if (await reverifyOwnerNamedPlace({ kind: grant.kind, path: grant.path }, policyOptions)) {
        live.push(grant)
      }
    }
    return splitPlacesByKind(live)
  }
  const proposals = await runtime.pelagoOrg
    .listApprovedExternalReadProposals(main)
    .catch(() => [] as PelagoGovernanceProposalRecord[])
  const places = await resolveApprovedExternalReadPlacesFromProposals(main, proposals, policyOptions)
  const rawGrants: PelagoExternalReadGrant[] = [
    ...places.dirs.map((path): PelagoExternalReadGrant => ({ kind: 'dir', path })),
    ...places.files.map((path): PelagoExternalReadGrant => ({ kind: 'file', path }))
  ]
  approvedGrantsCache.set(main, rawGrants)
  return places
}

export function mergeUniqueReadPlaces(
  lists: readonly SessionReadPlaces[],
  platform = process.platform
): SessionReadPlaces {
  const dirs: string[] = []
  const files: string[] = []
  const seenDirs = new Set<string>()
  const seenFiles = new Set<string>()
  for (const list of lists) {
    for (const dir of list.dirs) {
      const key = normalizeComparablePath(dir, platform)
      if (key && !seenDirs.has(key)) {
        seenDirs.add(key)
        dirs.push(dir)
      }
    }
    for (const file of list.files) {
      const key = normalizeComparablePath(file, platform)
      if (key && !seenFiles.has(key)) {
        seenFiles.add(key)
        files.push(file)
      }
    }
  }
  return { dirs, files }
}

/** How the chats and tasks are read in which the owner may have said something. */
export function ownerNamedPlacesDeps(
  runtime: OrcaRuntimeService,
  policyOptions?: OwnerNamedPathPolicyOptions
): OwnerNamedPlacesCollectorDeps {
  const host = getStructuredAgentSessionHost()
  return {
    readJournal: async (sid) => (host ? host.journalReads(sid) : null),
    findDelegationForSession: (sid) =>
      runtime.pelagoOrg.findActiveDelegationForSession(sid).catch(() => null),
    getDelegation: (delegationId) =>
      runtime.pelagoOrg
        .store()
        .getDelegation(delegationId)
        .catch(() => null),
    ownerWordsOfOrder: async (delegation) => ownerWordsOfOrder(runtime.pelagoOrg.store(), delegation),
    policyOptions
  }
}

const resolveNamedPlaces = (
  runtime: OrcaRuntimeService,
  sessionId: string,
  policyOptions?: OwnerNamedPathPolicyOptions
) => resolveEffectiveOwnerNamedPlaces(sessionId, ownerNamedPlacesDeps(runtime, policyOptions))

/** The places the owner named in this chat, or named above it in the task the chat works on. */
export async function resolveRuntimeOwnerNamedPlaces(
  runtime: OrcaRuntimeService,
  sessionId: string,
  policyOptions?: OwnerNamedPathPolicyOptions
): Promise<SessionReadPlaces> {
  return splitPlacesByKind(await resolveNamedPlaces(runtime, sessionId, policyOptions))
}

/**
 * Resolves ALL extra read-only places for an owner-acting session:
 * 1) owner-named places in this chat (plus delegation-inherited intersection), and
 * 2) chat-approved external read places from `pelago_governance_proposals`.
 */
export async function resolveRuntimeSessionExtraReadPlaces(
  runtime: OrcaRuntimeService,
  sessionId: string,
  options?: {
    actsForOwner?: boolean
    policyOptions?: OwnerNamedPathPolicyOptions
  }
): Promise<SessionReadPlaces> {
  if (!sessionId || options?.actsForOwner === false) {
    return { dirs: [], files: [] }
  }
  const [namedRaw, approvedPlaces, approvedWritePlaces] = await Promise.all([
    resolveNamedPlaces(runtime, sessionId, options?.policyOptions),
    loadRuntimeApprovedExternalReadPlaces(runtime, sessionId, options?.policyOptions),
    loadRuntimeApprovedExternalWritePlaces(runtime, sessionId, options?.policyOptions)
  ])
  const namedPlaces = splitPlacesByKind(namedRaw)
  const merged = mergeUniqueReadPlaces(
    [namedPlaces, approvedPlaces, approvedWritePlaces],
    options?.policyOptions?.platform
  )
  const writeScope = buildExternalWriteScope(namedRaw, approvedWritePlaces)
  return writeScope ? { ...merged, writeScope } : merged
}

/**
 * Maps a verified external target (`kind: 'dir' | 'file'`) to its chat-approval grant target:
 * directories grant that directory; files grant their parent directory unless the parent is
 * forbidden by policy, in which case only that single file is granted.
 */
export async function grantTargetForResolvedExternalPath(
  resolved: { kind: 'dir' | 'file'; path: string },
  policyOptions?: OwnerNamedPathPolicyOptions
): Promise<PelagoExternalReadGrant | null> {
  if (isForbiddenOwnerNamedPath(resolved.path, policyOptions)) {
    return null
  }
  if (resolved.kind === 'dir') {
    return (await reverifyOwnerNamedPlace(resolved, policyOptions))
      ? { kind: 'dir', path: resolved.path }
      : null
  }
  const parentDir = resolve(dirname(resolved.path))
  if (
    parentDir !== resolved.path &&
    !isForbiddenOwnerNamedPath(parentDir, policyOptions) &&
    (await reverifyOwnerNamedPlace({ kind: 'dir', path: parentDir }, policyOptions))
  ) {
    return { kind: 'dir', path: parentDir }
  }
  return (await reverifyOwnerNamedPlace(resolved, policyOptions))
    ? { kind: 'file', path: resolved.path }
    : null
}
