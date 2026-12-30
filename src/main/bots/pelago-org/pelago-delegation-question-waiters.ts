// In-memory waiter registry allowing built-in employee ask-user tools (Codex, Antigravity, Pelago Direct)
// to receive a delegator/owner answer inside the EXACT SAME turn without queuing a second turn.

export type DelegationQuestionWaiterResolution =
  | { kind: 'answered'; answerText: string; readExternalContent: boolean }
  | { kind: 'closed'; reason: string }

type ActiveWaiter = {
  questionId: string
  sessionId: string
  resolve: (resolution: DelegationQuestionWaiterResolution) => void
  cleanup: () => void
}

const waitersByQuestion = new Map<string, ActiveWaiter>()

export function registerDelegationQuestionWaiter(
  questionId: string,
  sessionId: string,
  signal?: AbortSignal
): Promise<DelegationQuestionWaiterResolution> {
  if (signal?.aborted) {
    return Promise.resolve({ kind: 'closed', reason: 'aborted' })
  }
  const existing = waitersByQuestion.get(questionId)
  if (existing) {
    existing.cleanup()
    waitersByQuestion.delete(questionId)
    existing.resolve({ kind: 'closed', reason: 'superseded' })
  }
  return new Promise<DelegationQuestionWaiterResolution>((resolve) => {
    let settled = false
    const onAbort = () => finish({ kind: 'closed', reason: 'aborted' })
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort)
    }
    const finish = (resolution: DelegationQuestionWaiterResolution) => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      if (waitersByQuestion.get(questionId)?.resolve === finish) {
        waitersByQuestion.delete(questionId)
      }
      resolve(resolution)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    waitersByQuestion.set(questionId, { questionId, sessionId, resolve: finish, cleanup })
  })
}

export function resolveDelegationQuestionWaiter(
  questionId: string,
  resolution: DelegationQuestionWaiterResolution
): boolean {
  const waiter = waitersByQuestion.get(questionId)
  if (!waiter) {
    return false
  }
  waitersByQuestion.delete(questionId)
  waiter.cleanup()
  waiter.resolve(resolution)
  return true
}

export function closeDelegationQuestionWaitersForSession(sessionId: string, reason: string): number {
  let closed = 0
  for (const [questionId, waiter] of Array.from(waitersByQuestion.entries())) {
    if (waiter.sessionId === sessionId) {
      waitersByQuestion.delete(questionId)
      waiter.cleanup()
      waiter.resolve({ kind: 'closed', reason })
      closed += 1
    }
  }
  return closed
}

export function hasDelegationQuestionWaiter(questionId: string): boolean {
  return waitersByQuestion.has(questionId)
}

export function clearDelegationQuestionWaitersForTests(): void {
  for (const waiter of Array.from(waitersByQuestion.values())) {
    waiter.cleanup()
    waiter.resolve({ kind: 'closed', reason: 'test_reset' })
  }
  waitersByQuestion.clear()
}
