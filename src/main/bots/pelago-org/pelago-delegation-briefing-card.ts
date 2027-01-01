// Deterministic Home Dashboard Executive Briefing Card projection for owner-dispatched directives.
import type { Bot } from '../../../shared/bot-types'
import { runKeyedSerializedOperation } from '../../../shared/concurrency/keyed-serialized-operations'
import {
  delegationBriefingCardId,
  type PelagoDelegationRecord,
  type PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { isDelegationToResume } from '../../../shared/ztc-bots/pelago-delegation-in-progress'
import { claimsMarkOfResult } from '../../../shared/ztc-bots/pelago-claims-mark'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import { MAX_OWNER_PROPOSALS } from '../../../shared/ztc-bots/pelago-owner-waiting-contract'
import { PELAGO_MAX_DELEGATION_DEPTH } from '../../../shared/ztc-bots/pelago-org-schema'
import type { PelagoVerifiedArtifactSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { ZtcCardStatus } from '../../../shared/ztc-cards/ztc-card-types'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { ZtcCardUpsertInput } from '../ztc-cards/ztc-cards-store'
import { resolveActiveOrgPreambleLocale } from '../ztc-shared/ztc-shared-topics-preamble'
import {
  buildBriefingCardBlocks,
  clampBriefingText
} from './pelago-delegation-briefing-blocks'
import {
  buildBriefingActions,
  buildBriefingSubtitle,
  pickBriefingText,
  resolveBriefingLocale,
  type BriefingLocale
} from './pelago-delegation-briefing-copy'
import {
  parseDelegationDeliverables,
  type ParsedDelegationDeliverables
} from './pelago-delegation-deliverables'
import {
  collectDescendantDelegations,
  rollupSubtreeDeliverables,
  summarizeArtifactVerifications
} from './pelago-delegation-rollup'
import {
  computeDelegationLiveProgress,
  readRecentSessionToolActivity
} from './pelago-delegation-live-progress'
import type { PelagoOrgRemote } from './pelago-org-ops'
import { openProposalByTask, ownerWaitsBelow } from './pelago-owner-waits-below'
import { progressToResume } from './pelago-delegation-resume-progress'
import type { TasksToResume } from './pelago-tasks-to-resume'

const briefingCardLocks = new Map<string, Promise<void>>()

const SETTLED_CHILD_STATUSES = new Set<PelagoDelegationStatus>([
  'submitted',
  'accepted',
  'failed',
  'escalated',
  'stalled',
  'canceled'
])

export { delegationBriefingCardId }

const isReworkingRoot = (root: PelagoDelegationRecord): boolean =>
  root.status === 'rejected' || (root.status === 'in_progress' && root.revisionCount > 0)

function cardStatusForDelegation(root: PelagoDelegationRecord, verdict?: string): ZtcCardStatus {
  if (isDelegationToResume(root)) {
    return 'warn'
  }
  if (root.status === 'assigned' || root.status === 'in_progress' || root.status === 'rejected') {
    return 'running'
  }
  if (root.status === 'submitted') {
    return verdict === 'partial' || verdict === 'ungrounded' || claimsMarkOfResult(root.resultJson) ? 'warn' : 'ok'
  }
  if (root.status === 'accepted') {
    return 'ok'
  }
  if (root.status === 'stalled' || root.status === 'escalated') {
    return 'warn'
  }
  return root.status === 'failed' ? 'error' : 'neutral'
}

async function buildBriefingCardInput(
  root: PelagoDelegationRecord,
  allDescendants: readonly PelagoDelegationRecord[],
  botsById: ReadonlyMap<string, Bot>,
  locale: BriefingLocale,
  vaultSecrets: readonly string[],
  getArtifactSummaries?: (ids: readonly string[]) => Promise<readonly PelagoVerifiedArtifactSummary[]>
): Promise<ZtcCardUpsertInput> {
  const scrub = (raw: string) => scrubDirectToolText(raw, vaultSecrets)
  const t = (en: string, zh: string, zhHant: string) => pickBriefingText(locale, en, zh, zhHant)
  const assigneeName = scrub(botsById.get(root.assigneeBotId)?.name ?? root.assigneeBotId)
  const reworking = isReworkingRoot(root)
  const revisionEpoch =
    root.revisionCount > 0 ? (root.revisionStartedAt ?? root.updatedAt) : null
  const descendants =
    revisionEpoch !== null
      ? allDescendants.filter((d) => d.createdAt >= revisionEpoch || d.updatedAt >= revisionEpoch)
      : allDescendants

  const emptyDeliv: ParsedDelegationDeliverables = {
    artifactIds: [],
    deliverablePaths: [],
    fullReportPath: null,
    codeDelivery: null,
    codeDeliveries: []
  }
  const ownDeliverables = reworking ? emptyDeliv : parseDelegationDeliverables(root.resultJson)
  let deliverables = reworking
    ? emptyDeliv
    : rollupSubtreeDeliverables(ownDeliverables, descendants, { revisionStartedAt: revisionEpoch })
  if (!reworking && deliverables.artifactIds.length > 0 && getArtifactSummaries) {
    const summaries = await getArtifactSummaries(deliverables.artifactIds).catch(() => [])
    if (summaries.length > 0) {
      const agg = summarizeArtifactVerifications(summaries)
      deliverables = {
        ...deliverables,
        verification: {
          verdict: agg.verdict,
          groundedCount: agg.groundedCount,
          totalClaims: agg.totalClaims
        }
      }
    }
  }

  const files = [...new Set([...deliverables.deliverablePaths, ...(deliverables.fullReportPath ? [deliverables.fullReportPath] : [])])]
  const settledCount = descendants.filter((c) => SETTLED_CHILD_STATUSES.has(c.status)).length
  const blocks = buildBriefingCardBlocks({
    root,
    descendants,
    botsById,
    deliverables,
    files,
    settledCount,
    reworking,
    locale,
    scrub
  })

  const safeTitle = clampBriefingText(scrub(root.title), 120)
  const actions = buildBriefingActions({
    root,
    assigneeName,
    safeTitle,
    primaryCode: deliverables.codeDelivery,
    codeDeliveries: deliverables.codeDeliveries,
    locale,
    scrub
  })

  const firstArtifactId = deliverables.artifactIds[0]
  return {
    cardId: delegationBriefingCardId(root.delegationId),
    ownerBotId: root.assigneeBotId,
    title: safeTitle,
    subtitle: clampBriefingText(
      buildBriefingSubtitle(root, assigneeName, settledCount, descendants.length, reworking, locale),
      200
    ),
    status: cardStatusForDelegation(root, deliverables.verification?.verdict),
    tags: ['directive', 'briefing'],
    blocks,
    actions,
    evidence: firstArtifactId
      ? { artifactId: firstArtifactId, verdict: deliverables.verification?.verdict ?? 'unverified', label: t('What it is based on', '查看依据', '查看依據') }
      : null,
    updatedByBotId: root.assigneeBotId
  }
}

async function readOpenProposals(store: PelagoOrgRemote): Promise<PelagoGovernanceProposalRecord[]> {
  const [managers, owners] = await Promise.all([
    store.listManagerProposals(),
    store.listOwnerProposals(MAX_OWNER_PROPOSALS)
  ])
  return [...managers, ...owners]
}

async function resolveOwnerRootDelegation(
  store: PelagoOrgRemote,
  delegation: PelagoDelegationRecord
): Promise<PelagoDelegationRecord | null> {
  let cursor: PelagoDelegationRecord = delegation
  for (let hop = 0; hop < PELAGO_MAX_DELEGATION_DEPTH + 2 && cursor.parentDelegationId; hop += 1) {
    const parent = await store.getDelegation(cursor.parentDelegationId)
    if (!parent) {
      return null
    }
    cursor = parent
  }
  return cursor.issuerBotId === null && cursor.parentDelegationId === null ? cursor : null
}

/** Projects any owner-dispatched directive (and its subtree subtasks) into a live Home Dashboard briefing card. */
export async function syncOwnerDelegationBriefingCard(
  deps: {
    store: PelagoOrgRemote
    bots?: readonly Bot[]
    listBots?: () => readonly Bot[]
    upsertCard: (input: ZtcCardUpsertInput) => Promise<unknown>
    removeCard?: (ownerBotId: string, cardId: string) => Promise<unknown>
    uiLanguage?: string | null
    readUiLanguage?: () => string | undefined
    readTasksToResume?: () => Promise<TasksToResume>
    collectVaultSecrets?: () => Promise<readonly string[]>
    getArtifactSummaries?: (
      artifactIds: readonly string[]
    ) => Promise<readonly PelagoVerifiedArtifactSummary[]>
  },
  delegation: PelagoDelegationRecord
): Promise<void> {
  const root = await resolveOwnerRootDelegation(deps.store, delegation)
  if (!root) {
    return
  }
  await runKeyedSerializedOperation(briefingCardLocks, root.delegationId, async () => {
    const freshRoot = (await deps.store.getDelegation(root.delegationId)) ?? root
    const liveBots = deps.listBots ? deps.listBots() : (deps.bots ?? [])
    const botsById = new Map(liveBots.map((bot) => [bot.id, bot]))
    const cardId = delegationBriefingCardId(freshRoot.delegationId)
    if (!botsById.has(freshRoot.assigneeBotId)) {
      await deps.removeCard?.(freshRoot.assigneeBotId, cardId).catch(() => undefined)
      return
    }
    const [descendants, vaultSecrets, openQuestions, openProposals, toResume] = await Promise.all([
      collectDescendantDelegations(deps.store, freshRoot.delegationId),
      deps.collectVaultSecrets ? deps.collectVaultSecrets().catch(() => []) : Promise.resolve([]),
      deps.store.listDelegationQuestions
        ? deps.store
            .listDelegationQuestions({ openOnly: true, direction: 'upward', limit: 100 })
            .catch(() => [])
        : Promise.resolve([]),
      readOpenProposals(deps.store).catch(() => []),
      deps.readTasksToResume?.()
    ])
    const proposalByDel = openProposalByTask(openProposals)
    const botNameById = new Map(liveBots.map((bot) => [bot.id, bot.name]))
    const qByDel = new Map(
      openQuestions.filter((q) => Boolean(q.delegationId)).map((q) => [q.delegationId!, q])
    )
    const resolvedLocale = resolveBriefingLocale(
      resolveActiveOrgPreambleLocale(deps.readUiLanguage?.() ?? deps.uiLanguage ?? undefined)
    )
    const waitsBelow = ownerWaitsBelow(
      { tasks: [freshRoot, ...descendants], questions: openQuestions, proposals: openProposals },
      botNameById,
      resolvedLocale
    )
    const now = Date.now()
    const scrub = (s: string) => scrubDirectToolText(s, vaultSecrets)
    const withProgress = async (entry: PelagoDelegationRecord): Promise<PelagoDelegationRecord> => {
      const openQ = qByDel.get(entry.delegationId) ?? null
      const pendingProposal = proposalByDel.get(entry.delegationId) ?? null
      const isActive =
        entry.status === 'assigned' || entry.status === 'in_progress' || entry.status === 'rejected'
      const toolActivity =
        !openQ && !pendingProposal && isActive
          ? await readRecentSessionToolActivity(entry.assigneeSessionId, resolvedLocale)
          : null
      return {
        ...entry,
        liveProgress: progressToResume(computeDelegationLiveProgress({
          delegation: entry,
          botNameById,
          openUpwardQuestion: openQ,
          pendingProposal,
          openChildren: descendants.filter((c) => c.parentDelegationId === entry.delegationId),
          ownerWaitBelow: waitsBelow.get(entry.delegationId),
          toolActivity,
          scrub,
          locale: resolvedLocale,
          now
        }), toResume?.get(entry.delegationId), botNameById, resolvedLocale)
      }
    }
    const [enrichedRoot, enrichedDescendants] = await Promise.all([
      withProgress(freshRoot),
      Promise.all(descendants.map(withProgress))
    ])
    const payload = await buildBriefingCardInput(
      enrichedRoot,
      enrichedDescendants,
      botsById,
      resolvedLocale,
      vaultSecrets,
      deps.getArtifactSummaries
    )
    await deps.upsertCard(payload)
  })
}
