// Crash-safe state hydration/persistence and session reconciliation helpers for IM ApprovalSync.
import type { UnifiedApprovalAsk } from '../../shared/approvals/unified-approval-ask'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import type { PelagoGovernanceProposalRecord } from '../../shared/ztc-bots/pelago-governance-contract'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import type { ImApprovalSyncHost } from './im-bridge-approval-executor'
import type { TrackedImApprovalRecord } from './im-bridge-approval-tracking'
import type { ImBridgeCallbackRegistry } from './im-bridge-callback-registry'
import { sanitizeImInlineText } from './im-bridge-command-format'
import type { ImBridgeApprovalStateStore } from './im-bridge-state-store'

export type ImApprovalPersistenceController = {
  ensureHydrated: () => Promise<void>
  enqueuePersist: () => void
  flushPersistence: () => Promise<void>
}

export function createImApprovalPersistenceController(args: {
  stateStore?: ImBridgeApprovalStateStore
  callbacks: ImBridgeCallbackRegistry
  tracked: Map<string, TrackedImApprovalRecord>
  isDisposed: () => boolean
}): ImApprovalPersistenceController {
  let hydratePromise: Promise<void> | null = null
  let persistChain: Promise<void> = Promise.resolve()

  const ensureHydrated = (): Promise<void> => {
    if (hydratePromise) {
      return hydratePromise
    }
    const store = args.stateStore
    if (!store) {
      hydratePromise = Promise.resolve()
      return hydratePromise
    }
    const p = store
      .load()
      .then((snap) => {
        if (args.isDisposed()) {
          return
        }
        args.callbacks.hydrateEntries(snap.callbacks)
        for (const rec of snap.tracked) {
          if (!args.tracked.has(rec.targetKey)) {
            args.tracked.set(rec.targetKey, {
              targetKey: rec.targetKey,
              snapshotCard: rec.snapshotCard,
              messages: [...rec.messages]
            })
          }
        }
      })
      .catch(() => {
        if (hydratePromise === p) {
          hydratePromise = null
        }
      })
    hydratePromise = p
    return p
  }

  const enqueuePersist = (): void => {
    const store = args.stateStore
    if (!store || args.isDisposed()) {
      return
    }
    const snap = {
      version: 1 as const,
      callbacks: args.callbacks.exportEntries(),
      tracked: Array.from(args.tracked.values()).map((r) => ({
        targetKey: r.targetKey,
        snapshotCard: r.snapshotCard,
        messages: [...r.messages]
      }))
    }
    persistChain = persistChain.then(() => store.save(snap)).catch(() => undefined)
  }

  return {
    ensureHydrated,
    enqueuePersist,
    flushPersistence: () => persistChain.catch(() => undefined)
  }
}

export function subscribeImApprovalHost(args: {
  host: ImApprovalSyncHost
  subscriberId: string
  onPrompt: (sessionId: string, promptId: string) => void
  onState: (sessionId: string, pendingPromptIds: readonly string[]) => void
  onClosed: (sessionId: string) => void
  onEnded: () => void
}): () => void {
  return args.host.subscribeTurnCompletions({
    id: args.subscriberId,
    includePrompts: true,
    emit: (ev) => {
      if (ev.type === 'prompt') {
        args.onPrompt(ev.prompt.sessionId, ev.prompt.promptId)
      } else if (ev.type === 'end') {
        args.onEnded()
      }
    },
    onState: (state) => {
      args.onState(state.sessionId, state.pendingPromptIds)
    },
    onClosed: (sessionId) => {
      args.onClosed(sessionId)
    }
  })
}

