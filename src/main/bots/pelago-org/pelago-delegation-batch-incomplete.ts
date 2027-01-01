// Turn-end missing-dispatch reminders, abandoned-batch unlock sweep, and deterministic Batch Complete IDs.
import { createHash } from 'node:crypto'
import { AGENT_SESSION_MAX_NEW_OPERATION_AGE_MS } from '../../../shared/agent-session/lifecycle/operations/agent-session-host-authority'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { BOT_ORCA_CLI } from '../bot-preamble'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import {
  batchInterimScopeKey,
  resolveHasSuperiorForDelegation
} from './pelago-delegation-batch-interim-prompt'
import {
  isFailFastAbortedSiblings,
  type PelagoBatchScope
} from './pelago-delegation-batch-queries'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'

/** Which reminder each batch has had: at how many handed-out tasks, and when. */
export type BatchIncompleteReminders = Map<string, { count: number; at: number }>

/** A reminded issuer who hands out nothing more has decided; the batch then closes with what arrived. */
export const BATCH_INCOMPLETE_CLOSE_MS = 2 * 60_000

function hex16(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

/** Deterministic, host-admissible operation id for `Batch Complete` / `Batch Fail-Fast Aborted`. */
export function buildBatchCompleteWakeMessageId(
  scope: PelagoBatchScope,
  siblings: readonly Pick<
    PelagoDelegationRecord,
    'delegationId' | 'revisionCount' | 'settledAt' | 'updatedAt'
  >[],
  now: number
): string {
  const latestChanged = siblings.reduce(
    (max, item) => Math.max(max, item.settledAt ?? item.updatedAt),
    0
  )
  const admissible =
    latestChanged > 0 &&
    latestChanged <= now &&
    now - latestChanged < AGENT_SESSION_MAX_NEW_OPERATION_AGE_MS / 2
  const stamp = String(admissible ? latestChanged : now).padStart(13, '0')
  const sig = siblings
    .map((item) => `${item.delegationId}:r${item.revisionCount}`)
    .toSorted()
    .join(',')
  return `${stamp}-${hex16(batchInterimScopeKey(scope))}${hex16(`${sig}:complete`)}`
}

/** Deterministic, host-admissible operation id for one incomplete-batch reminder at `dispatchedCount`. */
export function buildBatchIncompleteWakeMessageId(
  scope: PelagoBatchScope,
  dispatchedCount: number,
  expectedCount: number,
  now: number
): string {
  const stamp = String(now).padStart(13, '0')
  return `${stamp}-${hex16(batchInterimScopeKey(scope))}${hex16(`incomplete:${dispatchedCount}/${expectedCount}`)}`
}

/** Builds a concise reminder telling the issuer how many expected tasks in a batch were never dispatched. */
export function buildPelagoBatchIncompletePrompt(args: {
  batchId: string
  dispatchedCount: number
  expectedCount: number
  hasSuperior?: boolean
  useNativeCollabTools?: boolean
}): string {
  const { batchId, dispatchedCount, expectedCount } = args
  const missing = Math.max(1, expectedCount - dispatchedCount)
  const safeBatch = inlineUntrusted(batchId, 64)
  const internalTag = args.hasSuperior ? ' \u00b7 Internal' : ''
  const dispatchHint = args.useNativeCollabTools
    ? `Call \`delegation_dispatch\` with \`batch_id: "${safeBatch}"\` to dispatch the remaining ${missing} task(s).`
    : `Run \`${BOT_ORCA_CLI} bot dispatch --batch ${safeBatch} ...\` to dispatch the remaining ${missing} task(s).`
  return [
    `[Pelago Batch Incomplete${internalTag} \u00b7 Batch ${safeBatch} \u00b7 ${dispatchedCount}/${expectedCount} dispatched]`,
    `Batch "${safeBatch}" expects ${expectedCount} tasks, but only ${dispatchedCount} ${dispatchedCount === 1 ? 'was' : 'were'} dispatched (${missing} missing); Batch Complete waits for the rest.`,
    `Next actions: ${dispatchHint} If the rest depends on work still under way, dispatch it once that work arrives. If no more is needed, simply end your turn: Pelago then sends Batch Complete with what arrived.`
  ].join('\n')
}

/**
 * Checks on an issuer's successful turn end whether any batch they issued from this session still has
 * fewer dispatched tasks than `expected_count`. Wakes the issuer ONCE per `(scope, dispatchedCount)`.
 */
export async function notifyIncompleteExpectedBatchesOnIssuerTurnEnd(
  deps: PelagoSupervisorDeps,
  reminders: BatchIncompleteReminders,
  now: number,
  input: { botId: string; sessionId: string; outcome: string }
): Promise<number> {
  if (input.outcome !== 'success') {
    return 0
  }
  const store = deps.store()
  const candidates = await Promise.resolve(
    store.listIncompleteExpectedBatches(input.botId, now)
  ).catch(() => [])
  if (candidates.length === 0) {
    return 0
  }
  const bots = deps.listBots()
  const issuer = bots.find((b) => b.id === input.botId)
  if (!issuer || issuer.paused) {
    return 0
  }
  const activeParent = await store.findActiveDelegationBySession(input.sessionId).catch(() => null)
  const departments = deps.listDepartments ? await deps.listDepartments() : undefined
  let reminded = 0

  for (const batch of candidates) {
    const scope: PelagoBatchScope = {
      batchId: batch.batchId,
      issuerBotId: batch.issuerBotId,
      parentDelegationId: batch.parentDelegationId
    }
    const scopeKey = batchInterimScopeKey(scope)
    if (reminders.get(scopeKey)?.count === batch.dispatchedCount) {
      continue
    }
    const siblings = await store.listBatchDelegations(scope)
    if (siblings.length === 0 || siblings.length >= batch.expectedCount) {
      reminders.delete(scopeKey)
      continue
    }
    if (isFailFastAbortedSiblings(siblings)) {
      continue
    }
    const matchesSession =
      siblings.some((s) => s.issuerSessionId === input.sessionId) ||
      (activeParent !== null && batch.parentDelegationId === activeParent.delegationId)
    if (!matchesSession) {
      continue
    }
    const targetSessionId =
      siblings.find((s) => s.issuerSessionId)?.issuerSessionId ?? input.sessionId
    const hasSuperior = await resolveHasSuperiorForDelegation(
      deps,
      bots,
      issuer,
      departments,
      batch.parentDelegationId
    )
    const prompt = buildPelagoBatchIncompletePrompt({
      batchId: batch.batchId,
      dispatchedCount: siblings.length,
      expectedCount: batch.expectedCount,
      hasSuperior,
      useNativeCollabTools: callsPelagoTools(issuer.agent, targetSessionId)
    })
    const messageId = buildBatchIncompleteWakeMessageId(
      scope,
      siblings.length,
      batch.expectedCount,
      now
    )
    // Claim before sending so concurrent turn-end hooks cannot double-remind.
    reminders.set(scopeKey, { count: siblings.length, at: now })
    try {
      await deps.sendToBotSession(issuer, targetSessionId, prompt, { messageId })
      reminded += 1
    } catch {
      reminders.delete(scopeKey)
    }
    deps.armWatchdog?.()
  }
  return reminded
}

/**
 * Closes an incomplete expected-count batch whose dispatched siblings have ALL settled once its issuer,
 * reminded and idle again, has handed out nothing more, or at the latest when its timeout has elapsed.
 */
export async function sweepAbandonedIncompleteBatches(
  deps: PelagoSupervisorDeps,
  now: number,
  reminders: BatchIncompleteReminders,
  notifyBatchWithTimeout: (
    deps: PelagoSupervisorDeps,
    delegation: PelagoDelegationRecord,
    now: number
  ) => Promise<unknown>
): Promise<number> {
  const store = deps.store()
  const candidates = await Promise.resolve(store.listIncompleteExpectedBatches(undefined, now)).catch(() => [])
  let unlocked = 0
  for (const batch of candidates) {
    if (batch.activeCount > 0) {
      continue
    }
    const scope: PelagoBatchScope = {
      batchId: batch.batchId,
      issuerBotId: batch.issuerBotId,
      parentDelegationId: batch.parentDelegationId
    }
    const reminder = reminders.get(batchInterimScopeKey(scope))
    const decided =
      reminder?.count === batch.dispatchedCount &&
      now - Math.max(reminder.at, batch.maxUpdatedAt) >= BATCH_INCOMPLETE_CLOSE_MS
    if (!decided && now - batch.maxUpdatedAt < batch.maxTimeoutMs) {
      continue
    }
    const siblings = await store.listBatchDelegations(scope)
    if (siblings.length === 0 || siblings.some((s) => s.batchNotifiedAt !== null)) {
      continue
    }
    const issuer = deps.listBots().find((bot) => bot.id === batch.issuerBotId)
    const issuerSessionId = siblings.find((s) => s.issuerSessionId)?.issuerSessionId ?? null
    if (issuer && (await deps.isSuperiorBusyWithDelegation?.(issuer, issuerSessionId, siblings[0]!))) {
      continue
    }
    const status = await notifyBatchWithTimeout(deps, siblings[0]!, now).catch(() => 'pending')
    if (status === 'fired') {
      unlocked += 1
    }
  }
  return unlocked
}
