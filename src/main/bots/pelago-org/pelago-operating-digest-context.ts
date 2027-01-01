// Reads what the host recorded in a briefing's period.
import { access } from 'node:fs/promises'
import type { Bot } from '../../../shared/bot-types'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoModelFinopsSummary } from '../../../shared/ztc-bots/pelago-model-finops-types'
import {
  isPelagoDigestCardId,
  PELAGO_DIGEST_WINDOW_MS,
  type PelagoDigestOpenCounts,
  type PelagoDigestPeriod
} from '../../../shared/ztc-bots/pelago-operating-digest'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { ZTC_CARD_SHARED_OWNER_ID, type ZtcCardRecord } from '../../../shared/ztc-cards/ztc-card-types'
import type { ZtcEventEnvelope, ZtcEventRule } from '../../../shared/ztc-events/ztc-event-types'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-vault-secrets'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { getHostModelLedgerRemote } from '../pelago-model-routing/pelago-model-ledger-store'
import { pelagoPipelinesStoreFile } from '../pelago-pipelines/pelago-pipelines-ops'
import { ztcEventsStoreFile } from '../ztc-events/ztc-events-ops'
import { listDelegationsForWindow } from './pelago-delegations-for-window'
import { pelagoOrgStoreFile } from './pelago-org-ops'
import { readOwnerOpenCounts } from './pelago-owner-open-counts'

export const HOST_DIGEST_EVENT_LIMIT = 200
const BIDI_OR_INVISIBLE_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g

export type HostOperatingDigestSource =
  | 'departments'
  | 'delegations'
  | 'pendingProposals'
  | 'cards'
  | 'pipelines'
  | 'pipelineRuns'
  | 'events'
  | 'rules'
  | 'finops'

export type HostOperatingDigestSnapshot = {
  now: number
  windowStart: number
  degraded: boolean
  unreadSources: readonly HostOperatingDigestSource[]
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  delegations: readonly PelagoDelegationRecord[]
  pendingProposals: readonly PelagoGovernanceProposalRecord[]
  liveCards: readonly ZtcCardRecord[]
  pipelines: readonly PelagoPipelineDefinition[]
  pipelineRuns: readonly PelagoPipelineRun[]
  events: readonly ZtcEventEnvelope[]
  eventsTruncated: boolean
  rules: readonly ZtcEventRule[]
  finops: PelagoModelFinopsSummary | null
  /** Null where nobody asked, or it could not be read. */
  openCounts: PelagoDigestOpenCounts | null
  secrets: readonly string[]
}

/** Distinguishes a not-yet-created DB file (ENOENT -> truly empty) from permission/I/O errors (rethrows). */
export async function checkDbFilePresence(filePath: string): Promise<'present' | 'missing'> {
  try {
    await access(filePath)
    return 'present'
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return 'missing'
    }
    throw error
  }
}

export function isZtcEventsHostWithStore(
  ztcEvents: OrcaRuntimeService['ztcEvents'] | undefined
): boolean {
  return Boolean(ztcEvents && typeof (ztcEvents as { store?: unknown }).store === 'function')
}

export function cleanText(raw: string | null | undefined, secrets: readonly string[], max = 160): string {
  return sliceAtCodeUnitLimit(
    scrubDirectToolText(raw ?? '', secrets)
      .replace(BIDI_OR_INVISIBLE_RE, '')
      .replace(/\s+/g, ' ')
      .trim(),
    max
  )
}

export type CollectOperatingDigestOptions = {
  includeDepartments?: boolean
  proposalLimit?: number
  includeProposals?: boolean
  delegationLimit?: number
  activeDelegationsOnly?: boolean
  pipelineRunLimit?: number
  includeCards?: boolean
  includeFinops?: boolean
  includeOpenCounts?: boolean
}

