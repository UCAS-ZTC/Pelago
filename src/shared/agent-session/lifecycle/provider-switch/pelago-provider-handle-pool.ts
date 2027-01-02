import {
  agentSessionAccountHomesEqual,
  isAgentSessionAccountHome,
  type AgentSessionAccountHome
} from '../accounts/agent-session-account-home'
import {
  decodePersistedAgentSessionProviderHandleChain,
  type AgentSessionProviderHandleLink,
  type PersistedAgentSessionProviderHandleLink,
  type StructuredAgentId
} from '../provider-handles/agent-session-provider-handle'
import { isStructuredAgentId } from '../provider-handles/agent-session-provider-handle-encoding'
import {
  isAgentSessionProviderContextBoundary,
  type AgentSessionProviderContextBoundary
} from '../../conversation-context/agent-session-provider-context'
import { sliceAtCodeUnitLimit } from '../../../text/surrogate-safe-text-slice'

export const PELAGO_PROVIDER_HANDLE_POOL_MAX = 4
export const PELAGO_MAX_ROUTING_REASON_LENGTH = 320
export const PELAGO_MAX_HANDOFF_PATH_LENGTH = 240

const CONTROL_CHARS_RE = /\p{Cc}/gu

/** Strips control characters, trims, and clamps routing reasons surrogate-safely to 320 code units. */
export function normalizePelagoRoutingReason(raw: string | undefined): string | undefined {
  if (typeof raw !== 'string') {
    return undefined
  }
  const cleaned = raw.replace(CONTROL_CHARS_RE, ' ').trim()
  if (!cleaned) {
    return undefined
  }
  return cleaned.length <= PELAGO_MAX_ROUTING_REASON_LENGTH
    ? cleaned
    : sliceAtCodeUnitLimit(cleaned, PELAGO_MAX_ROUTING_REASON_LENGTH).trim() || undefined
}

/** True when a non-switch `/clear` boundary post-dates and supersedes a pooled native handle. */
export function isPooledHandleInvalidatedByClear(
  pooled: Pick<AgentSessionPooledProviderHandle, 'contextBoundary' | 'savedAt'>,
  boundary: AgentSessionProviderContextBoundary | undefined
): boolean {
  if (
    !boundary ||
    boundary.operationId.startsWith('switch:') ||
    boundary.operationId.startsWith('fabric:')
  ) {
    return false
  }
  if (pooled.contextBoundary?.operationId === boundary.operationId) {
    return false
  }
  return boundary.clearedAt >= pooled.savedAt
}

export const PELAGO_ROUTING_SOURCES = [
  'user',
  'bot-self',
  'policy',
  'auto-route',
  'escalation',
  'failover',
  'fallback'
] as const
export type PelagoRoutingSource = (typeof PELAGO_ROUTING_SOURCES)[number]

export const PELAGO_ROUTING_TIERS = ['economy', 'balanced', 'frontier'] as const
export type PelagoRoutingTier = (typeof PELAGO_ROUTING_TIERS)[number]

/** `folded`: the same program goes on in a new conversation of its own, from overviews of the chat. */
export const PELAGO_HANDOFF_MODES = ['delta', 'excerpt', 'checkpoint', 'folded'] as const
export type PelagoHandoffMode = (typeof PELAGO_HANDOFF_MODES)[number]

export type AgentSessionPooledProviderHandle = {
  provider: StructuredAgentId
  accountHome: AgentSessionAccountHome
  handleChain: PersistedAgentSessionProviderHandleLink[]
  contextBoundary?: AgentSessionProviderContextBoundary
  lastSyncedAt: { epoch: string; sequence: number }
  /** Launch cwd snapshot; guards harnesses with folder-affine session resume (e.g. OpenCode 2.x). */
  launchDirectory?: string
  savedAt: number
}

const MAX_DIR_LENGTH = 4096
const MAX_EPOCH_LENGTH = 256

const MAX_ROUTING_TOKEN_LEN = 64

// Open bounded string checks prevent newer future values from quarantining records into `unreadableRecords`.
function isBoundedRoutingToken(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_ROUTING_TOKEN_LEN &&
    !/\p{Cc}/u.test(value)
  )
}

export function isPelagoRoutingSource(value: unknown): value is PelagoRoutingSource {
  return isBoundedRoutingToken(value)
}

export function isPelagoRoutingTier(value: unknown): value is PelagoRoutingTier {
  return isBoundedRoutingToken(value)
}

export function isPelagoHandoffMode(value: unknown): value is PelagoHandoffMode {
  return isBoundedRoutingToken(value)
}

