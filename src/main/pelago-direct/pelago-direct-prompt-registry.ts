// In-process CAS approval & question waiter registry for Pelago Direct (`validate -> claim -> commit -> finish`).
import { randomUUID } from 'node:crypto'
import type {
  AgentSessionPromptResponse,
  AgentSessionQuestionAnswer
} from '../../shared/agent-session/requests/prompts/agent-session-question-answer'
import { validateDirectPromptResponse } from './pelago-direct-prompt-items'

export {
  buildDirectApprovalItem,
  buildDirectQuestionItem,
  DIRECT_APPROVAL_OPTIONS
} from './pelago-direct-prompt-items'

export type DirectApprovalOutcome =
  | { kind: 'allow_once' }
  | { kind: 'allow_always' }
  | { kind: 'reject' }
  | { kind: 'cancelled' }

export type DirectQuestionOutcome =
  | {
      kind: 'answered'
      selectedOptionId: string | null
      answers: readonly AgentSessionQuestionAnswer[]
      optionLabels: ReadonlyMap<string, string>
    }
  | { kind: 'cancelled' }

type PendingApprovalEntry = {
  kind: 'approval'
  requestId: string
  itemId: string | null
  claimed: boolean
  cancelRequested: boolean
  settled: boolean
  resolve: (outcome: DirectApprovalOutcome) => void
}

type PendingQuestionEntry = {
  kind: 'question'
  requestId: string
  itemId: string | null
  claimed: boolean
  cancelRequested: boolean
  settled: boolean
  allowFreeText: boolean
  optionLabels: ReadonlyMap<string, string>
  resolve: (outcome: DirectQuestionOutcome) => void
}

type PendingEntry = PendingApprovalEntry | PendingQuestionEntry

/** Session-local CAS waiter map safe against mid-commit cancellation races. */
export class PelagoDirectPromptRegistry {
  private readonly byRequestId = new Map<string, PendingEntry>()
  private readonly requestByItemId = new Map<string, string>()
  private readonly pendingListeners = new Set<(hasPending: boolean) => void>()

  onPendingChanged(listener: (hasPending: boolean) => void): () => void {
    this.pendingListeners.add(listener)
    return () => {
      this.pendingListeners.delete(listener)
    }
  }

  private notifyPendingListeners(hasPending: boolean): void {
    for (const listener of Array.from(this.pendingListeners)) {
      try {
        listener(hasPending)
      } catch {
        // Ignore diagnostic/watchdog listener errors.
      }
    }
  }

  createApproval(signal?: AbortSignal): {
    requestId: string
    promise: Promise<DirectApprovalOutcome>
  } {
    const requestId = `pd-appr:${randomUUID()}`
    if (signal?.aborted) {
      return { requestId, promise: Promise.resolve({ kind: 'cancelled' }) }
    }
    const promise = new Promise<DirectApprovalOutcome>((resolve) => {
      const entry: PendingApprovalEntry = {
        kind: 'approval',
        requestId,
        itemId: null,
        claimed: false,
        cancelRequested: false,
        settled: false,
        resolve
      }
      this.registerEntry(entry, signal)
    })
    return { requestId, promise }
  }

  createQuestion(
    signal?: AbortSignal,
    meta: { allowFreeText?: boolean; optionLabels?: ReadonlyMap<string, string> } = {}
  ): {
    requestId: string
    promise: Promise<DirectQuestionOutcome>
  } {
    const requestId = `pd-q:${randomUUID()}`
    if (signal?.aborted) {
      return { requestId, promise: Promise.resolve({ kind: 'cancelled' }) }
    }
    const promise = new Promise<DirectQuestionOutcome>((resolve) => {
      const entry: PendingQuestionEntry = {
        kind: 'question',
        requestId,
        itemId: null,
        claimed: false,
        cancelRequested: false,
        settled: false,
        allowFreeText: meta.allowFreeText !== false,
        optionLabels: meta.optionLabels ?? new Map(),
        resolve
      }
      this.registerEntry(entry, signal)
    })
    return { requestId, promise }
  }

  bindItem(requestId: string, itemId: string): void {
    const entry = this.byRequestId.get(requestId)
    if (!entry || entry.settled || entry.itemId === itemId) {
      return
    }
    if (entry.itemId && this.requestByItemId.get(entry.itemId) === requestId) {
      this.requestByItemId.delete(entry.itemId)
    }
    const priorReqId = this.requestByItemId.get(itemId)
    if (priorReqId && priorReqId !== requestId) {
      const priorEntry = this.byRequestId.get(priorReqId)
      if (priorEntry && priorEntry.itemId === itemId) {
        priorEntry.itemId = null
      }
    }
    entry.itemId = itemId
    this.requestByItemId.set(itemId, requestId)
  }

  cancelRequest(requestId: string): void {
    this.cancelOne(requestId)
  }

  hasPending(): boolean {
    return this.byRequestId.size > 0
  }

