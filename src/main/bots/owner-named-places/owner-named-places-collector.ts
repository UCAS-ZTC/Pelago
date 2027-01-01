// Stateless, journal-backed collector for owner-named read-only places and delegation inheritance.
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { JournalSqlReads } from '../../native-chat/agent-session-journal/journal-sql-reads'
import { isRootUserMessage } from '../bot-turn-messages'
import {
  personSendsOf,
  typedInOrcaByOwner,
  typedInOrcaByPerson,
  typedOnAnotherDevice
} from '../bot-typed-in-orca'
import {
  extractRawPathCandidates,
  resolveOwnerNamedPlace,
  reverifyOwnerNamedPlace,
  type ResolvedOwnerNamedPlace
} from './owner-named-path-extract'
import { newFilesOfTask } from './owner-named-new-files'
import {
  normalizeComparablePath,
  type OwnerNamedPathPolicyOptions
} from './owner-named-path-policy'
import type { ExternalWriteScope } from './owner-named-write-policy'
import {
  intersectTaskWithParentPlaces,
  MAX_DELEGATION_INHERITANCE_DEPTH,
  onlyToRead,
  resolveDelegationParentSessionId
} from './owner-named-places-delegation'

export { MAX_DELEGATION_INHERITANCE_DEPTH }

/** Maximum recent turns scanned per session journal for owner-named paths. */
export const MAX_OWNER_NAMED_TURNS = 40
/** Maximum recent verified owner messages processed per session. */
export const MAX_OWNER_NAMED_MESSAGES = 40
/** Maximum distinct owner-named places retained per session. */
export const MAX_OWNER_NAMED_PLACES_PER_SESSION = 32
/** Maximum sessions kept in the in-memory incremental cache. */
export const MAX_OWNER_NAMED_CACHED_SESSIONS = 256

export type SessionReadPlaces = {
  dirs: string[]
  files: string[]
  writeScope?: ExternalWriteScope
}

export type OwnerNamedJournalReads = Pick<JournalSqlReads, 'operationWindow'> &
  Partial<Pick<JournalSqlReads, 'queue'>>

export type OwnerNamedPlacesCollectorDeps = {
  readJournal: (sessionId: string) => Promise<OwnerNamedJournalReads | null>
  findDelegationForSession?: (sessionId: string) => Promise<PelagoDelegationRecord | null>
  getDelegation?: (delegationId: string) => Promise<PelagoDelegationRecord | null>
  /** What the owner said about the order a task belongs to, as everybody at work on it reads it. */
  ownerWordsOfOrder?: (delegation: PelagoDelegationRecord) => Promise<readonly string[]>
  policyOptions?: OwnerNamedPathPolicyOptions
}

type SessionCacheEntry = {
  epoch: string | null
  lastSequence: number
  /** Messages not proven to be the owner's yet: the record of who sent one may follow the message itself. */
  unproven: ReadonlySet<string>
  /** Verified places extracted up through `lastSequence`, keyed by comparable canonical path. */
  places: ResolvedOwnerNamedPlace[]
}

const sessionCache = new BoundedMap<string, SessionCacheEntry>({
  maxEntries: MAX_OWNER_NAMED_CACHED_SESSIONS
})

/** Clears the in-memory owner-named places cache (used in restart tests). */
export function clearOwnerNamedPlacesCache(): void {
  sessionCache.clear()
}

export function messageTextOf(item: AgentJournalRenderItem): string {
  if (item.body.kind !== 'message') {
    return ''
  }
  return item.body.blocks
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
}

function findSubmissionForItem(
  item: AgentJournalRenderItem,
  submissions: readonly AgentJournalSubmission[]
): AgentJournalSubmission | undefined {
  return submissions.find(
    (entry) =>
      entry.providerItemId === item.itemId ||
      agentJournalSubmissionKey(entry.clientMessageId) === item.itemId
  )
}

