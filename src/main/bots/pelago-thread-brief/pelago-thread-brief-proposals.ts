// Cross-thread topic clustering, evidence-signature anti-spam dedup, and inline founder revise/dismiss for proposals.
import { randomUUID } from 'node:crypto'
import type {
  PelagoThreadBrief,
  PelagoThreadBriefConfig,
  PelagoTopicProposal
} from '../../../shared/references/pelago-reference-contracts'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { PelagoThreadBriefStore } from './pelago-thread-brief-store'
import {
  computeProposalEvidenceSignature,
  extractClusterTokens,
  isDismissFeedback
} from './pelago-thread-brief-summarizer'

const MAX_REVISION_TRAIL = 10

export type RunEconomyJsonFn = (
  system: string,
  prompt: string
) => Promise<{ text: string; modelUsed: string } | null>

/**
 * Clusters cross-thread briefs sharing concrete named objects across `>= clusterThreads`
 * distinct threads and `>= clusterSpreadDays` distinct calendar days.
 * Anti-spam: skips any `evidenceSignature` already stored (open, dismissed, or accepted).
 */
export function evaluateCrossThreadTopicCluster(input: {
  store: PelagoThreadBriefStore
  seed: PelagoThreadBrief
  config: PelagoThreadBriefConfig
  now: number
}): PelagoTopicProposal | null {
  const { store, seed, config, now } = input
  const seedTokens = extractClusterTokens(seed.objects)
  if (seedTokens.size === 0) {
    return null
  }
  const pool = store
    .listBriefs(200)
    .filter((b) => b.dismissedAt === null)
    .map((b) => ({
      brief: b,
      tokens: extractClusterTokens(b.objects),
      day: new Date(b.createdAt).toISOString().slice(0, 10)
    }))

  let bestToken = ''
  let bestCluster: typeof pool = []
  for (const token of seedTokens) {
    const members = pool.filter((entry) => entry.tokens.has(token))
    if (members.length < config.clusterThreads) {
      continue
    }
    const distinctDays = new Set(members.map((m) => m.day))
    if (distinctDays.size < config.clusterSpreadDays) {
      continue
    }
    if (members.length > bestCluster.length) {
      bestCluster = members
      bestToken = token
    }
  }
  if (bestCluster.length === 0) {
    return null
  }
  const threadIds = bestCluster.map((m) => m.brief.threadId).toSorted()
  const signature = computeProposalEvidenceSignature('cluster', threadIds)
  if (store.findProposalBySignature(signature)) {
    return null
  }
  const displayName =
    seed.objects.find((obj) => extractClusterTokens([obj]).has(bestToken)) ?? bestToken
  const decisions = bestCluster
    .flatMap((m) => m.brief.decisions.map((d) => d.text))
    .filter((d, i, arr) => arr.indexOf(d) === i)
    .slice(0, 8)
  const latestFocus = bestCluster.toSorted((a, b) => b.brief.updatedAt - a.brief.updatedAt)[0]
    ?.brief.goal
  const proposal: PelagoTopicProposal = {
    proposalId: `tp-${randomUUID().slice(0, 8)}`,
    kind: 'cluster',
    name: displayName,
    summary: `${bestCluster.length} conversations converged around ${displayName}.`,
    focus: latestFocus || seed.topic,
    threadIds,
    decisions,
    reason: `Shared object "${displayName}" across ${bestCluster.length} threads.`,
    evidenceSignature: signature,
    status: 'open',
    revisions: [],
    createdAt: now,
    updatedAt: now
  }
  return store.upsertProposal(proposal)
}

export async function reviseTopicProposalInline(input: {
  store: PelagoThreadBriefStore
  proposalId: string
  rawFeedback: string
  secrets: readonly string[]
  runEconomy: RunEconomyJsonFn
  now: number
}): Promise<PelagoTopicProposal | null> {
  const existing = input.store.getProposal(input.proposalId)
  if (!existing || existing.status !== 'open') {
    return null
  }
  const feedback = scrubDirectToolText(input.rawFeedback.trim(), input.secrets).slice(0, 1000)
  if (!feedback) {
    return null
  }
  const revisions = [...existing.revisions, { at: input.now, feedback }].slice(-MAX_REVISION_TRAIL)
  if (isDismissFeedback(feedback)) {
    return input.store.upsertProposal({
      ...existing,
      status: 'dismissed',
      revisions,
      updatedAt: input.now
    })
  }
  const llmOut = await input.runEconomy(
    'Revise this topic proposal from founder feedback. Return ONLY JSON: {"name":"...","summary":"...","focus":"..."}.',
    `Name: ${existing.name}\nSummary: ${existing.summary}\nFocus: ${existing.focus}\nFounder says: ${feedback}`
  )
  let nextName = existing.name
  let nextSummary = existing.summary
  let nextFocus = feedback
  if (llmOut?.text) {
    const match = /\{[\s\S]*\}/.exec(llmOut.text)
    if (match) {
      try {
        const parsed = JSON.parse(match[0]) as Record<string, unknown>
        if (typeof parsed.name === 'string' && parsed.name.trim()) {
          nextName = scrubDirectToolText(parsed.name.trim().slice(0, 120), input.secrets)
        }
        if (typeof parsed.summary === 'string' && parsed.summary.trim()) {
          nextSummary = scrubDirectToolText(parsed.summary.trim().slice(0, 400), input.secrets)
        }
        if (typeof parsed.focus === 'string' && parsed.focus.trim()) {
          nextFocus = scrubDirectToolText(parsed.focus.trim().slice(0, 300), input.secrets)
        }
      } catch {
        // Keep deterministic inline focus update.
      }
    }
  }
  return input.store.upsertProposal({
    ...existing,
    name: nextName,
    summary: nextSummary,
    focus: nextFocus,
    revisions,
    updatedAt: input.now
  })
}

export function dismissTopicProposal(
  store: PelagoThreadBriefStore,
  proposalId: string,
  now: number
): PelagoTopicProposal | null {
  const existing = store.getProposal(proposalId)
  if (!existing || existing.status === 'accepted') {
    return null
  }
  return store.upsertProposal({ ...existing, status: 'dismissed', updatedAt: now })
}