export function isAgentSessionPooledProviderHandle(
  value: unknown
): value is AgentSessionPooledProviderHandle {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const entry = value as Record<string, unknown>
  const synced = entry.lastSyncedAt as Record<string, unknown> | undefined
  if (
    typeof synced !== 'object' ||
    synced === null ||
    typeof synced.epoch !== 'string' ||
    synced.epoch.length === 0 ||
    synced.epoch.length > MAX_EPOCH_LENGTH ||
    typeof synced.sequence !== 'number' ||
    !Number.isSafeInteger(synced.sequence) ||
    synced.sequence < 0
  ) {
    return false
  }
  const decoded = decodePersistedAgentSessionProviderHandleChain(entry.handleChain)
  return (
    isStructuredAgentId(entry.provider) &&
    isAgentSessionAccountHome(entry.accountHome) &&
    decoded !== null &&
    decoded.length > 0 &&
    decoded.every((link) => link.handle.agent === entry.provider) &&
    typeof entry.savedAt === 'number' &&
    Number.isSafeInteger(entry.savedAt) &&
    entry.savedAt >= 0 &&
    (entry.contextBoundary === undefined ||
      isAgentSessionProviderContextBoundary(entry.contextBoundary)) &&
    (entry.launchDirectory === undefined ||
      (typeof entry.launchDirectory === 'string' &&
        entry.launchDirectory.length > 0 &&
        entry.launchDirectory.length <= MAX_DIR_LENGTH &&
        !entry.launchDirectory.includes('\u0000')))
  )
}

const MAX_READABLE_POOL_ENTRIES = 16

function normalizeLaunchDirForCompare(dir: string | undefined): string {
  const raw = (dir ?? '').trim().replaceAll('\\', '/').replace(/\/+$/, '')
  return /^[a-z]:/i.test(raw) ? raw.toLowerCase() : raw
}

export function isAgentSessionProviderHandlePool(
  value: unknown
): value is AgentSessionPooledProviderHandle[] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_READABLE_POOL_ENTRIES &&
    value.every((entry) => isAgentSessionPooledProviderHandle(entry))
  )
}

/** Inserts or refreshes a provider's warm handle entry, keeping at most LRU-4 distinct providers. */
export function upsertPooledProviderHandle(
  pool: readonly AgentSessionPooledProviderHandle[] | undefined,
  entry: AgentSessionPooledProviderHandle
): AgentSessionPooledProviderHandle[] {
  if (entry.handleChain.length === 0) {
    return pool ? [...pool] : []
  }
  const withoutSame = (pool ?? []).filter((item) => item.provider !== entry.provider)
  const next = [...withoutSame, entry]
  return next.length > PELAGO_PROVIDER_HANDLE_POOL_MAX
    ? next.slice(next.length - PELAGO_PROVIDER_HANDLE_POOL_MAX)
    : next
}

/** Extracts a matching warm handle when account, launch directory, and journal epoch all match. */
export function takeMatchingPooledProviderHandle(
  pool: readonly AgentSessionPooledProviderHandle[] | undefined,
  target: {
    provider: StructuredAgentId
    accountHome: AgentSessionAccountHome
    launchDirectory?: string
    epoch: string
    activeBoundary?: AgentSessionProviderContextBoundary
    minClearedSequence?: number
  }
): {
  matched: AgentSessionPooledProviderHandle
  decodedChain: AgentSessionProviderHandleLink[]
  remaining: AgentSessionPooledProviderHandle[]
} | null {
  if (!pool || pool.length === 0) {
    return null
  }
  const index = pool.findLastIndex(
    (entry) =>
      entry.provider === target.provider &&
      entry.lastSyncedAt.epoch === target.epoch &&
      normalizeLaunchDirForCompare(entry.launchDirectory) ===
        normalizeLaunchDirForCompare(target.launchDirectory) &&
      agentSessionAccountHomesEqual(entry.accountHome, target.accountHome) &&
      !isPooledHandleInvalidatedByClear(entry, target.activeBoundary) &&
      (target.minClearedSequence === undefined ||
        entry.lastSyncedAt.sequence >= target.minClearedSequence)
  )
  if (index === -1) {
    return null
  }
  const matched = pool[index]
  const decodedChain = decodePersistedAgentSessionProviderHandleChain(matched.handleChain)
  if (!decodedChain || decodedChain.length === 0) {
    return null
  }
  const remaining = pool.filter((_, i) => i !== index)
  return { matched, decodedChain, remaining }
}

/** True only while the active handle chain still resumes the pooled link (no fresh replacement). */
export function isDeltaResumeHandleStillActive(
  handleChain: readonly AgentSessionProviderHandleLink[],
  handoff:
    | {
        mode?: PelagoHandoffMode
        deltaAfterSequence?: number
        deltaFromHandleLinkId?: string
      }
    | undefined
): boolean {
  if (
    !handoff ||
    handoff.mode !== 'delta' ||
    typeof handoff.deltaAfterSequence !== 'number' ||
    !handoff.deltaFromHandleLinkId ||
    handleChain.length === 0
  ) {
    return false
  }
  const pooledIndex = handleChain.findIndex((link) => link.linkId === handoff.deltaFromHandleLinkId)
  if (pooledIndex === -1) {
    return false
  }
  for (let i = pooledIndex + 1; i < handleChain.length; i += 1) {
    if (handleChain[i].origin === 'created') {
      return false
    }
  }
  return true
}