export async function collectOperatingDigestSnapshot(
  runtime: OrcaRuntimeService,
  period: PelagoDigestPeriod,
  now: number,
  options: CollectOperatingDigestOptions = {}
): Promise<HostOperatingDigestSnapshot> {
  const windowStart = now - PELAGO_DIGEST_WINDOW_MS[period]
  const windowDays = period === 'daily' ? 1 : 7
  const includeDepartments = options.includeDepartments !== false
  const proposalLimit = options.proposalLimit ?? 20
  const includeProposals = options.includeProposals !== false
  const delegationLimit = options.delegationLimit ?? 100
  const activeDelegationsOnly = options.activeDelegationsOnly ?? false
  const pipelineRunLimit = options.pipelineRunLimit ?? 15
  const includeCards = options.includeCards !== false
  const includeFinops = options.includeFinops !== false
  const unreadSources: HostOperatingDigestSource[] = []
  const markUnread = (source: HostOperatingDigestSource): void => {
    if (!unreadSources.includes(source)) {
      unreadSources.push(source)
    }
  }
  const safe = async <T>(
    source: HostOperatingDigestSource,
    fn: () => Promise<T>,
    fallback: T
  ): Promise<T> => {
    try {
      return await fn()
    } catch {
      markUnread(source)
      return fallback
    }
  }
  const readOrg = async <T>(
    source: HostOperatingDigestSource,
    fn: () => Promise<T>,
    fallback: T
  ): Promise<T> =>
    safe(
      source,
      async () => {
        await checkDbFilePresence(pelagoOrgStoreFile(getProfileUserDataPath()))
        return fn()
      },
      fallback
    )
  const readPipelines = async <T>(
    source: HostOperatingDigestSource,
    fn: () => Promise<T>,
    fallback: T
  ): Promise<T> =>
    safe(
      source,
      async () => {
        await checkDbFilePresence(pelagoPipelinesStoreFile(getProfileUserDataPath()))
        return fn()
      },
      fallback
    )
  const readEvents = async <T>(
    source: HostOperatingDigestSource,
    fn: () => Promise<T>,
    fallback: T
  ): Promise<T> =>
    safe(
      source,
      async () => {
        const presence = await checkDbFilePresence(ztcEventsStoreFile(getProfileUserDataPath()))
        if (presence === 'missing' && isZtcEventsHostWithStore(runtime.ztcEvents)) {
          return fallback
        }
        return fn()
      },
      fallback
    )
  const bots = runtime.bots.enabled() ? runtime.bots.list() : []
  const [
    departments,
    delegations,
    pendingProposals,
    allCards,
    pipelines,
    pipelineRuns,
    rawEvents,
    rules,
    fabricSecrets,
    imSecrets,
    webhookStatus,
    openCounts
  ] = await Promise.all([
    includeDepartments
      ? readOrg('departments', () => runtime.pelagoOrg.listDepartments(), [])
      : Promise.resolve([]),
    readOrg(
      'delegations',
      () =>
        listDelegationsForWindow(runtime.pelagoOrg, {
          activeOnly: activeDelegationsOnly,
          limit: delegationLimit
        }),
      []
    ),
    includeProposals
      ? readOrg('pendingProposals', () => runtime.pelagoOrg.listOwnerProposals(proposalLimit), [])
      : Promise.resolve([]),
    includeCards ? safe('cards', () => runtime.botCards.list(), []) : Promise.resolve([]),
    readPipelines('pipelines', () => runtime.pelagoPipelines.listDefinitions(true), []),
    readPipelines('pipelineRuns', () => runtime.pelagoPipelines.listRuns({ limit: pipelineRunLimit }), []),
    readEvents('events', () => runtime.ztcEvents.engine.listEvents({ limit: HOST_DIGEST_EVENT_LIMIT }), []),
    readEvents('rules', () => runtime.ztcEvents.engine.listRules(), []),
    collectActiveModelFabricVaultSecrets().catch(() => []),
    runtime.imBridge?.configStore?.vault?.listAllSecrets?.().catch(() => []) ?? Promise.resolve([]),
    runtime.ztcEvents?.webhook?.status?.(true)?.catch(() => null) ?? Promise.resolve(null),
    options.includeOpenCounts === false
      ? Promise.resolve(null)
      : // Without it the briefing counts among the tasks it has read, as before.
        readOwnerOpenCounts(runtime, now).catch(() => null)
  ])
  const webhookToken = webhookStatus?.token
  const secrets = [...new Set([...fabricSecrets, ...imSecrets, ...(webhookToken ? [webhookToken] : [])])]
  let finops: PelagoModelFinopsSummary | null = null
  if (includeFinops) {
    try {
      finops = {
        ...(await getHostModelLedgerRemote().summarizeUsage({ windowDays, scope: 'company', now })),
        budgetAlerts: []
      }
    } catch {
      markUnread('finops')
      finops = null
    }
  }
  // Only include shared cards updated within the digest window (never leak private cross-bot cards onto shared digest).
  const liveCards = allCards
    .filter(
      (card) =>
        card.ownerBotId === ZTC_CARD_SHARED_OWNER_ID &&
        !isPelagoDigestCardId(card.cardId) &&
        (typeof card.updatedAt !== 'number' || card.updatedAt >= windowStart)
    )
    .toSorted((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, 20)
  return {
    now,
    windowStart,
    degraded: unreadSources.length > 0,
    unreadSources,
    bots,
    departments,
    delegations,
    pendingProposals,
    liveCards,
    pipelines,
    pipelineRuns,
    events: rawEvents,
    eventsTruncated: rawEvents.length >= HOST_DIGEST_EVENT_LIMIT,
    rules,
    finops,
    openCounts,
    secrets
  }
}

export { formatOperatingDigestImMarkdown } from './pelago-operating-digest-im'
