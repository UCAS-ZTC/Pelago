// Zero-latency in-memory tracker for open upward questions tied to active workflow step sessions.
// Allows PipelineSessionWaiterRegistry to pause step timeouts and hold turn settlement while waiting for an answer.

const openPipelineQuestionsBySession = new Map<string, Set<string>>()

export function trackOpenPipelineQuestionForSession(sessionId: string, questionId: string): void {
  if (!sessionId.trim() || !questionId.trim()) {
    return
  }
  let set = openPipelineQuestionsBySession.get(sessionId)
  if (!set) {
    set = new Set()
    openPipelineQuestionsBySession.set(sessionId, set)
  }
  set.add(questionId)
}

export function untrackOpenPipelineQuestionForSession(
  sessionId: string | null | undefined,
  questionId: string
): void {
  if (!sessionId?.trim()) {
    return
  }
  const set = openPipelineQuestionsBySession.get(sessionId)
  if (!set) {
    return
  }
  set.delete(questionId)
  if (set.size === 0) {
    openPipelineQuestionsBySession.delete(sessionId)
  }
}

export function clearPipelineQuestionsForSession(sessionId: string): void {
  openPipelineQuestionsBySession.delete(sessionId)
}

export function hasOpenPipelineQuestionForSession(sessionId: string): boolean {
  const set = openPipelineQuestionsBySession.get(sessionId)
  return Boolean(set && set.size > 0)
}

export function clearAllPipelineQuestionWaitersForTests(): void {
  openPipelineQuestionsBySession.clear()
}