/** True only when the journal proves the owner personally typed this message at the host desktop. */
export async function isVerifiedOwnerTypedMessage(
  item: AgentJournalRenderItem,
  submissions: readonly AgentJournalSubmission[],
  sends: ReturnType<typeof personSendsOf>,
  reads: OwnerNamedJournalReads
): Promise<boolean> {
  if (!isRootUserMessage(item) || item.body.kind !== 'message') {
    return false
  }
  const { body } = item
  if (
    body.from ||
    body.origin !== undefined ||
    body.asker ||
    body.memorySource ||
    body.automationRun ||
    body.triggeredBy ||
    (body.carriedAskers && body.carriedAskers.length > 0) ||
    typedOnAnotherDevice(item)
  ) {
    return false
  }
  if (body.typedBy?.by !== 'host') {
    return false
  }
  if (typedInOrcaByOwner(item, sends)) {
    return true
  }
  const sent = findSubmissionForItem(item, submissions)
  if (!sent?.queuedMessageId || !reads.queue) {
    return false
  }
  try {
    const read = await reads.queue({
      kind: 'get',
      messageId: sent.queuedMessageId,
      facts: { reopenFloor: null }
    })
    const card = read.kind === 'get' ? read.card : null
    return (
      card?.unattended !== true &&
      card?.body.from === undefined &&
      card?.body.typedBy?.by === 'host' &&
      typedInOrcaByPerson(item, () => true)
    )
  } catch {
    return false
  }
}

async function extractPlacesFromTexts(
  texts: readonly string[],
  policyOptions: OwnerNamedPathPolicyOptions | undefined,
  existing: readonly ResolvedOwnerNamedPlace[]
): Promise<ResolvedOwnerNamedPlace[]> {
  const platform = policyOptions?.platform ?? process.platform
  const byKey = new Map<string, ResolvedOwnerNamedPlace>()
  for (const entry of existing) {
    byKey.set(`${entry.kind}:${normalizeComparablePath(entry.path, platform)}`, entry)
  }
  for (const text of texts) {
    if (byKey.size >= MAX_OWNER_NAMED_PLACES_PER_SESSION) {
      break
    }
    for (const candidate of extractRawPathCandidates(text)) {
      if (byKey.size >= MAX_OWNER_NAMED_PLACES_PER_SESSION) {
        break
      }
      const resolved = await resolveOwnerNamedPlace(candidate, policyOptions)
      if (!resolved) {
        continue
      }
      const key = `${resolved.kind}:${normalizeComparablePath(resolved.path, platform)}`
      if (!byKey.has(key)) {
        byKey.set(key, resolved)
      }
    }
  }
  return [...byKey.values()]
}

async function filterLivePlaces(
  places: readonly ResolvedOwnerNamedPlace[],
  policyOptions: OwnerNamedPathPolicyOptions | undefined
): Promise<ResolvedOwnerNamedPlace[]> {
  const verified: ResolvedOwnerNamedPlace[] = []
  for (const place of places) {
    if (await reverifyOwnerNamedPlace(place, policyOptions)) {
      verified.push(place)
    }
  }
  return verified
}

/** Collects owner-named places directly typed in `sessionId`'s own journal (with incremental cache). */
export async function collectDirectOwnerNamedPlaces(
  sessionId: string,
  deps: OwnerNamedPlacesCollectorDeps
): Promise<ResolvedOwnerNamedPlace[]> {
  const reads = await deps.readJournal(sessionId).catch(() => null)
  if (!reads) {
    return []
  }
  let snapshot: Awaited<ReturnType<OwnerNamedJournalReads['operationWindow']>>['snapshot']
  try {
    const win = await reads.operationWindow({
      latestTurns: MAX_OWNER_NAMED_TURNS,
      turnShape: true
    })
    snapshot = win.snapshot
  } catch {
    return []
  }
  const epoch = snapshot.cursor.epoch ?? null
  const lastSequence = snapshot.items.reduce((max, item) => Math.max(max, item.sequence), 0)
  const cached = sessionCache.get(sessionId)
  const canIncremental =
    cached !== undefined && cached.epoch === epoch && lastSequence >= cached.lastSequence

  if (canIncremental && lastSequence === cached.lastSequence && cached.unproven.size === 0) {
    return filterLivePlaces(cached.places, deps.policyOptions)
  }

  const sends = personSendsOf(snapshot.submissions)
  const candidates = snapshot.items.filter(
    (item) =>
      isRootUserMessage(item) &&
      (!canIncremental || item.sequence > cached.lastSequence || cached.unproven.has(item.itemId))
  )
  const bounded = candidates.slice(-MAX_OWNER_NAMED_MESSAGES)
  const ownerTexts: string[] = []
  const unproven = new Set<string>()
  for (const item of bounded) {
    if (await isVerifiedOwnerTypedMessage(item, snapshot.submissions, sends, reads)) {
      const text = messageTextOf(item)
      if (text) {
        ownerTexts.push(text)
      }
    } else {
      unproven.add(item.itemId)
    }
  }
  const merged = await extractPlacesFromTexts(
    ownerTexts,
    deps.policyOptions,
    canIncremental ? cached.places : []
  )
  sessionCache.set(sessionId, { epoch, lastSequence, unproven, places: merged })
  return filterLivePlaces(merged, deps.policyOptions)
}

