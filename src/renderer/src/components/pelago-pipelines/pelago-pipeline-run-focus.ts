// Cross-panel focus handoff for deep-linking from Event Trace dispatches directly into a Pipeline Run.
let pendingRunId: string | null = null
const listeners = new Set<(runId: string) => void>()

export function requestFocusPipelineRun(runId: string): void {
  const trimmed = runId.trim()
  if (!trimmed) {
    return
  }
  pendingRunId = trimmed
  for (const listener of listeners) {
    listener(trimmed)
  }
}

export function consumeFocusedPipelineRun(): string | null {
  const value = pendingRunId
  pendingRunId = null
  return value
}

export function subscribeFocusPipelineRun(listener: (runId: string) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
