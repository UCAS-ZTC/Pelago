// Post-merge & worktree-removal synchronization for Delegation codeDeliveries and Home Briefing cards.
import type { PelagoCodeDeliverySummary } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { delegationReportVersion } from '../../../shared/ztc-bots/pelago-delegation-correction'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { syncOwnerDelegationBriefingCard } from './pelago-delegation-briefing-card'
import { readTasksToResume } from './pelago-tasks-to-resume'
import {
  mergeDelegationResultJson,
  parseDelegationDeliverables
} from './pelago-delegation-deliverables'

export type LocalWorktreeLifecycleSyncEvent =
  | {
      kind: 'merged'
      worktreeId: string
      sourceBranch?: string
      targetBranch: string
      mergedCommitSha?: string
    }
  | {
      kind: 'removed'
      worktreeId: string
    }

function applyLifecycleEventToDelivery(
  delivery: PelagoCodeDeliverySummary,
  event: LocalWorktreeLifecycleSyncEvent,
  nowIso: string
): { next: PelagoCodeDeliverySummary; changed: boolean } {
  if (delivery.worktreeId !== event.worktreeId) {
    return { next: delivery, changed: false }
  }
  if (event.kind === 'merged') {
    if (
      delivery.mergedIntoBranch === event.targetBranch &&
      delivery.mergedCommitSha === event.mergedCommitSha
    ) {
      return { next: delivery, changed: false }
    }
    return {
      changed: true,
      next: {
        ...delivery,
        mergedIntoBranch: event.targetBranch,
        mergedAt: nowIso,
        ...(event.mergedCommitSha ? { mergedCommitSha: event.mergedCommitSha } : {})
      }
    }
  }
  if (delivery.worktreeRemoved === true) {
    return { next: delivery, changed: false }
  }
  return {
    changed: true,
    next: {
      ...delivery,
      worktreeRemoved: true
    }
  }
}

/**
 * Updates persisted delegation `codeDelivery`/`codeDeliveries` records referencing `event.worktreeId`
 * and refreshes every affected Home Executive Briefing card so merged/removed branches never show dead buttons.
 */
export async function syncDelegationsAfterLocalWorktreeLifecycle(
  runtime: Pick<OrcaRuntimeService, 'pelagoOrg' | 'bots' | 'botCards' | 'pelagoArtifacts'> & {
    requireStore?: OrcaRuntimeService['requireStore']
    notifyBotsChanged?: OrcaRuntimeService['notifyBotsChanged']
  },
  event: LocalWorktreeLifecycleSyncEvent
): Promise<number> {
  if (!event.worktreeId.trim() || !runtime.pelagoOrg) {
    return 0
  }
  const delegations = await runtime.pelagoOrg
    .listDelegations({ limit: 500 })
    .catch(() => [] as PelagoDelegationRecord[])
  if (delegations.length === 0) {
    return 0
  }
  const store = runtime.pelagoOrg.store()
  const now = Date.now()
  const nowIso = new Date(now).toISOString()
  let updatedCount = 0
  const touched: PelagoDelegationRecord[] = []

  for (const record of delegations) {
    if (!record.resultJson || !record.resultJson.includes(event.worktreeId)) {
      continue
    }
    const parsed = parseDelegationDeliverables(record.resultJson)
    if (parsed.codeDeliveries.length === 0) {
      continue
    }
    let anyChanged = false
    const nextDeliveries = parsed.codeDeliveries.map((cd) => {
      const res = applyLifecycleEventToDelivery(cd, event, nowIso)
      if (res.changed) {
        anyChanged = true
      }
      return res.next
    })
    if (!anyChanged) {
      continue
    }
    const nextResultJson = mergeDelegationResultJson(record.resultJson, {
      codeDelivery: nextDeliveries[0] ?? null,
      codeDeliveries: nextDeliveries
    })
    const updated = await store
      .updateDelegation(record.delegationId, { resultJson: nextResultJson }, now, undefined, delegationReportVersion(record))
      .catch(() => null)
    if (updated) {
      updatedCount += 1
      touched.push(updated)
    }
  }

  if (touched.length === 0) {
    return 0
  }

  const readUiLanguage = () => runtime.requireStore?.().getSettings?.().uiLanguage
  for (const record of touched) {
    await syncOwnerDelegationBriefingCard(
      {
        store,
        listBots: () => runtime.bots.list(),
        upsertCard: (card) => runtime.botCards.upsert(card),
        removeCard: (ownerBotId, cardId) => runtime.botCards.remove(ownerBotId, cardId),
        readUiLanguage,
        readTasksToResume: () => readTasksToResume(runtime),
        getArtifactSummaries: (artifactIds) =>
          runtime.pelagoArtifacts.getManySummaries([...artifactIds]).catch(() => []),
        collectVaultSecrets: () => collectActiveModelFabricVaultSecrets().catch(() => [])
      },
      record
    ).catch(() => undefined)
  }
  runtime.notifyBotsChanged?.({ kinds: ['org'] })
  return updatedCount
}
