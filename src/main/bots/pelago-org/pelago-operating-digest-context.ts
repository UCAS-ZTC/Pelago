// Reads what the host recorded in a briefing's period.
import type { Bot } from '../../../shared/bot-types'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoModelFinopsSummary } from '../../../shared/ztc-bots/pelago-model-finops-types'
import {
  isPelagoDigestCardId,
  PELAGO_DIGEST_WINDOW_MS,
  type PelagoDigestPeriod
} from '../../../shared/ztc-bots/pelago-operating-digest'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { ZTC_CARD_SHARED_OWNER_ID, type ZtcCardRecord } from '../../../shared/ztc-cards/ztc-card-types'
import type { ZtcEventEnvelope, ZtcEventRule } from '../../../shared/ztc-events/ztc-event-types'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-vault-secrets'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { getHostModelLedgerRemote } from '../pelago-model-routing/pelago-model-ledger-store'

export const HOST_DIGEST_EVENT_LIMIT = 200
const BIDI_OR_INVISIBLE_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g

export type HostOperatingDigestSnapshot = {
  now: number
  windowStart: number
  degraded: boolean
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
  secrets: readonly string[]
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
  proposalLimit?: number
  includeProposals?: boolean
  delegationLimit?: number
  activeDelegationsOnly?: boolean
  pipelineRunLimit?: number
  includeCards?: boolean
  includeFinops?: boolean
}

export async function collectOperatingDigestSnapshot(
  runtime: OrcaRuntimeService,
  period: PelagoDigestPeriod,
  now: number,
  options: CollectOperatingDigestOptions = {}
): Promise<HostOperatingDigestSnapshot> {
  const windowStart = now - PELAGO_DIGEST_WINDOW_MS[period]
  const windowDays = period === 'daily' ? 1 : 7
  const proposalLimit = options.proposalLimit ?? 20
  const includeProposals = options.includeProposals !== false
  const delegationLimit = options.delegationLimit ?? 100
  const activeDelegationsOnly = options.activeDelegationsOnly ?? false
  const pipelineRunLimit = options.pipelineRunLimit ?? 15
  const includeCards = options.includeCards !== false
  const includeFinops = options.includeFinops !== false
  let degraded = false
  const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn()
    } catch {
      degraded = true
      return fallback
    }
  }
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
    webhookStatus
  ] = await Promise.all([
    safe(() => runtime.pelagoOrg.listDepartments(), []),
    safe(
      () =>
        runtime.pelagoOrg.listDelegations({
          activeOnly: activeDelegationsOnly,
          limit: delegationLimit
        }),
      []
    ),
    includeProposals
      ? safe(() => runtime.pelagoOrg.listOwnerProposals(proposalLimit), [])
      : Promise.resolve([]),
    includeCards ? safe(() => runtime.botCards.list(), []) : Promise.resolve([]),
    safe(() => runtime.pelagoPipelines.listDefinitions(true), []),
    safe(() => runtime.pelagoPipelines.listRuns({ limit: pipelineRunLimit }), []),
    safe(() => runtime.ztcEvents.engine.listEvents({ limit: HOST_DIGEST_EVENT_LIMIT }), []),
    safe(() => runtime.ztcEvents.engine.listRules(), []),
    collectActiveModelFabricVaultSecrets().catch(() => []),
    runtime.imBridge?.configStore?.vault?.listAllSecrets?.().catch(() => []) ?? Promise.resolve([]),
    runtime.ztcEvents?.webhook?.status?.(true)?.catch(() => null) ?? Promise.resolve(null)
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
      degraded = true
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
    degraded,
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
    secrets
  }
}

export { formatOperatingDigestImMarkdown } from './pelago-operating-digest-im'
