// Bounded in-memory watch-abort and multi-turn continuation state for active automation runs.
import { BoundedMap } from '../../../shared/collections/bounded-map'

const MAX_CONTINUATION_RUNS = 512
const MAX_CONTINUATION_MESSAGES_PER_RUN = 32

const watchControllers = new Map<string, AbortController>()
const continuationMessageIds = new BoundedMap<string, string[]>({
  maxEntries: MAX_CONTINUATION_RUNS
})

export function beginAutomationRunWatch(runId: string): AbortSignal {
  watchControllers.get(runId)?.abort()
  const controller = new AbortController()
  watchControllers.set(runId, controller)
  return controller.signal
}

export function abortAutomationRunWatch(runId: string): void {
  const controller = watchControllers.get(runId)
  if (!controller) {
    return
  }
  watchControllers.delete(runId)
  controller.abort()
}

export function finishAutomationRunWatch(runId: string, signal?: AbortSignal): void {
  const controller = watchControllers.get(runId)
  if (!controller) {
    return
  }
  if (signal && controller.signal !== signal) {
    return
  }
  watchControllers.delete(runId)
}

export function recordAutomationRunContinuationMessage(
  runId: string,
  clientMessageId: string | null | undefined
): void {
  const trimmed = typeof clientMessageId === 'string' ? clientMessageId.trim() : ''
  if (!trimmed) {
    return
  }
  const existing = continuationMessageIds.get(runId) ?? []
  if (existing.includes(trimmed)) {
    return
  }
  if (existing.length < MAX_CONTINUATION_MESSAGES_PER_RUN) {
    continuationMessageIds.set(runId, [...existing, trimmed])
  }
}

export function getAutomationRunContinuationMessages(runId: string): readonly string[] {
  return continuationMessageIds.peek(runId) ?? []
}

export function clearAutomationRunContinuationMessages(runId: string): void {
  continuationMessageIds.delete(runId)
}

export function clearAutomationRunWatchStateForTests(): void {
  for (const controller of watchControllers.values()) {
    controller.abort()
  }
  watchControllers.clear()
  continuationMessageIds.clear()
}