export async function reconcileSessionPendingPrompts(args: {
  sessionId: string
  pendingIds: readonly string[]
  knownPendingBySession: Map<string, Set<string>>
  resolvingFromIm: ReadonlySet<string>
  promptTargetKey: (sessionId: string, itemId: string) => string
  markResolved: (key: string, banner: string) => Promise<unknown>
  pushInlinePrompt: (itemId: string) => Promise<unknown>
}): Promise<void> {
  const next = new Set(args.pendingIds)
  const prev = args.knownPendingBySession.get(args.sessionId) ?? new Set<string>()
  args.knownPendingBySession.set(args.sessionId, next)
  for (const removed of prev) {
    const key = args.promptTargetKey(args.sessionId, removed)
    if (!next.has(removed) && !args.resolvingFromIm.has(key)) {
      await args.markResolved(key, 'Resolved in Pelago Desktop.')
    }
  }
  for (const added of next) {
    if (!prev.has(added) && args.knownPendingBySession.get(args.sessionId)?.has(added)) {
      await args.pushInlinePrompt(added)
    }
  }
}

export async function repushPendingApprovalsForChannel(args: {
  channel: ImBridgeChannelId
  listPendingProposals: () => Promise<readonly PelagoGovernanceProposalRecord[]>
  pushGovernanceProposal: (
    proposal: PelagoGovernanceProposalRecord,
    channel: ImBridgeChannelId
  ) => Promise<number>
  listPendingExternalCliAsks?: () => Promise<readonly UnifiedApprovalAsk[]>
  pushExternalCliAsk?: (ask: UnifiedApprovalAsk, channel: ImBridgeChannelId) => Promise<number>
  host: ImApprovalSyncHost | null
  knownPendingBySession: ReadonlyMap<string, ReadonlySet<string>>
  pushInlinePrompt: (
    host: ImApprovalSyncHost,
    sessionId: string,
    itemId: string,
    channel: ImBridgeChannelId
  ) => Promise<number>
}): Promise<number> {
  let count = 0
  if (args.listPendingExternalCliAsks && args.pushExternalCliAsk) {
    for (const ask of (await args.listPendingExternalCliAsks().catch(() => [])).slice(0, 5)) {
      count += await args.pushExternalCliAsk(ask, args.channel)
    }
  }
  for (const p of (await args.listPendingProposals().catch(() => [])).slice(0, 5)) {
    count += await args.pushGovernanceProposal(p, args.channel)
  }
  for (const [sid, ids] of args.host ? args.knownPendingBySession.entries() : []) {
    for (const itemId of ids) {
      count += await args.pushInlinePrompt(args.host!, sid, itemId, args.channel)
    }
  }
  return count
}

export function formatProposalDecidedBanner(
  proposal: PelagoGovernanceProposalRecord,
  secrets: readonly string[]
): string {
  const label = proposal.status === 'approved' ? 'Approved' : 'Rejected'
  const rawNote = proposal.decisionNote
    ? sanitizeImInlineText(scrubDirectToolText(proposal.decisionNote, secrets), 120)
    : 'Desktop/IM'
  return `${label} (${rawNote}).`
}

export function resolveClosedSessionApprovalCards(
  sessionId: string,
  knownPendingBySession: Map<string, Set<string>>,
  tracked: ReadonlyMap<string, TrackedImApprovalRecord>,
  markResolved: (key: string, banner: string) => Promise<unknown>
): void {
  knownPendingBySession.delete(sessionId)
  const prefix = `prompt:${sessionId}:`
  for (const key of Array.from(tracked.keys())) {
    if (key.startsWith(prefix)) {
      void markResolved(key, 'Session closed.').catch(() => undefined)
    }
  }
}

/** Reconciles hydrated `gov:*` cards after desktop restart against currently pending proposals. */
export async function reconcileHydratedGovernanceCards(args: {
  tracked: ReadonlyMap<string, TrackedImApprovalRecord>
  listPendingProposals: () => Promise<readonly PelagoGovernanceProposalRecord[]>
  markResolved: (key: string, banner: string) => Promise<unknown>
}): Promise<void> {
  const govKeys = Array.from(args.tracked.keys()).filter((k) => k.startsWith('gov:'))
  if (govKeys.length === 0) {
    return
  }
  const pending = await args.listPendingProposals().catch(() => null)
  if (!pending) {
    return
  }
  const liveIds = new Set(pending.map((p) => `gov:${p.proposalId}`))
  for (const key of govKeys) {
    if (!liveIds.has(key)) {
      await args.markResolved(key, 'Resolved or expired during desktop restart.').catch(() => undefined)
    }
  }
}