/**
 * Resolves all owner-named places effective in `sessionId`:
 * - paths directly typed by the owner in `sessionId`, plus
 * - for delegated tasks, `(paths in task title/body/acceptanceCriteria) ∩ (issuer's effective owner-named places)`, plus
 * - only to read, what the owner's own words of the order name, within the same places of the issuer.
 */
export async function resolveEffectiveOwnerNamedPlaces(
  sessionId: string,
  deps: OwnerNamedPlacesCollectorDeps,
  depth = 0,
  visited = new Set<string>()
): Promise<ResolvedOwnerNamedPlace[]> {
  if (!sessionId || depth > MAX_DELEGATION_INHERITANCE_DEPTH || visited.has(sessionId)) {
    return []
  }
  visited.add(sessionId)
  const ownPlaces = await collectDirectOwnerNamedPlaces(sessionId, deps)
  const delegation = deps.findDelegationForSession
    ? await deps.findDelegationForSession(sessionId).catch(() => null)
    : null
  if (!delegation) {
    return ownPlaces
  }
  const parentSessionId = await resolveDelegationParentSessionId(delegation, deps.getDelegation)
  if (!parentSessionId) {
    return ownPlaces
  }
  const parentPlaces = await resolveEffectiveOwnerNamedPlaces(
    parentSessionId,
    deps,
    depth + 1,
    visited
  )
  if (parentPlaces.length === 0) {
    return ownPlaces
  }
  const taskTexts = [delegation.title, delegation.body, delegation.acceptanceCriteria ?? ''].filter(
    (part) => part.trim().length > 0
  )
  const ownerWords = (await deps.ownerWordsOfOrder?.(delegation).catch(() => [])) ?? []
  const platform = deps.policyOptions?.platform ?? process.platform
  const within = async (texts: readonly string[]): Promise<ResolvedOwnerNamedPlace[]> =>
    intersectTaskWithParentPlaces(await extractPlacesFromTexts(texts, deps.policyOptions, []), parentPlaces, platform)
  const inherited = [...(await within(taskTexts)), ...onlyToRead(await within(ownerWords))]
  const combined = new Map<string, ResolvedOwnerNamedPlace>()
  for (const entry of [...ownPlaces, ...inherited]) {
    if (combined.size >= MAX_OWNER_NAMED_PLACES_PER_SESSION) {
      break
    }
    const key = `${entry.kind}:${normalizeComparablePath(entry.path, platform)}`
    if (!combined.has(key)) {
      combined.set(key, entry)
    }
  }
  return [
    ...(await filterLivePlaces([...combined.values()], deps.policyOptions)),
    ...(await newFilesOfTask(taskTexts, parentPlaces, deps.policyOptions))
  ]
}

export function splitPlacesByKind(places: readonly Pick<ResolvedOwnerNamedPlace, 'kind' | 'path'>[]): SessionReadPlaces {
  const dirs: string[] = []
  const files: string[] = []
  for (const place of places) {
    if (place.kind === 'dir') {
      dirs.push(place.path)
    } else {
      files.push(place.path)
    }
  }
  return { dirs, files }
}