  async resolveByItemId(
    itemId: string,
    response: AgentSessionPromptResponse,
    commit: () => Promise<boolean>
  ): Promise<
    'resolved' | 'not-found' | 'already-claimed' | 'commit-rejected' | 'invalid-response'
  > {
    const reqId = this.requestByItemId.get(itemId)
    const entry = reqId ? this.byRequestId.get(reqId) : undefined
    if (!entry || entry.settled) {
      return 'not-found'
    }
    if (!validateDirectPromptResponse(entry, response)) {
      return 'invalid-response'
    }
    if (entry.claimed) {
      return 'already-claimed'
    }
    entry.claimed = true
    let committed = false
    try {
      committed = await commit()
    } catch (error) {
      entry.claimed = false
      if (entry.cancelRequested && !entry.settled) {
        this.finishCancelled(entry)
      }
      throw error
    }
    if (!committed) {
      entry.claimed = false
      if (entry.cancelRequested && !entry.settled) {
        this.finishCancelled(entry)
      }
      return 'commit-rejected'
    }
    this.removeEntry(entry)
    if (entry.kind === 'approval') {
      const opt = response.kind === 'option' ? response.optionId : ''
      entry.resolve(
        opt === 'allow_always'
          ? { kind: 'allow_always' }
          : opt === 'allow_once'
            ? { kind: 'allow_once' }
            : { kind: 'reject' }
      )
    } else if (response.kind === 'answers') {
      const selectedOptionId = response.answers[0]?.optionIds?.[0] ?? null
      entry.resolve({
        kind: 'answered',
        selectedOptionId,
        answers: response.answers,
        optionLabels: entry.optionLabels
      })
    } else if (!entry.optionLabels.has(response.optionId) && response.optionId.startsWith('q1:')) {
      const other = response.optionId.slice(3).trim()
      entry.resolve({
        kind: 'answered',
        selectedOptionId: null,
        answers: [{ questionId: 'q1', optionIds: [], other }],
        optionLabels: entry.optionLabels
      })
    } else {
      entry.resolve({
        kind: 'answered',
        selectedOptionId: response.optionId,
        answers: [{ questionId: 'q1', optionIds: [response.optionId] }],
        optionLabels: entry.optionLabels
      })
    }
    return 'resolved'
  }

  cancelAll(): void {
    for (const reqId of Array.from(this.byRequestId.keys())) {
      this.cancelOne(reqId)
    }
  }

  /** Atomically dismisses either an approval (denied) or question (cancelled) prompt after `commit()`. */
  async dismissByItemId(
    itemId: string,
    commit: () => Promise<boolean>,
    answer = true
  ): Promise<'resolved' | 'not-found' | 'already-claimed' | 'commit-rejected'> {
    const reqId = this.requestByItemId.get(itemId)
    const entry = reqId ? this.byRequestId.get(reqId) : undefined
    if (!entry || entry.settled) {
      return 'not-found'
    }
    if (entry.claimed) {
      return 'already-claimed'
    }
    entry.claimed = true
    let committed = false
    try {
      committed = await commit()
    } catch (error) {
      entry.claimed = false
      if (entry.cancelRequested && !entry.settled) {
        this.finishCancelled(entry)
      }
      throw error
    }
    if (!committed) {
      entry.claimed = false
      if (entry.cancelRequested && !entry.settled) {
        this.finishCancelled(entry)
      }
      return 'commit-rejected'
    }
    this.removeEntry(entry)
    if (entry.kind === 'approval') {
      entry.resolve(answer ? { kind: 'reject' } : { kind: 'cancelled' })
    } else {
      entry.resolve({ kind: 'cancelled' })
    }
    return 'resolved'
  }

  private registerEntry(entry: PendingEntry, signal?: AbortSignal): void {
    const wasEmpty = this.byRequestId.size === 0
    this.byRequestId.set(entry.requestId, entry)
    const onAbort = (): void => this.cancelOne(entry.requestId)
    signal?.addEventListener('abort', onAbort, { once: true })
    if (entry.kind === 'approval') {
      const orig = entry.resolve
      entry.resolve = (outcome) => {
        signal?.removeEventListener('abort', onAbort)
        orig(outcome)
      }
    } else {
      const orig = entry.resolve
      entry.resolve = (outcome) => {
        signal?.removeEventListener('abort', onAbort)
        orig(outcome)
      }
    }
    if (wasEmpty) {
      this.notifyPendingListeners(true)
    }
  }

  private cancelOne(requestId: string): void {
    const entry = this.byRequestId.get(requestId)
    if (!entry || entry.settled) {
      return
    }
    if (entry.claimed) {
      entry.cancelRequested = true
      return
    }
    this.finishCancelled(entry)
  }

  private finishCancelled(entry: PendingEntry): void {
    this.removeEntry(entry)
    entry.resolve({ kind: 'cancelled' })
  }

  private removeEntry(entry: PendingEntry): void {
    entry.settled = true
    this.byRequestId.delete(entry.requestId)
    if (entry.itemId && this.requestByItemId.get(entry.itemId) === entry.requestId) {
      this.requestByItemId.delete(entry.itemId)
    }
    if (this.byRequestId.size === 0) {
      this.notifyPendingListeners(false)
    }
  }
}
